/* Prueba de integración: escaneo sintético completo con verdad de terreno.
 * Uso: node pruebas/prueba-integracion.js [cuadros=360] [baseTextura=1] [vueltas=1.15] [mano=0]
 */
"use strict";
const fs = require("fs"), path = require("path");
const Es = require("../js/nucleo/escaner.js"), Cm = require("../js/nucleo/camara.js"), Ma = require("../js/nucleo/malla.js");
const E = require("./escena.js");

const N = +(process.argv[2] || 360);
const textura = (process.argv[3] || "1") === "1";
const vueltas = +(process.argv[4] || 1.15);
const conMano = (process.argv[5] || "0") === "1";
const W = 480, H = 360, ELEV = +(process.env.ELEV || 24), BASE = [239.5, (+(process.env.BASEV || 0.8)) * H];
let fallas = 0;
const ok = (c, m) => { if (!c) { fallas++; console.log("FALLA:", m); } else console.log("ok:", m); };

const escena0 = E.crearEscena({ W, H, elev: ELEV, base: BASE, baseTextura: textura });
// YUV=1: simula el camino de video del navegador (YCbCr 4:2:0 interpretado como rango limitado BT.601).
const escena = process.env.YUV ? Object.assign({}, escena0, { renderizar: (o) => idaVueltaYUV(escena0.renderizar(o)) }) : escena0;
function idaVueltaYUV(rgba) {
  const out = new Uint8ClampedArray(rgba.length), Yp = new Float32Array(W * H), Cb = new Float32Array(W * H / 4), Cr = new Float32Array(W * H / 4);
  for (let i = 0; i < W * H; i++) Yp[i] = Math.round(0.299 * rgba[4 * i] + 0.587 * rgba[4 * i + 1] + 0.114 * rgba[4 * i + 2]);
  for (let y = 0; y < H / 2; y++) for (let x = 0; x < W / 2; x++) {
    let cb = 0, cr = 0;
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { const i = (2 * y + dy) * W + 2 * x + dx, r = rgba[4 * i], g = rgba[4 * i + 1], b = rgba[4 * i + 2]; cb += 128 - 0.168736 * r - 0.331264 * g + 0.5 * b; cr += 128 + 0.5 * r - 0.418688 * g - 0.081312 * b; }
    Cb[y * W / 2 + x] = Math.round(cb / 4); Cr[y * W / 2 + x] = Math.round(cr / 4);
  }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, c = (y >> 1) * W / 2 + (x >> 1), yy = 1.164 * (Yp[i] - 16), u = Cb[c] - 128, v = Cr[c] - 128;
    out[4 * i] = yy + 1.596 * v; out[4 * i + 1] = yy - 0.392 * u - 0.813 * v; out[4 * i + 2] = yy + 2.017 * u; out[4 * i + 3] = 255;
  }
  return out;
}
const ori = escena.orientacion();
const sens = { up: Cm.arribaDesdeOrientacion(ori.beta, ori.gamma, 0), giro: 0.3 };
const esc = Es.crearEscaner({ W, H, opciones: { resolucion: +(process.env.RES || 128) } });

const t0 = Date.now();
let tProc = 0;
for (let i = 0; i < 20; i++) Es.procesar(esc, escena.renderizar({ objeto: false }), i / 30, sens);
const infoCam = Es.finalizarFondo(esc, BASE);
console.log("cámara:", JSON.stringify({ elev: infoCam.elevacion.toFixed(2), rol: infoCam.rol.toFixed(2), dist: infoCam.distanciaBase.toFixed(3) }));
// Objeto apoyado, base quieta.
for (let i = 0; i < 8; i++) Es.procesar(esc, escena.renderizar({ objeto: true, exposicion: 0.97 }), (20 + i) / 30, sens);
Es.iniciarEscaneo(esc);
const verdad = [];
for (let i = 0; i < N; i++) {
  const s = i / (N - 1);
  const theta = 2 * Math.PI * vueltas * s + 0.12 * Math.sin(2 * Math.PI * 3 * s);
  const pose = { theta, tx: 0, tz: 0 };
  const mano = conMano && (i % 90) < 30 ? { x: 0.5 * Math.cos(1.2), y: 0.06, z: -0.5 * Math.sin(1.2) + 0.1, r: 0.07 } : null;
  const img = escena.renderizar({ pose, objeto: true, exposicion: 0.97 + 0.02 * Math.sin(s * 9), mano });
  const ta = Date.now();
  const r = Es.procesar(esc, img, (28 + i) / 30, sens);
  tProc += Date.now() - ta;
  verdad.push(theta);
  if (i % 60 === 0) console.log("cuadro", i, "θ est", r.thetaGrados.toFixed(2), "verdad", (theta * 180 / Math.PI).toFixed(2), "modo", r.modo, "plano", r.nPlano, "obj", r.nObjeto, "área", r.area, "rms", (r.rms || 0).toFixed(2));
}
console.log("procesamiento por cuadro (ms):", (tProc / N).toFixed(1));
Es.terminarEscaneo(esc);
// Error de pose en línea (antes del refinamiento).
const errLinea = esc.registros.map((r, i) => Math.abs(r.pose.theta - verdad[i]) * 180 / Math.PI);
const tr = Date.now();
const out = Es.reconstruir(esc, {}, (etapa, f) => { if (f === 0) process.stdout.write("  · " + etapa + "\n"); });
console.log("reconstrucción (ms):", Date.now() - tr);
const errRef = esc.registros.map((r, i) => Math.abs(r.pose.theta - verdad[i]) * 180 / Math.PI);
const med = (a) => a.slice().sort((x, y) => x - y)[a.length >> 1], max = (a) => Math.max(...a);
console.log("error θ en línea: mediana", med(errLinea).toFixed(3), "° máx", max(errLinea).toFixed(3), "°");
console.log("error θ refinado: mediana", med(errRef).toFixed(3), "° máx", max(errRef).toFixed(3), "°");
console.log("info:", JSON.stringify(out.info, (k, v) => (typeof v === "number" ? +v.toFixed(4) : v)));
// Geometría vs. verdad.
const m = out.malla, P = m.pos;
const errs = [];
for (let i = 0; i < P.length; i += 3) errs.push(Math.abs(E.sdfObjeto([P[i], P[i + 1], P[i + 2]])));
errs.sort((a, b) => a - b);
const medio = errs.reduce((a, b) => a + b, 0) / errs.length;
console.log("error de superficie: medio", medio.toFixed(5), "p50", errs[errs.length >> 1].toFixed(5), "p95", errs[Math.floor(0.95 * errs.length)].toFixed(5), "(unidades = altura de cámara)");
// Error por región: caras laterales vs. superiores (techo del casco visual).
const reg = { lateral: [], superior: [] };
for (let i = 0; i < P.length; i += 3) {
  const p = [P[i], P[i + 1], P[i + 2]], d = Math.abs(E.sdfObjeto(p));
  const arriba = (p[1] > 0.345 && Math.hypot(p[0] - 0.08, p[2]) > 0.085) || p[1] > 0.545;
  (arriba ? reg.superior : reg.lateral).push(d);
}
for (const k in reg) { const a = reg[k].sort((x, y) => x - y); console.log("  región", k, "n", a.length, "medio", (a.reduce((x, y) => x + y, 0) / a.length).toFixed(5), "p95", a[Math.floor(0.95 * a.length)].toFixed(5)); }
const vol = out.info.malla.volumen;
console.log("volumen", vol.toFixed(5), "verdad", E.VOLUMEN.toFixed(5), "relación", (vol / E.VOLUMEN).toFixed(3));
ok(out.info.malla.estanca, "malla estanca");
const limAng = textura ? 0.1 : 4;
ok(med(errRef) < limAng, "error angular mediano < " + limAng + "°");
ok(medio < 0.008, "error medio de superficie < 0,8 % de la altura de cámara");
ok(Math.abs(vol / E.VOLUMEN - 1) < 0.15, "volumen dentro de ±15 %");
// Diagnóstico opcional de la nube de puntos
if (process.env.DIAG) require("./diag-nube.js")(esc, E);
// Exportación
Es.exportar(esc, { nombre: "Prueba integración", escala: { tipo: "alturaObjeto", mm: 110 } }).then((x) => {
  const dir = process.env.SALIDA || "/tmp";
  fs.writeFileSync(path.join(dir, x.nombreStl), Buffer.from(x.stl));
  fs.writeFileSync(path.join(dir, x.nombre3mf), Buffer.from(x.tmf));
  console.log("exportado:", x.nombreStl, x.nombre3mf, "tam mm", x.tamMm.map((v) => v.toFixed(1)).join("×"), "estanca", x.estanca, "tri", x.triangulos);
  console.log("total (s):", ((Date.now() - t0) / 1000).toFixed(1));
  process.exit(fallas ? 1 : 0);
});
