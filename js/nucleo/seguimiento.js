/* seguimiento.js — Detección de esquinas (Shi–Tomasi) y flujo óptico Lucas–Kanade piramidal.
 *
 * La pirámide viene de Imagen.piramide: niveles [{w, h, img, gx, gy}], nivel 0 = resolución completa.
 * Puntos como Float32Array [x0, y0, x1, y1, …] en coordenadas de píxel del nivel 0.
 */
(function (root) {
  "use strict";

  /* Detecta esquinas nuevas en el nivel 0.
   *  mascara: Uint8Array (1 = se permite detectar) o null.
   *  existentes: Float32Array de puntos ya seguidos (para respetar la distancia mínima), nExist.
   *  op: {max, distMin, calidad, minLambda, borde}
   * Devuelve Float32Array [x, y, …] con las nuevas esquinas, ordenadas de mejor a peor.
   */
  function detectarEsquinas(nivel, mascara, existentes, nExist, op) {
    const w = nivel.w, h = nivel.h, gx = nivel.gx, gy = nivel.gy;
    const max = op.max || 100, dmin = op.distMin || 8, calidad = op.calidad || 0.02;
    const minL = op.minLambda || 2, borde = Math.max(op.borde || 8, 3), r = 2;
    if (max <= 0) return new Float32Array(0);
    // Imágenes integrales del tensor de estructura.
    const W1 = w + 1;
    const Ixx = new Float64Array(W1 * (h + 1)), Ixy = new Float64Array(W1 * (h + 1)), Iyy = new Float64Array(W1 * (h + 1));
    for (let y = 0; y < h; y++) {
      let sxx = 0, sxy = 0, syy = 0;
      for (let x = 0; x < w; x++) {
        const i = y * w + x, a = gx[i], b = gy[i];
        sxx += a * a; sxy += a * b; syy += b * b;
        const o = (y + 1) * W1 + x + 1;
        Ixx[o] = Ixx[o - W1] + sxx; Ixy[o] = Ixy[o - W1] + sxy; Iyy[o] = Iyy[o - W1] + syy;
      }
    }
    const area = (2 * r + 1) * (2 * r + 1);
    const celda = dmin;
    const cw = Math.ceil(w / celda), ch = Math.ceil(h / celda);
    const mejorL = new Float32Array(cw * ch), mejorI = new Int32Array(cw * ch).fill(-1);
    let lmax = 0;
    for (let y = borde; y < h - borde; y++) {
      for (let x = borde; x < w - borde; x++) {
        const i = y * w + x;
        if (mascara && !mascara[i]) continue;
        const a = (y - r) * W1 + (x - r), b = (y - r) * W1 + (x + r + 1);
        const c = (y + r + 1) * W1 + (x - r), d = (y + r + 1) * W1 + (x + r + 1);
        const sxx = (Ixx[d] - Ixx[b] - Ixx[c] + Ixx[a]) / area;
        const sxy = (Ixy[d] - Ixy[b] - Ixy[c] + Ixy[a]) / area;
        const syy = (Iyy[d] - Iyy[b] - Iyy[c] + Iyy[a]) / area;
        const t = 0.5 * (sxx + syy), q = Math.sqrt(0.25 * (sxx - syy) * (sxx - syy) + sxy * sxy);
        const lmin = t - q;
        if (lmin < minL) continue;
        if (lmin > lmax) lmax = lmin;
        const k = ((y / celda) | 0) * cw + ((x / celda) | 0);
        if (lmin > mejorL[k]) { mejorL[k] = lmin; mejorI[k] = i; }
      }
    }
    const cand = [];
    const umbral = Math.max(minL, calidad * lmax);
    for (let k = 0; k < cw * ch; k++) if (mejorI[k] >= 0 && mejorL[k] >= umbral) cand.push(k);
    cand.sort((p, q) => mejorL[q] - mejorL[p]);
    // Grilla de ocupación para la distancia mínima.
    const ocup = new Int32Array(cw * ch).fill(-1);
    const px = [], py = [];
    const libre = (x, y) => {
      const cx = (x / celda) | 0, cy = (y / celda) | 0;
      for (let yy = Math.max(0, cy - 1); yy <= Math.min(ch - 1, cy + 1); yy++) {
        for (let xx = Math.max(0, cx - 1); xx <= Math.min(cw - 1, cx + 1); xx++) {
          if (ocup[yy * cw + xx] >= 0) {
            const j = ocup[yy * cw + xx];
            const dx = px[j] - x, dy = py[j] - y;
            if (dx * dx + dy * dy < dmin * dmin) return false;
          }
        }
      }
      return true;
    };
    const marcar = (x, y) => {
      const k = ((y / celda) | 0) * cw + ((x / celda) | 0);
      px.push(x); py.push(y); ocup[k] = px.length - 1;
    };
    for (let j = 0; j < nExist; j++) {
      const x = existentes[2 * j], y = existentes[2 * j + 1];
      if (x >= 0 && y >= 0 && x < w && y < h) marcar(x, y);
    }
    const base = px.length;
    for (const k of cand) {
      if (px.length - base >= max) break;
      const i = mejorI[k], y = (i / w) | 0, x = i - y * w;
      if (libre(x, y)) marcar(x, y);
    }
    const out = new Float32Array(2 * (px.length - base));
    for (let j = base; j < px.length; j++) { out[2 * (j - base)] = px[j]; out[2 * (j - base) + 1] = py[j]; }
    return out;
  }

  /* Lucas–Kanade piramidal (Bouguet).
   *  A, B: pirámides del cuadro anterior y del actual.
   *  ptsA: puntos en A; ptsB: salida (si op.usarInicial, trae una estimación inicial).
   *  estado: Uint8Array (1 = seguido); err: Float32Array (residuo medio absoluto) opcional.
   */
  function seguirLK(A, B, ptsA, n, ptsB, estado, err, op) {
    op = op || {};
    const r = op.radio || 3, iterMax = op.iter || 15, eps = op.eps || 0.02;
    const nNiv = Math.min(op.niveles || A.length, A.length, B.length);
    const lado = 2 * r + 1, m = lado * lado;
    const T = new Float32Array(m), TX = new Float32Array(m), TY = new Float32Array(m);
    for (let i = 0; i < n; i++) {
      const x0 = ptsA[2 * i], y0 = ptsA[2 * i + 1];
      let gxg = 0, gyg = 0;
      if (op.usarInicial) {
        const esc = 1 / (1 << (nNiv - 1));
        gxg = (ptsB[2 * i] - x0) * esc; gyg = (ptsB[2 * i + 1] - y0) * esc;
      }
      let ok = 1, resid = 0;
      for (let L = nNiv - 1; L >= 0; L--) {
        const la = A[L], lb = B[L];
        const w = la.w, h = la.h, esc = 1 / (1 << L);
        const px = x0 * esc, py = y0 * esc;
        if (px - r < 0 || py - r < 0 || px + r >= w - 1 || py + r >= h - 1) {
          if (L === 0) { ok = 0; break; }
          gxg *= 2; gyg *= 2; continue;
        }
        // Plantilla (intensidad y gradientes) con pesos bilineales constantes en la ventana.
        const ix = Math.floor(px), iy = Math.floor(py), ax = px - ix, ay = py - iy;
        const w00 = (1 - ax) * (1 - ay), w10 = ax * (1 - ay), w01 = (1 - ax) * ay, w11 = ax * ay;
        let gxx = 0, gxy = 0, gyy = 0, k = 0;
        for (let dy = -r; dy <= r; dy++) {
          let p = (iy + dy) * w + ix - r;
          for (let dx = -r; dx <= r; dx++, p++, k++) {
            const v = la.img[p] * w00 + la.img[p + 1] * w10 + la.img[p + w] * w01 + la.img[p + w + 1] * w11;
            const vx = la.gx[p] * w00 + la.gx[p + 1] * w10 + la.gx[p + w] * w01 + la.gx[p + w + 1] * w11;
            const vy = la.gy[p] * w00 + la.gy[p + 1] * w10 + la.gy[p + w] * w01 + la.gy[p + w + 1] * w11;
            T[k] = v; TX[k] = vx; TY[k] = vy;
            gxx += vx * vx; gxy += vx * vy; gyy += vy * vy;
          }
        }
        const det = gxx * gyy - gxy * gxy;
        const minEig = (gxx + gyy - Math.sqrt((gxx - gyy) * (gxx - gyy) + 4 * gxy * gxy)) / (2 * m);
        if (minEig < 1e-3 || det < 1e-9) { ok = 0; break; }
        let vxs = 0, vys = 0;
        const wb = lb.w, hb = lb.h;
        for (let it = 0; it < iterMax; it++) {
          const qx = px + gxg + vxs, qy = py + gyg + vys;
          if (qx - r < 0 || qy - r < 0 || qx + r >= wb - 1 || qy + r >= hb - 1) { ok = 0; break; }
          const jx = Math.floor(qx), jy = Math.floor(qy), bx = qx - jx, by = qy - jy;
          const b00 = (1 - bx) * (1 - by), b10 = bx * (1 - by), b01 = (1 - bx) * by, b11 = bx * by;
          let sx = 0, sy = 0, sr = 0;
          k = 0;
          for (let dy = -r; dy <= r; dy++) {
            let p = (jy + dy) * wb + jx - r;
            for (let dx = -r; dx <= r; dx++, p++, k++) {
              const jv = lb.img[p] * b00 + lb.img[p + 1] * b10 + lb.img[p + wb] * b01 + lb.img[p + wb + 1] * b11;
              const d = T[k] - jv;
              sx += d * TX[k]; sy += d * TY[k]; sr += d < 0 ? -d : d;
            }
          }
          const ex = (gyy * sx - gxy * sy) / det, ey = (gxx * sy - gxy * sx) / det;
          vxs += ex; vys += ey;
          resid = sr / m;
          if (ex * ex + ey * ey < eps * eps) break;
        }
        if (!ok) break;
        if (L > 0) { gxg = 2 * (gxg + vxs); gyg = 2 * (gyg + vys); }
        else { ptsB[2 * i] = px + gxg + vxs; ptsB[2 * i + 1] = py + gyg + vys; }
      }
      estado[i] = ok;
      if (err) err[i] = resid;
    }
  }

  /* Seguimiento con verificación ida y vuelta: descarta puntos cuyo regreso se aleja > umbral px. */
  function seguirIdaVuelta(A, B, ptsA, n, ptsB, estado, op) {
    const err = new Float32Array(n);
    seguirLK(A, B, ptsA, n, ptsB, estado, err, op);
    const atras = new Float32Array(2 * n), est2 = new Uint8Array(n);
    seguirLK(B, A, ptsB, n, atras, est2, null, Object.assign({}, op, { usarInicial: false }));
    const umbral = (op && op.umbralIdaVuelta) || 0.6;
    const errMax = (op && op.errorMax) || 30;
    let buenos = 0;
    for (let i = 0; i < n; i++) {
      if (!estado[i] || !est2[i]) { estado[i] = 0; continue; }
      const dx = atras[2 * i] - ptsA[2 * i], dy = atras[2 * i + 1] - ptsA[2 * i + 1];
      if (dx * dx + dy * dy > umbral * umbral || err[i] > errMax) estado[i] = 0;
      else buenos++;
    }
    return buenos;
  }

  const api = { detectarEsquinas, seguirLK, seguirIdaVuelta };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.Seguimiento = api;
})(typeof self !== "undefined" ? self : this);
