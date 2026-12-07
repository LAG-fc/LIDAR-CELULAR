/* worker.js — Hilo de procesamiento. Todo el cálculo pesado corre acá para que la interfaz
 * siga fluida. Mensajes (campo `tipo`):
 *   iniciar {W, H, opciones}             → listo
 *   cuadro {buf, t, sens}                → estado {resumen, mascara, mw, mh} + devuelve buf
 *   finalizarFondo {base}                → camara {info}
 *   iniciarEscaneo / terminarEscaneo     → escaneo {…}
 *   reconstruir {opciones}               → progreso {etapa, fr}… → malla {pos, tri, color, nube, info}
 *   exportar {nombre, escala, miniatura} → archivos {stl, tmf, …}
 *   reiniciar                            → listo
 * Nada se guarda: los datos viven solo en la memoria de este hilo.
 */
/* global importScripts, Escaner, Imagen */
"use strict";
importScripts(
  "nucleo/mat.js", "nucleo/camara.js", "nucleo/imagen.js", "nucleo/fondo.js", "nucleo/seguimiento.js",
  "nucleo/pose.js", "nucleo/alineacion.js", "nucleo/tallado.js", "nucleo/malla.js", "nucleo/exportar.js",
  "nucleo/escaner.js"
);

let esc = null;
let cfg = null;

function responder(msg, transferir) { self.postMessage(msg, transferir || []); }

self.onmessage = async (ev) => {
  const m = ev.data;
  try {
    switch (m.tipo) {
      case "iniciar":
      case "reiniciar": {
        if (m.tipo === "iniciar") cfg = { W: m.W, H: m.H, opciones: m.opciones || {} };
        esc = Escaner.crearEscaner(cfg);
        responder({ tipo: "listo", W: cfg.W, H: cfg.H });
        break;
      }
      case "cuadro": {
        if (!esc) { responder({ tipo: "buffer", buf: m.buf }, [m.buf]); break; }
        const rgba = new Uint8ClampedArray(m.buf);
        const t0 = performance.now();
        const r = Escaner.procesar(esc, rgba, m.t, m.sens);
        const ms = performance.now() - t0;
        let mascara = null, mw = 0, mh = 0;
        if (esc.estado !== "fondo") {
          mw = Math.max(1, Math.round(esc.W / 4)); mh = Math.max(1, Math.round(esc.H / 4));
          mascara = Imagen.reducirMascara(esc.mascara, esc.W, esc.H, mw, mh);
        }
        const resumen = Object.assign({}, r, { ms });
        const trans = [m.buf];
        if (mascara) trans.push(mascara.buffer);
        if (resumen.puntos) { resumen.puntos = resumen.puntos.slice(); trans.push(resumen.puntos.buffer); }
        responder({ tipo: "estado", resumen, mascara, mw, mh, buf: m.buf }, trans);
        break;
      }
      case "finalizarFondo": {
        const info = Escaner.finalizarFondo(esc, m.base);
        responder({ tipo: "camara", info });
        break;
      }
      case "iniciarEscaneo": {
        Escaner.iniciarEscaneo(esc);
        responder({ tipo: "escaneo", estado: "escaneando" });
        break;
      }
      case "terminarEscaneo": {
        const r = Escaner.terminarEscaneo(esc);
        responder({ tipo: "escaneo", estado: "terminado", info: r });
        break;
      }
      case "reconstruir": {
        let ultimo = 0;
        const out = Escaner.reconstruir(esc, m.opciones || {}, (etapa, fr) => {
          const ahora = Date.now();
          if (ahora - ultimo > 120 || fr === 0 || fr === 1) { ultimo = ahora; responder({ tipo: "progreso", etapa, fr }); }
        });
        const mm = out.malla;
        const pos = mm.pos.slice(), tri = mm.tri.slice(), color = mm.color ? mm.color.slice() : null;
        const trans = [pos.buffer, tri.buffer, out.nube.buffer, out.camaras.buffer];
        if (color) trans.push(color.buffer);
        responder({ tipo: "malla", pos, tri, color, nube: out.nube, camaras: out.camaras, info: out.info }, trans);
        break;
      }
      case "exportar": {
        const x = await Escaner.exportar(esc, { nombre: m.nombre, escala: m.escala, miniaturaPng: m.miniatura ? new Uint8Array(m.miniatura) : null });
        const tmf = x.tmf.buffer.byteLength === x.tmf.length ? x.tmf.buffer : x.tmf.slice().buffer;
        responder({
          tipo: "archivos", id: m.id, stl: x.stl, tmf, nombreStl: x.nombreStl, nombre3mf: x.nombre3mf,
          escala: x.escala, tamMm: x.tamMm, volumenMm3: x.volumenMm3, areaMm2: x.areaMm2, estanca: x.estanca, triangulos: x.triangulos
        }, [x.stl, tmf]);
        break;
      }
      default:
        responder({ tipo: "error", mensaje: "Mensaje desconocido: " + m.tipo });
    }
  } catch (err) {
    responder({ tipo: "error", mensaje: err && err.message ? err.message : String(err), en: m.tipo });
    if (m.tipo === "cuadro" && m.buf && m.buf.byteLength) responder({ tipo: "buffer", buf: m.buf }, [m.buf]);
  }
};
