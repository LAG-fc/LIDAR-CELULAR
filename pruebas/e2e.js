/* Prueba de punta a punta en Chromium con cámara falsa (video Y4M de la escena sintética).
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
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--use-file-for-fake-video-capture=" + y4m]
  });
  const ctx = await navegador.newContext({ permissions: ["camera"], acceptDownloads: true, viewport: { width: 430, height: 900 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errores = [];
  page.on("pageerror", (e) => errores.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") errores.push(m.text()); });
  await page.goto(`http://localhost:${puerto}/?duracion=12&fondo=30&guardar=descarga`);
  // Sensores simulados: celular en retrato inclinado 24° hacia abajo, quieto.
  await page.evaluate((beta) => {
    setInterval(() => {
      window.dispatchEvent(new DeviceOrientationEvent("deviceorientation", { alpha: 0, beta, gamma: 0, absolute: false }));
    }, 40);
  }, BETA);
  const esperar = async (fn, ms, desc) => {
    const t0 = Date.now();
    for (;;) {
      if (await page.evaluate(fn)) return;
      if (Date.now() - t0 > ms) throw new Error("Tiempo agotado esperando: " + desc);
      await page.waitForTimeout(100);
    }
  };
  const t0 = Date.now();
  await page.click("#bActivar");
  await esperar(() => window.EHLOM && window.EHLOM.fase() === "preparado", 10000, "cámara");
  // Toque en el centro de la base (coordenadas de proceso → pantalla).
  const xy = await page.evaluate(([u, v]) => {
    const vid = document.getElementById("video"), r = vid.getBoundingClientRect();
    const W = 480, H = 360, ar = W / H, arE = r.width / r.height;
    let w = r.width, h = r.height, x = r.left, y = r.top;
    if (arE > ar) { w = h * ar; x += (r.width - w) / 2; } else { h = w / ar; y += (r.height - h) / 2; }
    return [x + ((u + 0.5) / W) * w, y + ((v + 0.5) / H) * h];
  }, BASE);
  await page.mouse.click(xy[0], xy[1]);
  await page.click("#bFondo");
  await esperar(() => window.EHLOM.fase() === "listo", 15000, "fondo aprendido");
  console.log("fondo aprendido a los", ((Date.now() - t0) / 1000).toFixed(1), "s");
  await esperar(() => { const u = window.EHLOM.ultimo(); return u && u.area > 300; }, 15000, "objeto visible");
  await page.waitForTimeout(300);
  await page.click("#bEscanear");
  console.log("escaneo iniciado a los", ((Date.now() - t0) / 1000).toFixed(1), "s");
  await page.waitForTimeout(6000);
  await page.screenshot({ path: path.join(salida, "e2e-escaneando.png") });
  await esperar(() => window.EHLOM.fase() === "resultado" || /⚠/.test(document.getElementById("estado").textContent), 240000, "reconstrucción");
  const estado = await page.textContent("#estado");
  if (/⚠/.test(estado)) throw new Error("La app informó un error: " + estado);
  const info = await page.evaluate(() => window.EHLOM.malla().info);
  console.log("info:", JSON.stringify({ vistas: info.vistas, cobertura: info.coberturaAngular, giro: info.giroTotalGrados, directa: info.fraccionDirecta, malla: info.malla }));
  await page.fill("#nombre", "Taza de prueba ñ");
  await page.fill("#mm", "110");
  await esperar(() => !document.getElementById("bAmbos").disabled && window.EHLOM.archivos(), 30000, "archivos");
  await page.waitForTimeout(700);
  await esperar(() => !document.getElementById("bAmbos").disabled, 30000, "archivos (2)");
  const descargas = [];
  page.on("download", (d) => descargas.push(d));
  await page.click("#bAmbos");
  await esperar(() => true, 10, "");
  for (let i = 0; i < 50 && descargas.length < 2; i++) await page.waitForTimeout(100);
  if (descargas.length < 2) throw new Error("Se esperaban 2 descargas, hubo " + descargas.length);
  for (const d of descargas) {
    const destino = path.join(salida, d.suggestedFilename());
    await d.saveAs(destino);
    console.log("descargado:", destino, fs.statSync(destino).size, "bytes");
  }
  await page.screenshot({ path: path.join(salida, "e2e-resultado.png"), fullPage: true });
  console.log("texto guardado:", await page.textContent("#guardado"));
  console.log("errores de consola:", errores.length ? errores : "ninguno");
  console.log("duración total", ((Date.now() - t0) / 1000).toFixed(1), "s");
  await navegador.close();
  process.exit(errores.length ? 1 : 0);
})().catch(async (e) => { console.error("FALLA E2E:", e.message); process.exit(1); });
