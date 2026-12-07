// Prueba del tallado + mallado con siluetas analíticas de una caja (verdad conocida).
const C = require("../js/nucleo/camara.js"), I = require("../js/nucleo/imagen.js");
const T = require("../js/nucleo/tallado.js"), Ma = require("../js/nucleo/malla.js");
let fallas = 0;
function ok(c, msg) { if (!c) { fallas++; console.log("FALLA:", msg); } else console.log("ok:", msg); }
const W = 480, H = 360;
const elev = +(process.argv[2] || 12);
const cam = C.crearCamara({ W, H, arriba: C.arribaPorDefecto(elev, 0) });
cam.C; // altura 1
const ESC = +(process.argv[5] || 1);
const bmin = [-0.08 * ESC, 0, -0.05 * ESC], bmax = [0.08 * ESC, 0.2 * ESC, 0.05 * ESC];
function rayCaja(o, d) {
  let t0 = 0, t1 = 1e9;
  for (let k = 0; k < 3; k++) {
    if (Math.abs(d[k]) < 1e-12) { if (o[k] < bmin[k] || o[k] > bmax[k]) return false; continue; }
    let a = (bmin[k] - o[k]) / d[k], b = (bmax[k] - o[k]) / d[k];
    if (a > b) [a, b] = [b, a];
    t0 = Math.max(t0, a); t1 = Math.min(t1, b);
    if (t0 > t1) return false;
  }
  return true;
}
const t = Date.now();
const N = +(process.argv[4] || 120), vistas = [];
for (let k = 0; k < N; k++) {
  const pose = { theta: (k * 2 * Math.PI) / N + 0.1, tx: 0, tz: 0 };
  const Co = C.centroEnObjeto(cam, pose);
  const m = new Uint8Array(W * H);
  for (let v = 0; v < H; v++) for (let u = 0; u < W; u++) m[v * W + u] = rayCaja(Co, C.rayoEnObjeto(cam, pose, u, v)) ? 1 : 0;
  vistas.push(T.vistaDesdeMascara(m, W, H, C.matrizProyeccion(cam, pose), cam.fx, 64));
}
console.log("siluetas", Date.now() - t, "ms");
const t2 = Date.now();
const res = T.tallarDosPasadas(vistas, { min: [-0.4 * ESC, 0, -0.4 * ESC], max: [0.4 * ESC, 0.6 * ESC, 0.4 * ESC] }, { resolucion: 128, K: +(process.argv[3] || 0) });
console.log("tallado", Date.now() - t2, "ms dims", res.dims, "h", res.h.toFixed(5), "evals", res.evaluaciones);
const t3 = Date.now();
let malla = Ma.tetraedrosMarchantes(res);
console.log("MT", Date.now() - t3, "ms tri", malla.tri.length / 3);
let v = Ma.verificar(malla);
ok(v.estanca && v.componentes === 1 && v.genero === 0, "MT estanca, 1 componente, género 0: " + JSON.stringify({ b: v.borde, nv: v.noVariedad, mo: v.malOrientadas, g: v.genero, c: v.componentes }));
const volV = 0.16 * 0.2 * 0.1 * ESC ** 3;
console.log("volumen", v.volumen.toFixed(6), "verdad", volV.toFixed(6), "rel", (v.volumen / volV).toFixed(4));
// error de vértices: distancia a la caja
function sdfCaja(p) { const q = [0, 1, 2].map((k) => Math.max(bmin[k] - p[k], p[k] - bmax[k])); const out = Math.hypot(...q.map((x) => Math.max(x, 0))); return out + Math.min(Math.max(...q), 0); }
function errores(m) { let s = 0, mx = 0, n = m.pos.length / 3; const lados = []; for (let i = 0; i < n; i++) { const p = [m.pos[3 * i], m.pos[3 * i + 1], m.pos[3 * i + 2]]; const e = Math.abs(sdfCaja(p)); if (p[1] < 0.19 * ESC) { s += e; mx = Math.max(mx, e); lados.push(e);} } lados.sort((a,b)=>a-b); return { med: s / lados.length, max: mx, p95: lados[Math.floor(0.95*lados.length)] }; }
let e = errores(malla);
console.log("error vértices (debajo del techo) medio", e.med.toFixed(5), "p95", e.p95.toFixed(5), "max", e.max.toFixed(5), "h", res.h.toFixed(5));
ok(e.med < 0.004 * ESC * 1 + 0.25 * res.h * 0, "error medio < 0,4 % de la escala");
const t4 = Date.now();
const lisa = Ma.suavizarTaubin(malla, 2);
const dec = Ma.decimar(lisa, 8000);
console.log("Taubin+QEM", Date.now() - t4, "ms → tri", dec.tri.length / 3);
v = Ma.verificar(dec);
ok(v.estanca && v.genero === 0, "QEM conserva estanqueidad: " + JSON.stringify({ b: v.borde, nv: v.noVariedad, mo: v.malOrientadas, g: v.genero, t: v.triangulos }));
e = errores(dec);
console.log("error tras QEM medio", e.med.toFixed(5), "p95", e.p95.toFixed(5));
// Esquinas: distancia del vértice más cercano a cada esquina vertical (y=0.1 a mitad de altura, aristas verticales)
for (const [x, z] of [[-0.08, -0.05], [0.08, -0.05], [-0.08, 0.05], [0.08, 0.05]].map(([a, b]) => [a * ESC, b * ESC])) {
  let best = 1e9; for (let i = 0; i < dec.pos.length; i += 3) { const d = Math.hypot(dec.pos[i] - x, dec.pos[i + 2] - z); if (Math.abs(dec.pos[i + 1] - 0.1 * ESC) < 0.03 * ESC) best = Math.min(best, d); }
  console.log("arista vertical", x, z, "→ vértice más cercano", best.toFixed(5));
}
for (const [x, z] of [[-0.08, -0.05], [0.08, 0.05]].map(([a, b]) => [a * ESC, b * ESC])) {
  let best = 1e9; for (let i = 0; i < dec.pos.length; i += 3) best = Math.min(best, Math.hypot(dec.pos[i] - x, dec.pos[i+1], dec.pos[i + 2] - z));
  console.log("esquina inferior", x, z, "→", best.toFixed(5));
}
const bb = Ma.caja(dec); console.log("caja", bb.min.map(x=>x.toFixed(4)), bb.max.map(x=>x.toFixed(4)));

// Análisis por altura
for (const [y0, y1] of [[0, 0.02], [0.02, 0.1], [0.1, 0.18], [0.18, 0.22]].map(([a, b]) => [a * ESC, b * ESC])) {
  let mx = 0, mz = 0, s = 0, c = 0;
  for (let i = 0; i < malla.pos.length; i += 3) { const y = malla.pos[i + 1]; if (y < y0 || y >= y1) continue; mx = Math.max(mx, Math.abs(malla.pos[i])); mz = Math.max(mz, Math.abs(malla.pos[i + 2])); s += Math.abs(sdfCaja([malla.pos[i], y, malla.pos[i + 2]])); c++; }
  console.log("y∈[" + y0 + "," + y1 + ") |x|max", mx.toFixed(4), "|z|max", mz.toFixed(4), "err medio", (s / c).toFixed(5), "n", c);
}
process.exit(fallas ? 1 : 0);
