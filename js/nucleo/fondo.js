/* fondo.js — Modelo estadístico de fondo por píxel y segmentación del objeto.
 *
 * Método de Horprasert, Harwood y Davis (1999): para cada píxel se aprende la media E y el desvío σ
 * de cada canal con la base vacía. En cada cuadro se separa el cambio en:
 *   α  (distorsión de brillo)        = Σ I·E/σ²  /  Σ E²/σ²
 *   CD (distorsión de cromaticidad)  = √ Σ ((I − α·E)/σ)²
 * normalizadas por su variación típica (a, b) durante el aprendizaje. Una sombra baja el brillo
 * (α < 1) pero conserva el color (CD chico): no es objeto. El objeto cambia el color o el brillo
 * fuera de esos márgenes.
 *
 * Dos hipótesis de fondo por píxel:
 *   1) Fondo estático (mesa, pared).
 *   2) Base rotada: si la base giratoria tiene textura, su aspecto actual es el fondo aprendido
 *      girado con la pose de la base (homografía inducida por el plano y = 0).
 * El píxel es fondo si alguna hipótesis lo explica. Etiquetas: 1 estático, 2 base, 3 objeto,
 * 4 fondo en sombra (explicado, pero más oscuro: no sirve para seguir puntos).
 */
(function (root) {
  "use strict";
  const enNode = typeof module === "object" && module.exports;
  const Im = enNode ? require("./imagen.js") : root.Imagen;

  function crearModelo(W, H) {
    return { W, H, n: W * H, cuadros: [], listo: false };
  }

  function agregarCuadro(modelo, rgba) {
    modelo.cuadros.push(new Uint8Array(rgba.buffer.slice(rgba.byteOffset, rgba.byteOffset + modelo.n * 4)));
  }

  function finalizar(modelo) {
    const n = modelo.n, N = modelo.cuadros.length;
    if (N < 2) throw new Error("Hacen falta al menos 2 cuadros de fondo");
    const E = new Float32Array(3 * n), iv = new Float32Array(3 * n);
    const den = new Float32Array(n), a = new Float32Array(n), b = new Float32Array(n);
    const s1 = new Float64Array(3 * n), s2 = new Float64Array(3 * n);
    for (const c of modelo.cuadros) {
      for (let i = 0, j = 0; i < n; i++, j += 4) {
        for (let k = 0; k < 3; k++) { const v = c[j + k]; s1[3 * i + k] += v; s2[3 * i + k] += v * v; }
      }
    }
    for (let i = 0; i < 3 * n; i++) {
      const m = s1[i] / N;
      const v = Math.max(0, s2[i] / N - m * m);
      const sig = Math.max(Math.sqrt(v), 2 + 0.012 * m);
      E[i] = m; iv[i] = 1 / (sig * sig);
    }
    for (let i = 0; i < n; i++) {
      den[i] = E[3 * i] * E[3 * i] * iv[3 * i] + E[3 * i + 1] * E[3 * i + 1] * iv[3 * i + 1] + E[3 * i + 2] * E[3 * i + 2] * iv[3 * i + 2];
    }
    // Variación típica de α y CD en el aprendizaje.
    const sa = new Float64Array(n), sb = new Float64Array(n);
    for (const c of modelo.cuadros) {
      for (let i = 0, j = 0; i < n; i++, j += 4) {
        const r = distorsion(c[j], c[j + 1], c[j + 2], E, iv, den, i);
        sa[i] += (r.alfa - 1) * (r.alfa - 1); sb[i] += r.cd2;
      }
    }
    for (let i = 0; i < n; i++) {
      a[i] = Math.max(0.01, Math.sqrt(sa[i] / N));
      b[i] = Math.max(1.0, Math.sqrt(sb[i] / N));
    }
    modelo.E = E; modelo.iv = iv; modelo.den = den; modelo.a = a; modelo.b = b;
    modelo.cuadros = [];
    modelo.listo = true;
    return modelo;
  }

  function distorsion(R, G, B, E, iv, den, i) {
    const e0 = E[3 * i], e1 = E[3 * i + 1], e2 = E[3 * i + 2];
    const v0 = iv[3 * i], v1 = iv[3 * i + 1], v2 = iv[3 * i + 2];
    const d = den[i];
    const alfa = d > 1e-6 ? (R * e0 * v0 + G * e1 * v1 + B * e2 * v2) / d : 1;
    const r0 = R - alfa * e0, r1 = G - alfa * e1, r2 = B - alfa * e2;
    return { alfa, cd2: r0 * r0 * v0 + r1 * r1 * v1 + r2 * r2 * v2 };
  }

  /* Ganancia global por canal (exposición/balance automáticos de la cámara): mediana del cociente
   * I/E sobre franjas de los bordes izquierdo, derecho y superior.
   */
  function estimarGanancia(modelo, rgba) {
    const W = modelo.W, H = modelo.H, E = modelo.E;
    const q = [[], [], []];
    const banda = Math.max(4, Math.round(0.04 * W));
    const tomar = (x, y) => {
      const i = y * W + x, j = 4 * i;
      for (let k = 0; k < 3; k++) { const e = E[3 * i + k]; if (e > 25 && e < 240) q[k].push(rgba[j + k] / e); }
    };
    for (let y = 0; y < H; y += 6) for (let x = 0; x < banda; x += 3) { tomar(x, y); tomar(W - 1 - x, y); }
    for (let y = 0; y < banda; y += 3) for (let x = banda; x < W - banda; x += 6) tomar(x, y);
    return q.map((arr) => {
      if (arr.length < 20) return 1;
      arr.sort((x, y) => x - y);
      const m = arr[arr.length >> 1];
      return m > 0.3 && m < 3 ? m : 1;
    });
  }

  /* Segmenta un cuadro.
   *  op.ganancia: [gr, gg, gb]
   *  op.tauCD (≈7), op.alfaSombra (≈0,6), op.alfaBrillo (≈1,4)
   *  op.roi: {x0, y0, x1, y1} (fuera de la ROI se asume fondo estático)
   *  op.rotada: {P0 (matriz de proyección con pose identidad), pose, planoX, planoZ, planoOk}
   *  salida.etiqueta: Uint8Array(n)
   */
  function segmentar(modelo, rgba, op, etiqueta) {
    const W = modelo.W, H = modelo.H, n = modelo.n;
    const E = modelo.E, iv = modelo.iv, den = modelo.den, A = modelo.a, B = modelo.b;
    const g = op.ganancia || [1, 1, 1];
    const ig0 = 1 / g[0], ig1 = 1 / g[1], ig2 = 1 / g[2];
    const tau = op.tauCD || 7, aSom = op.alfaSombra || 0.4, aBri = op.alfaBrillo || 1.4;
    const aSomb = op.alfaPenumbra || 0.8; // por debajo de este brillo relativo el fondo está en sombra
    const tauSom = op.tauSombra || 0.5 * tau;
    const roi = op.roi || { x0: 0, y0: 0, x1: W - 1, y1: H - 1 };
    const rot = op.rotada || null;
    let c = 1, s = 0, tx = 0, tz = 0, P0 = null;
    if (rot) { c = Math.cos(rot.pose.theta); s = Math.sin(rot.pose.theta); tx = rot.pose.tx; tz = rot.pose.tz; P0 = rot.P0; }
    const et = etiqueta || new Uint8Array(n);
    et.fill(0);
    let nObj = 0, nBase = 0;
    for (let y = roi.y0; y <= roi.y1; y++) {
      for (let x = roi.x0; x <= roi.x1; x++) {
        const i = y * W + x, j = 4 * i;
        const R = rgba[j] * ig0, G = rgba[j + 1] * ig1, Bl = rgba[j + 2] * ig2;
        // Hipótesis 1: fondo estático.
        let e0 = E[3 * i], e1 = E[3 * i + 1], e2 = E[3 * i + 2];
        let v0 = iv[3 * i], v1 = iv[3 * i + 1], v2 = iv[3 * i + 2];
        let d = den[i];
        let alfa = d > 1e-6 ? (R * e0 * v0 + G * e1 * v1 + Bl * e2 * v2) / d : 1;
        let r0 = R - alfa * e0, r1 = G - alfa * e1, r2 = Bl - alfa * e2;
        let cd = Math.sqrt(r0 * r0 * v0 + r1 * r1 * v1 + r2 * r2 * v2) / B[i];
        // En sombra (más oscuro) se exige un color mucho más parecido: así un objeto oscuro del mismo
        // tono que el fondo no se confunde con una sombra.
        let f = Math.max(cd / (alfa < aSomb ? tauSom : tau), aSom / Math.max(alfa, 1e-3), alfa / aBri);
        if (f <= 1) { et[i] = alfa < aSomb ? 4 : 1; continue; }
        // Hipótesis 2: base rotada (solo píxeles del plano).
        if (rot && rot.planoOk[i]) {
          const dx = rot.planoX[i] - tx, dz = rot.planoZ[i] - tz;
          const xb = c * dx - s * dz, zb = s * dx + c * dz;
          const zz = P0[8] * xb + P0[10] * zb + P0[11];
          if (zz > 1e-6) {
            const u = (P0[0] * xb + P0[2] * zb + P0[3]) / zz, v = (P0[4] * xb + P0[6] * zb + P0[7]) / zz;
            if (u >= 0 && v >= 0 && u <= W - 1 && v <= H - 1) {
              const k = (Math.round(v) * W + Math.round(u));
              e0 = muestraCanal(E, W, H, u, v, 0); e1 = muestraCanal(E, W, H, u, v, 1); e2 = muestraCanal(E, W, H, u, v, 2);
              v0 = iv[3 * k]; v1 = iv[3 * k + 1]; v2 = iv[3 * k + 2];
              d = e0 * e0 * v0 + e1 * e1 * v1 + e2 * e2 * v2;
              alfa = d > 1e-6 ? (R * e0 * v0 + G * e1 * v1 + Bl * e2 * v2) / d : 1;
              r0 = R - alfa * e0; r1 = G - alfa * e1; r2 = Bl - alfa * e2;
              cd = Math.sqrt(r0 * r0 * v0 + r1 * r1 * v1 + r2 * r2 * v2) / B[k];
              const f2 = Math.max(cd / (alfa < aSomb ? tauSom : tau), aSom / Math.max(alfa, 1e-3), alfa / aBri);
              if (f2 <= 1) { et[i] = alfa < aSomb ? 4 : 2; nBase++; continue; }
            }
          }
        }
        et[i] = 3; nObj++;
      }
    }
    return { etiqueta: et, nObjeto: nObj, nBase };
  }

  function muestraCanal(E, W, H, u, v, k) {
    const x0 = Math.min(u | 0, W - 2), y0 = Math.min(v | 0, H - 2);
    const ax = u - x0, ay = v - y0;
    const i = (y0 * W + x0) * 3 + k;
    return (E[i] * (1 - ax) + E[i + 3] * ax) * (1 - ay) + (E[i + 3 * W] * (1 - ax) + E[i + 3 * W + 3] * ax) * ay;
  }

  /* Limpia la máscara del objeto y elige las componentes que son el objeto.
   *  mascara: Uint8Array (1 = objeto), se modifica.
   *  op.semillas: Int32Array de índices de píxel que pertenecen al objeto (eje de la base proyectado)
   *  op.previa: máscara del cuadro anterior (o null)
   *  op.areaMin: área mínima de una componente (px)
   *  op.huecoMax: área máxima de huecos a rellenar (fracción del área del objeto)
   */
  function limpiarMascara(mascara, W, H, op) {
    const n = W * H;
    // Apertura 1 px: saca motas sueltas.
    const ab = Im.dilatar(Im.erosionar(mascara, W, H, 1), W, H, 1);
    const c = Im.etiquetar(ab, W, H, 1);
    const elegir = new Uint8Array(c.n + 1);
    const areaMin = op.areaMin || 30;
    if (op.semillas) {
      for (let q = 0; q < op.semillas.length; q++) {
        const k = c.etiquetas[op.semillas[q]];
        if (k && c.area[k] >= areaMin) elegir[k] = 1;
      }
    }
    if (op.previa) {
      const sol = new Int32Array(c.n + 1);
      for (let i = 0; i < n; i++) if (c.etiquetas[i] && op.previa[i]) sol[c.etiquetas[i]]++;
      for (let k = 1; k <= c.n; k++) if (c.area[k] >= areaMin && sol[k] > 0.3 * c.area[k]) elegir[k] = 1;
    }
    let ninguna = true;
    for (let k = 1; k <= c.n; k++) if (elegir[k]) { ninguna = false; break; }
    if (ninguna && op.mayorSiNada) {
      let mk = 0;
      for (let k = 1; k <= c.n; k++) if (c.area[k] >= areaMin && (!mk || c.area[k] > c.area[mk])) mk = k;
      if (mk) elegir[mk] = 1;
    }
    let area = 0, x0 = W, y0 = H, x1 = -1, y1 = -1;
    for (let i = 0; i < n; i++) {
      const k = c.etiquetas[i];
      const v = k && elegir[k] ? 1 : 0;
      mascara[i] = v;
    }
    // Cierre de 1 px: tapa muescas finas del contorno (mezcla de color en los bordes).
    const cerrada = Im.erosionar(Im.dilatar(mascara, W, H, 1), W, H, 1);
    mascara.set(cerrada);
    Im.rellenarHuecos(mascara, W, H, Math.max(20, (op.huecoMax || 0.05) * sumar(mascara)));
    let tocaBorde = false;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (!mascara[y * W + x]) continue;
        area++;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (x === 0 || x === W - 1 || y === 0) tocaBorde = true;
      }
    }
    return { area, x0, y0, x1, y1, tocaBorde };
  }

  function sumar(m) { let s = 0; for (let i = 0; i < m.length; i++) s += m[i]; return s; }

  const api = { crearModelo, agregarCuadro, finalizar, estimarGanancia, segmentar, limpiarMascara };
  if (enNode) module.exports = api;
  else root.Fondo = api;
})(typeof self !== "undefined" ? self : this);
