/* app.js — Controlador de la interfaz (versión funcional del O1; el diseño completo es el O2).
 *
 * Flujo: activar cámara y sensores → tocar el centro de la base → capturar base vacía →
 * poner el objeto → escanear 30 s girando la base → reconstrucción → nombre y escala →
 * guardar STL / 3MF en Archivos.
 * Parámetros de URL (para pruebas): ?duracion=30&fondo=30&guardar=auto|descarga|compartir
 */
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const P = new URLSearchParams(location.search);
  const DURACION = +(P.get("duracion") || 30);
  const CUADROS_FONDO = +(P.get("fondo") || 30);
  const MODO_GUARDAR = P.get("guardar") || "auto";
  const LADO = +(P.get("lado") || 480);

  const ui = {
    video: $("video"), capa: $("capa"), estado: $("estado"), datos: $("datos"),
    bActivar: $("bActivar"), bFondo: $("bFondo"), bEscanear: $("bEscanear"), bTerminar: $("bTerminar"),
    seccionResultado: $("resultado"), vista: $("vista"), infoMalla: $("infoMalla"), progreso: $("progreso"),
    nombre: $("nombre"), tipoEscala: $("tipoEscala"), mm: $("mm"),
    bStl: $("bStl"), bTmf: $("bTmf"), bAmbos: $("bAmbos"), bOtro: $("bOtro"), guardado: $("guardado")
  };

  let worker = null, tam = null, fase = "inicio";
  let base = null, enviadosFondo = 0, tInicio = 0, temporizador = null;
  let ultimo = null, mascara = null, mw = 0, mh = 0;
  let archivos = null, idExport = 0, vista = null, mallaActual = null;

  function avisar(texto, tipo) {
    ui.estado.textContent = texto;
    ui.estado.dataset.tipo = tipo || "info";
  }

  // ---------- Activación ----------
  ui.bActivar.addEventListener("click", async () => {
    ui.bActivar.disabled = true;
    try {
      const permiso = await Captura.pedirSensores();
      tam = await Captura.iniciarCamara(ui.video, { ladoProceso: LADO });
      worker = new Worker("js/worker.js");
      worker.onmessage = alMensaje;
      worker.onerror = (e) => avisar("Error del procesador: " + (e.message || e), "error");
      worker.postMessage({ tipo: "iniciar", W: tam.W, H: tam.H, opciones: {} });
      fase = "preparado";
      Captura.arrancar(alCuadro);
      ui.bFondo.disabled = false;
      avisar("Apoyá el celular quieto. Con la base VACÍA, tocá en la imagen el centro de la base y después «Capturar base vacía». (Sensores: " + permiso + ")");
      ui.datos.textContent = "Cámara " + tam.videoW + "×" + tam.videoH + (tam.fps ? " @ " + Math.round(tam.fps) + " fps" : "") + " · proceso " + tam.W + "×" + tam.H;
      bucleSensores();
    } catch (e) {
      ui.bActivar.disabled = false;
      avisar("No se pudo abrir la cámara: " + (e.message || e) + ". Revisá los permisos del navegador.", "error");
    }
  });

  function bucleSensores() {
    if (fase !== "preparado") return;
    const s = Captura.lecturaSensores();
    if (s.up) {
      const el = window.Camara.elevacionDe(s.up), rol = window.Camara.rolDe(s.up);
      ui.datos.dataset.sensores = "Inclinación " + el.toFixed(1) + "° · rol " + rol.toFixed(1) + "° · giro " + s.giro.toFixed(1) + " °/s";
    }
    dibujarCapa();
    requestAnimationFrame(bucleSensores);
  }

  // Toque sobre la imagen: centro de la base.
  ui.capa.addEventListener("pointerdown", (ev) => {
    if (fase !== "preparado" || !tam) return;
    const p = aProceso(ev.clientX, ev.clientY);
    if (!p) return;
    base = p;
    dibujarCapa();
    avisar("Centro de la base marcado. Tocá «Capturar base vacía» (sin el objeto, sin manos).");
  });

  function rectVideo() {
    const r = ui.video.getBoundingClientRect();
    const ar = tam.W / tam.H, arE = r.width / r.height;
    let w = r.width, h = r.height, x = r.left, y = r.top;
    if (arE > ar) { w = h * ar; x += (r.width - w) / 2; } else { h = w / ar; y += (r.height - h) / 2; }
    return { x, y, w, h };
  }
  function aProceso(cx, cy) {
    const r = rectVideo();
    const u = ((cx - r.x) / r.w) * tam.W - 0.5, v = ((cy - r.y) / r.h) * tam.H - 0.5;
    if (u < 0 || v < 0 || u > tam.W - 1 || v > tam.H - 1) return null;
    return [u, v];
  }

  ui.bFondo.addEventListener("click", () => {
    if (!base) base = [(tam.W - 1) / 2, (tam.H - 1) * 0.62];
    fase = "fondo";
    enviadosFondo = 0;
    ui.bFondo.disabled = true;
    avisar("Aprendiendo la base vacía… no muevas el celular.");
  });

  ui.bEscanear.addEventListener("click", () => {
    if (fase !== "listo") return;
    worker.postMessage({ tipo: "iniciarEscaneo" });
    fase = "escaneando";
    tInicio = performance.now();
    ui.bEscanear.disabled = true;
    ui.bTerminar.hidden = false;
    avisar("Escaneando: girá la base despacio y parejo (una vuelta en unos 20–25 s). Sacá las manos del objeto.");
    temporizador = setInterval(() => {
      const t = (performance.now() - tInicio) / 1000;
      if (t >= DURACION) terminar();
    }, 100);
  });

  ui.bTerminar.addEventListener("click", () => terminar());

  function terminar() {
    if (fase !== "escaneando") return;
    clearInterval(temporizador);
    fase = "reconstruyendo";
    Captura.pausar();
    ui.bTerminar.hidden = true;
    worker.postMessage({ tipo: "terminarEscaneo" });
    worker.postMessage({ tipo: "reconstruir", opciones: {} });
    avisar("Reconstruyendo el modelo 3D…");
    ui.progreso.hidden = false;
  }

  // ---------- Cuadros ----------
  function alCuadro(buf, meta) {
    if (!buf) {
      if (meta && meta.error === "rotacion") avisar("Giraste el celular: volvé a la orientación del principio.", "error");
      Captura.cuadroProcesado();
      return;
    }
    if (fase === "fondo") {
      if (enviadosFondo < CUADROS_FONDO) {
        enviadosFondo++;
        worker.postMessage({ tipo: "cuadro", buf, t: meta.t, sens: meta.sens }, [buf]);
        if (enviadosFondo === CUADROS_FONDO) worker.postMessage({ tipo: "finalizarFondo", base });
      } else Captura.cuadroProcesado();
    } else if (fase === "listo" || fase === "escaneando") {
      worker.postMessage({ tipo: "cuadro", buf, t: meta.t, sens: meta.sens }, [buf]);
    } else {
      Captura.cuadroProcesado();
    }
  }

  function alMensaje(ev) {
    const m = ev.data;
    switch (m.tipo) {
      case "estado":
      case "buffer":
        Captura.cuadroProcesado();
        if (m.tipo === "estado") {
          ultimo = m.resumen;
          if (m.mascara) { mascara = m.mascara; mw = m.mw; mh = m.mh; }
          actualizarDatos();
          dibujarCapa();
        }
        break;
      case "camara": {
        fase = "listo";
        const i = m.info;
        Captura.fijarExposicion().then((r) => { ui.datos.dataset.exposicion = r; });
        avisar("Base aprendida (inclinación " + i.elevacion.toFixed(1) + "°" + (i.sensores ? "" : ", sin sensores: se asume 25°") + "). Poné el objeto en el centro de la base, sacá las manos y tocá «Escanear».");
        break;
      }
      case "progreso":
        ui.progreso.value = m.fr;
        ui.progreso.dataset.etapa = m.etapa;
        avisar("Reconstruyendo: " + m.etapa + "…");
        break;
      case "malla":
        mostrarResultado(m);
        break;
      case "archivos":
        if (m.id !== idExport) break;
        archivos = m;
        ui.bStl.disabled = ui.bTmf.disabled = ui.bAmbos.disabled = false;
        ui.infoMalla.dataset.mm = "Tamaño: " + m.tamMm.map((x) => x.toFixed(1)).join(" × ") + " mm · volumen " + (m.volumenMm3 / 1000).toFixed(1) + " cm³ · " + m.triangulos + " triángulos · " + (m.estanca ? "cerrada (imprimible)" : "ABIERTA");
        ui.infoMalla.textContent = ui.infoMalla.dataset.base + "\n" + ui.infoMalla.dataset.mm;
        break;
      case "escaneo":
        break;
      case "error":
        avisar("⚠ " + m.mensaje, "error");
        if (m.en === "reconstruir") { ui.progreso.hidden = true; ui.bOtro.hidden = false; ui.seccionResultado.hidden = false; }
        if (m.en === "finalizarFondo") { fase = "preparado"; ui.bFondo.disabled = false; }
        break;
    }
  }

  function actualizarDatos() {
    if (!ultimo) return;
    const r = ultimo;
    const est = Captura.estadisticas();
    const partes = [
      "cámara " + est.fpsCamara.toFixed(0) + " fps · proceso " + est.fpsProceso.toFixed(0) + " fps (" + (r.ms || 0).toFixed(0) + " ms)",
      "base: " + r.modoBase + " · pose " + r.modo + (r.pixelesDirectos ? " (" + r.pixelesDirectos + " px)" : ""),
      "puntos base " + r.nPlano + " · objeto " + r.nObjeto + " · silueta " + r.area + " px"
    ];
    if (fase === "escaneando") {
      const t = (performance.now() - tInicio) / 1000;
      partes.unshift("⏱ " + Math.max(0, DURACION - t).toFixed(1) + " s · giro " + r.thetaGrados.toFixed(1) + "° · cobertura " + Math.round(100 * r.cobertura) + "%" + (r.movido ? " · ¡SE MOVIÓ EL CELULAR!" : ""));
    }
    ui.datos.textContent = partes.join("\n");
    if (fase === "listo") ui.bEscanear.disabled = !(r.area > 300 && !r.tocaBorde);
  }

  // ---------- Capa superpuesta ----------
  function dibujarCapa() {
    if (!tam) return;
    const c = ui.capa, rr = c.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (c.width !== Math.round(rr.width * dpr)) { c.width = Math.round(rr.width * dpr); c.height = Math.round(rr.height * dpr); }
    const g = c.getContext("2d");
    g.clearRect(0, 0, c.width, c.height);
    const rv = rectVideo();
    const ox = (rv.x - rr.left) * dpr, oy = (rv.y - rr.top) * dpr, sx = rv.w * dpr / tam.W, sy = rv.h * dpr / tam.H;
    const P = (u, v) => [ox + (u + 0.5) * sx, oy + (v + 0.5) * sy];
    if (mascara && fase !== "preparado" && fase !== "fondo") {
      g.fillStyle = "rgba(255, 0, 200, 0.28)";
      const kx = tam.W / mw, ky = tam.H / mh;
      for (let y = 0; y < mh; y++) for (let x = 0; x < mw; x++) {
        if (!mascara[y * mw + x]) continue;
        const a = P(x * kx - 0.5, y * ky - 0.5);
        g.fillRect(a[0], a[1], kx * sx + 0.5, ky * sy + 0.5);
      }
    }
    if (ultimo && ultimo.puntos && fase !== "preparado") {
      const pts = ultimo.puntos;
      for (let i = 0; i < pts.length; i += 3) {
        const a = P(pts[i], pts[i + 1]);
        g.fillStyle = pts[i + 2] === 2 ? "#ff3df2" : pts[i + 2] === 1 ? "#00f0ff" : "#ffe600";
        g.fillRect(a[0] - 2 * dpr, a[1] - 2 * dpr, 4 * dpr, 4 * dpr);
      }
      if (ultimo.eje) {
        const a = P(ultimo.eje[0], ultimo.eje[1]), b = P(ultimo.eje[2], ultimo.eje[3]);
        g.strokeStyle = "#39ff14"; g.lineWidth = 2 * dpr;
        g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke();
      }
    }
    if (base) {
      const a = P(base[0], base[1]);
      g.strokeStyle = "#39ff14"; g.lineWidth = 2 * dpr;
      g.beginPath(); g.arc(a[0], a[1], 10 * dpr, 0, 2 * Math.PI); g.moveTo(a[0] - 16 * dpr, a[1]); g.lineTo(a[0] + 16 * dpr, a[1]);
      g.moveTo(a[0], a[1] - 16 * dpr); g.lineTo(a[0], a[1] + 16 * dpr); g.stroke();
    }
  }

  // ---------- Resultado ----------
  function mostrarResultado(m) {
    fase = "resultado";
    ui.progreso.hidden = true;
    ui.seccionResultado.hidden = false;
    mallaActual = m;
    if (!vista) vista = Vista.crear(ui.vista);
    vista.mostrar({ pos: m.pos, tri: m.tri, color: m.color });
    const i = m.info;
    ui.infoMalla.dataset.base = [
      "Vistas: " + i.vistas + " (" + Math.round(100 * i.coberturaAngular) + "% de la vuelta) · giro total " + i.giroTotalGrados.toFixed(0) + "°",
      "Pose: " + (i.fraccionDirecta >= 0.5 ? "alineación directa de la base" : "puntos del objeto (base sin textura)") + (i.cierre && i.cierre.aplicado ? " · cierre de vuelta aplicado" : ""),
      "Vóxel: " + (i.voxel * 1000).toFixed(1) + " milésimas de la altura de cámara · K = " + i.K + " · vistas descartadas " + i.vistasDescartadas,
      "Malla: " + i.malla.vertices + " vértices, " + i.malla.triangulos + " triángulos, género " + i.malla.genero + (i.malla.estanca ? ", cerrada" : ", ABIERTA")
    ].join("\n");
    ui.infoMalla.textContent = ui.infoMalla.dataset.base;
    avisar("Modelo listo. Poné el nombre de la figura y una medida real para la escala, y guardá.", "ok");
    setTimeout(prepararArchivos, 50);
  }

  let espera = null;
  function prepararArchivos() {
    if (!mallaActual) return;
    ui.bStl.disabled = ui.bTmf.disabled = ui.bAmbos.disabled = true;
    const id = ++idExport;
    const mm = Math.max(1, +ui.mm.value || 100);
    vista.miniaturaPng().then((png) => {
      if (id !== idExport) return;
      const msg = { tipo: "exportar", id, nombre: ui.nombre.value.trim() || "Objeto 3D", escala: { tipo: ui.tipoEscala.value, mm }, miniatura: png };
      worker.postMessage(msg, png ? [png] : []);
    });
  }
  function reprogramar() { clearTimeout(espera); espera = setTimeout(prepararArchivos, 400); }
  ui.nombre.addEventListener("input", reprogramar);
  ui.mm.addEventListener("input", reprogramar);
  ui.tipoEscala.addEventListener("change", reprogramar);

  async function guardar(cuales) {
    if (!archivos) return;
    const lista = [];
    if (cuales.includes("stl")) lista.push({ datos: archivos.stl, nombre: archivos.nombreStl, tipo: "model/stl" });
    if (cuales.includes("3mf")) lista.push({ datos: archivos.tmf, nombre: archivos.nombre3mf, tipo: "model/3mf" });
    const r = await Guardar.guardar(lista, MODO_GUARDAR);
    ui.guardado.textContent = r.ok
      ? "Guardado (" + (r.metodo === "compartir" ? "hoja de compartir → «Guardar en Archivos»" : r.metodo === "selector" ? "ubicación elegida" : "carpeta Descargas") + "): " + lista.map((x) => x.nombre).join(", ")
      : (r.cancelado ? "Guardado cancelado." : "No se pudo guardar.");
  }
  ui.bStl.addEventListener("click", () => guardar(["stl"]));
  ui.bTmf.addEventListener("click", () => guardar(["3mf"]));
  ui.bAmbos.addEventListener("click", () => guardar(["stl", "3mf"]));

  ui.bOtro.addEventListener("click", () => {
    worker.postMessage({ tipo: "reiniciar" });
    ui.seccionResultado.hidden = true;
    archivos = null; mallaActual = null; base = null; mascara = null; ultimo = null;
    fase = "preparado";
    ui.bFondo.disabled = false; ui.bEscanear.disabled = true;
    Captura.arrancar(alCuadro);
    bucleSensores();
    avisar("Nuevo escaneo: con la base vacía, tocá el centro de la base y «Capturar base vacía».");
  });

  // Estado accesible para pruebas automáticas.
  window.EHLOM = { fase: () => fase, ultimo: () => ultimo, archivos: () => archivos, malla: () => mallaActual };
})();
