/* captura.js — Cámara trasera a la máxima tasa disponible + sensores de orientación y giro.
 * Expone window.Captura. No guarda nada: cada cuadro se reduce al tamaño de proceso y se pasa al
 * worker (transferencia sin copia), con control de flujo para no acumular cuadros.
 */
(() => {
  "use strict";
  const GRAD = Math.PI / 180;

  const sensores = {
    disponible: false, permiso: "sin pedir",
    up: null,            // vector arriba en coordenadas de cámara (suavizado)
    beta: null, gamma: null,
    giro: 0,             // °/s (máximo reciente)
    _giros: []
  };

  function anguloPantalla() {
    if (screen.orientation && typeof screen.orientation.angle === "number") return screen.orientation.angle;
    if (typeof window.orientation === "number") return window.orientation;
    return 0;
  }

  function alOrientar(ev) {
    if (ev.beta === null || ev.gamma === null || ev.beta === undefined) return;
    sensores.disponible = true;
    sensores.beta = ev.beta; sensores.gamma = ev.gamma;
    const u = window.Camara.arribaDesdeOrientacion(ev.beta, ev.gamma, anguloPantalla());
    if (!sensores.up) sensores.up = u;
    else {
      const a = 0.15; // filtro pasabajos
      const s = [sensores.up[0] * (1 - a) + u[0] * a, sensores.up[1] * (1 - a) + u[1] * a, sensores.up[2] * (1 - a) + u[2] * a];
      const n = Math.hypot(s[0], s[1], s[2]) || 1;
      sensores.up = [s[0] / n, s[1] / n, s[2] / n];
    }
  }

  function alMover(ev) {
    const r = ev.rotationRate;
    if (!r) return;
    const g = Math.hypot(r.alpha || 0, r.beta || 0, r.gamma || 0);
    const ahora = performance.now();
    sensores._giros.push([ahora, g]);
    while (sensores._giros.length && ahora - sensores._giros[0][0] > 250) sensores._giros.shift();
    sensores.giro = Math.max(...sensores._giros.map((x) => x[1]));
  }

  // Debe llamarse dentro de un toque del usuario (iOS exige el gesto para dar permiso).
  async function pedirSensores() {
    try {
      if (typeof DeviceOrientationEvent !== "undefined" && typeof DeviceOrientationEvent.requestPermission === "function") {
        sensores.permiso = await DeviceOrientationEvent.requestPermission();
      } else sensores.permiso = "no hace falta";
      if (typeof DeviceMotionEvent !== "undefined" && typeof DeviceMotionEvent.requestPermission === "function") {
        await DeviceMotionEvent.requestPermission();
      }
    } catch (e) {
      sensores.permiso = "denegado";
    }
    window.addEventListener("deviceorientation", alOrientar);
    window.addEventListener("devicemotion", alMover);
    return sensores.permiso;
  }

  function lecturaSensores() {
    return { up: sensores.up ? sensores.up.slice() : null, giro: sensores.giro };
  }

  // ---------- Cámara ----------
  let video = null, flujo = null, pista = null;
  let lienzo = null, ctx = null;
  let W = 0, H = 0;
  let activo = false, enVuelo = 0, maxEnVuelo = 1;
  let alCuadroCb = null;
  let cuadrosEnviados = 0, cuadrosVistos = 0, t0 = 0;

  async function iniciarCamara(elVideo, op) {
    op = op || {};
    video = elVideo;
    const restr = {
      audio: false,
      video: {
        facingMode: { ideal: "environment" },
        width: { ideal: op.ancho || 1280 }, height: { ideal: op.alto || 720 },
        frameRate: { ideal: op.fps || 60, min: 15 }
      }
    };
    flujo = await navigator.mediaDevices.getUserMedia(restr);
    pista = flujo.getVideoTracks()[0];
    video.srcObject = flujo;
    video.muted = true; video.playsInline = true;
    video.setAttribute("playsinline", ""); video.setAttribute("muted", "");
    await video.play();
    await new Promise((res) => { if (video.videoWidth) res(); else video.onloadedmetadata = () => res(); });
    const lado = op.ladoProceso || 480;
    const esc = lado / Math.max(video.videoWidth, video.videoHeight);
    W = Math.round(video.videoWidth * Math.min(1, esc));
    H = Math.round(video.videoHeight * Math.min(1, esc));
    lienzo = document.createElement("canvas");
    lienzo.width = W; lienzo.height = H;
    ctx = lienzo.getContext("2d", { willReadFrequently: true });
    const ajustes = pista.getSettings ? pista.getSettings() : {};
    return { W, H, videoW: video.videoWidth, videoH: video.videoHeight, fps: ajustes.frameRate || null, etiqueta: pista.label };
  }

  // Intenta fijar exposición, balance de blancos y foco (Android/Chrome; iOS suele ignorarlo).
  async function fijarExposicion() {
    if (!pista || !pista.getCapabilities) return "sin soporte";
    const cap = pista.getCapabilities();
    const adv = [];
    if (cap.exposureMode && cap.exposureMode.includes("manual")) adv.push({ exposureMode: "manual" });
    if (cap.whiteBalanceMode && cap.whiteBalanceMode.includes("manual")) adv.push({ whiteBalanceMode: "manual" });
    if (cap.focusMode && cap.focusMode.includes("manual")) adv.push({ focusMode: "manual" });
    if (!adv.length) return "sin soporte";
    try { await pista.applyConstraints({ advanced: adv }); return "fijada"; } catch (e) { return "no se pudo"; }
  }

  function bombear() {
    if (!activo) return;
    if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(alCuadroVideo);
    else requestAnimationFrame((t) => alCuadroVideo(t, null));
  }

  function alCuadroVideo(ahora, meta) {
    if (!activo) return;
    cuadrosVistos++;
    if (enVuelo < maxEnVuelo && alCuadroCb) {
      if (video.videoWidth && Math.abs(video.videoWidth / video.videoHeight - W / H) > 0.05) {
        alCuadroCb(null, { error: "rotacion" });
      } else {
        ctx.drawImage(video, 0, 0, W, H);
        const img = ctx.getImageData(0, 0, W, H);
        enVuelo++; cuadrosEnviados++;
        const t = meta && meta.mediaTime !== undefined ? meta.mediaTime : ahora / 1000;
        alCuadroCb(img.data.buffer, { t, sens: lecturaSensores() });
      }
    }
    bombear();
  }

  function arrancar(cb) {
    alCuadroCb = cb;
    activo = true; enVuelo = 0; t0 = performance.now(); cuadrosEnviados = 0; cuadrosVistos = 0;
    bombear();
  }
  function cuadroProcesado() { if (enVuelo > 0) enVuelo--; }
  function pausar() { activo = false; }
  function detener() {
    activo = false;
    if (flujo) flujo.getTracks().forEach((t) => t.stop());
    flujo = null;
  }
  function estadisticas() {
    const s = (performance.now() - t0) / 1000;
    return { fpsCamara: cuadrosVistos / s, fpsProceso: cuadrosEnviados / s };
  }

  window.Captura = {
    pedirSensores, lecturaSensores, sensores, iniciarCamara, fijarExposicion, arrancar, cuadroProcesado,
    pausar, detener, estadisticas, tam: () => ({ W, H }), GRAD
  };
})();
