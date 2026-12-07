// Diagnóstico: calidad de la nube de puntos triangulados frente a la verdad (DIAG=1).
const Po = require("../js/nucleo/pose.js");
module.exports = function (esc, E) {
  const filas = esc.pistas.filter((p) => p.tipo === Po.OBJETO && p.X && p.obs.length >= 45)
    .map((p) => ({ d: E.sdfObjeto(p.X), cal: p.calidad, err: p.errMedio, ang: p.angulo || 0, y: p.X[1] }));
  const q = (a, k) => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[Math.floor(k * (s.length - 1))] : NaN; };
  for (const [nombre, f] of [["todas", () => true], ["filtro", (x) => x.cal >= 0.9 && x.err < 1.0 && x.ang >= 30], ["estricto", (x) => x.err < 0.6 && x.ang >= 45]]) {
    const s = filas.filter(f);
    console.log("nube", nombre, "n", s.length, "|sdf| p50", q(s.map((x) => Math.abs(x.d)), 0.5).toFixed(4), "p90", q(s.map((x) => Math.abs(x.d)), 0.9).toFixed(4), "p99", q(s.map((x) => Math.abs(x.d)), 0.99).toFixed(4), "adentro p05", q(s.map((x) => x.d), 0.05).toFixed(4), "arriba", s.filter((x) => x.y > 0.34).length);
  }
};
