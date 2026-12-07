/* tallado.js — Casco visual robusto sobre campos de distancia con signo.
 *
 * Cada vista k aporta su silueta como campo de distancia con signo sd_k (píxeles, + adentro).
 * Para un punto X (coordenadas de base) la vista "opina":
 *        d_k(X) = sd_k(π_k(X)) · z_k / f      (distancia lateral en unidades de mundo)
 * El casco visual clásico es F(X) = min_k d_k(X). Acá se usa un ESTADÍSTICO DE ORDEN:
 *        F(X) = (K+1)-ésimo menor de {d_k(X)}
 * que ignora hasta K vistas en desacuerdo (máscara mal segmentada, pose con error, mano que tapó),
 * a cambio de un engrosamiento mínimo cuando el muestreo angular es denso. La superficie es F = 0.
 * Como cada d_k es (casi) 1-Lipschitz, F también lo es: la interpolación lineal del mallado da
 * posición sub-vóxel, lo que conserva las esquinas.
 *
 * Evaluación jerárquica (bloques 16³ → 4³ → puntos): por cada bloque y vista se proyecta el
 * centro; con la cota de Lipschitz se decide si el bloque entero queda adentro (IN), afuera (OUT)
 * o es ambiguo para esa vista. Solo las vistas ambiguas se evalúan en el nivel siguiente.
 * Además F se intersecta con el semiespacio y ≥ 0 (el plano de la base corta el fondo del objeto).
 */
(function (root) {
  "use strict";
  const enNode = typeof module === "object" && module.exports;
  const Im = enNode ? require("./imagen.js") : root.Imagen;
  const INV = 1 / Im.SDF_ESCALA;

  /* Distancia con signo (px) de una vista en el punto (u, v) de la imagen completa.
   * La vista guarda el campo solo en una VENTANA alrededor del objeto (x0, y0, w, h) y la caja del
   * objeto (bx0..by1). Afuera de la ventana: −distancia a la caja del objeto (cota conservadora: la
   * silueta está dentro de la caja, así que nunca se talla de más). Si la ventana toca el borde de
   * la imagen (objeto cortado), afuera de la imagen se extiende el valor del borde.
   */
  function sdVista(vw, u, v, bil) {
    const w = vw.w, h = vw.h, sd = vw.sd;
    let uu = u - vw.x0, vv = v - vw.y0;
    let fuera = 0;
    if (uu < 0 || vv < 0 || uu > w - 1 || vv > h - 1) {
      const pegadoIzq = vw.x0 === 0 && u < 0, pegadoDer = vw.x0 + w === vw.W && u > vw.W - 1;
      const pegadoArr = vw.y0 === 0 && v < 0, pegadoAba = vw.y0 + h === vw.H && v > vw.H - 1;
      const dentroImg = u >= 0 && v >= 0 && u <= vw.W - 1 && v <= vw.H - 1;
      if (dentroImg || !(pegadoIzq || pegadoDer || pegadoArr || pegadoAba)) {
        const dx = Math.max(vw.bx0 - 0.5 - u, 0, u - (vw.bx1 + 0.5)), dy = Math.max(vw.by0 - 0.5 - v, 0, v - (vw.by1 + 0.5));
        return -Math.sqrt(dx * dx + dy * dy);
      }
      if (uu < 0) { fuera += -uu; uu = 0; } else if (uu > w - 1) { fuera += uu - (w - 1); uu = w - 1; }
      if (vv < 0) { fuera += -vv; vv = 0; } else if (vv > h - 1) { fuera += vv - (h - 1); vv = h - 1; }
    }
    let s;
    if (bil) {
      const x0 = Math.min(uu | 0, w - 2), y0 = Math.min(vv | 0, h - 2);
      const ax = uu - x0, ay = vv - y0, i = y0 * w + x0;
      s = ((sd[i] * (1 - ax) + sd[i + 1] * ax) * (1 - ay) + (sd[i + w] * (1 - ax) + sd[i + w + 1] * ax) * ay) * INV;
    } else {
      s = sd[Math.round(vv) * w + Math.round(uu)] * INV;
    }
    return s - fuera;
  }

  /* Prepara una vista a partir de su máscara binaria completa (W×H): recorta una ventana alrededor
   * del objeto con margen y calcula ahí la distancia con signo.
   */
  function vistaDesdeMascara(mask, W, H, P, f, margen) {
    let bx0 = W, by0 = H, bx1 = -1, by1 = -1;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (mask[y * W + x]) { if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y; }
    if (bx1 < 0) { bx0 = bx1 = W >> 1; by0 = by1 = H >> 1; }
    const m = margen || 64;
    const x0 = Math.max(0, bx0 - m), y0 = Math.max(0, by0 - m), x1 = Math.min(W - 1, bx1 + m), y1 = Math.min(H - 1, by1 + m);
    const w = Math.max(2, x1 - x0 + 1), h = Math.max(2, y1 - y0 + 1);
    const rec = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rec[y * w + x] = mask[(y0 + y) * W + x0 + x];
    return { P, f, W, H, x0, y0, w, h, bx0, by0, bx1, by1, sd: Im.sdfInt16(rec, w, h) };
  }

  /* vistas: [{P: Float64Array(12), sd (ventana), x0, y0, w, h, bx0..by1, W, H, f}] (ver vistaDesdeMascara)
   * caja: {min: [x,y,z], max: [x,y,z]} en coordenadas de base
   * op: {resolucion (puntos en el lado mayor), K, alProgreso(fr)}
   */
  function tallar(vistas, caja, op) {
    const N = vistas.length;
    const R = op.resolucion || 128;
    const K = Math.max(0, Math.min(N - 1, op.K === undefined ? Math.round(0.03 * N) : op.K));
    const ext = [caja.max[0] - caja.min[0], caja.max[1] - caja.min[1], caja.max[2] - caja.min[2]];
    const h = Math.max(ext[0], ext[1], ext[2]) / (R - 1);
    const o = [caja.min[0], caja.min[1], caja.min[2]];
    if (caja.min[1] <= 0) o[1] = -0.5 * h; // ninguna muestra cae justo en el plano y = 0
    const nx = Math.ceil(ext[0] / h) + 1, ny = Math.ceil((caja.max[1] - o[1]) / h) + 1, nz = Math.ceil(ext[2] / h) + 1;
    const campo = new Float32Array(nx * ny * nz);
    const m = 2 * h; // margen: el campo se satura en ±m
    const sxy = nx * ny;

    // Datos de vista en arreglos planos para el bucle interno.
    const Ps = new Float64Array(12 * N), Fs = new Float64Array(N);
    for (let k = 0; k < N; k++) { Ps.set(vistas[k].P, 12 * k); Fs[k] = vistas[k].f; }

    const sdPx = (k, u, v, bil) => sdVista(vistas[k], u, v, bil);

    // Clasifica un bloque (centro c, radio r) para la vista k: 1 IN, −1 OUT, 0 ambiguo.
    function clasificar(k, cx, cy, cz, r) {
      const p = 12 * k;
      const z = Ps[p + 8] * cx + Ps[p + 9] * cy + Ps[p + 10] * cz + Ps[p + 11];
      if (z - r <= 1e-6) return 0;
      const u = (Ps[p] * cx + Ps[p + 1] * cy + Ps[p + 2] * cz + Ps[p + 3]) / z;
      const v = (Ps[p + 4] * cx + Ps[p + 5] * cy + Ps[p + 6] * cz + Ps[p + 7]) / z;
      const s = sdPx(k, u, v, false);
      const f = Fs[k];
      const rho = r * f / (z - r) + 1.0; // radio proyectado + holgura del muestreo
      if (s - rho >= m * f / (z - r)) return 1;
      if (s + rho <= -m * f / (z + r)) return -1;
      return 0;
    }

    const ambA = new Int32Array(N), ambB = new Int32Array(N);
    const buf = new Float64Array(K + 2);
    const B1 = 16, B2 = 4;
    const nb = [Math.ceil(nx / B1), Math.ceil(ny / B1), Math.ceil(nz / B1)];
    const totalBloques = nb[0] * nb[1] * nb[2];
    let hechos = 0, evaluados = 0;

    function llenar(i0, j0, k0, i1, j1, k1, val) {
      for (let k = k0; k < k1; k++) for (let j = j0; j < j1; j++) {
        const base = k * sxy + j * nx;
        for (let i = i0; i < i1; i++) campo[base + i] = val;
      }
    }

    function hoja(i, j, kk, nOut, amb, nAmb) {
      const x = o[0] + i * h, y = o[1] + j * h, z0 = o[2] + kk * h;
      const kNec = K + 1 - nOut; // posición del estadístico entre las ambiguas
      let lleno = 0;
      let F = m;
      for (let q = 0; q < nAmb; q++) {
        const k = amb[q], p = 12 * k;
        const z = Ps[p + 8] * x + Ps[p + 9] * y + Ps[p + 10] * z0 + Ps[p + 11];
        if (z <= 1e-6) continue;
        const u = (Ps[p] * x + Ps[p + 1] * y + Ps[p + 2] * z0 + Ps[p + 3]) / z;
        const v = (Ps[p + 4] * x + Ps[p + 5] * y + Ps[p + 6] * z0 + Ps[p + 7]) / z;
        const d = sdPx(k, u, v, true) * z / Fs[k];
        evaluados++;
        // Inserción ordenada en el búfer de los kNec menores.
        if (lleno < kNec) {
          let t = lleno++;
          while (t > 0 && buf[t - 1] > d) { buf[t] = buf[t - 1]; t--; }
          buf[t] = d;
        } else if (d < buf[kNec - 1]) {
          let t = kNec - 1;
          while (t > 0 && buf[t - 1] > d) { buf[t] = buf[t - 1]; t--; }
          buf[t] = d;
        }
        if (lleno === kNec && buf[kNec - 1] <= -m) break; // seguro afuera
      }
      if (lleno === kNec) F = buf[kNec - 1];
      if (F > m) F = m; else if (F < -m) F = -m;
      if (y < F) F = y; // corte con el plano de la base
      return F;
    }

    for (let bk = 0; bk < nb[2]; bk++) for (let bj = 0; bj < nb[1]; bj++) for (let bi = 0; bi < nb[0]; bi++) {
      const i0 = bi * B1, j0 = bj * B1, k0 = bk * B1;
      const i1 = Math.min(nx, i0 + B1), j1 = Math.min(ny, j0 + B1), k1 = Math.min(nz, k0 + B1);
      const cx = o[0] + 0.5 * (i0 + i1 - 1) * h, cy = o[1] + 0.5 * (j0 + j1 - 1) * h, cz = o[2] + 0.5 * (k0 + k1 - 1) * h;
      const r = 0.5 * h * Math.sqrt((i1 - i0 - 1) ** 2 + (j1 - j0 - 1) ** 2 + (k1 - k0 - 1) ** 2);
      hechos++;
      if (op.alProgreso && (hechos & 15) === 0) op.alProgreso(hechos / totalBloques);
      // Bloque completamente bajo el plano.
      if (cy + r < 0) { llenar(i0, j0, k0, i1, j1, k1, -m); continue; }
      let nOut = 0, nAmb = 0;
      for (let k = 0; k < N; k++) {
        const c = clasificar(k, cx, cy, cz, r);
        if (c < 0) { if (++nOut > K) break; }
        else if (c === 0) ambA[nAmb++] = k;
      }
      if (nOut > K) { llenar(i0, j0, k0, i1, j1, k1, -m); continue; }
      if (nOut + nAmb <= K && cy - r > m) { llenar(i0, j0, k0, i1, j1, k1, m); continue; }
      // Sub-bloques 4³.
      for (let sk = k0; sk < k1; sk += B2) for (let sj = j0; sj < j1; sj += B2) for (let si = i0; si < i1; si += B2) {
        const si1 = Math.min(i1, si + B2), sj1 = Math.min(j1, sj + B2), sk1 = Math.min(k1, sk + B2);
        const scx = o[0] + 0.5 * (si + si1 - 1) * h, scy = o[1] + 0.5 * (sj + sj1 - 1) * h, scz = o[2] + 0.5 * (sk + sk1 - 1) * h;
        const sr = 0.5 * h * Math.sqrt((si1 - si - 1) ** 2 + (sj1 - sj - 1) ** 2 + (sk1 - sk - 1) ** 2);
        if (scy + sr < 0) { llenar(si, sj, sk, si1, sj1, sk1, -m); continue; }
        let nOut2 = nOut, nAmb2 = 0;
        for (let q = 0; q < nAmb; q++) {
          const k = ambA[q];
          const c = clasificar(k, scx, scy, scz, sr);
          if (c < 0) { if (++nOut2 > K) break; }
          else if (c === 0) ambB[nAmb2++] = k;
        }
        if (nOut2 > K) { llenar(si, sj, sk, si1, sj1, sk1, -m); continue; }
        if (nOut2 + nAmb2 <= K && scy - sr > m) { llenar(si, sj, sk, si1, sj1, sk1, m); continue; }
        for (let k = sk; k < sk1; k++) for (let j = sj; j < sj1; j++) for (let i = si; i < si1; i++) {
          campo[k * sxy + j * nx + i] = hoja(i, j, k, nOut2, ambB, nAmb2);
        }
      }
    }
    // Borde de la grilla siempre afuera: garantiza una superficie cerrada.
    for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      if (i === 0 || j === 0 || k === 0 || i === nx - 1 || j === ny - 1 || k === nz - 1) {
        const q = k * sxy + j * nx + i;
        if (campo[q] > -m * 0.5) campo[q] = -m * 0.5;
      }
    }
    if (op.alProgreso) op.alProgreso(1);
    return { campo, dims: [nx, ny, nz], origen: o, h, K, evaluaciones: evaluados };
  }

  // Caja que encierra los puntos con F > 0 (en coordenadas de base), o null.
  function cajaOcupada(res) {
    const [nx, ny, nz] = res.dims, c = res.campo, h = res.h, o = res.origen;
    let a = [Infinity, Infinity, Infinity], b = [-Infinity, -Infinity, -Infinity], n = 0;
    for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      if (c[(k * ny + j) * nx + i] > 0) {
        n++;
        if (i < a[0]) a[0] = i; if (j < a[1]) a[1] = j; if (k < a[2]) a[2] = k;
        if (i > b[0]) b[0] = i; if (j > b[1]) b[1] = j; if (k > b[2]) b[2] = k;
      }
    }
    if (!n) return null;
    return {
      min: [o[0] + a[0] * h, o[1] + a[1] * h, o[2] + a[2] * h],
      max: [o[0] + b[0] * h, o[1] + b[1] * h, o[2] + b[2] * h],
      voxeles: n, volumen: n * h * h * h
    };
  }

  /* Tallado en dos pasadas: grueso (48) en la caja inicial → caja ajustada → fino. */
  function tallarDosPasadas(vistas, cajaInicial, op) {
    const prog = op.alProgreso || (() => {});
    const grueso = tallar(vistas, cajaInicial, { resolucion: op.resolucionGruesa || 48, K: op.K, alProgreso: (f) => prog(0.15 * f) });
    const cj = cajaOcupada(grueso);
    if (!cj) return null;
    const mg = 3 * grueso.h;
    const caja = {
      min: [cj.min[0] - mg, Math.max(0, cj.min[1] - mg), cj.min[2] - mg],
      max: [cj.max[0] + mg, cj.max[1] + mg, cj.max[2] + mg]
    };
    caja.min[1] = 0;
    const fino = tallar(vistas, caja, { resolucion: op.resolucion || 160, K: op.K, alProgreso: (f) => prog(0.15 + 0.85 * f) });
    fino.cajaGruesa = cj;
    return fino;
  }

  /* Tallado por espacio libre: el segmento entre el centro de la cámara y un punto del objeto
   * observado (triangulado con certeza) está vacío. Cada vóxel cuenta cuántas pistas DISTINTAS lo
   * atraviesan; con ≥ minVotos se marca afuera. Recupera caras superiores planas y concavidades
   * con textura, que la silueta sola no puede tallar.
   *  segmentos: Float64Array [cx, cy, cz, px, py, pz, idPista, …]
   */
  function espacioLibre(res, segmentos, op) {
    op = op || {};
    const [nx, ny, nz] = res.dims, F = res.campo, h = res.h, o = res.origen;
    const margen = (op.margen || 2.5) * h, minVotos = op.minVotos || 2;
    const nT = nx * ny * nz;
    const votos = new Uint16Array(nT), ultimo = new Int32Array(nT).fill(-1);
    const max = [o[0] + (nx - 1) * h, o[1] + (ny - 1) * h, o[2] + (nz - 1) * h];
    let tallados = 0;
    for (let s = 0; s < segmentos.length; s += 7) {
      const cx = segmentos[s], cy = segmentos[s + 1], cz = segmentos[s + 2];
      const px = segmentos[s + 3], py = segmentos[s + 4], pz = segmentos[s + 5], id = segmentos[s + 6];
      let dx = px - cx, dy = py - cy, dz = pz - cz;
      const L = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (L <= margen) continue;
      dx /= L; dy /= L; dz /= L;
      // Recorte del segmento contra la caja de la grilla.
      let t0 = 0, t1 = L - margen;
      const ori = [cx, cy, cz], dir = [dx, dy, dz];
      let ok = true;
      for (let k = 0; k < 3; k++) {
        if (Math.abs(dir[k]) < 1e-12) { if (ori[k] < o[k] || ori[k] > max[k]) { ok = false; break; } continue; }
        let a = (o[k] - ori[k]) / dir[k], b = (max[k] - ori[k]) / dir[k];
        if (a > b) { const t = a; a = b; b = t; }
        if (a > t0) t0 = a;
        if (b < t1) t1 = b;
      }
      if (!ok || t0 >= t1) continue;
      const paso = 0.5 * h;
      for (let t = t0; t <= t1; t += paso) {
        const i = Math.round((cx + t * dx - o[0]) / h), j = Math.round((cy + t * dy - o[1]) / h), k = Math.round((cz + t * dz - o[2]) / h);
        if (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz) continue;
        const q = (k * ny + j) * nx + i;
        if (ultimo[q] !== id) { ultimo[q] = id; if (votos[q] < 65535) votos[q]++; }
      }
    }
    for (let q = 0; q < nT; q++) {
      if (votos[q] >= minVotos && F[q] > -h) { F[q] = -h; tallados++; }
    }
    return tallados;
  }

  const api = { tallar, cajaOcupada, tallarDosPasadas, espacioLibre, sdVista, vistaDesdeMascara };
  if (enNode) module.exports = api;
  else root.Tallado = api;
})(typeof self !== "undefined" ? self : this);
