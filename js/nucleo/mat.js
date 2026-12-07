/* mat.js — Álgebra lineal mínima para 3D LIDAR EHLOM.
 *
 * Convenciones:
 *  - Vectores 3D como arreglos [x, y, z].
 *  - Matrices 3×3 como arreglos de 9 números, por filas (row-major).
 *  - Mundo: Y hacia arriba (opuesto a la gravedad), plano de la base en y = 0.
 *  - Rotación de la base: Ry(θ) alrededor del eje Y.
 *
 * Módulo puro (sin DOM): se carga en el navegador, en el worker y en Node.
 */
(function (root) {
  "use strict";

  function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
  function scale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function cross(a, b) {
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  }
  function norm(a) { return Math.sqrt(dot(a, a)); }
  function normalize(a) {
    const n = norm(a);
    return n > 0 ? [a[0] / n, a[1] / n, a[2] / n] : [0, 0, 0];
  }

  function m3mul(A, B) {
    const C = new Array(9);
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        C[i * 3 + j] = A[i * 3] * B[j] + A[i * 3 + 1] * B[3 + j] + A[i * 3 + 2] * B[6 + j];
      }
    }
    return C;
  }
  function m3vec(A, v) {
    return [
      A[0] * v[0] + A[1] * v[1] + A[2] * v[2],
      A[3] * v[0] + A[4] * v[1] + A[5] * v[2],
      A[6] * v[0] + A[7] * v[1] + A[8] * v[2]
    ];
  }
  function m3T(A) { return [A[0], A[3], A[6], A[1], A[4], A[7], A[2], A[5], A[8]]; }

  // Rotación alrededor de Y. Aplicada a (x, z): x' = c·x + s·z ; z' = −s·x + c·z.
  function rotY(t) {
    const c = Math.cos(t), s = Math.sin(t);
    return [c, 0, s, 0, 1, 0, -s, 0, c];
  }
  // Derivada dRy/dθ.
  function drotY(t) {
    const c = Math.cos(t), s = Math.sin(t);
    return [-s, 0, c, 0, 0, 0, -c, 0, -s];
  }

  function det3(A) {
    return A[0] * (A[4] * A[8] - A[5] * A[7]) -
           A[1] * (A[3] * A[8] - A[5] * A[6]) +
           A[2] * (A[3] * A[7] - A[4] * A[6]);
  }

  // Resuelve A·x = b (A 3×3 por filas). Devuelve null si A es casi singular.
  function solve3(A, b, epsRel) {
    const d = det3(A);
    let escala = 0;
    for (let i = 0; i < 9; i++) escala = Math.max(escala, Math.abs(A[i]));
    if (!(escala > 0)) return null;
    if (Math.abs(d) <= (epsRel || 1e-12) * escala * escala * escala) return null;
    const inv = 1 / d;
    return [
      inv * (b[0] * (A[4] * A[8] - A[5] * A[7]) - A[1] * (b[1] * A[8] - A[5] * b[2]) + A[2] * (b[1] * A[7] - A[4] * b[2])),
      inv * (A[0] * (b[1] * A[8] - A[5] * b[2]) - b[0] * (A[3] * A[8] - A[5] * A[6]) + A[2] * (A[3] * b[2] - b[1] * A[6])),
      inv * (A[0] * (A[4] * b[2] - b[1] * A[7]) - A[1] * (A[3] * b[2] - b[1] * A[6]) + b[0] * (A[3] * A[7] - A[4] * A[6]))
    ];
  }

  // Autovalores/autovectores de una matriz simétrica 3×3 (Jacobi). Columnas de V = autovectores.
  function eigSym3(Ain) {
    const a = Ain.slice();
    const V = [1, 0, 0, 0, 1, 0, 0, 0, 1];
    for (let barrido = 0; barrido < 50; barrido++) {
      const off = Math.abs(a[1]) + Math.abs(a[2]) + Math.abs(a[5]);
      if (off < 1e-15) break;
      for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
        const apq = a[p * 3 + q];
        if (Math.abs(apq) < 1e-18) continue;
        const app = a[p * 3 + p], aqq = a[q * 3 + q];
        const tau = (aqq - app) / (2 * apq);
        const t = Math.sign(tau || 1) / (Math.abs(tau) + Math.sqrt(1 + tau * tau));
        const c = 1 / Math.sqrt(1 + t * t), s = t * c;
        for (let k = 0; k < 3; k++) {
          const akp = a[k * 3 + p], akq = a[k * 3 + q];
          a[k * 3 + p] = c * akp - s * akq;
          a[k * 3 + q] = s * akp + c * akq;
        }
        for (let k = 0; k < 3; k++) {
          const apk = a[p * 3 + k], aqk = a[q * 3 + k];
          a[p * 3 + k] = c * apk - s * aqk;
          a[q * 3 + k] = s * apk + c * aqk;
        }
        for (let k = 0; k < 3; k++) {
          const vkp = V[k * 3 + p], vkq = V[k * 3 + q];
          V[k * 3 + p] = c * vkp - s * vkq;
          V[k * 3 + q] = s * vkp + c * vkq;
        }
      }
    }
    return { valores: [a[0], a[4], a[8]], vectores: V };
  }

  /* Procrustes 2D ponderado en el plano (x, z), con la misma convención que rotY:
   * busca θ, t que minimizan Σ w·|Ry(θ)·a + t − b|².
   * a, b: Float64Array [x0, z0, x1, z1, …]; idx: índices a usar (o null = todos).
   */
  function procrustes2(a, b, w, idx, n) {
    const usar = idx || null;
    const m = usar ? usar.length : n;
    let sw = 0, ax = 0, az = 0, bx = 0, bz = 0;
    for (let k = 0; k < m; k++) {
      const i = usar ? usar[k] : k;
      const wi = w ? w[i] : 1;
      sw += wi; ax += wi * a[2 * i]; az += wi * a[2 * i + 1]; bx += wi * b[2 * i]; bz += wi * b[2 * i + 1];
    }
    if (!(sw > 0)) return null;
    ax /= sw; az /= sw; bx /= sw; bz /= sw;
    let sc = 0, ss = 0;
    for (let k = 0; k < m; k++) {
      const i = usar ? usar[k] : k;
      const wi = w ? w[i] : 1;
      const px = a[2 * i] - ax, pz = a[2 * i + 1] - az;
      const qx = b[2 * i] - bx, qz = b[2 * i + 1] - bz;
      sc += wi * (qx * px + qz * pz);
      ss += wi * (qx * pz - qz * px);
    }
    const theta = Math.atan2(ss, sc);
    const c = Math.cos(theta), s = Math.sin(theta);
    return { theta, tx: bx - (c * ax + s * az), tz: bz - (-s * ax + c * az) };
  }

  // Ángulo envuelto a (−π, π].
  function envolver(a) {
    a = a % (2 * Math.PI);
    if (a > Math.PI) a -= 2 * Math.PI;
    if (a <= -Math.PI) a += 2 * Math.PI;
    return a;
  }

  // Mediana de los primeros n valores (copia).
  function mediana(arr, n) {
    const m = n === undefined ? arr.length : n;
    if (m === 0) return NaN;
    const c = Array.prototype.slice.call(arr, 0, m).sort((x, y) => x - y);
    return m % 2 ? c[(m - 1) >> 1] : 0.5 * (c[m / 2 - 1] + c[m / 2]);
  }

  // Generador pseudoaleatorio determinista (mulberry32), para RANSAC reproducible.
  function azar(semilla) {
    let s = semilla >>> 0;
    return function () {
      s = (s + 0x6D2B79F5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const api = {
    sub, add, scale, dot, cross, norm, normalize,
    m3mul, m3vec, m3T, rotY, drotY, det3, solve3, eigSym3,
    procrustes2, envolver, mediana, azar
  };

  if (typeof module === "object" && module.exports) module.exports = api;
  else root.Mat3D = api;
})(typeof self !== "undefined" ? self : this);
