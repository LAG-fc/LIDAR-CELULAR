/* Prueba de punta a punta en Chromium con cámara falsa (video Y4M de la escena sintética).
 * Recorre los 6 pasos del asistente, guarda capturas de cada pantalla y valida las descargas.
 * Uso: node pruebas/e2e.js <escena.y4m> <carpetaSalida> [puerto=8765]
 * Requiere el sitio servido en http://localhost:<puerto>/ (python3 -m http.server).
 */
"use strict";
const { chromium } = require("playwright");
const fs = require("fs"), path = require("path");
const y4m = process.argv[2], salida = process.argv[3] || ".", puerto = process.argv[4] || "8765";
const BASE = [239.5, 288], BETA = 66;

(async () => {
  const navegador = await chromium.launch({
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--use-file-for-fake-video-capture=" + y4m, "--use-gl=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist"]
  });
  const ctx = await navegador.newContext({ permissions: ["camera"], acceptDownloads: true, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: false });
  const page = await ctx.newPage();
  const errores = [];
  page.on("pageerror", (e) => errores.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") errores.push(m.text()); });
  await page.goto(`http://localhost:${puerto}/?duracion=12&fondo=30&guardar=descarga`);
  // Sensores simulados: celular en retrato inclinado 24° hacia abajo, casi quieto.
  await page.evaluate((beta) => {
    setInterval(() => {
      window.dispatchEvent(new DeviceOrientationEvent("deviceorientation", { alpha: 0, beta: beta + 0.2 * Math.sin(Date.now() / 700), gamma: 0.6, absolute: false }));
      window.dispatchEvent(new DeviceMotionEvent("devicemotion", { rotationRate: { alpha: 0.3, beta: 0.2, gamma: 0.1 }, interval: 16 }));
    }, 40);
  }, BETA);
  const foto = (n, op) => page.screenshot(Object.assign({ path: path.join(salida, n) }, op || {}));
  const esperar = async (fn, ms, desc) => {
    const t0 = Date.now();
    for (;;) {
      if (await page.evaluate(fn)) return;
      if (Date.now() - t0 > ms) throw new Error("Tiempo agotado esperando: " + desc);
      await page.waitForTimeout(100);
    }
  };
  const t0 = Date.now();
  await page.waitForTimeout(400);
  await foto("01-preparar.png");
  await page.click("#bActivar");
  await esperar(() => window.EHLOM && window.EHLOM.fase() === "preparado", 10000, "cámara");
  // Toque en el centro de la base (coordenadas de proceso → pantalla).
  const xy = await page.evaluate(([u, v]) => {
    const c = document.getElementById("capa"), r = c.getBoundingClientRect();
    const W = 480, H = 360, ar = W / H, arE = r.width / r.height;
    let w = r.width, h = r.height, x = r.left, y = r.top;
    if (arE > ar) { w = h * ar; x += (r.width - w) / 2; } else { h = w / ar; y += (r.height - h) / 2; }
    return [x + ((u + 0.5) / W) * w, y + ((v + 0.5) / H) * h];
  }, BASE);
  await page.mouse.click(xy[0], xy[1]);
  await page.waitForTimeout(300);
  await foto("02-encuadrar.png");
  await page.click("#bFondo");
  await esperar(() => window.EHLOM.fase() === "listo", 15000, "fondo aprendido");
  console.log("fondo aprendido a los", ((Date.now() - t0) / 1000).toFixed(1), "s");
  await esperar(() => { const u = window.EHLOM.ultimo(); return u && u.area > 300; }, 15000, "objeto visible");
  await page.waitForTimeout(500);
  await foto("03-objeto.png");
  await esperar(() => !document.getElementById("bEscanear").disabled, 5000, "botón escanear");
  await page.click("#bEscanear");
  console.log("escaneo iniciado a los", ((Date.now() - t0) / 1000).toFixed(1), "s");
  await page.waitForTimeout(7000);
  await foto("04-escaneando.png");
  await esperar(() => window.EHLOM.fase() === "reconstruyendo", 20000, "fin del escaneo");
  await page.waitForTimeout(1500);
  await foto("05-reconstruyendo.png");
  await esperar(() => window.EHLOM.fase() === "resultado" || /⚠/.test(document.getElementById("estado").textContent), 240000, "reconstrucción");
  const estado = await page.textContent("#estado");
  if (/⚠/.test(estado)) throw new Error("La app informó un error: " + estado);
  const info = await page.evaluate(() => window.EHLOM.malla().info);
  console.log("info:", JSON.stringify({ vistas: info.vistas, giro: Math.round(info.giroTotalGrados), directa: info.fraccionDirecta, genero: info.malla.genero, estanca: info.malla.estanca }));
  await page.fill("#nombre", "Taza de prueba ñ");
  await page.fill("#mm", "110");
  await esperar(() => !document.getElementById("bAmbos").disabled && window.EHLOM.archivos(), 30000, "archivos");
  await page.waitForTimeout(800);
  await esperar(() => !document.getElementById("bAmbos").disabled, 30000, "archivos (2)");
  await foto("06-modelo.png", { fullPage: true });
  // Visor técnico: normales + alambre + órbita + nube.
  for (const sel of ['[data-modo="normales"]', '[data-capa="alambre"]', '[data-capa="orbita"]', '[data-capa="nube"]', '[data-capa="giro"]']) await page.click(".herr3d " + sel);
  await page.waitForTimeout(500);
  await (await page.$("#visor3d")).screenshot({ path: path.join(salida, "07-visor-tecnico.png") });
  await page.click('.herr3d [data-modo="color"]'); await page.click('.herr3d [data-capa="alambre"]'); await page.click('.herr3d [data-capa="orbita"]'); await page.click('.herr3d [data-capa="nube"]');
  await page.click("#bContraste");
  await page.waitForTimeout(400);
  await foto("08-contraste-maximo.png");
  await page.click("#bContraste");
  const descargas = [];
  page.on("download", (d) => descargas.push(d));
  await page.click("#bAmbos");
  for (let i = 0; i < 60 && descargas.length < 2; i++) await page.waitForTimeout(100);
  if (descargas.length < 2) throw new Error("Se esperaban 2 descargas, hubo " + descargas.length);
  for (const d of descargas) {
    const destino = path.join(salida, d.suggestedFilename());
    await d.saveAs(destino);
    console.log("descargado:", destino, fs.statSync(destino).size, "bytes");
  }
  console.log("texto guardado:", await page.textContent("#guardado"));
  console.log("errores de consola:", errores.length ? errores : "ninguno");
  console.log("duración total", ((Date.now() - t0) / 1000).toFixed(1), "s");
  await navegador.close();
  process.exit(errores.length ? 1 : 0);
})().catch(async (e) => { console.error("FALLA E2E:", e.message); process.exit(1); });
