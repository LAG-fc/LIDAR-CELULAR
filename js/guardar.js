/* guardar.js — Guarda los archivos en el dispositivo del usuario (nunca en la web).
 *
 * Orden de preferencia:
 *  1) iPhone/iPad y celulares: hoja de compartir del sistema (navigator.share con archivos)
 *     → «Guardar en Archivos» elige la carpeta (iCloud Drive, En mi iPhone, etc.).
 *  2) Computadora con Chrome/Edge: selector «Guardar como» (showSaveFilePicker).
 *  3) Resto: descarga directa (queda en la carpeta Descargas, visible en la app Archivos).
 * IMPORTANTE: llamarla directamente desde el toque del botón, con los archivos ya armados:
 * Safari exige que la hoja de compartir se abra dentro del gesto del usuario.
 */
(() => {
  "use strict";

  const MIME = { stl: "model/stl", "3mf": "model/3mf" };

  function esIOS() {
    return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  }
  function esMovil() { return esIOS() || /Android|Mobi/i.test(navigator.userAgent); }

  function aArchivo(a) {
    const ext = a.nombre.split(".").pop().toLowerCase();
    const tipo = a.tipo || MIME[ext] || "application/octet-stream";
    return new File([a.datos], a.nombre, { type: tipo });
  }

  // Para la descarga directa: algunos navegadores ignoran nombres no ASCII y guardan "download"
  // sin extensión. Se translitera (café → cafe, ñ → n); compartir y el selector conservan el nombre.
  function nombreAscii(n) {
    return n.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7e]/g, "_");
  }

  function descargar(file) {
    const url = URL.createObjectURL(file);
    const a = document.createElement("a");
    a.href = url; a.download = nombreAscii(file.name); a.rel = "noopener";
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    // Se retira después: algunos navegadores leen el atributo `download` en forma asíncrona.
    setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 60000);
  }

  /* archivos: [{datos: ArrayBuffer|Blob, nombre, tipo?}]
   * modo: "auto" | "compartir" | "selector" | "descarga"
   * Devuelve {metodo, ok, cancelado?}
   */
  async function guardar(archivos, modo) {
    modo = modo || "auto";
    const files = archivos.map(aArchivo);
    // 1) Compartir (celulares).
    if ((modo === "compartir" || (modo === "auto" && esMovil())) && navigator.canShare) {
      let compartibles = files;
      if (!navigator.canShare({ files })) {
        // Algunos navegadores rechazan tipos desconocidos: se prueba como binario genérico.
        compartibles = files.map((f) => new File([f], f.name, { type: "application/octet-stream" }));
      }
      if (navigator.canShare({ files: compartibles })) {
        try {
          await navigator.share({ files: compartibles, title: compartibles.map((f) => f.name).join(", ") });
          return { metodo: "compartir", ok: true };
        } catch (e) {
          if (e && e.name === "AbortError") return { metodo: "compartir", ok: false, cancelado: true };
          // NotAllowedError (gesto vencido) u otro: se cae a la descarga.
        }
      }
    }
    // 2) Selector «Guardar como» (un archivo: cada selector necesita su propio toque).
    if (files.length === 1 && (modo === "selector" || (modo === "auto" && !esMovil())) && window.showSaveFilePicker) {
      try {
        for (const f of files) {
          const ext = f.name.split(".").pop().toLowerCase();
          const h = await window.showSaveFilePicker({
            suggestedName: f.name,
            types: [{ description: ext.toUpperCase() + " (modelo 3D)", accept: { [f.type || "application/octet-stream"]: ["." + ext] } }]
          });
          const w = await h.createWritable();
          await w.write(f);
          await w.close();
        }
        return { metodo: "selector", ok: true };
      } catch (e) {
        if (e && e.name === "AbortError") return { metodo: "selector", ok: false, cancelado: true };
      }
    }
    // 3) Descarga (espaciadas: algunos navegadores bloquean varias descargas simultáneas).
    for (let i = 0; i < files.length; i++) {
      if (i) await new Promise((r) => setTimeout(r, 350));
      descargar(files[i]);
    }
    return { metodo: "descarga", ok: true };
  }

  window.Guardar = { guardar, esIOS, esMovil };
})();
