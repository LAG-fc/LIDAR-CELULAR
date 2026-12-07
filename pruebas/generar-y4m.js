/* Genera un video Y4M (cámara falsa de Chromium) con la escena sintética:
 *   0–3 s base vacía · 3–4,5 s objeto quieto · 4,5 s en adelante la base gira.
 * Uso: node pruebas/generar-y4m.js salida.y4m [segundosGiro=13] [vueltas=1.1] [textura=1]
 */
"use strict";
const fs = require("fs");
const E = require("./escena.js");
const salida = process.argv[2] || "escena.y4m";
const segGiro = +(process.argv[3] || 13), vueltas = +(process.argv[4] || 1.1), textura = (process.argv[5] || "1") === "1";
const W = 480, H = 360, FPS = 30, ELEV = 24;
const escena = E.crearEscena({ W, H, elev: ELEV, base: [239.5, 0.8 * H], baseTextura: textura });
const total = Math.round((4.5 + segGiro) * FPS);
const fd = fs.openSync(salida, "w");
fs.writeSync(fd, `YUV4MPEG2 W${W} H${H} F${FPS}:1 Ip A1:1 C420jpeg\n`);
const Y = Buffer.alloc(W * H), U = Buffer.alloc((W / 2) * (H / 2)), V = Buffer.alloc((W / 2) * (H / 2));
const t0 = Date.now();
for (let f = 0; f < total; f++) {
  const t = f / FPS;
  const objeto = t >= 3;
  const s = Math.max(0, t - 4.5) / segGiro;
  const theta = 2 * Math.PI * vueltas * s + (s > 0 ? 0.1 * Math.sin(2 * Math.PI * 2 * s) : 0);
  const rgba = escena.renderizar({ pose: { theta, tx: 0, tz: 0 }, objeto, exposicion: objeto ? 0.97 : 1 });
  for (let i = 0; i < W * H; i++) {
    const r = rgba[4 * i], g = rgba[4 * i + 1], b = rgba[4 * i + 2];
    Y[i] = Math.max(0, Math.min(255, Math.round(0.299 * r + 0.587 * g + 0.114 * b)));
  }
  for (let y = 0; y < H / 2; y++) for (let x = 0; x < W / 2; x++) {
    let cb = 0, cr = 0;
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const i = (2 * y + dy) * W + 2 * x + dx;
      const r = rgba[4 * i], g = rgba[4 * i + 1], b = rgba[4 * i + 2];
      cb += 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
      cr += 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
    }
    U[y * (W / 2) + x] = Math.max(0, Math.min(255, Math.round(cb / 4)));
    V[y * (W / 2) + x] = Math.max(0, Math.min(255, Math.round(cr / 4)));
  }
  fs.writeSync(fd, "FRAME\n"); fs.writeSync(fd, Y); fs.writeSync(fd, U); fs.writeSync(fd, V);
  if (f % 60 === 0) process.stdout.write(`cuadro ${f}/${total} (${((Date.now() - t0) / 1000).toFixed(0)} s)\n`);
}
fs.closeSync(fd);
console.log("listo:", salida, total, "cuadros; elevación", ELEV, "→ beta", 90 - ELEV);
