// Pruebas unitarias de imagen.js y seguimiento.js
const I = require("../js/nucleo/imagen.js");
const S = require("../js/nucleo/seguimiento.js");
let fallas = 0;
function ok(c, msg) { if (!c) { fallas++; console.log("FALLA:", msg); } else console.log("ok:", msg); }

// Textura procedural suave
function textura(w, h, dx, dy) {
  const g = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const X = x - dx, Y = y - dy;
    g[y * w + x] = 128 + 50 * Math.sin(X * 0.21) * Math.cos(Y * 0.17) + 40 * Math.sin(X * 0.05 + Y * 0.09) + 30 * Math.cos(X * 0.33 - Y * 0.27);
  }
  return g;
}
const w = 320, h = 240;
const A = I.piramide(textura(w, h, 0, 0), w, h, 3);
const B = I.piramide(textura(w, h, 2.3, -1.7), w, h, 3);
const pts = S.detectarEsquinas(A[0], null, new Float32Array(0), 0, { max: 120, distMin: 10 });
ok(pts.length / 2 > 50, "detecta esquinas: " + pts.length / 2);
const n = pts.length / 2, out = new Float32Array(2 * n), est = new Uint8Array(n);
const buenos = S.seguirIdaVuelta(A, B, pts, n, out, est, { radio: 3 });
let ex = 0, ey = 0, c = 0;
for (let i = 0; i < n; i++) if (est[i]) { ex += Math.abs(out[2 * i] - pts[2 * i] - 2.3); ey += Math.abs(out[2 * i + 1] - pts[2 * i + 1] + 1.7); c++; }
ok(buenos > n * 0.8, "LK sigue la mayoría: " + buenos + "/" + n);
ok(ex / c < 0.08 && ey / c < 0.08, "LK error medio px: " + (ex / c).toFixed(4) + ", " + (ey / c).toFixed(4));
// Gran desplazamiento (12 px) con pirámide
const B2 = I.piramide(textura(w, h, 12.4, 7.1), w, h, 4);
const A4 = I.piramide(textura(w, h, 0, 0), w, h, 4);
const b2 = S.seguirIdaVuelta(A4, B2, pts, n, out, est, { radio: 3 });
ex = 0; c = 0;
for (let i = 0; i < n; i++) if (est[i]) { ex += Math.hypot(out[2 * i] - pts[2 * i] - 12.4, out[2 * i + 1] - pts[2 * i + 1] - 7.1); c++; }
ok(b2 > n * 0.6 && ex / c < 0.1, "LK 12 px: " + b2 + "/" + n + " err " + (ex / c).toFixed(3));

// SDF de un disco
const m = new Uint8Array(w * h);
for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) m[y * w + x] = Math.hypot(x - 160, y - 120) <= 50 ? 1 : 0;
const sd = I.sdfInt16(m, w, h);
const v = (x, y) => sd[y * w + x] / I.SDF_ESCALA;
ok(Math.abs(v(160, 120) - 50) < 1.2, "sdf centro ≈ 50: " + v(160, 120));
ok(Math.abs(v(260, 120) + 50) < 1.2, "sdf afuera ≈ −50: " + v(260, 120));
ok(Math.abs(v(210, 120) - 0.5) < 0.01 && Math.abs(v(211, 120) + 0.5) < 0.01, "sdf borde ±0,5: " + v(210, 120) + " " + v(211, 120));
// Morfología, etiquetas, huecos
const m2 = m.slice(); m2[120 * w + 160] = 0; m2[121 * w + 160] = 0; // hueco
I.rellenarHuecos(m2, w, h, 10);
ok(m2[120 * w + 160] === 1, "rellena huecos chicos");
const e = I.erosionar(m, w, h, 3), d = I.dilatar(m, w, h, 3);
let se = 0, sdd = 0, sm = 0; for (let i = 0; i < w * h; i++) { se += e[i]; sdd += d[i]; sm += m[i]; }
ok(se < sm && sdd > sm, "erosión/dilatación: " + se + " < " + sm + " < " + sdd);
const et = I.etiquetar(m, w, h, 1);
ok(et.n === 1 && Math.abs(et.area[1] - sm) === 0, "etiquetas: 1 componente");
const bits = I.empaquetar(m, w * h), back = I.desempaquetar(bits, w * h);
ok(back.every((x, i) => x === m[i]), "empaquetado de bits");
process.exit(fallas ? 1 : 0);
