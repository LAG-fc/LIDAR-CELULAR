/* malla.js — Extracción de superficie, limpieza, suavizado y simplificación.
 *
 * Malla: {pos: Float32Array(3·nv), tri: Uint32Array(3·nt)}; triángulos en sentido antihorario
 * visto desde afuera (normales hacia afuera).
 *
 * 1) Tetraedros marchantes sobre la grilla del campo F (iso = 0). Cada cubo se divide en 6
 *    tetraedros (descomposición de Kuhn sobre la diagonal principal), igual en todos los cubos:
 *    las caras comparten diagonales, sin ambigüedades → superficie cerrada y variedad (manifold).
 * 2) Limpieza: se quedan las componentes conexas grandes (descarta "basura" volumétrica).
 * 3) Suavizado de Taubin (λ|μ): reduce el escalonado sin encoger el objeto.
 * 4) Simplificación por métrica de error cuádrica (Garland–Heckbert) con colapso de aristas a la
 *    posición óptima: tiende a reconstruir esquinas y aristas vivas (intersección de planos).
 */
(function (root) {
  "use strict";

  // Dirección de arista por máscara de bits (x=1, y=2, z=4) → índice 0..6.
  const DIR_DE_BITS = [-1, 0, 1, 3, 2, 4, 5, 6];
  const PERMS = [[1, 2, 4], [1, 4, 2], [2, 1, 4], [2, 4, 1], [4, 1, 2], [4, 2, 1]];

  function tetraedrosMarchantes(res, iso) {
    iso = iso || 0;
    const [nx, ny, nz] = res.dims, F = res.campo, h = res.h, o = res.origen;
    const sxy = nx * ny;
    const off = [0, 1, nx, nx + 1, sxy, sxy + 1, sxy + nx, sxy + nx + 1]; // índice por bits
    const dentro = new Uint8Array(F.length);
    for (let i = 0; i < F.length; i++) dentro[i] = F[i] > iso ? 1 : 0;
    const mapa = new Map();
    const pos = [], tri = [];
    const f = new Float64Array(8);

    function vertice(base, ca, cb) {
      // ca ⊂ cb (bits)
      const lo = base + off[ca];
      const dir = DIR_DE_BITS[cb & ~ca];
      const clave = lo * 7 + dir;
      let id = mapa.get(clave);
      if (id !== undefined) return id;
      const fa = f[ca], fb = f[cb];
      let t = (iso - fa) / (fb - fa);
      if (t < 1e-4) t = 1e-4; else if (t > 1 - 1e-4) t = 1 - 1e-4;
      const k = (lo / sxy) | 0, rem = lo - k * sxy, j = (rem / nx) | 0, i = rem - j * nx;
      const d = cb & ~ca;
      id = pos.length / 3;
      pos.push(o[0] + (i + t * (d & 1 ? 1 : 0)) * h, o[1] + (j + t * (d & 2 ? 1 : 0)) * h, o[2] + (k + t * (d & 4 ? 1 : 0)) * h);
      mapa.set(clave, id);
      return id;
    }

    function emitir(a, b, c, vin, vout) {
      // Orienta el triángulo para que la normal apunte de adentro hacia afuera.
      const ax = pos[3 * a], ay = pos[3 * a + 1], az = pos[3 * a + 2];
      const ux = pos[3 * b] - ax, uy = pos[3 * b + 1] - ay, uz = pos[3 * b + 2] - az;
      const vx = pos[3 * c] - ax, vy = pos[3 * c + 1] - ay, vz = pos[3 * c + 2] - az;
      const n0 = uy * vz - uz * vy, n1 = uz * vx - ux * vz, n2 = ux * vy - uy * vx;
      const g0 = vout[0] - vin[0], g1 = vout[1] - vin[1], g2 = vout[2] - vin[2];
      if (n0 * g0 + n1 * g1 + n2 * g2 >= 0) tri.push(a, b, c);
      else tri.push(a, c, b);
    }
    const cen = (lista) => {
      const r = [0, 0, 0];
      for (const c of lista) { r[0] += c & 1; r[1] += (c >> 1) & 1; r[2] += (c >> 2) & 1; }
      return [r[0] / lista.length, r[1] / lista.length, r[2] / lista.length];
    };

    for (let k = 0; k < nz - 1; k++) {
      for (let j = 0; j < ny - 1; j++) {
        for (let i = 0; i < nx - 1; i++) {
          const base = k * sxy + j * nx + i;
          let s = 0;
          for (let c = 0; c < 8; c++) s += dentro[base + off[c]];
          if (s === 0 || s === 8) continue;
          for (let c = 0; c < 8; c++) f[c] = F[base + off[c]];
          for (const [p, q] of PERMS) {
            const vs = [0, p, p | q, 7];
            const ins = [], outs = [];
            for (const c of vs) (f[c] > iso ? ins : outs).push(c);
            if (ins.length === 0 || ins.length === 4) continue;
            const ci = cen(ins), co = cen(outs);
            const e = (x, y) => (x & y) === x ? vertice(base, x, y) : vertice(base, y, x);
            if (ins.length === 1 || ins.length === 3) {
              const solo = ins.length === 1 ? ins[0] : outs[0];
              const otros = ins.length === 1 ? outs : ins;
              emitir(e(solo, otros[0]), e(solo, otros[1]), e(solo, otros[2]), ci, co);
            } else {
              const [a, b] = ins, [c, d] = outs;
              const ac = e(a, c), ad = e(a, d), bd = e(b, d), bc = e(b, c);
              emitir(ac, ad, bd, ci, co);
              emitir(ac, bd, bc, ci, co);
            }
          }
        }
      }
    }
    return { pos: Float32Array.from(pos), tri: Uint32Array.from(tri) };
  }

  // ---------- Topología ----------
  function verificar(malla) {
    const nt = malla.tri.length / 3, T = malla.tri, P = malla.pos;
    const aristas = new Map();
    for (let t = 0; t < nt; t++) {
      for (let e = 0; e < 3; e++) {
        const a = T[3 * t + e], b = T[3 * t + (e + 1) % 3];
        const k = a < b ? a * 4294967296 + b : b * 4294967296 + a;
        const sgn = a < b ? 1 : -1;
        const r = aristas.get(k);
        if (r) { r.n++; r.s += sgn; } else aristas.set(k, { n: 1, s: sgn });
      }
    }
    let borde = 0, noVariedad = 0, malOrientadas = 0;
    for (const r of aristas.values()) {
      if (r.n === 1) borde++;
      else if (r.n > 2) noVariedad++;
      else if (r.s !== 0) malOrientadas++;
    }
    const usados = new Uint8Array(P.length / 3);
    for (let i = 0; i < T.length; i++) usados[T[i]] = 1;
    let nv = 0; for (let i = 0; i < usados.length; i++) nv += usados[i];
    const chi = nv - aristas.size + nt;
    let vol = 0, area = 0;
    for (let t = 0; t < nt; t++) {
      const a = 3 * T[3 * t], b = 3 * T[3 * t + 1], c = 3 * T[3 * t + 2];
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
      const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      area += 0.5 * Math.sqrt(nx * nx + ny * ny + nz * nz);
      vol += (P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c])) / 6;
    }
    const comps = componentes(malla).n;
    return {
      vertices: nv, triangulos: nt, aristas: aristas.size, borde, noVariedad, malOrientadas,
      estanca: borde === 0 && noVariedad === 0 && malOrientadas === 0,
      euler: chi, componentes: comps, genero: comps === 1 ? (2 - chi) / 2 : null, volumen: vol, area
    };
  }

  // Componentes conexas por vértices compartidos (unión-búsqueda).
  function componentes(malla) {
    const nv = malla.pos.length / 3, T = malla.tri;
    const padre = new Int32Array(nv);
    for (let i = 0; i < nv; i++) padre[i] = i;
    const raiz = (x) => { while (padre[x] !== x) { padre[x] = padre[padre[x]]; x = padre[x]; } return x; };
    for (let t = 0; t < T.length; t += 3) {
      const a = raiz(T[t]), b = raiz(T[t + 1]), c = raiz(T[t + 2]);
      if (a !== b) padre[a] = b;
      const bb = raiz(b);
      if (raiz(c) !== bb) padre[raiz(c)] = bb;
    }
    const id = new Int32Array(nv).fill(-1);
    let n = 0;
    const cuenta = [];
    const etTri = new Int32Array(T.length / 3);
    for (let t = 0; t < T.length; t += 3) {
      const r = raiz(T[t]);
      if (id[r] < 0) { id[r] = n++; cuenta.push(0); }
      etTri[t / 3] = id[r];
      cuenta[id[r]]++;
    }
    return { n, cuenta, etTri };
  }

  // Conserva las componentes con al menos `frac` de los triángulos de la mayor.
  function conservarGrandes(malla, frac) {
    const c = componentes(malla);
    if (c.n <= 1) return malla;
    const mayor = Math.max(...c.cuenta);
    const quedan = c.cuenta.map((x) => x >= (frac || 0.05) * mayor);
    const tri = [];
    for (let t = 0; t < c.etTri.length; t++) if (quedan[c.etTri[t]]) tri.push(malla.tri[3 * t], malla.tri[3 * t + 1], malla.tri[3 * t + 2]);
    return compactar({ pos: malla.pos, tri: Uint32Array.from(tri), color: malla.color });
  }

  // Quita vértices sin usar y renumera.
  function compactar(malla) {
    const nv = malla.pos.length / 3;
    const nuevo = new Int32Array(nv).fill(-1);
    let k = 0;
    for (let i = 0; i < malla.tri.length; i++) { const v = malla.tri[i]; if (nuevo[v] < 0) nuevo[v] = k++; }
    const pos = new Float32Array(3 * k);
    const color = malla.color ? new Uint8Array(3 * k) : null;
    for (let v = 0; v < nv; v++) {
      const n = nuevo[v];
      if (n < 0) continue;
      pos[3 * n] = malla.pos[3 * v]; pos[3 * n + 1] = malla.pos[3 * v + 1]; pos[3 * n + 2] = malla.pos[3 * v + 2];
      if (color) { color[3 * n] = malla.color[3 * v]; color[3 * n + 1] = malla.color[3 * v + 1]; color[3 * n + 2] = malla.color[3 * v + 2]; }
    }
    const tri = new Uint32Array(malla.tri.length);
    for (let i = 0; i < tri.length; i++) tri[i] = nuevo[malla.tri[i]];
    const r = { pos, tri };
    if (color) r.color = color;
    return r;
  }

  // Vecindad de vértices (CSR) a partir de las aristas.
  function vecinos(malla) {
    const nv = malla.pos.length / 3, T = malla.tri;
    const cnt = new Int32Array(nv + 1);
    for (let t = 0; t < T.length; t += 3) for (let e = 0; e < 3; e++) { cnt[T[t + e] + 1] += 2; }
    for (let i = 0; i < nv; i++) cnt[i + 1] += cnt[i];
    const lista = new Int32Array(cnt[nv]), lleno = cnt.slice(0, nv);
    for (let t = 0; t < T.length; t += 3) {
      for (let e = 0; e < 3; e++) {
        const a = T[t + e], b = T[t + (e + 1) % 3], c = T[t + (e + 2) % 3];
        lista[lleno[a]++] = b; lista[lleno[a]++] = c;
      }
    }
    // (cada vecino aparece 2 veces en una malla cerrada: el promedio no se altera)
    return { ini: cnt, lista };
  }

  // Suavizado de Taubin (λ = 0,5; μ = −0,53).
  function suavizarTaubin(malla, iter, lambda, mu) {
    if (!iter) return malla;
    const L = lambda || 0.5, U = mu || -0.53;
    const { ini, lista } = vecinos(malla);
    const nv = malla.pos.length / 3;
    let P = Float64Array.from(malla.pos);
    let Q = new Float64Array(P.length);
    for (let it = 0; it < 2 * iter; it++) {
      const f = it % 2 === 0 ? L : U;
      for (let v = 0; v < nv; v++) {
        const a = ini[v], b = ini[v + 1];
        if (b === a) { Q[3 * v] = P[3 * v]; Q[3 * v + 1] = P[3 * v + 1]; Q[3 * v + 2] = P[3 * v + 2]; continue; }
        let sx = 0, sy = 0, sz = 0;
        for (let q = a; q < b; q++) { const w = 3 * lista[q]; sx += P[w]; sy += P[w + 1]; sz += P[w + 2]; }
        const n = b - a;
        Q[3 * v] = P[3 * v] + f * (sx / n - P[3 * v]);
        Q[3 * v + 1] = P[3 * v + 1] + f * (sy / n - P[3 * v + 1]);
        Q[3 * v + 2] = P[3 * v + 2] + f * (sz / n - P[3 * v + 2]);
      }
      const t = P; P = Q; Q = t;
    }
    return Object.assign({}, malla, { pos: Float32Array.from(P) });
  }

  // ---------- Simplificación por cuádricas (QEM) ----------
  function decimar(malla, objetivo, op) {
    op = op || {};
    const nv = malla.pos.length / 3, nt0 = malla.tri.length / 3;
    if (nt0 <= objetivo) return malla;
    const V = Float64Array.from(malla.pos);
    const T = Int32Array.from(malla.tri);
    const tVivo = new Uint8Array(nt0).fill(1);
    const vVivo = new Uint8Array(nv).fill(1);
    const ver = new Int32Array(nv);
    const Q = new Float64Array(10 * nv);
    const adj = new Array(nv);
    for (let v = 0; v < nv; v++) adj[v] = [];
    for (let t = 0; t < nt0; t++) {
      const a = T[3 * t], b = T[3 * t + 1], c = T[3 * t + 2];
      adj[a].push(t); adj[b].push(t); adj[c].push(t);
      const n = normalTri(V, a, b, c);
      const ar = n[3];
      if (ar <= 0) continue;
      const nx = n[0], ny = n[1], nz = n[2], d = -(nx * V[3 * a] + ny * V[3 * a + 1] + nz * V[3 * a + 2]);
      const q = [nx * nx, nx * ny, nx * nz, nx * d, ny * ny, ny * nz, ny * d, nz * nz, nz * d, d * d];
      for (const v of [a, b, c]) for (let k = 0; k < 10; k++) Q[10 * v + k] += ar * q[k];
    }
    // Montículo binario de aristas.
    let hc = new Float64Array(1 << 16), ha = new Int32Array(1 << 16), hb = new Int32Array(1 << 16);
    let hva = new Int32Array(1 << 16), hvb = new Int32Array(1 << 16), hx = new Float64Array(3 << 16);
    let hn = 0;
    function crecer() {
      const cap = hc.length * 2;
      const c2 = new Float64Array(cap); c2.set(hc); hc = c2;
      const a2 = new Int32Array(cap); a2.set(ha); ha = a2;
      const b2 = new Int32Array(cap); b2.set(hb); hb = b2;
      const va2 = new Int32Array(cap); va2.set(hva); hva = va2;
      const vb2 = new Int32Array(cap); vb2.set(hvb); hvb = vb2;
      const x2 = new Float64Array(3 * cap); x2.set(hx); hx = x2;
    }
    function intercambiar(i, j) {
      let t = hc[i]; hc[i] = hc[j]; hc[j] = t;
      let u = ha[i]; ha[i] = ha[j]; ha[j] = u;
      u = hb[i]; hb[i] = hb[j]; hb[j] = u;
      u = hva[i]; hva[i] = hva[j]; hva[j] = u;
      u = hvb[i]; hvb[i] = hvb[j]; hvb[j] = u;
      for (let k = 0; k < 3; k++) { t = hx[3 * i + k]; hx[3 * i + k] = hx[3 * j + k]; hx[3 * j + k] = t; }
    }
    function empujar(a, b) {
      const r = costo(a, b);
      if (hn >= hc.length) crecer();
      let i = hn++;
      hc[i] = r[3]; ha[i] = a; hb[i] = b; hva[i] = ver[a]; hvb[i] = ver[b];
      hx[3 * i] = r[0]; hx[3 * i + 1] = r[1]; hx[3 * i + 2] = r[2];
      while (i > 0) { const p = (i - 1) >> 1; if (hc[p] <= hc[i]) break; intercambiar(i, p); i = p; }
    }
    function sacar() {
      hn--;
      if (hn > 0) {
        intercambiar(0, hn);
        let i = 0;
        for (;;) {
          const l = 2 * i + 1, r = l + 1;
          let m = i;
          if (l < hn && hc[l] < hc[m]) m = l;
          if (r < hn && hc[r] < hc[m]) m = r;
          if (m === i) break;
          intercambiar(i, m); i = m;
        }
      }
      return hn; // el elemento sacado queda en la posición hn
    }
    const q = new Float64Array(10);
    function errorEn(x, y, z) {
      return q[0] * x * x + 2 * q[1] * x * y + 2 * q[2] * x * z + 2 * q[3] * x + q[4] * y * y + 2 * q[5] * y * z + 2 * q[6] * y + q[7] * z * z + 2 * q[8] * z + q[9];
    }
    function costo(a, b) {
      for (let k = 0; k < 10; k++) q[k] = Q[10 * a + k] + Q[10 * b + k];
      const A = [q[0], q[1], q[2], q[1], q[4], q[5], q[2], q[5], q[7]];
      const ax = V[3 * a], ay = V[3 * a + 1], az = V[3 * a + 2], bx = V[3 * b], by = V[3 * b + 1], bz = V[3 * b + 2];
      const mx = 0.5 * (ax + bx), my = 0.5 * (ay + by), mz = 0.5 * (az + bz);
      const lon2 = (ax - bx) ** 2 + (ay - by) ** 2 + (az - bz) ** 2;
      let mejor = [mx, my, mz, errorEn(mx, my, mz)];
      const s = solve3(A, [-q[3], -q[6], -q[8]]);
      if (s) {
        const d2 = (s[0] - mx) ** 2 + (s[1] - my) ** 2 + (s[2] - mz) ** 2;
        if (d2 <= 4 * lon2) { const e = errorEn(s[0], s[1], s[2]); if (e <= mejor[3]) mejor = [s[0], s[1], s[2], e]; }
      }
      const ea = errorEn(ax, ay, az); if (ea < mejor[3]) mejor = [ax, ay, az, ea];
      const eb = errorEn(bx, by, bz); if (eb < mejor[3]) mejor = [bx, by, bz, eb];
      if (mejor[3] < 0) mejor[3] = 0;
      return mejor;
    }
    // Aristas iniciales.
    for (let t = 0; t < nt0; t++) {
      for (let e = 0; e < 3; e++) {
        const a = T[3 * t + e], b = T[3 * t + (e + 1) % 3];
        if (a < b) empujar(a, b);
      }
    }
    let vivos = nt0;
    const marcaV = new Int32Array(nv);
    let sello = 0;
    const errorMax = op.errorMax === undefined ? Infinity : op.errorMax;
    const alProgreso = op.alProgreso || null;
    let paso = 0;

    function vecinosDe(v, out) {
      out.length = 0;
      for (const t of adj[v]) {
        if (!tVivo[t]) continue;
        for (let k = 0; k < 3; k++) { const w = T[3 * t + k]; if (w !== v) out.push(w); }
      }
      return out;
    }
    const na = [], nb = [];

    while (vivos > objetivo && hn > 0) {
      const i = sacar();
      const a = ha[i], b = hb[i];
      if (!vVivo[a] || !vVivo[b] || hva[i] !== ver[a] || hvb[i] !== ver[b]) continue;
      if (hc[i] > errorMax) break;
      const px = hx[3 * i], py = hx[3 * i + 1], pz = hx[3 * i + 2];
      // Triángulos compartidos.
      const comp = [];
      for (const t of adj[a]) if (tVivo[t] && (T[3 * t] === b || T[3 * t + 1] === b || T[3 * t + 2] === b)) comp.push(t);
      if (comp.length !== 2) continue;
      // Condición de enlace: vecinos comunes = solo los 2 opuestos.
      sello++;
      vecinosDe(a, na); vecinosDe(b, nb);
      for (const w of na) marcaV[w] = sello;
      let comunes = 0;
      const vistos = new Set();
      for (const w of nb) if (marcaV[w] === sello && w !== a && !vistos.has(w)) { vistos.add(w); comunes++; }
      if (comunes !== 2) continue;
      // Que no se den vuelta triángulos.
      let malo = false;
      for (const v of [a, b]) {
        for (const t of adj[v]) {
          if (!tVivo[t] || t === comp[0] || t === comp[1]) continue;
          const i0 = T[3 * t], i1 = T[3 * t + 1], i2 = T[3 * t + 2];
          const n0 = normalTri(V, i0, i1, i2);
          const P0 = punto(V, i0, v, px, py, pz), P1 = punto(V, i1, v, px, py, pz), P2 = punto(V, i2, v, px, py, pz);
          const ux = P1[0] - P0[0], uy = P1[1] - P0[1], uz = P1[2] - P0[2];
          const wx = P2[0] - P0[0], wy = P2[1] - P0[1], wz = P2[2] - P0[2];
          const m0 = uy * wz - uz * wy, m1 = uz * wx - ux * wz, m2 = ux * wy - uy * wx;
          const lm = Math.sqrt(m0 * m0 + m1 * m1 + m2 * m2);
          if (lm < 1e-14 || (m0 * n0[0] + m1 * n0[1] + m2 * n0[2]) < 0.2 * lm) { malo = true; break; }
        }
        if (malo) break;
      }
      if (malo) continue;
      // Colapso b → a.
      tVivo[comp[0]] = 0; tVivo[comp[1]] = 0; vivos -= 2;
      for (const t of adj[b]) {
        if (!tVivo[t]) continue;
        for (let k = 0; k < 3; k++) if (T[3 * t + k] === b) T[3 * t + k] = a;
        adj[a].push(t);
      }
      adj[b] = [];
      vVivo[b] = 0;
      V[3 * a] = px; V[3 * a + 1] = py; V[3 * a + 2] = pz;
      for (let k = 0; k < 10; k++) Q[10 * a + k] += Q[10 * b + k];
      adj[a] = adj[a].filter((t) => tVivo[t]);
      ver[a]++;
      // Solo cambian las aristas que tocan a `a` (su cuádrica y su posición).
      const vec = new Set(vecinosDe(a, na));
      for (const w of vec) empujar(Math.min(a, w), Math.max(a, w));
      if (alProgreso && (++paso & 4095) === 0) alProgreso(1 - (vivos - objetivo) / (nt0 - objetivo));
    }
    const tri = [];
    for (let t = 0; t < nt0; t++) if (tVivo[t]) tri.push(T[3 * t], T[3 * t + 1], T[3 * t + 2]);
    return compactar({ pos: Float32Array.from(V), tri: Uint32Array.from(tri), color: malla.color });
  }

  function punto(V, i, v, px, py, pz) { return i === v ? [px, py, pz] : [V[3 * i], V[3 * i + 1], V[3 * i + 2]]; }

  // Normal unitaria y área de un triángulo: [nx, ny, nz, area].
  function normalTri(V, a, b, c) {
    const ux = V[3 * b] - V[3 * a], uy = V[3 * b + 1] - V[3 * a + 1], uz = V[3 * b + 2] - V[3 * a + 2];
    const vx = V[3 * c] - V[3 * a], vy = V[3 * c + 1] - V[3 * a + 1], vz = V[3 * c + 2] - V[3 * a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (l < 1e-20) return [0, 0, 0, 0];
    return [nx / l, ny / l, nz / l, 0.5 * l];
  }

  function solve3(A, b) {
    const d = A[0] * (A[4] * A[8] - A[5] * A[7]) - A[1] * (A[3] * A[8] - A[5] * A[6]) + A[2] * (A[3] * A[7] - A[4] * A[6]);
    let e = 0; for (let i = 0; i < 9; i++) e = Math.max(e, Math.abs(A[i]));
    if (Math.abs(d) <= 1e-10 * e * e * e || !(e > 0)) return null;
    const inv = 1 / d;
    return [
      inv * (b[0] * (A[4] * A[8] - A[5] * A[7]) - A[1] * (b[1] * A[8] - A[5] * b[2]) + A[2] * (b[1] * A[7] - A[4] * b[2])),
      inv * (A[0] * (b[1] * A[8] - A[5] * b[2]) - b[0] * (A[3] * A[8] - A[5] * A[6]) + A[2] * (A[3] * b[2] - b[1] * A[6])),
      inv * (A[0] * (A[4] * b[2] - b[1] * A[7]) - A[1] * (A[3] * b[2] - b[1] * A[6]) + b[0] * (A[3] * A[7] - A[4] * A[6]))
    ];
  }

  // Normales de vértice (promedio ponderado por área).
  function normalesVertice(malla) {
    const P = malla.pos, T = malla.tri, N = new Float32Array(P.length);
    for (let t = 0; t < T.length; t += 3) {
      const a = T[t], b = T[t + 1], c = T[t + 2];
      const ux = P[3 * b] - P[3 * a], uy = P[3 * b + 1] - P[3 * a + 1], uz = P[3 * b + 2] - P[3 * a + 2];
      const vx = P[3 * c] - P[3 * a], vy = P[3 * c + 1] - P[3 * a + 1], vz = P[3 * c + 2] - P[3 * a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      for (const v of [a, b, c]) { N[3 * v] += nx; N[3 * v + 1] += ny; N[3 * v + 2] += nz; }
    }
    for (let v = 0; v < N.length; v += 3) {
      const l = Math.hypot(N[v], N[v + 1], N[v + 2]) || 1;
      N[v] /= l; N[v + 1] /= l; N[v + 2] /= l;
    }
    return N;
  }

  // Caja envolvente.
  function caja(malla) {
    const P = malla.pos, min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) {
      if (P[i + k] < min[k]) min[k] = P[i + k];
      if (P[i + k] > max[k]) max[k] = P[i + k];
    }
    return { min, max, tam: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] };
  }

  /* Pasa de coordenadas de base (Y arriba, unidad = altura de cámara) a milímetros con Z arriba
   * (convención de impresión 3D): (x, y, z) → (x, −z, y)·escala, base en z = 0, centrada en XY.
   */
  function aImpresion(malla, escalaMm) {
    const P = malla.pos, n = P.length / 3, out = new Float32Array(P.length);
    for (let i = 0; i < n; i++) {
      out[3 * i] = P[3 * i] * escalaMm;
      out[3 * i + 1] = -P[3 * i + 2] * escalaMm;
      out[3 * i + 2] = P[3 * i + 1] * escalaMm;
    }
    const r = Object.assign({}, malla, { pos: out });
    const c = caja(r);
    const dx = -(c.min[0] + c.max[0]) / 2, dy = -(c.min[1] + c.max[1]) / 2, dz = -c.min[2];
    for (let i = 0; i < n; i++) { out[3 * i] += dx; out[3 * i + 1] += dy; out[3 * i + 2] += dz; }
    return r;
  }

  const api = {
    tetraedrosMarchantes, verificar, componentes, conservarGrandes, compactar, suavizarTaubin, decimar,
    normalesVertice, caja, aImpresion
  };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.Malla = api;
})(typeof self !== "undefined" ? self : this);
