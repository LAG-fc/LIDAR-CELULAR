/* app.js — Controlador de la interfaz asistida de 3D LIDAR EHLOM (O2).
 *
 * Seis pasos: 1 Preparar · 2 Encuadrar · 3 Base · 4 Objeto · 5 Escanear · 6 Modelo.
 * Cada paso muestra verificaciones en vivo (✓ / !) y la telemetría técnica del motor.
 * Parámetros de URL (para pruebas): ?duracion=30&fondo=30&guardar=auto|descarga|compartir&lado=480
 */
(() => {
  "use strict";
  const VERSION = "2.0.0";
  const $ = (id) => document.getElementById(id);
  const P = new URLSearchParams(location.search);
  const DURACION = +(P.get("duracion") || 30);
  const CUADROS_FONDO = +(P.get("fondo") || 30);
  const MODO_GUARDAR = P.get("guardar") || "auto";
  const LADO = +(P.get("lado") || 480);
  const BANDA_INCL = [15, 35], ROL_MAX = 4, GIRO_MAX = 6, VEL = [10, 22];

  const ui = {
    video: $("video"), capa: $("capa"), visor: $("visor"), visor3d: $("visor3d"), lienzo3d: $("vista3d"), cotas: $("cotas"),
    hud: { tl: $("hudTL"), tr: $("hudTR"), bl: $("hudBL"), br: $("hudBR") },
    estado: $("estado"), aviso: $("aviso"), consola: $("consola"), tiles: $("tiles"), spark: $("spark"),
    nombreInicio: $("nombreInicio"), nombre: $("nombre"), previoInicio: $("previoInicio"), previoFinal: $("previoFinal"),
    bActivar: $("bActivar"), bFondo: $("bFondo"), bEscanear: $("bEscanear"), bTerminar: $("bTerminar"), bRefondo: $("bRefondo"),
    gIncl: $("gInclinacion"), gNivel: $("gNivel"), gFondo: $("gFondo"), gCob: $("gCobertura"), gVel: $("gVelocidad"),
    cuenta: $("cuenta"), consejo: $("consejoGiro"), veredicto: $("veredictoBase"), etapas: $("etapas"), resultado: $("resultado"),
    mm: $("mm"), tipoEscala: $("tipoEscala"), infoStl: $("infoStl"), infoTmf: $("infoTmf"),
    bStl: $("bStl"), bTmf: $("bTmf"), bAmbos: $("bAmbos"), bOtro: $("bOtro"), guardado: $("guardado")
  };

  // ---------- Estado ----------
  let paso = 0, fase = "inicio";
  let worker = null, tam = null, base = null, enviadosFondo = 0;
  let tInicio = 0, temporizador = null, wakeLock = null;
  let ultimo = null, mascara = null, mw = 0, mh = 0;
  let camInfo = null, camModelo = null;
  let archivos = null, idExport = 0, visor = null, vistaSoft = null, mallaActual = null;
  let omega = 0, thetaPrev = null, tPrev = null, ultimoAvisoMovido = 0;
  const areas = [];
  const series = { theta: [], omega: [], fps: [] };
  const t0App = performance.now();

  // ---------- Utilidades de interfaz ----------
  function irAPaso(n) {
    paso = n;
    document.body.dataset.paso = String(n);
    document.querySelectorAll(".pasos li").forEach((li) => {
      const k = +li.dataset.n;
      li.classList.toggle("hecho", k < n);
      li.classList.toggle("activo", k === n);
      if (k === n) li.setAttribute("aria-current", "step"); else li.removeAttribute("aria-current");
    });
    $("pasosAvance").style.width = (100 * n / 5) + "%";
    if (navigator.vibrate && n > 0) navigator.vibrate(18);
    // Al cambiar de paso se vuelve arriba: la cámara (o el visor) y el comienzo de la guía a la vista.
    if (n > 0) window.scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    dibujarCapa();
  }

  function avisar(texto, tipo) { ui.estado.textContent = texto; ui.estado.dataset.tipo = tipo || "info"; }

  let tAviso = 0;
  function toast(texto, tipo, ms) {
    ui.aviso.textContent = texto; ui.aviso.dataset.tipo = tipo || "error"; ui.aviso.hidden = false;
    clearTimeout(tAviso); tAviso = setTimeout(() => { ui.aviso.hidden = true; }, ms || 3200);
  }

  function log(texto, tipo) {
    const li = document.createElement("li");
    if (tipo) li.dataset.t = tipo;
    const tt = document.createElement("time");
    tt.textContent = ((performance.now() - t0App) / 1000).toFixed(1).padStart(6, " ") + "s";
    li.append(tt, document.createTextNode(texto));
    ui.consola.prepend(li);
    while (ui.consola.children.length > 150) ui.consola.lastChild.remove();
  }

  const fmt = (x, d) => (x === null || x === undefined || Number.isNaN(x) ? "—" : Number(x).toLocaleString("es-AR", { minimumFractionDigits: d || 0, maximumFractionDigits: d || 0 }));

  // Teselas de telemetría.
  const TILES_ESCANEO = [
    ["fpsCam", "FPS CÁMARA", "cian"], ["fpsProc", "FPS PROCESO", "cian"], ["lat", "LATENCIA", "cian", "ms"], ["res", "PROCESO", "", "px", true],
    ["incl", "INCLINACIÓN", "violeta", "°"], ["rol", "ROL", "violeta", "°"], ["giroImu", "GIRO IMU", "violeta", "°/s"], ["base", "TEXTURA BASE", ""],
    ["modo", "POSE", "lima"], ["theta", "θ GIRO", "cian", "°"], ["omega", "ω VELOCIDAD", "magenta", "°/s"], ["pxDir", "PX DIRECTOS", "lima"],
    ["rms", "RMS REPROY.", "", "px"], ["ptsBase", "PTS BASE", "cian"], ["ptsObj", "PTS OBJETO", "magenta"], ["silueta", "SILUETA", "magenta", "px"],
    ["cob", "COBERTURA", "lima", "%"], ["regs", "REGISTROS", ""], ["mem", "MEMORIA", "", "MB"], ["gan", "GANANCIA RGB", "", "", true]
  ];
  const tiles = {};
  function armarTiles(lista) {
    ui.tiles.textContent = "";
    for (const k in tiles) delete tiles[k];
    for (const [id, et, col, uni, ancha] of lista) {
      const d = document.createElement("div");
      d.className = "tile" + (ancha ? " ancha" : ""); if (col) d.dataset.c = col;
      const s = document.createElement("span"); s.textContent = et;
      const b = document.createElement("b"); b.textContent = "—";
      d.append(s, b);
      ui.tiles.append(d);
      tiles[id] = { b, uni: uni || "", d };
    }
  }
  function tile(id, valor, color) {
    const t = tiles[id];
    if (!t) return;
    t.b.textContent = valor;
    if (t.uni) { const sm = document.createElement("small"); sm.textContent = t.uni; t.b.append(sm); }
    if (color) t.d.dataset.c = color;
  }
  function chip(id, valor, e) { const c = $(id); c.querySelector("b").textContent = valor; if (e) c.dataset.e = e; else delete c.dataset.e; }

  // ---------- Nombre de la figura ----------
  function nombrePorDefecto() {
    const d = new Date(), p = (x) => String(x).padStart(2, "0");
    return "Figura " + p(d.getDate()) + "-" + p(d.getMonth() + 1) + " " + p(d.getHours()) + "." + p(d.getMinutes());
  }
  function nombreActual() { return (ui.nombre.value || ui.nombreInicio.value).trim() || "Figura"; }
  function actualizarPrevios() {
    const n = nombreActual();
    const txt = Exportar.nombreArchivo(n, "stl") + " · " + Exportar.nombreArchivo(n, "3mf");
    ui.previoInicio.textContent = txt; ui.previoFinal.textContent = txt;
  }
  ui.nombreInicio.value = nombrePorDefecto();
  ui.nombre.value = ui.nombreInicio.value;
  ui.nombreInicio.addEventListener("input", () => { ui.nombre.value = ui.nombreInicio.value; actualizarPrevios(); });
  ui.nombre.addEventListener("input", () => { ui.nombreInicio.value = ui.nombre.value; actualizarPrevios(); reprogramarExport(); });
  actualizarPrevios();

  // Lista de preparación (orientativa: se puede tildar).
  document.querySelectorAll("#chkPreparar li").forEach((li) => {
    const alternar = () => { const v = li.dataset.ok === "1" ? "0" : "1"; li.dataset.ok = v; li.setAttribute("aria-checked", v === "1"); };
    li.addEventListener("click", alternar);
    li.addEventListener("keydown", (ev) => { if (ev.key === " " || ev.key === "Enter") { ev.preventDefault(); alternar(); } });
  });

  function marcarChk(lista, k, ok, valor) {
    const li = document.querySelector("#" + lista + " li[data-k='" + k + "']");
    if (!li) return;
    li.dataset.ok = ok === null ? "0" : ok ? "1" : "-1";
    li.querySelector("b").textContent = valor || "";
  }

  // ---------- Barra superior ----------
  $("bTecnico").addEventListener("click", (ev) => {
    const on = document.body.dataset.tecnico !== "si";
    document.body.dataset.tecnico = on ? "si" : "no";
    ev.currentTarget.setAttribute("aria-pressed", on);
  });
  $("bContraste").addEventListener("click", (ev) => {
    const on = document.body.dataset.contraste !== "maximo";
    document.body.dataset.contraste = on ? "maximo" : "normal";
    ev.currentTarget.setAttribute("aria-pressed", on);
    redibujarInstrumentos();
    if (visor) visor.redibujar();
  });
  $("bAyuda").addEventListener("click", () => $("ayuda").showModal());
  $("versionApp").textContent = "v" + VERSION;

  // ---------- Paso 1 → 2: activar ----------
  ui.bActivar.addEventListener("click", async () => {
    ui.bActivar.disabled = true;
    try {
      const permiso = await Captura.pedirSensores();
      tam = await Captura.iniciarCamara(ui.video, { ladoProceso: LADO });
      document.body.dataset.camara = "si";
      worker = new Worker("js/worker.js");
      worker.onmessage = alMensaje;
      worker.onerror = (e) => { avisar("⚠ Error del procesador: " + (e.message || e), "error"); log("worker: " + (e.message || e), "error"); };
      worker.postMessage({ tipo: "iniciar", W: tam.W, H: tam.H, opciones: {} });
      fase = "preparado";
      Captura.arrancar(alCuadro);
      ui.bFondo.disabled = false;
      chip("chipCam", (tam.fps ? Math.round(tam.fps) : "?") + " fps", "ok");
      tile("res", tam.W + "×" + tam.H);
      log("cámara " + tam.videoW + "×" + tam.videoH + (tam.fps ? " @ " + Math.round(tam.fps) + " fps" : "") + " · proceso " + tam.W + "×" + tam.H, "ok");
      log("sensores: " + permiso);
      irAPaso(1);
      avisar("Apoyá el celular quieto y tocá en la imagen el centro de la base vacía.");
      bucleSensores();
    } catch (e) {
      ui.bActivar.disabled = false;
      avisar("⚠ No se pudo abrir la cámara: " + (e.message || e) + ". Revisá los permisos del navegador.", "error");
      log("cámara: " + (e.message || e), "error");
    }
  });

  function lecturaIMU() {
    const s = Captura.lecturaSensores();
    if (!s.up) return { incl: null, rol: null, giro: s.giro };
    return { incl: Camara.elevacionDe(s.up), rol: Camara.rolDe(s.up), giro: s.giro };
  }

  function bucleSensores() {
    if (fase === "inicio") return;
    const s = lecturaIMU();
    if (paso <= 1) {
      HUD.inclinometro(ui.gIncl, s.incl, BANDA_INCL[0], BANDA_INCL[1]);
      HUD.nivel(ui.gNivel, s.rol, s.giro, GIRO_MAX);
      const okI = s.incl === null ? null : s.incl >= BANDA_INCL[0] && s.incl <= BANDA_INCL[1];
      marcarChk("chkEncuadre", "inclinacion", okI, s.incl === null ? "sin sensor" : fmt(s.incl, 1) + "°");
      marcarChk("chkEncuadre", "nivel", s.rol === null ? null : Math.abs(s.rol) < ROL_MAX, s.rol === null ? "—" : fmt(s.rol, 1) + "°");
      marcarChk("chkEncuadre", "quieto", s.giro < GIRO_MAX, fmt(s.giro, 1) + " °/s");
      marcarChk("chkEncuadre", "centro", base ? true : null, base ? Math.round(base[0]) + ", " + Math.round(base[1]) + " px" : "");
      ui.bFondo.textContent = base ? "Capturar base vacía" : "Capturar base vacía (centro automático)";
      dibujarCapa();
    }
    if (s.incl !== null) { chip("chipImu", fmt(s.incl, 0) + "°", s.giro > GIRO_MAX ? "aviso" : "ok"); tile("incl", fmt(s.incl, 1)); tile("rol", fmt(s.rol, 1)); }
    else chip("chipImu", "sin datos", "aviso");
    tile("giroImu", fmt(s.giro, 1), s.giro > GIRO_MAX ? "rojo" : "violeta");
    ui.hud.bl.textContent = s.incl === null ? "IMU sin datos" : "INCL " + fmt(s.incl, 1) + "°  ROL " + fmt(s.rol, 1) + "°";
    requestAnimationFrame(bucleSensores);
  }

  // Toque sobre la imagen: centro de la base.
  ui.capa.addEventListener("pointerdown", (ev) => {
    if (paso !== 1 || !tam) return;
    const p = aProceso(ev.clientX, ev.clientY);
    if (!p) return;
    base = p;
    log("centro de la base: (" + p[0].toFixed(1) + ", " + p[1].toFixed(1) + ") px");
    avisar("Centro marcado. Con la base vacía, tocá «Capturar base vacía».", "ok");
    dibujarCapa();
  });

  function rectVideo() {
    const r = ui.capa.getBoundingClientRect();
    const ar = tam.W / tam.H, arE = r.width / r.height;
    let w = r.width, h = r.height, x = 0, y = 0;
    if (arE > ar) { w = h * ar; x = (r.width - w) / 2; } else { h = w / ar; y = (r.height - h) / 2; }
    return { x, y, w, h, left: r.left, top: r.top };
  }
  function aProceso(cx, cy) {
    const r = rectVideo();
    const u = ((cx - r.left - r.x) / r.w) * tam.W - 0.5, v = ((cy - r.top - r.y) / r.h) * tam.H - 0.5;
    if (u < 0 || v < 0 || u > tam.W - 1 || v > tam.H - 1) return null;
    return [u, v];
  }

  // ---------- Paso 2 → 3: base vacía ----------
  ui.bFondo.addEventListener("click", () => {
    if (!base) base = [(tam.W - 1) / 2, (tam.H - 1) * 0.62];
    fase = "fondo";
    enviadosFondo = 0;
    irAPaso(2);
    HUD.anillo(ui.gFondo, 0, "FONDO");
    avisar("Aprendiendo la base vacía… no muevas nada.");
    log("aprendiendo fondo (" + CUADROS_FONDO + " cuadros)");
  });

  ui.bRefondo.addEventListener("click", () => {
    worker.postMessage({ tipo: "reiniciar" });
    fase = "preparado"; camInfo = null; camModelo = null; mascara = null; ultimo = null;
    irAPaso(1);
    avisar("Sacá el objeto de la base y volvé a capturar la base vacía.");
    log("se reinicia el modelo de fondo", "aviso");
    bucleSensores();
  });

  // ---------- Cuadros ----------
  function alCuadro(buf, meta) {
    if (!buf) {
      if (meta && meta.error === "rotacion") toast("Giraste el celular: volvé a la orientación del principio.");
      Captura.cuadroProcesado();
      return;
    }
    if (fase === "fondo") {
      if (enviadosFondo < CUADROS_FONDO) {
        enviadosFondo++;
        worker.postMessage({ tipo: "cuadro", buf, t: meta.t, sens: meta.sens }, [buf]);
        HUD.anillo(ui.gFondo, enviadosFondo / CUADROS_FONDO, "FONDO");
        if (enviadosFondo === CUADROS_FONDO) worker.postMessage({ tipo: "finalizarFondo", base });
      } else Captura.cuadroProcesado();
    } else if (fase === "listo" || fase === "escaneando") {
      worker.postMessage({ tipo: "cuadro", buf, t: meta.t, sens: meta.sens }, [buf]);
    } else Captura.cuadroProcesado();
  }

  function alMensaje(ev) {
    const m = ev.data;
    switch (m.tipo) {
      case "estado":
      case "buffer":
        Captura.cuadroProcesado();
        if (m.tipo === "estado" && m.resumen && m.resumen.estado !== "fondo") {
          ultimo = m.resumen;
          if (m.mascara) { mascara = m.mascara; mw = m.mw; mh = m.mh; }
          alResumen(ultimo);
        }
        break;
      case "camara": alCamara(m.info); break;
      case "progreso": alProgreso(m.etapa, m.fr); break;
      case "malla": mostrarResultado(m); break;
      case "archivos": alArchivos(m); break;
      case "escaneo": if (m.info) log("escaneo terminado: " + m.info.registros + " cuadros, cobertura " + Math.round(100 * m.info.cobertura) + " %", "ok"); break;
      case "error":
        avisar("⚠ " + m.mensaje, "error");
        log((m.en || "worker") + ": " + m.mensaje, "error");
        if (m.en === "reconstruir") { ui.resultado.hidden = false; ui.bOtro.hidden = false; }
        if (m.en === "finalizarFondo") { fase = "preparado"; irAPaso(1); bucleSensores(); }
        break;
    }
  }

  function alCamara(info) {
    fase = "listo";
    camInfo = info;
    camModelo = info.camara ? Camara.deserializar(info.camara) : null;
    Captura.fijarExposicion().then((r) => log("exposición/balance/foco: " + r));
    const tx = info.textura || { nivel: "baja", fraccion: 0 };
    ui.veredicto.dataset.nivel = tx.nivel;
    const pct = Math.round(100 * tx.fraccion);
    ui.veredicto.innerHTML = "";
    const b = document.createElement("b");
    b.textContent = "TEXTURA DE LA BASE: " + tx.nivel.toUpperCase() + " (" + pct + " %)";
    const p = document.createElement("div");
    p.textContent = tx.nivel === "alta" ? "El giro se mide por alineación directa: error típico de centésimas de grado."
      : tx.nivel === "media" ? "Alcanza para medir el giro, pero una hoja de diario debajo lo haría más preciso."
      : "Base lisa: el giro se estimará con puntos del objeto (1–3°). Para más precisión poné una hoja de diario y recapturá la base.";
    ui.veredicto.append(b, p);
    tile("base", tx.nivel + " " + pct + "%", tx.nivel === "alta" ? "lima" : tx.nivel === "media" ? "amarillo" : "rojo");
    log("fondo aprendido · inclinación " + fmt(info.elevacion, 1) + "° · rol " + fmt(info.rol, 1) + "° · distancia a la base " + fmt(info.distanciaBase, 2) + " u · f " + fmt(info.fx, 0) + " px · textura " + pct + " %", "ok");
    if (!info.sensores) log("sin sensores de orientación: se asume 25° de inclinación", "aviso");
    irAPaso(3);
    avisar("Poné el objeto en el centro de la base y sacá las manos.");
  }

  // ---------- Resumen por cuadro ----------
  function alResumen(r) {
    const est = Captura.estadisticas();
    tile("fpsCam", fmt(est.fpsCamara, 0)); tile("fpsProc", fmt(est.fpsProceso, 0)); tile("lat", fmt(r.ms, 0));
    chip("chipProc", fmt(est.fpsProceso, 0) + " fps", est.fpsProceso >= 12 ? "ok" : "aviso");
    chip("chipCam", fmt(est.fpsCamara, 0) + " fps", "ok");
    tile("modo", r.modo === "directo" ? "DIRECTO" : r.modo === "plano" ? "PLANO" : r.modo === "objeto" ? "OBJETO" : r.modo === "quieta" ? "QUIETA" : String(r.modo).toUpperCase(),
      r.modo === "directo" ? "lima" : r.modo === "plano" ? "cian" : r.modo === "objeto" ? "amarillo" : "");
    tile("theta", fmt(r.thetaGrados, 1)); tile("pxDir", fmt(r.pixelesDirectos, 0)); tile("rms", fmt(r.rms, 2));
    tile("ptsBase", fmt(r.nPlano, 0)); tile("ptsObj", fmt(r.nObjeto, 0)); tile("silueta", fmt(r.area, 0), r.tocaBorde ? "rojo" : "magenta");
    tile("cob", fmt(100 * r.cobertura, 0)); tile("regs", fmt(r.registros, 0));
    tile("mem", fmt(memoriaMB(r.registros), 1));
    if (r.ganancia) tile("gan", r.ganancia.map((x) => x.toFixed(2)).join(" "));
    // Velocidad angular (promedio móvil exponencial).
    if (thetaPrev !== null && r.t > tPrev) {
      const wi = (r.thetaGrados - thetaPrev) / (r.t - tPrev);
      if (Math.abs(wi) < 400) omega = 0.8 * omega + 0.2 * wi;
    }
    thetaPrev = r.thetaGrados; tPrev = r.t;
    tile("omega", fmt(omega, 1));
    series.theta.push(r.thetaGrados); series.omega.push(omega); series.fps.push(est.fpsProceso);
    for (const k in series) if (series[k].length > 240) series[k].shift();
    if (document.body.dataset.tecnico === "si") HUD.grafico(ui.spark, [
      { datos: series.theta, color: "cian" }, { datos: series.omega, color: "magenta", min: -5, max: 40 }, { datos: series.fps, color: "lima", min: 0, max: 60 }
    ]);
    if (r.area > 0) { areas.push(r.area); if (areas.length > 10) areas.shift(); } else areas.length = 0;
    if (r.movido && performance.now() - ultimoAvisoMovido > 3000) { ultimoAvisoMovido = performance.now(); toast("¡Se movió el celular! Dejalo quieto."); log("movimiento del celular detectado", "aviso"); }
    if (paso === 3) actualizarObjeto(r);
    if (paso === 4) actualizarEscaneo(r);
    hudEsquinas(r);
    dibujarCapa();
  }

  function memoriaMB(n) {
    if (!tam) return 0;
    const porCuadro = tam.W * tam.H / 8 + 2 * 64 * Math.round(64 * tam.H / tam.W) + (tam.W / 3) * (tam.H / 3) * 3 / 6;
    return (n * porCuadro) / 1048576;
  }

  function actualizarObjeto(r) {
    const det = r.area > 300;
    marcarChk("chkObjeto", "detectado", det, fmt(r.area, 0) + " px");
    marcarChk("chkObjeto", "entero", det ? !r.tocaBorde : null, det ? (r.tocaBorde ? "toca el borde" : "ok") : "");
    const alto = det ? (r.caja[3] - r.caja[1] + 1) / tam.H : 0;
    marcarChk("chkObjeto", "tamano", det ? alto >= 0.2 && alto <= 0.8 : null, det ? fmt(100 * alto, 0) + " % del alto" : "");
    let estable = null;
    if (det && areas.length >= 6) {
      const mn = Math.min(...areas), mx = Math.max(...areas), me = areas.reduce((a, b) => a + b, 0) / areas.length;
      estable = (mx - mn) / me < 0.08;
      marcarChk("chkObjeto", "estable", estable, fmt(100 * (mx - mn) / me, 1) + " %");
    } else marcarChk("chkObjeto", "estable", null, "");
    ui.bEscanear.disabled = !(det && !r.tocaBorde);
    if (det && !r.tocaBorde) avisar(estable ? "Todo listo. Tocá «Escanear 30 s» y girá la base." : "Objeto detectado. Sacá las manos para que la silueta quede estable.", estable ? "ok" : "info");
  }

  function hudEsquinas(r) {
    const nombres = ["PREPARAR", "ENCUADRAR", "BASE", "OBJETO", "ESCANEAR", "MODELO"];
    ui.hud.tl.textContent = "PASO " + (paso + 1) + " · " + nombres[paso] + "\nPOSE " + String(r.modo || "—").toUpperCase() + (r.pixelesDirectos ? " · " + r.pixelesDirectos + " px" : "");
    if (paso === 4) {
      const t = (performance.now() - tInicio) / 1000;
      ui.hud.tr.innerHTML = "";
      const s = document.createElement("span"); s.className = "rec"; s.textContent = "● REC ";
      ui.hud.tr.append(s, document.createTextNode(fmt(t, 1) + " s\nθ " + fmt(r.thetaGrados, 1) + "°  ω " + fmt(omega, 1) + " °/s"));
    } else ui.hud.tr.textContent = "CAM " + fmt(Captura.estadisticas().fpsCamara, 0) + " fps\nPROC " + fmt(r.ms, 0) + " ms";
    ui.hud.br.textContent = r.area > 0 ? "SIL " + fmt(r.area, 0) + " px\n" + fmt(100 * r.area / (tam.W * tam.H), 1) + " % cuadro" : "SIN OBJETO";
  }

  // ---------- Paso 5: escaneo ----------
  ui.bEscanear.addEventListener("click", async () => {
    if (fase !== "listo") return;
    worker.postMessage({ tipo: "iniciarEscaneo" });
    fase = "escaneando";
    tInicio = performance.now(); omega = 0; thetaPrev = null;
    series.theta.length = 0; series.omega.length = 0; series.fps.length = 0;
    irAPaso(4);
    avisar("Girá la base despacio y parejo, tocándola desde el borde.");
    log("escaneo iniciado (" + DURACION + " s)", "ok");
    try { if (navigator.wakeLock) wakeLock = await navigator.wakeLock.request("screen"); } catch (e) { /* sin bloqueo de pantalla */ }
    temporizador = setInterval(() => {
      const t = (performance.now() - tInicio) / 1000;
      ui.cuenta.textContent = fmt(Math.max(0, DURACION - t), 1);
      if (t >= DURACION) terminar();
    }, 100);
  });
  ui.bTerminar.addEventListener("click", () => terminar());

  function actualizarEscaneo(r) {
    HUD.cobertura(ui.gCob, r.sectores || [], r.thetaGrados);
    HUD.velocimetro(ui.gVel, omega, VEL[0], VEL[1], 40);
    const t = (performance.now() - tInicio) / 1000;
    if (t < 1.5) return;
    const resta = Math.max(0, DURACION - t);
    const faltan = Math.max(0, 370 - Math.abs(r.thetaGrados));
    const w = Math.abs(omega);
    let txt, e;
    if (r.tocaBorde) { txt = "El objeto se sale de la imagen"; e = "error"; }
    else if (w < 3) { txt = "Empezá a girar la base"; e = "aviso"; }
    else if (w > VEL[1] + 6) { txt = "Más despacio (" + fmt(w, 0) + " °/s)"; e = "error"; }
    else if (faltan > 0 && w * resta < faltan) { txt = "Un poco más rápido: así no completás la vuelta"; e = "aviso"; }
    else if (faltan <= 0) { txt = "Vuelta completa ✓ — podés terminar o seguir"; e = "ok"; }
    else { txt = "Bien: completás la vuelta en " + fmt(faltan / w, 0) + " s"; e = "ok"; }
    ui.consejo.textContent = txt; ui.consejo.dataset.e = e;
  }

  function terminar() {
    if (fase !== "escaneando") return;
    clearInterval(temporizador);
    fase = "reconstruyendo";
    Captura.pausar();
    worker.postMessage({ tipo: "terminarEscaneo" });
    worker.postMessage({ tipo: "reconstruir", opciones: {} });
    irAPaso(5);
    armarEtapas();
    avisar("Reconstruyendo el modelo 3D…");
    log("reconstrucción iniciada");
  }

  // ---------- Paso 6: reconstrucción ----------
  const ETAPAS = ["Refinando poses", "Seleccionando vistas", "Calculando siluetas", "Tallando volumen", "Generando malla", "Suavizando", "Simplificando", "Coloreando"];
  let etapaActual = null, tEtapa = 0, tRecon = 0;
  const filasEtapa = {};
  function armarEtapas() {
    ui.etapas.textContent = ""; ui.resultado.hidden = true;
    for (const k in filasEtapa) delete filasEtapa[k];
    for (const e of ETAPAS) agregarEtapa(e);
    etapaActual = null; tRecon = performance.now();
  }
  function agregarEtapa(nombre, antes) {
    const li = document.createElement("li");
    const s = document.createElement("span"); s.textContent = nombre;
    const sm = document.createElement("small"); sm.textContent = "";
    const pr = document.createElement("div"); pr.className = "prog"; pr.append(document.createElement("i"));
    li.append(s, sm, pr);
    if (antes && filasEtapa[antes]) ui.etapas.insertBefore(li, filasEtapa[antes]); else ui.etapas.append(li);
    filasEtapa[nombre] = li;
  }
  function cerrarEtapa() {
    if (!etapaActual || !filasEtapa[etapaActual]) return;
    const li = filasEtapa[etapaActual];
    li.classList.remove("activa"); li.classList.add("hecha");
    const ms = performance.now() - tEtapa;
    li.children[1].textContent = ms < 1000 ? fmt(ms, 0) + " ms" : fmt(ms / 1000, 2) + " s";
    li.querySelector(".prog i").style.width = "100%";
    log(etapaActual + " · " + li.children[1].textContent);
  }
  function alProgreso(etapa, fr) {
    if (etapa === "Listo") { cerrarEtapa(); etapaActual = null; return; }
    if (!filasEtapa[etapa]) agregarEtapa(etapa, "Generando malla");
    if (etapa !== etapaActual) {
      cerrarEtapa();
      etapaActual = etapa; tEtapa = performance.now();
      filasEtapa[etapa].classList.add("activa");
    }
    filasEtapa[etapa].querySelector(".prog i").style.width = Math.round(100 * Math.max(0.02, fr)) + "%";
    avisar("Reconstruyendo: " + etapa.toLowerCase() + "…");
  }

  function mostrarResultado(m) {
    fase = "resultado";
    cerrarEtapa();
    if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
    mallaActual = m;
    ui.visor.hidden = true; ui.visor3d.hidden = false; ui.resultado.hidden = false;
    if (!visor && !vistaSoft) {
      visor = window.Visor3D ? Visor3D.crear(ui.lienzo3d) : null;
      if (!visor) { vistaSoft = Vista.crear(ui.lienzo3d); log("WebGL no disponible: vista previa por software", "aviso"); }
    }
    if (visor) visor.cargar({ pos: m.pos, tri: m.tri, color: m.color, nube: m.nube, camaras: m.camaras });
    else vistaSoft.mostrar({ pos: m.pos, tri: m.tri, color: m.color });
    const i = m.info;
    log("modelo: " + i.malla.vertices + " vértices · " + i.malla.triangulos + " triángulos · género " + i.malla.genero + " · " + (i.malla.estanca ? "estanca" : "ABIERTA") + " · total " + fmt((performance.now() - tRecon) / 1000, 1) + " s", i.malla.estanca ? "ok" : "aviso");
    armarTiles([
      ["vistas", "VISTAS", "cian"], ["giro", "GIRO TOTAL", "cian", "°"], ["pose", "POSE", "lima"], ["cierre", "CIERRE 360°", "", "", true],
      ["voxel", "VÓXEL", "violeta", "‰"], ["grilla", "GRILLA", "violeta", "", true], ["k", "K ROBUSTO", ""], ["desc", "VISTAS DESC.", ""],
      ["vert", "VÉRTICES", "magenta"], ["tri", "TRIÁNGULOS", "magenta"], ["gen", "GÉNERO", ""], ["est", "ESTANCA", "lima"],
      ["dim", "TAMAÑO", "amarillo", "mm", true], ["vol", "VOLUMEN", "amarillo", "cm³"], ["area", "ÁREA", "amarillo", "cm²"], ["nube", "NUBE", "magenta", "pts"]
    ]);
    tile("vistas", fmt(i.vistas, 0)); tile("giro", fmt(i.giroTotalGrados, 0));
    tile("pose", i.fraccionDirecta >= 0.5 ? "DIRECTA" : "OBJETO", i.fraccionDirecta >= 0.5 ? "lima" : "amarillo");
    tile("cierre", i.cierre ? (i.cierre.aplicado ? "aplicado" : "verificado") : "—");
    tile("voxel", fmt(1000 * i.voxel, 1)); tile("grilla", i.grilla.join("×")); tile("k", String(i.K)); tile("desc", String(i.vistasDescartadas));
    tile("vert", fmt(i.malla.vertices, 0)); tile("tri", fmt(i.malla.triangulos, 0)); tile("gen", String(i.malla.genero), i.malla.genero === 0 ? "lima" : "amarillo");
    tile("est", i.malla.estanca ? "SÍ" : "NO", i.malla.estanca ? "lima" : "rojo"); tile("nube", fmt(i.puntosNube, 0));
    avisar("Modelo listo. Revisá el nombre, poné una medida real y guardá.", "ok");
    irAPaso(5);
    setTimeout(prepararArchivos, 60);
  }

  // Herramientas del visor.
  document.querySelectorAll(".herr3d button").forEach((b) => b.addEventListener("click", () => {
    if (!visor) return;
    if (b.dataset.modo) {
      document.querySelectorAll(".herr3d button[data-modo]").forEach((x) => x.setAttribute("aria-pressed", x === b));
      visor.modo(b.dataset.modo);
    } else if (b.dataset.capa) {
      const on = b.getAttribute("aria-pressed") !== "true";
      b.setAttribute("aria-pressed", on);
      visor.capa(b.dataset.capa, on);
    } else if (b.dataset.accion === "reiniciar") visor.reiniciar();
  }));

  // ---------- Exportación ----------
  document.querySelectorAll("#tipoEscalaGrupo button").forEach((b) => b.addEventListener("click", () => {
    document.querySelectorAll("#tipoEscalaGrupo button").forEach((x) => x.setAttribute("aria-checked", x === b));
    ui.tipoEscala.value = b.dataset.v;
    reprogramarExport();
  }));
  ui.mm.addEventListener("input", () => reprogramarExport());

  let espera = 0;
  function reprogramarExport() { if (!mallaActual) return; clearTimeout(espera); espera = setTimeout(prepararArchivos, 350); }
  function prepararArchivos() {
    if (!mallaActual) return;
    ui.bStl.disabled = ui.bTmf.disabled = ui.bAmbos.disabled = true;
    ui.infoStl.textContent = "Preparando…"; ui.infoTmf.textContent = "Preparando…";
    const id = ++idExport;
    const mm = Math.max(1, +ui.mm.value || 100);
    const mini = visor ? visor.miniaturaPng() : vistaSoft ? vistaSoft.miniaturaPng() : Promise.resolve(null);
    mini.then((png) => {
      if (id !== idExport) return;
      worker.postMessage({ tipo: "exportar", id, nombre: nombreActual(), escala: { tipo: ui.tipoEscala.value, mm }, miniatura: png }, png ? [png] : []);
    });
  }
  function alArchivos(m) {
    if (m.id !== idExport) return;
    archivos = m;
    ui.bStl.disabled = ui.bTmf.disabled = ui.bAmbos.disabled = false;
    const mb = (b) => fmt(b / 1048576, 2) + " MB";
    ui.infoStl.textContent = fmt(m.triangulos, 0) + " triángulos\n" + mb(m.stl.byteLength) + " · binario · mm";
    ui.infoTmf.textContent = mb(m.tmf.byteLength) + " · color por vértice\nminiatura · título «" + nombreActual() + "»";
    const d = m.tamMm.map((x) => fmt(x, 1));
    ui.cotas.textContent = "X " + d[0] + " mm\nY " + d[1] + " mm\nZ " + d[2] + " mm";
    tile("dim", d.join("×")); tile("vol", fmt(m.volumenMm3 / 1000, 1)); tile("area", fmt(m.areaMm2 / 100, 1));
    if (visor) { const paso = visor.escala(m.escala); if (paso) ui.cotas.textContent += "\ngrilla " + fmt(paso, 0) + " mm"; }
    actualizarPrevios();
  }

  async function guardar(cuales) {
    if (!archivos) return;
    const lista = [];
    if (cuales.includes("stl")) lista.push({ datos: archivos.stl, nombre: archivos.nombreStl, tipo: "model/stl" });
    if (cuales.includes("3mf")) lista.push({ datos: archivos.tmf, nombre: archivos.nombre3mf, tipo: "model/3mf" });
    const r = await Guardar.guardar(lista, MODO_GUARDAR);
    const nombres = lista.map((x) => x.nombre).join(", ");
    ui.guardado.textContent = r.ok
      ? "✓ Guardado (" + (r.metodo === "compartir" ? "hoja de compartir → «Guardar en Archivos»" : r.metodo === "selector" ? "ubicación elegida" : "carpeta Descargas") + "): " + nombres
      : (r.cancelado ? "Guardado cancelado." : "No se pudo guardar.");
    log(r.ok ? "guardado por " + r.metodo + ": " + nombres : "guardado " + (r.cancelado ? "cancelado" : "fallido"), r.ok ? "ok" : "aviso");
    if (r.ok) toast("Guardado: " + nombres, "ok", 2500);
  }
  ui.bStl.addEventListener("click", () => guardar(["stl"]));
  ui.bTmf.addEventListener("click", () => guardar(["3mf"]));
  ui.bAmbos.addEventListener("click", () => guardar(["stl", "3mf"]));

  ui.bOtro.addEventListener("click", () => {
    worker.postMessage({ tipo: "reiniciar" });
    ui.visor3d.hidden = true; ui.visor.hidden = false; ui.resultado.hidden = true;
    archivos = null; mallaActual = null; mascara = null; ultimo = null; camInfo = null; camModelo = null;
    ui.guardado.textContent = ""; ui.cotas.textContent = "";
    ui.nombreInicio.value = nombrePorDefecto(); ui.nombre.value = ui.nombreInicio.value; actualizarPrevios();
    armarTiles(TILES_ESCANEO);
    fase = "preparado";
    Captura.arrancar(alCuadro);
    irAPaso(1);
    avisar("Nuevo escaneo: con la base vacía, revisá el centro marcado y capturá la base.");
    bucleSensores();
  });

  // ---------- Capa de realidad aumentada ----------
  function dibujarCapa() {
    if (!tam || ui.visor.hidden) return;
    const r = rectVideo();
    let radio = 0.3;
    if (ultimo && ultimo.area > 0 && camInfo && ultimo.caja) {
      radio = Math.max(0.08, Math.min(0.9, 0.5 * (ultimo.caja[2] - ultimo.caja[0]) * camInfo.distanciaBase / camInfo.fx * 1.3));
    }
    HUD.capa(ui.capa, {
      W: tam.W, H: tam.H, rect: { x: r.x, y: r.y, w: r.w, h: r.h }, paso, base, ultimo, mascara, mw, mh,
      cam: camModelo, rol: lecturaIMU().rol, radioAnillo: radio, sectores: ultimo && ultimo.sectores
    });
  }

  function redibujarInstrumentos() {
    if (paso === 2) HUD.anillo(ui.gFondo, enviadosFondo / CUADROS_FONDO, "FONDO");
    if (paso === 4 && ultimo) actualizarEscaneo(ultimo);
    dibujarCapa();
  }
  window.addEventListener("resize", redibujarInstrumentos);

  // Alto real de la barra superior (la escena fija se ubica justo debajo).
  function medirBarra() { document.documentElement.style.setProperty("--alto-barra", document.querySelector(".barra").getBoundingClientRect().height + "px"); }
  window.addEventListener("resize", medirBarra);
  medirBarra();

  // ---------- Arranque ----------
  armarTiles(TILES_ESCANEO);
  irAPaso(0);
  HUD.inclinometro(ui.gIncl, null, BANDA_INCL[0], BANDA_INCL[1]);
  log("3D LIDAR EHLOM v" + VERSION + " · todo se procesa en este dispositivo", "ok");
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    avisar("⚠ Este navegador no permite usar la cámara (hace falta https y un navegador actual).", "error");
    ui.bActivar.disabled = true;
  }
  if ("serviceWorker" in navigator && location.protocol === "https:") {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }

  // Estado accesible para pruebas automáticas.
  window.EHLOM = { fase: () => fase, paso: () => paso, ultimo: () => ultimo, archivos: () => archivos, malla: () => mallaActual, version: VERSION };
})();
