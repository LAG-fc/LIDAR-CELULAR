/* escena.js — Trazador de rayos de una escena sintética de base giratoria (para pruebas).
 * Mismas convenciones que js/nucleo/camara.js (mundo Y arriba, base en y = 0, altura de cámara = 1).
 * Objeto compuesto (coordenadas de base): caja + cilindro excéntrico arriba (aristas vivas, curvas
 * y un escalón), texturado. Base: disco texturado (o liso) que gira con la pose. Mesa y pared fijas.
 */
"use strict";
const C = require("../js/nucleo/camara.js");

const OBJ = {
  caja: { min: [-0.2, 0, -0.12], max: [0.2, 0.35, 0.12] },
  cil: { cx: 0.08, cz: 0.0, r: 0.08, y0: 0.35, y1: 0.55 }
};
const VOLUMEN = 0.4 * 0.35 * 0.24 + Math.PI * 0.08 * 0.08 * 0.2;

function sdfObjeto(p) {
  const b = OBJ.caja, q = [0, 1, 2].map((k) => Math.max(b.min[k] - p[k], p[k] - b.max[k]));
  const dc = Math.hypot(...q.map((x) => Math.max(x, 0))) + Math.min(Math.max(...q), 0);
  const c = OBJ.cil;
  const dr = Math.hypot(p[0] - c.cx, p[2] - c.cz) - c.r;
  const dy = Math.max(c.y0 - p[1], p[1] - c.y1);
  const dcil = Math.min(Math.max(dr, dy), 0) + Math.hypot(Math.max(dr, 0), Math.max(dy, 0));
  return Math.min(dc, dcil); // negativo adentro
}

function ruido(x, y) {
  const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return s - Math.floor(s);
}
function valorSuave(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const a = ruido(xi, yi), b = ruido(xi + 1, yi), c = ruido(xi, yi + 1), d = ruido(xi + 1, yi + 1);
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  return (a * (1 - ux) + b * ux) * (1 - uy) + (c * (1 - ux) + d * ux) * uy;
}

// Intersección rayo–objeto en coordenadas de base. Devuelve {t, n, p} o null.
function rayoObjeto(o, d) {
  let mejor = null;
  // Caja (slabs)
  {
    const b = OBJ.caja;
    let t0 = 1e-6, t1 = 1e9, eje = -1, sgn = 0;
    let ok = true;
    for (let k = 0; k < 3; k++) {
      if (Math.abs(d[k]) < 1e-12) { if (o[k] < b.min[k] || o[k] > b.max[k]) { ok = false; break; } continue; }
      let a = (b.min[k] - o[k]) / d[k], c = (b.max[k] - o[k]) / d[k], s = -1;
      if (a > c) { const t = a; a = c; c = t; s = 1; }
      if (a > t0) { t0 = a; eje = k; sgn = s; }
      if (c < t1) t1 = c;
      if (t0 > t1) { ok = false; break; }
    }
    if (ok && eje >= 0) {
      const n = [0, 0, 0]; n[eje] = sgn;
      mejor = { t: t0, n };
    }
  }
  // Cilindro vertical con tapa superior
  {
    const c = OBJ.cil;
    const ox = o[0] - c.cx, oz = o[2] - c.cz;
    const A = d[0] * d[0] + d[2] * d[2], B = 2 * (ox * d[0] + oz * d[2]), Cc = ox * ox + oz * oz - c.r * c.r;
    const disc = B * B - 4 * A * Cc;
    if (A > 1e-12 && disc >= 0) {
      const t = (-B - Math.sqrt(disc)) / (2 * A);
      const y = o[1] + t * d[1];
      if (t > 1e-6 && y >= c.y0 && y <= c.y1 && (!mejor || t < mejor.t)) {
        mejor = { t, n: [(ox + t * d[0]) / c.r, 0, (oz + t * d[2]) / c.r] };
      }
    }
    if (Math.abs(d[1]) > 1e-12) {
      const t = (c.y1 - o[1]) / d[1];
      if (t > 1e-6) {
        const x = ox + t * d[0], z = oz + t * d[2];
        if (x * x + z * z <= c.r * c.r && (!mejor || t < mejor.t)) mejor = { t, n: [0, 1, 0] };
      }
    }
  }
  if (mejor) mejor.p = [o[0] + mejor.t * d[0], o[1] + mejor.t * d[1], o[2] + mejor.t * d[2]];
  return mejor;
}

const LUZ = (() => { const l = [0.45, 1, -0.35]; const n = Math.hypot(...l); return l.map((x) => x / n); })();

function colorObjeto(p) {
  // Patrón de cuadros de colores + manchas: buena textura para el seguimiento.
  const ch = (Math.floor(p[0] * 22) + Math.floor(p[1] * 22) + Math.floor(p[2] * 22)) & 1;
  const m = valorSuave(p[0] * 40 + p[2] * 17, p[1] * 40 - p[2] * 13);
  const base = ch ? [200, 60, 50] : [40, 90, 190];
  return base.map((c, k) => c * (0.6 + 0.7 * m) + (k === 1 ? 40 * m : 0));
}

/* Crea una escena.
 * op: {W, H, elev, rol, fov, baseTextura (true), radioBase (0.55), ruido (1.5), mano: false}
 */
function crearEscena(op) {
  const W = op.W, H = op.H;
  const cam = C.crearCamara({ W, H, fovLargo: op.fov || 66, arriba: C.arribaPorDefecto(op.elev === undefined ? 22 : op.elev, op.rol || 0), base: op.base });
  const dirs = new Float64Array(3 * W * H);
  for (let v = 0; v < H; v++) for (let u = 0; u < W; u++) {
    const d = C.rayoMundo(cam, u, v);
    const i = 3 * (v * W + u);
    dirs[i] = d[0]; dirs[i + 1] = d[1]; dirs[i + 2] = d[2];
  }
  const Rb = op.radioBase || 0.55;
  const texturaBase = op.baseTextura !== false;
  let semilla = op.semilla || 1;
  const gauss = () => {
    // Box–Muller con LCG determinista
    semilla = (semilla * 1664525 + 1013904223) >>> 0; const u1 = (semilla + 1) / 4294967297;
    semilla = (semilla * 1664525 + 1013904223) >>> 0; const u2 = semilla / 4294967296;
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  };

  function sombra(pw, pose, conObjeto) {
    if (!conObjeto) return 1;
    const o = C.aObjeto(pose, pw);
    const c = Math.cos(pose.theta), s = Math.sin(pose.theta);
    const d = [c * LUZ[0] - s * LUZ[2], LUZ[1], s * LUZ[0] + c * LUZ[2]];
    return rayoObjeto([o[0] + 1e-4 * d[0], o[1] + 1e-4 * d[1], o[2] + 1e-4 * d[2]], d) ? 0.55 : 1;
  }

  /* Renderiza un cuadro. estado: {pose, objeto (bool), exposicion (1), mano: {x,y,z,r} | null} */
  function renderizar(estado) {
    const pose = estado.pose || { theta: 0, tx: 0, tz: 0 };
    const conObj = estado.objeto !== false;
    const expo = estado.exposicion || 1;
    const out = new Uint8ClampedArray(4 * W * H);
    const Cw = cam.C;
    const Cb = C.aObjeto(pose, Cw);
    const c = Math.cos(pose.theta), s = Math.sin(pose.theta);
    const amb = 0.45, dif = 0.55;
    for (let i = 0; i < W * H; i++) {
      const d = [dirs[3 * i], dirs[3 * i + 1], dirs[3 * i + 2]];
      let col = null, tMin = Infinity;
      // Mano (esfera color piel) en coordenadas de mundo
      if (estado.mano) {
        const m = estado.mano;
        const ox = Cw[0] - m.x, oy = Cw[1] - m.y, oz = Cw[2] - m.z;
        const b = ox * d[0] + oy * d[1] + oz * d[2], cc = ox * ox + oy * oy + oz * oz - m.r * m.r;
        const disc = b * b - cc;
        if (disc >= 0) { const t = -b - Math.sqrt(disc); if (t > 0) { tMin = t; col = [215, 160, 130]; } }
      }
      // Objeto
      if (conObj) {
        const db = [c * d[0] - s * d[2], d[1], s * d[0] + c * d[2]];
        const h = rayoObjeto(Cb, db);
        if (h && h.t < tMin) {
          tMin = h.t;
          const nw = [c * h.n[0] + s * h.n[2], h.n[1], -s * h.n[0] + c * h.n[2]];
          const lam = Math.max(0, nw[0] * LUZ[0] + nw[1] * LUZ[1] + nw[2] * LUZ[2]);
          const pw = [Cw[0] + h.t * d[0], Cw[1] + h.t * d[1], Cw[2] + h.t * d[2]];
          const lit = lam > 0 ? sombra(pw, pose, true) : 1;
          const k = amb + dif * lam * (lit < 1 ? 0.3 : 1);
          col = colorObjeto(h.p).map((x) => x * k);
        }
      }
      // Plano y = 0 (base o mesa)
      if (d[1] < -1e-9) {
        const t = -Cw[1] / d[1];
        if (t < tMin) {
          const pw = [Cw[0] + t * d[0], 0, Cw[2] + t * d[2]];
          const pb = C.aObjeto(pose, pw);
          let base;
          if (Math.hypot(pb[0], pb[2]) <= Rb) {
            if (texturaBase) {
              const m = valorSuave(pb[0] * 30, pb[2] * 30), m2 = valorSuave(pb[0] * 45 + 7, pb[2] * 45);
              const v = 120 + 110 * m * (0.6 + 0.4 * m2);
              base = [v, v * 0.97, v * 0.9];
            } else base = [235, 235, 228];
          } else {
            const m = valorSuave(pw[0] * 6, pw[2] * 2);
            base = [120 + 50 * m, 85 + 35 * m, 55 + 20 * m];
          }
          if (t < tMin) {
            tMin = t;
            const sh = sombra(pw, pose, conObj);
            const k = (amb + dif * LUZ[1]) * sh;
            col = base.map((x) => x * k);
          }
        }
      }
      // Pared z = 3
      if (!col && d[2] > 1e-9) {
        const t = (3 - Cw[2]) / d[2];
        const x = Cw[0] + t * d[0], y = Cw[1] + t * d[1];
        const m = valorSuave(x * 3, y * 3);
        col = [180 + 40 * m, 190 + 30 * m, 200 + 20 * m];
      }
      if (!col) col = [200, 200, 210];
      const j = 4 * i;
      const sr = op.ruido === undefined ? 1.5 : op.ruido;
      out[j] = col[0] * expo + sr * gauss();
      out[j + 1] = col[1] * expo + sr * gauss();
      out[j + 2] = col[2] * expo + sr * gauss();
      out[j + 3] = 255;
    }
    return out;
  }

  // Valores de DeviceOrientation que corresponden a esta cámara (retrato, pantalla 0°).
  function orientacion() {
    const e = (op.elev === undefined ? 22 : op.elev);
    return { beta: 90 - e, gamma: 0 };
  }

  return { cam, renderizar, orientacion, W, H };
}

module.exports = { crearEscena, sdfObjeto, VOLUMEN, OBJ };
