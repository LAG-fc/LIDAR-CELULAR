/* imagen.js — Procesamiento de imagen básico (sin dependencias).
 * Imágenes en escala de grises: Float32Array (0–255). Máscaras: Uint8Array (0/1).
 */
(function (root) {
  "use strict";

  function grisDesdeRGBA(rgba, n, out) {
    const g = out || new Float32Array(n);
    for (let i = 0, j = 0; i < n; i++, j += 4) {
      g[i] = 0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2];
    }
    return g;
  }

  // Reduce a la mitad con filtro gaussiano separable [1 4 6 4 1]/16.
  function reducirMitad(src, w, h) {
    const w2 = (w + 1) >> 1, h2 = (h + 1) >> 1;
    const tmp = new Float32Array(w2 * h);
    for (let y = 0; y < h; y++) {
      const fila = y * w;
      for (let x2 = 0; x2 < w2; x2++) {
        const x = 2 * x2;
        const a = src[fila + Math.max(x - 2, 0)], b = src[fila + Math.max(x - 1, 0)], c = src[fila + x];
        const d = src[fila + Math.min(x + 1, w - 1)], e = src[fila + Math.min(x + 2, w - 1)];
        tmp[y * w2 + x2] = (a + 4 * b + 6 * c + 4 * d + e) * 0.0625;
      }
    }
    const out = new Float32Array(w2 * h2);
    for (let y2 = 0; y2 < h2; y2++) {
      const y = 2 * y2;
      const ra = Math.max(y - 2, 0) * w2, rb = Math.max(y - 1, 0) * w2, rc = y * w2;
      const rd = Math.min(y + 1, h - 1) * w2, re = Math.min(y + 2, h - 1) * w2;
      for (let x2 = 0; x2 < w2; x2++) {
        out[y2 * w2 + x2] = (tmp[ra + x2] + 4 * tmp[rb + x2] + 6 * tmp[rc + x2] + 4 * tmp[rd + x2] + tmp[re + x2]) * 0.0625;
      }
    }
    return { img: out, w: w2, h: h2 };
  }

  // Gradientes de Scharr normalizados (derivada por píxel).
  function gradientes(img, w, h, gx, gy) {
    gx = gx || new Float32Array(w * h);
    gy = gy || new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const ym = (y > 0 ? y - 1 : 0) * w, y0 = y * w, yp = (y < h - 1 ? y + 1 : h - 1) * w;
      for (let x = 0; x < w; x++) {
        const xm = x > 0 ? x - 1 : 0, xp = x < w - 1 ? x + 1 : w - 1;
        gx[y0 + x] = (3 * (img[ym + xp] - img[ym + xm]) + 10 * (img[y0 + xp] - img[y0 + xm]) + 3 * (img[yp + xp] - img[yp + xm])) / 32;
        gy[y0 + x] = (3 * (img[yp + xm] - img[ym + xm]) + 10 * (img[yp + x] - img[ym + x]) + 3 * (img[yp + xp] - img[ym + xp])) / 32;
      }
    }
    return { gx, gy };
  }

  // Pirámide gaussiana con gradientes en cada nivel.
  function piramide(gris, w, h, niveles) {
    const L = [];
    let img = gris, ww = w, hh = h;
    for (let l = 0; l < niveles; l++) {
      if (l > 0) { const r = reducirMitad(img, ww, hh); img = r.img; ww = r.w; hh = r.h; }
      const g = gradientes(img, ww, hh);
      L.push({ w: ww, h: hh, img, gx: g.gx, gy: g.gy });
    }
    return L;
  }

  /* Ventana cuadrada binaria separable (radio r). modo "max" = dilatación, "min" = erosión.
   * En los bordes solo cuenta los píxeles dentro de la imagen (no erosiona por el borde).
   */
  function ventanaBinaria(mask, w, h, r, modo, out) {
    const n = w * h;
    const tmp = new Uint8Array(n);
    const res = out || new Uint8Array(n);
    const esMax = modo === "max";
    for (let y = 0; y < h; y++) {
      const f = y * w;
      let suma = 0;
      for (let x = 0; x <= Math.min(r, w - 1); x++) suma += mask[f + x];
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - r), x1 = Math.min(w - 1, x + r);
        const tot = x1 - x0 + 1;
        tmp[f + x] = esMax ? (suma > 0 ? 1 : 0) : (suma === tot ? 1 : 0);
        if (x + r + 1 < w) suma += mask[f + x + r + 1];
        if (x - r >= 0) suma -= mask[f + x - r];
      }
    }
    for (let x = 0; x < w; x++) {
      let suma = 0;
      for (let y = 0; y <= Math.min(r, h - 1); y++) suma += tmp[y * w + x];
      for (let y = 0; y < h; y++) {
        const y0 = Math.max(0, y - r), y1 = Math.min(h - 1, y + r);
        const tot = y1 - y0 + 1;
        res[y * w + x] = esMax ? (suma > 0 ? 1 : 0) : (suma === tot ? 1 : 0);
        if (y + r + 1 < h) suma += tmp[(y + r + 1) * w + x];
        if (y - r >= 0) suma -= tmp[(y - r) * w + x];
      }
    }
    return res;
  }
  function dilatar(mask, w, h, r, out) { return r > 0 ? ventanaBinaria(mask, w, h, r, "max", out) : (out ? (out.set(mask), out) : mask.slice()); }
  function erosionar(mask, w, h, r, out) { return r > 0 ? ventanaBinaria(mask, w, h, r, "min", out) : (out ? (out.set(mask), out) : mask.slice()); }

  /* Componentes conexas (conectividad 4) de los píxeles con mask[i] === valor.
   * Devuelve etiquetas (0 = no pertenece; k ≥ 1 = componente) y estadísticas por componente.
   */
  function etiquetar(mask, w, h, valor) {
    const v = valor === undefined ? 1 : valor;
    const n = w * h;
    const et = new Int32Array(n);
    const pila = new Int32Array(n);
    const area = [0], x0 = [0], y0 = [0], x1 = [0], y1 = [0], borde = [false];
    let k = 0;
    for (let i = 0; i < n; i++) {
      if (mask[i] !== v || et[i] !== 0) continue;
      k++;
      let tope = 0, a = 0, minx = w, miny = h, maxx = -1, maxy = -1, toca = false;
      pila[tope++] = i; et[i] = k;
      while (tope > 0) {
        const p = pila[--tope];
        const y = (p / w) | 0, x = p - y * w;
        a++;
        if (x < minx) minx = x; if (x > maxx) maxx = x; if (y < miny) miny = y; if (y > maxy) maxy = y;
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1) toca = true;
        if (x > 0 && mask[p - 1] === v && et[p - 1] === 0) { et[p - 1] = k; pila[tope++] = p - 1; }
        if (x < w - 1 && mask[p + 1] === v && et[p + 1] === 0) { et[p + 1] = k; pila[tope++] = p + 1; }
        if (y > 0 && mask[p - w] === v && et[p - w] === 0) { et[p - w] = k; pila[tope++] = p - w; }
        if (y < h - 1 && mask[p + w] === v && et[p + w] === 0) { et[p + w] = k; pila[tope++] = p + w; }
      }
      area.push(a); x0.push(minx); y0.push(miny); x1.push(maxx); y1.push(maxy); borde.push(toca);
    }
    return { etiquetas: et, n: k, area, x0, y0, x1, y1, borde };
  }

  // Rellena huecos (componentes de fondo que no tocan el borde) de área ≤ areaMax.
  function rellenarHuecos(mask, w, h, areaMax) {
    const c = etiquetar(mask, w, h, 0);
    const rellenar = new Uint8Array(c.n + 1);
    for (let k = 1; k <= c.n; k++) if (!c.borde[k] && c.area[k] <= areaMax) rellenar[k] = 1;
    for (let i = 0; i < w * h; i++) if (c.etiquetas[i] && rellenar[c.etiquetas[i]]) mask[i] = 1;
    return mask;
  }

  /* Transformada de distancia euclidiana exacta (Felzenszwalb–Huttenlocher), al cuadrado,
   * a los píxeles con mask[i] === objetivo.
   */
  const INF = 1e20;
  function edtCuadrada(mask, w, h, objetivo) {
    const n = w * h, m = Math.max(w, h);
    const D = new Float64Array(n);
    for (let i = 0; i < n; i++) D[i] = mask[i] === objetivo ? 0 : INF;
    const f = new Float64Array(m), d = new Float64Array(m), v = new Int32Array(m), z = new Float64Array(m + 1);
    for (let x = 0; x < w; x++) {
      for (let y = 0; y < h; y++) f[y] = D[y * w + x];
      dt1d(f, h, d, v, z);
      for (let y = 0; y < h; y++) D[y * w + x] = d[y];
    }
    for (let y = 0; y < h; y++) {
      const o = y * w;
      for (let x = 0; x < w; x++) f[x] = D[o + x];
      dt1d(f, w, d, v, z);
      for (let x = 0; x < w; x++) D[o + x] = d[x];
    }
    return D;
  }
  function dt1d(f, n, d, v, z) {
    let k = 0;
    v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let q = 1; q < n; q++) {
      let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) {
        k--;
        s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      }
      k++; v[k] = q; z[k] = s; z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < n; q++) {
      while (z[k + 1] < q) k++;
      const dq = q - v[k];
      d[q] = dq * dq + f[v[k]];
    }
  }

  /* Distancia con signo a la silueta, en píxeles (positiva adentro). El borde está a medio píxel
   * del centro de los píxeles frontera. Se devuelve en Int16 con 1/16 de píxel de resolución.
   */
  const SDF_ESCALA = 16;
  function sdfInt16(mask, w, h) {
    const n = w * h;
    const aFondo = edtCuadrada(mask, w, h, 0);
    const aObjeto = edtCuadrada(mask, w, h, 1);
    const out = new Int16Array(n);
    const lim = 32000 / SDF_ESCALA;
    for (let i = 0; i < n; i++) {
      let s;
      if (mask[i]) s = aFondo[i] >= INF * 0.5 ? lim : Math.sqrt(aFondo[i]) - 0.5;
      else s = aObjeto[i] >= INF * 0.5 ? -lim : -(Math.sqrt(aObjeto[i]) - 0.5);
      if (s > lim) s = lim; else if (s < -lim) s = -lim;
      out[i] = Math.round(s * SDF_ESCALA);
    }
    return out;
  }

  // Empaqueta una máscara binaria en bits (8 píxeles por byte).
  function empaquetar(mask, n) {
    const b = new Uint8Array((n + 7) >> 3);
    for (let i = 0; i < n; i++) if (mask[i]) b[i >> 3] |= 1 << (i & 7);
    return b;
  }
  function desempaquetar(bits, n, out) {
    const m = out || new Uint8Array(n);
    for (let i = 0; i < n; i++) m[i] = (bits[i >> 3] >> (i & 7)) & 1;
    return m;
  }

  // Reducción por promedio de área de una máscara (resultado binario con umbral 0,5).
  function reducirMascara(mask, w, h, w2, h2) {
    const out = new Uint8Array(w2 * h2);
    const fx = w / w2, fy = h / h2;
    for (let y2 = 0; y2 < h2; y2++) {
      const ya = Math.floor(y2 * fy), yb = Math.max(ya + 1, Math.floor((y2 + 1) * fy));
      for (let x2 = 0; x2 < w2; x2++) {
        const xa = Math.floor(x2 * fx), xb = Math.max(xa + 1, Math.floor((x2 + 1) * fx));
        let s = 0, c = 0;
        for (let y = ya; y < yb; y++) for (let x = xa; x < xb; x++) { s += mask[y * w + x]; c++; }
        out[y2 * w2 + x2] = s * 2 >= c ? 1 : 0;
      }
    }
    return out;
  }

  // Reducción por promedio de área de una imagen RGBA a RGB (Uint8, 3 canales).
  function reducirRGB(rgba, w, h, w2, h2) {
    const out = new Uint8Array(w2 * h2 * 3);
    const fx = w / w2, fy = h / h2;
    for (let y2 = 0; y2 < h2; y2++) {
      const ya = Math.floor(y2 * fy), yb = Math.max(ya + 1, Math.floor((y2 + 1) * fy));
      for (let x2 = 0; x2 < w2; x2++) {
        const xa = Math.floor(x2 * fx), xb = Math.max(xa + 1, Math.floor((x2 + 1) * fx));
        let r = 0, g = 0, b = 0, c = 0;
        for (let y = ya; y < yb; y++) {
          for (let x = xa; x < xb; x++) { const j = (y * w + x) * 4; r += rgba[j]; g += rgba[j + 1]; b += rgba[j + 2]; c++; }
        }
        const o = (y2 * w2 + x2) * 3;
        out[o] = r / c; out[o + 1] = g / c; out[o + 2] = b / c;
      }
    }
    return out;
  }

  function reducirGris(gris, w, h, w2, h2) {
    const out = new Uint8Array(w2 * h2);
    const fx = w / w2, fy = h / h2;
    for (let y2 = 0; y2 < h2; y2++) {
      const ya = Math.floor(y2 * fy), yb = Math.max(ya + 1, Math.floor((y2 + 1) * fy));
      for (let x2 = 0; x2 < w2; x2++) {
        const xa = Math.floor(x2 * fx), xb = Math.max(xa + 1, Math.floor((x2 + 1) * fx));
        let s = 0, c = 0;
        for (let y = ya; y < yb; y++) for (let x = xa; x < xb; x++) { s += gris[y * w + x]; c++; }
        out[y2 * w2 + x2] = s / c;
      }
    }
    return out;
  }

  // Muestreo bilineal (coordenadas en centros de píxel).
  function bilineal(img, w, h, x, y) {
    if (x < 0) x = 0; else if (x > w - 1) x = w - 1;
    if (y < 0) y = 0; else if (y > h - 1) y = h - 1;
    const x0 = Math.min(x | 0, w - 2 < 0 ? 0 : w - 2), y0 = Math.min(y | 0, h - 2 < 0 ? 0 : h - 2);
    const ax = x - x0, ay = y - y0;
    const i = y0 * w + x0;
    const x1 = w > 1 ? 1 : 0, y1 = h > 1 ? w : 0;
    return (img[i] * (1 - ax) + img[i + x1] * ax) * (1 - ay) + (img[i + y1] * (1 - ax) + img[i + y1 + x1] * ax) * ay;
  }

  const api = {
    grisDesdeRGBA, reducirMitad, gradientes, piramide, dilatar, erosionar, etiquetar, rellenarHuecos,
    edtCuadrada, sdfInt16, SDF_ESCALA, empaquetar, desempaquetar, reducirMascara, reducirRGB, reducirGris,
    bilineal
  };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.Imagen = api;
})(typeof self !== "undefined" ? self : this);
