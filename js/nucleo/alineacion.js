/* alineacion.js — Alineación directa (fotométrica) de la base giratoria.
 *
 * El seguimiento LK encadenado cuadro a cuadro acumula deriva (cada cuadro hereda el error del
 * anterior). Para la base con textura hay algo mejor: la imagen del fondo aprendido es una
 * REFERENCIA FIJA de la base en la pose identidad. Para una pose (θ, tx, tz), cada píxel x del plano
 * del cuadro actual corresponde al punto de base
 *        X_b = Ry(θ)ᵀ · (X_mundo(x) − t)
 * que en la referencia se ve en π₀(X_b). Se minimiza, con Gauss–Newton robusto (Huber),
 *        Σ ρ( I(x)/g − E(π₀(X_b(pose))) )
 * sobre miles de píxeles con textura, fuera del objeto y de las sombras. El resultado no deriva
 * porque siempre se compara contra la misma referencia.
 */
(function (root) {
  "use strict";
  const enNode = typeof module === "object" && module.exports;
  const Im = enNode ? require("./imagen.js") : root.Imagen;

  /* Prepara la referencia a partir del modelo de fondo y los mapas del plano.
   *  e: {W, H, modelo (E), planoX, planoZ, planoOk, P0}
   */
  function prepararReferencia(e, paso) {
    const { W, H, n } = e;
    const E = e.modelo.E;
    const ref = new Float32Array(n);
    for (let i = 0; i < n; i++) ref[i] = 0.299 * E[3 * i] + 0.587 * E[3 * i + 1] + 0.114 * E[3 * i + 2];
    const g = Im.gradientes(ref, W, H);
    const s = paso || 2;
    const idx = [];
    for (let v = 1; v < H - 1; v += s) {
      for (let u = 1 + ((v / s) & 1); u < W - 1; u += s) {
        const i = v * W + u;
        if (e.planoOk[i]) idx.push(i);
      }
    }
    return { ref, gx: g.gx, gy: g.gy, idx: Int32Array.from(idx) };
  }

  /* Refina la pose.
   *  gris: Float32Array del cuadro actual; etiqueta: Uint8Array (1, 2 fondo; 3 objeto; 4 sombra)
   *  excluir: Uint8Array (1 = no usar, p. ej. cerca de la silueta) o null
   *  radioBase: radio (en coordenadas de base) dentro del cual el plano gira con la base
   *  ganancia: ganancia de brillo de la cámara (gris)
   */
  function refinar(e, R, gris, pose0, op) {
    const { W, H } = e;
    const P0 = e.P0;
    const etiqueta = op.etiqueta, excluir = op.excluir;
    const rb2 = op.radioBase * op.radioBase;
    const ig = 1 / (op.ganancia || 1);
    const delta = op.delta || 8;
    const iterMax = op.iter || 8;
    let th = pose0.theta, tx = pose0.tx, tz = pose0.tz;
    let usados = 0, rms = 0, minEig = 0;
    for (let it = 0; it < iterMax; it++) {
      const c = Math.cos(th), s = Math.sin(th);
      let h00 = 0, h01 = 0, h02 = 0, h11 = 0, h12 = 0, h22 = 0, b0 = 0, b1 = 0, b2 = 0;
      let se = 0, sw = 0;
      usados = 0;
      for (let q = 0; q < R.idx.length; q++) {
        const i = R.idx[q];
        if (etiqueta) { const l = etiqueta[i]; if (l !== 1 && l !== 2) continue; }
        if (excluir && excluir[i]) continue;
        const dx = e.planoX[i] - tx, dz = e.planoZ[i] - tz;
        const xb = c * dx - s * dz, zb = s * dx + c * dz;
        if (xb * xb + zb * zb > rb2) continue;
        // Proyección en la referencia (pose identidad; y = 0).
        const w = P0[8] * xb + P0[10] * zb + P0[11];
        if (w <= 1e-9) continue;
        const nu = P0[0] * xb + P0[2] * zb + P0[3], nv = P0[4] * xb + P0[6] * zb + P0[7];
        const u0 = nu / w, v0 = nv / w;
        if (u0 < 1 || v0 < 1 || u0 > W - 2 || v0 > H - 2) continue;
        const x0 = u0 | 0, y0 = v0 | 0, ax = u0 - x0, ay = v0 - y0, k = y0 * W + x0;
        const w00 = (1 - ax) * (1 - ay), w10 = ax * (1 - ay), w01 = (1 - ax) * ay, w11 = ax * ay;
        const Ev = R.ref[k] * w00 + R.ref[k + 1] * w10 + R.ref[k + W] * w01 + R.ref[k + W + 1] * w11;
        const Gx = R.gx[k] * w00 + R.gx[k + 1] * w10 + R.gx[k + W] * w01 + R.gx[k + W + 1] * w11;
        const Gy = R.gy[k] * w00 + R.gy[k + 1] * w10 + R.gy[k + W] * w01 + R.gy[k + W + 1] * w11;
        if (Gx * Gx + Gy * Gy < 4) continue; // sin textura: no informa
        // ∂(u0, v0)/∂(xb, zb)
        const iw = 1 / w, iw2 = iw * iw;
        const du_dx = (P0[0] * w - nu * P0[8]) * iw2, du_dz = (P0[2] * w - nu * P0[10]) * iw2;
        const dv_dx = (P0[4] * w - nv * P0[8]) * iw2, dv_dz = (P0[6] * w - nv * P0[10]) * iw2;
        // ∂(xb, zb)/∂(θ, tx, tz)
        const jx0 = -zb, jz0 = xb, jx1 = -c, jz1 = -s, jx2 = s, jz2 = -c;
        const gxb = Gx * du_dx + Gy * dv_dx, gzb = Gx * du_dz + Gy * dv_dz;
        // r = I/g − E(π₀) → J = −∇E·∂π₀/∂pose
        const J0 = -(gxb * jx0 + gzb * jz0), J1 = -(gxb * jx1 + gzb * jz1), J2 = -(gxb * jx2 + gzb * jz2);
        const r = gris[i] * ig - Ev;
        const ar = r < 0 ? -r : r;
        const wh = ar <= delta ? 1 : delta / ar;
        h00 += wh * J0 * J0; h01 += wh * J0 * J1; h02 += wh * J0 * J2;
        h11 += wh * J1 * J1; h12 += wh * J1 * J2; h22 += wh * J2 * J2;
        b0 += wh * J0 * r; b1 += wh * J1 * r; b2 += wh * J2 * r;
        se += wh * r * r; sw += wh; usados++;
      }
      if (usados < 200) return null;
      rms = Math.sqrt(se / sw);
      const Hm = [h00, h01, h02, h01, h11, h12, h02, h12, h22];
      minEig = minAutovalor(Hm) / usados;
      const d = resolver(Hm, [-b0, -b1, -b2]);
      if (!d) return null;
      th += d[0]; tx += d[1]; tz += d[2];
      if (Math.abs(d[0]) < 2e-6 && Math.abs(d[1]) < 2e-6 && Math.abs(d[2]) < 2e-6) break;
      if (Math.abs(th - pose0.theta) > 0.2) return null; // divergió
    }
    return { pose: { theta: th, tx, tz }, usados, rms, condicion: minEig };
  }

  function resolver(A, b) {
    const d = A[0] * (A[4] * A[8] - A[5] * A[7]) - A[1] * (A[3] * A[8] - A[5] * A[6]) + A[2] * (A[3] * A[7] - A[4] * A[6]);
    if (!(Math.abs(d) > 1e-300)) return null;
    const inv = 1 / d;
    return [
      inv * (b[0] * (A[4] * A[8] - A[5] * A[7]) - A[1] * (b[1] * A[8] - A[5] * b[2]) + A[2] * (b[1] * A[7] - A[4] * b[2])),
      inv * (A[0] * (b[1] * A[8] - A[5] * b[2]) - b[0] * (A[3] * A[8] - A[5] * A[6]) + A[2] * (A[3] * b[2] - b[1] * A[6])),
      inv * (A[0] * (A[4] * b[2] - b[1] * A[7]) - A[1] * (A[3] * b[2] - b[1] * A[6]) + b[0] * (A[3] * A[7] - A[4] * A[6]))
    ];
  }

  // Menor autovalor de una matriz simétrica 3×3 (fórmula trigonométrica).
  function minAutovalor(A) {
    const p1 = A[1] * A[1] + A[2] * A[2] + A[5] * A[5];
    const q = (A[0] + A[4] + A[8]) / 3;
    if (p1 === 0) return Math.min(A[0], A[4], A[8]);
    const p2 = (A[0] - q) ** 2 + (A[4] - q) ** 2 + (A[8] - q) ** 2 + 2 * p1;
    const p = Math.sqrt(p2 / 6);
    const B = A.map((x, i) => (x - (i % 4 === 0 ? q : 0)) / p);
    const detB = B[0] * (B[4] * B[8] - B[5] * B[7]) - B[1] * (B[3] * B[8] - B[5] * B[6]) + B[2] * (B[3] * B[7] - B[4] * B[6]);
    const r = Math.max(-1, Math.min(1, detB / 2));
    const phi = Math.acos(r) / 3;
    return q + 2 * p * Math.cos(phi + (2 * Math.PI / 3));
  }

  const api = { prepararReferencia, refinar };
  if (enNode) module.exports = api;
  else root.Alineacion = api;
})(typeof self !== "undefined" ? self : this);
