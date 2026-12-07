// Pruebas de pose.js: RANSAC + GN en el plano, θ con puntos de objeto, triangulación.
const M = require("../js/nucleo/mat.js"), C = require("../js/nucleo/camara.js"), P = require("../js/nucleo/pose.js");
let fallas = 0;
function ok(c, msg) { if (!c) { fallas++; console.log("FALLA:", msg); } else console.log("ok:", msg); }
const az = M.azar(7);
const cam = C.crearCamara({ W: 480, H: 360, arriba: C.arribaPorDefecto(28, 2) });
const verdad = { theta: 0.83, tx: 0.012, tz: -0.008 };
// Puntos de plano (base de radio 0.3) + 25 % atípicos
const m = 60, Xb = new Float64Array(2 * m), u = new Float64Array(m), v = new Float64Array(m);
for (let i = 0; i < m; i++) {
  const r = 0.05 + 0.25 * Math.sqrt(az()), a = az() * 2 * Math.PI;
  Xb[2 * i] = r * Math.cos(a); Xb[2 * i + 1] = r * Math.sin(a);
  const p = C.proyectarMundo(cam, C.aMundo(verdad, [Xb[2 * i], 0, Xb[2 * i + 1]]));
  u[i] = p[0] + (az() - 0.5) * 0.4; v[i] = p[1] + (az() - 0.5) * 0.4;
  if (i % 4 === 0) { u[i] += 30 * (az() - 0.5); v[i] += 30 * (az() - 0.5); }
}
const r = P.estimarPose(cam, { Xb, u, v, m }, null, { theta: 0.7, tx: 0, tz: 0 });
ok(r.modo === "plano" && Math.abs(r.pose.theta - verdad.theta) < 0.002, "θ por plano: " + r.pose.theta.toFixed(5) + " inliers " + r.nInPlano);
ok(Math.abs(r.pose.tx - verdad.tx) < 0.002 && Math.abs(r.pose.tz - verdad.tz) < 0.002, "t por plano: " + r.pose.tx.toFixed(4) + ", " + r.pose.tz.toFixed(4));
// Solo objeto: θ con eje fijo
const k = 40, X = new Float64Array(3 * k), uo = new Float64Array(k), vo = new Float64Array(k), w = new Float64Array(k).fill(1);
const v2 = { theta: 0.4, tx: 0, tz: 0 };
for (let i = 0; i < k; i++) {
  const a = az() * Math.PI - Math.PI / 2; // frente a la cámara
  X[3 * i] = 0.1 * Math.cos(a); X[3 * i + 1] = 0.05 + 0.3 * az(); X[3 * i + 2] = 0.1 * Math.sin(a);
  const p = C.proyectarMundo(cam, C.aMundo(v2, [X[3 * i], X[3 * i + 1], X[3 * i + 2]]));
  uo[i] = p[0] + (az() - 0.5) * 0.3; vo[i] = p[1] + (az() - 0.5) * 0.3;
}
const r2 = P.estimarPose(cam, null, { X, u: uo, v: vo, w, k }, { theta: 0.3, tx: 0, tz: 0 });
ok(r2.modo === "objeto" && Math.abs(r2.pose.theta - 0.4) < 0.003, "θ por objeto: " + r2.pose.theta.toFixed(5));
// Triangulación: punto visto con rotaciones 0..40°
const pista = P.crearPista(1, P.OBJETO, 0, 0, 0);
const Xv = [0.06, 0.2, -0.04];
pista.prior = P.previaCilindro(cam, { theta: 0, tx: 0, tz: 0 }, ...C.proyectarMundo(cam, Xv).slice(0, 2), 0.12); pista.wPrior = 0.02;
for (let d = 0; d <= 40; d += 2) {
  const pose = { theta: d * Math.PI / 180, tx: 0, tz: 0 };
  const p = C.proyectarMundo(cam, C.aMundo(pose, Xv));
  P.agregarRayo(pista, C.centroEnObjeto(cam, pose), C.rayoEnObjeto(cam, pose, p[0] + (az() - 0.5) * 0.3, p[1] + (az() - 0.5) * 0.3));
}
P.resolverPista(pista);
ok(M.norm(M.sub(pista.X, Xv)) < 0.004, "triangulación err " + M.norm(M.sub(pista.X, Xv)).toFixed(5) + " ang " + pista.angulo.toFixed(1) + " cal " + pista.calidad.toFixed(2));
const s = P.suavizar(Float64Array.from({ length: 50 }, (_, i) => i * 0.01 + (i === 20 ? 0.5 : 0)), 50, 3);
ok(Math.abs(s[20] - 0.2) < 0.01, "suavizado robusto quita atípico: " + s[20].toFixed(4));
process.exit(fallas ? 1 : 0);
