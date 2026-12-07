/* pose.js — Pose de la base giratoria por cuadro, triangulación de puntos y cierre de vuelta.
 *
 * Modelo: la cámara está quieta. La base (con el objeto encima) se mueve en su plano y = 0:
 *     X_mundo = Ry(θ) · X_base + (tx, 0, tz)
 * Dos tipos de pistas (puntos seguidos con LK):
 *   - PLANO: textura de la base. Su posición en la base se conoce exactamente (rayo ∩ plano).
 *            Dan la pose completa (θ, tx, tz) por Procrustes 2D robusto (RANSAC).
 *   - OBJETO: textura del objeto. Su posición 3D se triangula acumulando rayos en coordenadas de
 *            la base (método del punto medio, ecuaciones normales 3×3 incrementales) con una
 *            hipótesis previa débil. Si la base no tiene textura, dan θ (eje fijo).
 * Al final: refinamiento por bloques (re-triangular ↔ re-estimar poses ↔ suavizar) y cierre de
 * vuelta: el cuadro que se ve igual al inicial corresponde a exactamente 360°.
 */
(function (root) {
  "use strict";
  const enNode = typeof module === "object" && module.exports;
  const M = enNode ? require("./mat.js") : root.Mat3D;
  const Cm = enNode ? require("./camara.js") : root.Camara;

  const PLANO = 0, OBJETO = 1;

  function crearPista(id, tipo, t, u, v) {
    return {
      id, tipo, obs: [t, u, v], X: null, Xw0: null,
      A: new Float64Array(6), b: new Float64Array(3), prior: null, wPrior: 0,
      dir0: null, cosMin: 1, nRayos: 0, calidad: 0,
      viva: true, movil: 0, u0: u, v0: v, t0: t, fallas: 0, tBorn: t
    };
  }

  // ---------- Gauss–Newton robusto (Huber) en el espacio imagen ----------
  /* puntos: {X: Float64Array(3m) en coords de base, u, v: Float64Array(m), w: Float64Array(m)}
   * libres: 1 (solo θ) o 3 (θ, tx, tz). Devuelve {pose, rms, residuos}.
   */
  function refinarGN(cam, pose0, puntos, m, libres, op) {
    op = op || {};
    const iter = op.iter || 8, delta = op.delta || 1.5;
    const R = cam.R, C = cam.C, fx = cam.fx, fy = cam.fy, cx = cam.cx, cy = cam.cy;
    let th = pose0.theta, tx = pose0.tx, tz = pose0.tz;
    const prior = op.prior || 0; // peso de anclaje de la traslación a pose0 (px² por unidad²)
    const res = new Float64Array(m);
    let rms = 0;
    for (let it = 0; it < iter; it++) {
      const c = Math.cos(th), s = Math.sin(th);
      const H = [0, 0, 0, 0, 0, 0, 0, 0, 0], g = [0, 0, 0];
      let se = 0, sw = 0;
      for (let i = 0; i < m; i++) {
        const x = puntos.X[3 * i], y = puntos.X[3 * i + 1], z = puntos.X[3 * i + 2];
        const wx = c * x + s * z + tx - C[0], wy = y - C[1], wz = -s * x + c * z + tz - C[2];
        const X0 = R[0] * wx + R[1] * wy + R[2] * wz, X1 = R[3] * wx + R[4] * wy + R[5] * wz, X2 = R[6] * wx + R[7] * wy + R[8] * wz;
        if (X2 <= 1e-6) { res[i] = 1e9; continue; }
        const iz = 1 / X2;
        const ru = fx * X0 * iz + cx - puntos.u[i], rv = fy * X1 * iz + cy - puntos.v[i];
        const e = Math.sqrt(ru * ru + rv * rv);
        res[i] = e;
        const wh = (e <= delta ? 1 : delta / e) * (puntos.w ? puntos.w[i] : 1);
        se += wh * e * e; sw += wh;
        // Derivadas de X_mundo respecto de θ, tx, tz.
        const dwx = -s * x + c * z, dwz = -c * x - s * z;
        const J = [[0, 0], [0, 0], [0, 0]];
        const dirs = [[dwx, 0, dwz], [1, 0, 0], [0, 0, 1]];
        for (let k = 0; k < libres; k++) {
          const d = dirs[k];
          const d0 = R[0] * d[0] + R[1] * d[1] + R[2] * d[2], d1 = R[3] * d[0] + R[4] * d[1] + R[5] * d[2], d2 = R[6] * d[0] + R[7] * d[1] + R[8] * d[2];
          J[k][0] = fx * (d0 * X2 - X0 * d2) * iz * iz;
          J[k][1] = fy * (d1 * X2 - X1 * d2) * iz * iz;
        }
        for (let a = 0; a < libres; a++) {
          g[a] += wh * (J[a][0] * ru + J[a][1] * rv);
          for (let b = 0; b <= a; b++) H[a * 3 + b] += wh * (J[a][0] * J[b][0] + J[a][1] * J[b][1]);
        }
      }
      rms = sw > 0 ? Math.sqrt(se / sw) : 0;
      if (libres === 1) {
        if (H[0] < 1e-12) break;
        const d = -g[0] / H[0];
        th += d;
        if (Math.abs(d) < 1e-7) break;
      } else {
        if (prior > 0) {
          H[4] += prior; H[8] += prior;
          g[1] += prior * (tx - pose0.tx); g[2] += prior * (tz - pose0.tz);
        }
        H[1] = H[3]; H[2] = H[6]; H[5] = H[7];
        const lm = 1e-6 * (H[0] + H[4] + H[8] + 1e-9);
        H[0] += lm; H[4] += lm; H[8] += lm;
        const d = M.solve3(H, [-g[0], -g[1], -g[2]]);
        if (!d) break;
        th += d[0]; tx += d[1]; tz += d[2];
        if (Math.abs(d[0]) < 1e-7 && Math.abs(d[1]) < 1e-7 && Math.abs(d[2]) < 1e-7) break;
      }
    }
    return { pose: { theta: th, tx, tz }, rms, residuos: res };
  }

  // Error de reproyección (px) de un punto de base con una pose.
  function errorReproy(cam, pose, X, u, v) {
    const p = Cm.proyectarMundo(cam, Cm.aMundo(pose, X));
    if (p[2] <= 0) return 1e9;
    return Math.hypot(p[0] - u, p[1] - v);
  }

  /* Estima la pose de un cuadro.
   *  plano: {Xb: Float64Array(2m) (x, z de base), u, v, m}
   *  objeto: {X: Float64Array(3k), u, v, w, k}
   *  pred: pose predicha.
   */
  function estimarPose(cam, plano, objeto, pred, op) {
    const r = estimarPoseCruda(cam, plano, objeto, pred, op);
    // Desenvuelve θ respecto de la predicción (Procrustes devuelve ángulos en (−π, π]).
    r.pose.theta = pred.theta + M.envolver(r.pose.theta - pred.theta);
    return r;
  }

  function estimarPoseCruda(cam, plano, objeto, pred, op) {
    op = op || {};
    const umbral = op.umbral || 2.5;
    const azar = op.azar || M.azar(12345);
    const mP = plano ? plano.m : 0, mO = objeto ? objeto.k : 0;
    if (mP >= 3) {
      const bw = new Float64Array(2 * mP), okw = new Uint8Array(mP);
      for (let i = 0; i < mP; i++) {
        const P = Cm.planoDesdePixel(cam, plano.u[i], plano.v[i]);
        if (P) { bw[2 * i] = P[0]; bw[2 * i + 1] = P[2]; okw[i] = 1; }
      }
      const contar = (pose, marca) => {
        let k = 0;
        for (let i = 0; i < mP; i++) {
          if (!okw[i]) { if (marca) marca[i] = 0; continue; }
          const e = errorReproy(cam, pose, [plano.Xb[2 * i], 0, plano.Xb[2 * i + 1]], plano.u[i], plano.v[i]);
          const dentro = e < umbral;
          if (marca) marca[i] = dentro ? 1 : 0;
          if (dentro) k++;
        }
        return k;
      };
      let mejor = pred, nMejor = contar(pred);
      const intentos = Math.min(80, mP * (mP - 1) / 2);
      for (let it = 0; it < intentos; it++) {
        const i = (azar() * mP) | 0;
        let j = (azar() * mP) | 0;
        if (j === i) j = (j + 1) % mP;
        if (!okw[i] || !okw[j]) continue;
        const dx = plano.Xb[2 * i] - plano.Xb[2 * j], dz = plano.Xb[2 * i + 1] - plano.Xb[2 * j + 1];
        if (dx * dx + dz * dz < 1e-6) continue;
        const c = M.procrustes2(plano.Xb, bw, null, [i, j], 2);
        if (!c) continue;
        const k = contar(c);
        if (k > nMejor) { nMejor = k; mejor = c; if (k > 0.9 * mP) break; }
      }
      const marca = new Uint8Array(mP);
      contar(mejor, marca);
      const idx = [];
      for (let i = 0; i < mP; i++) if (marca[i]) idx.push(i);
      if (idx.length >= 3) {
        const p2 = M.procrustes2(plano.Xb, bw, null, idx, idx.length) || mejor;
        // Gauss–Newton en imagen con inliers del plano + puntos de objeto confiables.
        const tot = idx.length + mO;
        const pts = { X: new Float64Array(3 * tot), u: new Float64Array(tot), v: new Float64Array(tot), w: new Float64Array(tot) };
        let q = 0;
        for (const i of idx) {
          pts.X[3 * q] = plano.Xb[2 * i]; pts.X[3 * q + 1] = 0; pts.X[3 * q + 2] = plano.Xb[2 * i + 1];
          pts.u[q] = plano.u[i]; pts.v[q] = plano.v[i]; pts.w[q] = 1; q++;
        }
        for (let i = 0; i < mO; i++, q++) {
          pts.X[3 * q] = objeto.X[3 * i]; pts.X[3 * q + 1] = objeto.X[3 * i + 1]; pts.X[3 * q + 2] = objeto.X[3 * i + 2];
          pts.u[q] = objeto.u[i]; pts.v[q] = objeto.v[i]; pts.w[q] = objeto.w[i];
        }
        const r = refinarGN(cam, p2, pts, tot, 3, { iter: 6 });
        // Marca final de inliers del plano con la pose refinada.
        const inPlano = new Uint8Array(mP);
        let nIn = 0;
        for (let i = 0; i < mP; i++) {
          if (!okw[i]) continue;
          const e = errorReproy(cam, r.pose, [plano.Xb[2 * i], 0, plano.Xb[2 * i + 1]], plano.u[i], plano.v[i]);
          if (e < umbral) { inPlano[i] = 1; nIn++; }
        }
        return { pose: r.pose, inPlano, nInPlano: nIn, rms: r.rms, modo: "plano" };
      }
    }
    if (mO >= 4) {
      const r = refinarGN(cam, pred, objeto, mO, 1, { iter: 8 });
      return { pose: r.pose, inPlano: null, nInPlano: 0, rms: r.rms, modo: "objeto", residuos: r.residuos };
    }
    return { pose: { theta: pred.theta, tx: pred.tx, tz: pred.tz }, inPlano: null, nInPlano: 0, rms: 0, modo: "prediccion" };
  }

  // ---------- Triangulación incremental ----------
  function agregarRayo(p, Co, d) {
    const A = p.A, b = p.b;
    const xx = 1 - d[0] * d[0], xy = -d[0] * d[1], xz = -d[0] * d[2];
    const yy = 1 - d[1] * d[1], yz = -d[1] * d[2], zz = 1 - d[2] * d[2];
    A[0] += xx; A[1] += xy; A[2] += xz; A[3] += yy; A[4] += yz; A[5] += zz;
    b[0] += xx * Co[0] + xy * Co[1] + xz * Co[2];
    b[1] += xy * Co[0] + yy * Co[1] + yz * Co[2];
    b[2] += xz * Co[0] + yz * Co[1] + zz * Co[2];
    if (!p.dir0) p.dir0 = d.slice();
    else { const c = M.dot(d, p.dir0); if (c < p.cosMin) p.cosMin = c; }
    p.nRayos++;
  }

  function resolverPista(p) {
    const A = p.A, w = p.wPrior;
    const Am = [A[0] + w, A[1], A[2], A[1], A[3] + w, A[4], A[2], A[4], A[5] + w];
    const pr = p.prior || [0, 0, 0];
    const X = M.solve3(Am, [p.b[0] + w * pr[0], p.b[1] + w * pr[1], p.b[2] + w * pr[2]]);
    if (X) p.X = X;
    const ang = Math.acos(Math.max(-1, Math.min(1, p.cosMin))) * 180 / Math.PI;
    p.calidad = Math.max(0, Math.min(1, (ang - 2) / 10));
    p.angulo = ang;
    return p.X;
  }

  function reiniciarTriangulacion(p) {
    p.A.fill(0); p.b.fill(0); p.dir0 = null; p.cosMin = 1; p.nRayos = 0;
  }

  /* Hipótesis previa de un punto del objeto: intersección del rayo con un cilindro vertical
   * alrededor del eje de la base (radio = media anchura de la silueta en esa fila).
   * Coordenadas de BASE. Devuelve [x, y, z].
   */
  function previaCilindro(cam, pose, u, v, radio) {
    const Co = Cm.centroEnObjeto(cam, pose), d = Cm.rayoEnObjeto(cam, pose, u, v);
    // |(Co + s d)_xz|² = r²
    const a = d[0] * d[0] + d[2] * d[2], b = 2 * (Co[0] * d[0] + Co[2] * d[2]);
    const c = Co[0] * Co[0] + Co[2] * Co[2] - radio * radio;
    let s;
    const disc = b * b - 4 * a * c;
    if (a < 1e-12) s = 1;
    else if (disc >= 0) s = (-b - Math.sqrt(disc)) / (2 * a);
    else s = -b / (2 * a);
    if (!(s > 0)) s = -b / (2 * a) > 0 ? -b / (2 * a) : 1;
    return [Co[0] + s * d[0], Co[1] + s * d[1], Co[2] + s * d[2]];
  }

  // Distancia (en el plano xz de la base) del rayo del píxel al eje vertical de la base.
  function distanciaRayoEje(cam, pose, u, v) {
    const Co = Cm.centroEnObjeto(cam, pose), d = Cm.rayoEnObjeto(cam, pose, u, v);
    const a = d[0] * d[0] + d[2] * d[2];
    if (a < 1e-12) return Math.hypot(Co[0], Co[2]);
    const s = -(Co[0] * d[0] + Co[2] * d[2]) / a;
    return Math.hypot(Co[0] + s * d[0], Co[2] + s * d[2]);
  }

  // ---------- Cierre de vuelta ----------
  /* Busca el cuadro que se ve igual al del inicio (360°).
   *  cuadros: [{theta, mini (Uint8 máscara wm×hm), gris (Uint8 wm×hm)}]; i0: índice del inicio.
   * Devuelve {indice (fraccionario), theta, puntaje, contraste} o null.
   */
  function detectarCierre(cuadros, i0, wm, hm, op) {
    op = op || {};
    const minF = op.min || 0.72, maxF = op.max || 1.3;
    const t0 = cuadros[i0].theta;
    const cand = [];
    for (let i = i0 + 1; i < cuadros.length; i++) {
      const d = Math.abs(cuadros[i].theta - t0);
      if (d >= minF * 2 * Math.PI && d <= maxF * 2 * Math.PI) cand.push(i);
    }
    if (cand.length < 5) return null;
    const refs = [];
    for (let k = 0; k < 3 && i0 + k < cuadros.length; k++) refs.push(i0 + k);
    const punt = new Float64Array(cand.length);
    for (let q = 0; q < cand.length; q++) {
      let s = 0, c = 0;
      for (let k = 0; k < refs.length; k++) {
        const j = cand[q] + k;
        if (j >= cuadros.length) break;
        s += similitud(cuadros[refs[k]], cuadros[j], wm, hm); c++;
      }
      punt[q] = c ? s / c : 0;
    }
    let qm = 0;
    for (let q = 1; q < cand.length; q++) if (punt[q] > punt[qm]) qm = q;
    const orden = Array.from(punt).sort((a, b) => a - b);
    const med = orden[orden.length >> 1];
    // Interpolación parabólica del máximo.
    let frac = 0;
    if (qm > 0 && qm < cand.length - 1 && cand[qm - 1] === cand[qm] - 1 && cand[qm + 1] === cand[qm] + 1) {
      const a = punt[qm - 1], b = punt[qm], c = punt[qm + 1];
      const den = a - 2 * b + c;
      if (den < 0) frac = Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / den));
    }
    const i = cand[qm];
    const j = Math.max(i0, Math.min(cuadros.length - 1, i + (frac < 0 ? -1 : 1)));
    const th = cuadros[i].theta + Math.abs(frac) * (cuadros[j].theta - cuadros[i].theta);
    return { indice: i + frac, theta: th, puntaje: punt[qm], contraste: punt[qm] - med };
  }

  // Similitud entre dos cuadros reducidos: IoU de siluetas + NCC del gris, con corrimiento ±2 px.
  function similitud(a, b, w, h) {
    let mejor = -1;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        let inter = 0, uni = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0, c = 0;
        for (let y = 2; y < h - 2; y++) {
          for (let x = 2; x < w - 2; x++) {
            const i = y * w + x, j = (y + dy) * w + (x + dx);
            const ma = a.mini[i], mb = b.mini[j];
            if (ma || mb) {
              uni++;
              if (ma && mb) inter++;
              const ga = a.gris[i], gb = b.gris[j];
              sa += ga; sb += gb; saa += ga * ga; sbb += gb * gb; sab += ga * gb; c++;
            }
          }
        }
        if (!uni) continue;
        const iou = inter / uni;
        let ncc = 0;
        if (c > 10) {
          const va = saa - sa * sa / c, vb = sbb - sb * sb / c;
          if (va > 1e-6 && vb > 1e-6) ncc = (sab - sa * sb / c) / Math.sqrt(va * vb);
        }
        const s = 0.5 * iou + 0.5 * Math.max(0, ncc);
        if (s > mejor) mejor = s;
      }
    }
    return mejor;
  }

  // ---------- Suavizado temporal robusto ----------
  function suavizar(vals, n, ventana) {
    const r = ventana || 3;
    const med = new Float64Array(n), out = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - r), b = Math.min(n - 1, i + r);
      const arr = [];
      for (let j = a; j <= b; j++) arr.push(vals[j]);
      arr.sort((x, y) => x - y);
      med[i] = arr[arr.length >> 1];
    }
    // Desvío típico (MAD) de los residuos.
    const resid = [];
    for (let i = 0; i < n; i++) resid.push(Math.abs(vals[i] - med[i]));
    resid.sort((x, y) => x - y);
    const mad = Math.max(1e-6, 1.4826 * (resid[resid.length >> 1] || 0));
    const lim = new Float64Array(n);
    for (let i = 0; i < n; i++) lim[i] = Math.abs(vals[i] - med[i]) > 4 * mad ? med[i] : vals[i];
    // Savitzky–Golay cuadrático de 7 puntos (o promedio en los bordes).
    const sg = [-2, 3, 6, 7, 6, 3, -2];
    for (let i = 0; i < n; i++) {
      if (i < 3 || i > n - 4) { out[i] = lim[i]; continue; }
      let s = 0;
      for (let k = -3; k <= 3; k++) s += sg[k + 3] * lim[i + k];
      out[i] = s / 21;
    }
    return out;
  }

  const api = {
    PLANO, OBJETO, crearPista, refinarGN, errorReproy, estimarPose, agregarRayo, resolverPista,
    reiniciarTriangulacion, previaCilindro, distanciaRayoEje, detectarCierre, similitud, suavizar
  };
  if (enNode) module.exports = api;
  else root.Pose = api;
})(typeof self !== "undefined" ? self : this);
