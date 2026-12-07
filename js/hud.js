/* hud.js — Instrumentos y capa superpuesta (realidad aumentada) de 3D LIDAR EHLOM.
 * Todo se dibuja en <canvas> con la paleta de la hoja de estilos (variables CSS), así el modo de
 * contraste máximo cambia también los instrumentos.
 */
(() => {
  "use strict";
  const GRAD = Math.PI / 180;

  function colores() {
    const cs = getComputedStyle(document.body);
    const v = (n) => cs.getPropertyValue(n).trim();
    return {
      cian: v("--cian"), magenta: v("--magenta"), lima: v("--lima"), amarillo: v("--amarillo"), naranja: v("--naranja"),
      rojo: v("--rojo"), violeta: v("--violeta"), texto: v("--texto"), tenue: v("--tenue"), mudo: v("--mudo"),
      bg1: v("--bg1"), bg2: v("--bg2"), mono: v("--mono"), maximo: document.body.dataset.contraste === "maximo"
    };
  }

  /* Ajusta la resolución interna del lienzo al tamaño en pantalla y devuelve {g, w, h, k}.
   * k escala todas las medidas desde el ancho de diseño del instrumento, así los textos no se
   * pisan cuando el instrumento se ve más chico (celular) o más grande (tablet).
   */
  function preparar(lienzo, altoRel, anchoDiseno) {
    const r = lienzo.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(40, Math.round(r.width * dpr));
    const h = Math.max(30, Math.round((altoRel ? r.width * altoRel : r.height) * dpr));
    if (lienzo.width !== w || lienzo.height !== h) { lienzo.width = w; lienzo.height = h; }
    const g = lienzo.getContext("2d");
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, w, h);
    return { g, w, h, k: anchoDiseno ? w / anchoDiseno : dpr };
  }

  const num = (v, d) => Number(v).toLocaleString("es-AR", { minimumFractionDigits: d, maximumFractionDigits: d });

  function texto(g, s, x, y, tam, color, alin, peso, fuente) {
    g.font = (peso || 700) + " " + tam + "px " + (fuente || "ui-monospace, Menlo, monospace");
    g.fillStyle = color; g.textAlign = alin || "center"; g.textBaseline = "middle";
    g.fillText(s, x, y);
  }

  function brillo(g, c, color, r) { if (!c.maximo) { g.shadowColor = color; g.shadowBlur = r; } else g.shadowBlur = 0; }

  /* Inclinómetro semicircular: 0–60°, banda recomendada resaltada, aguja con el valor. */
  function inclinometro(lienzo, valor, bandaMin, bandaMax) {
    const c = colores();
    const { g, w, h, k } = preparar(lienzo, 130 / 220, 220);
    const cx = w / 2, cy = h * 0.9, R = Math.min(w * 0.36, h * 0.68);
    const ang = (d) => Math.PI + (Math.max(0, Math.min(60, d)) / 60) * Math.PI; // 0° izquierda, 60° derecha
    g.lineCap = "round";
    g.lineWidth = 9 * k; g.strokeStyle = c.bg2;
    g.beginPath(); g.arc(cx, cy, R, Math.PI, 2 * Math.PI); g.stroke();
    g.strokeStyle = c.lima; brillo(g, c, c.lima, 8 * k);
    g.beginPath(); g.arc(cx, cy, R, ang(bandaMin), ang(bandaMax)); g.stroke();
    g.shadowBlur = 0;
    g.lineWidth = 1.5 * k; g.strokeStyle = c.tenue;
    for (let d = 0; d <= 60; d += 5) {
      const a = ang(d), l = d % 15 === 0 ? 7 : 4;
      g.beginPath(); g.moveTo(cx + Math.cos(a) * (R + 6 * k), cy + Math.sin(a) * (R + 6 * k));
      g.lineTo(cx + Math.cos(a) * (R + (6 + l) * k), cy + Math.sin(a) * (R + (6 + l) * k)); g.stroke();
      if (d % 30 === 0) texto(g, d + "°", cx + Math.cos(a) * (R + 21 * k), cy + Math.sin(a) * (R + 21 * k) - (d === 30 ? 0 : 6 * k), 10 * k, c.tenue, "center", 600);
    }
    if (valor === null || valor === undefined || isNaN(valor)) { texto(g, "SIN SENSOR", cx, cy - R * 0.4, 12 * k, c.amarillo); return; }
    const enBanda = valor >= bandaMin && valor <= bandaMax;
    const col = enBanda ? c.lima : c.naranja;
    const a = ang(valor);
    g.strokeStyle = col; g.lineWidth = 3 * k; brillo(g, c, col, 10 * k);
    g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.cos(a) * (R - 6 * k), cy + Math.sin(a) * (R - 6 * k)); g.stroke();
    g.shadowBlur = 0;
    g.fillStyle = col; g.beginPath(); g.arc(cx, cy, 5 * k, 0, 2 * Math.PI); g.fill();
    texto(g, num(valor, 1) + "°", cx + R * 0.48, cy - R * 0.22, 17 * k, col);
  }

  /* Nivel de burbuja (rol) + barra de quietud (giro del giróscopo). */
  function nivel(lienzo, rol, giro, giroMax) {
    const c = colores();
    const { g, w, h, k } = preparar(lienzo, 130 / 220, 220);
    const cx = w / 2, cy = h * 0.22, L = w * 0.8, H = 22 * k;
    g.strokeStyle = c.tenue; g.lineWidth = 1.5 * k;
    g.strokeRect(cx - L / 2, cy - H / 2, L, H);
    g.strokeStyle = c.lima;
    const t = (4 / 20) * (L / 2);
    g.beginPath(); g.moveTo(cx - t, cy - H / 2); g.lineTo(cx - t, cy + H / 2); g.moveTo(cx + t, cy - H / 2); g.lineTo(cx + t, cy + H / 2); g.stroke();
    if (rol !== null && rol !== undefined && !isNaN(rol)) {
      const x = cx + Math.max(-1, Math.min(1, rol / 20)) * (L / 2 - H / 2);
      const ok = Math.abs(rol) < 4;
      const col = ok ? c.lima : c.naranja;
      g.fillStyle = col; brillo(g, c, col, 10 * k);
      g.beginPath(); g.arc(x, cy, H * 0.36, 0, 2 * Math.PI); g.fill();
      g.shadowBlur = 0;
      texto(g, "ROL " + num(rol, 1) + "°", cx, h * 0.47, 12 * k, col);
    } else texto(g, "ROL —", cx, h * 0.47, 12 * k, c.amarillo);
    // Quietud
    const by = h * 0.84, bw = w * 0.8, bh = 8 * k, max = giroMax || 6;
    g.fillStyle = c.bg2; g.fillRect(cx - bw / 2, by, bw, bh);
    const f = Math.min(1, (giro || 0) / (2 * max));
    const quieto = (giro || 0) < max;
    g.fillStyle = quieto ? c.lima : c.rojo;
    g.fillRect(cx - bw / 2, by, bw * f, bh);
    g.fillStyle = c.amarillo; g.fillRect(cx - bw / 2 + bw * 0.5 - k, by - 3 * k, 2 * k, bh + 6 * k);
    texto(g, "GIRO " + num(giro || 0, 1) + " °/s", cx, h * 0.69, 11 * k, quieto ? c.lima : c.rojo, "center", 600);
  }

  /* Anillo de progreso (aprendizaje del fondo). */
  function anillo(lienzo, fr, etiqueta) {
    const c = colores();
    const { g, w, h, k } = preparar(lienzo, 1, 160);
    const cx = w / 2, cy = h / 2, R = Math.min(w, h) * 0.4;
    g.lineWidth = 10 * k; g.strokeStyle = c.bg2;
    g.beginPath(); g.arc(cx, cy, R, 0, 2 * Math.PI); g.stroke();
    const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, c.cian); gr.addColorStop(1, c.magenta);
    g.strokeStyle = gr; g.lineCap = "round"; brillo(g, c, c.cian, 12 * k);
    g.beginPath(); g.arc(cx, cy, R, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * Math.max(0.001, Math.min(1, fr))); g.stroke();
    g.shadowBlur = 0;
    texto(g, Math.round(100 * fr) + "%", cx, cy - 6 * k, 22 * k, c.texto);
    texto(g, etiqueta || "", cx, cy + 16 * k, 9 * k, c.tenue, "center", 600);
  }

  /* Cobertura: 36 sectores de 10° (más brillo = más cuadros) y aguja en el ángulo actual. */
  function cobertura(lienzo, sectores, angulo) {
    const c = colores();
    const { g, w, h, k } = preparar(lienzo, 1, 180);
    const cx = w / 2, cy = h / 2, R = Math.min(w, h) * 0.4;
    const maxN = Math.max(4, ...sectores);
    let llenos = 0;
    for (let s = 0; s < 36; s++) {
      const a0 = -Math.PI / 2 + (s * 10 + 0.8) * GRAD, a1 = -Math.PI / 2 + ((s + 1) * 10 - 0.8) * GRAD;
      const n = sectores[s] || 0;
      if (n) llenos++;
      g.lineWidth = 12 * k;
      g.strokeStyle = n ? c.lima : c.bg2;
      g.globalAlpha = n ? 0.45 + 0.55 * Math.min(1, n / maxN) : 1;
      g.beginPath(); g.arc(cx, cy, R, a0, a1); g.stroke();
    }
    g.globalAlpha = 1;
    if (angulo !== null && angulo !== undefined) {
      const a = -Math.PI / 2 + ((((angulo % 360) + 360) % 360) * GRAD);
      g.strokeStyle = c.cian; g.lineWidth = 3 * k; brillo(g, c, c.cian, 10 * k);
      g.beginPath(); g.moveTo(cx + Math.cos(a) * R * 0.55, cy + Math.sin(a) * R * 0.55); g.lineTo(cx + Math.cos(a) * (R + 10 * k), cy + Math.sin(a) * (R + 10 * k)); g.stroke();
      g.shadowBlur = 0;
    }
    const pct = Math.round((100 * llenos) / 36);
    texto(g, pct + "%", cx, cy - 4 * k, 24 * k, pct >= 100 ? c.lima : c.texto);
    texto(g, num(angulo || 0, 0) + "°", cx, cy + 18 * k, 11 * k, c.cian);
  }

  /* Velocímetro de giro (°/s) con banda ideal. */
  function velocimetro(lienzo, w0, bandaMin, bandaMax, max) {
    const c = colores();
    const { g, w, h, k } = preparar(lienzo, 120 / 180, 180);
    const cx = w / 2, cy = h * 0.88, R = Math.min(w * 0.42, h * 0.8);
    const M = max || 40;
    const ang = (v) => Math.PI + (Math.max(0, Math.min(M, v)) / M) * Math.PI;
    g.lineCap = "butt"; g.lineWidth = 10 * k;
    g.strokeStyle = c.bg2; g.beginPath(); g.arc(cx, cy, R, Math.PI, 2 * Math.PI); g.stroke();
    g.strokeStyle = c.amarillo; g.beginPath(); g.arc(cx, cy, R, ang(0), ang(bandaMin)); g.stroke();
    g.strokeStyle = c.lima; g.beginPath(); g.arc(cx, cy, R, ang(bandaMin), ang(bandaMax)); g.stroke();
    g.strokeStyle = c.rojo; g.beginPath(); g.arc(cx, cy, R, ang(bandaMax), ang(M)); g.stroke();
    const v = Math.abs(w0 || 0);
    const col = v < bandaMin ? c.amarillo : v > bandaMax ? c.rojo : c.lima;
    const a = ang(v);
    g.strokeStyle = c.texto; g.lineWidth = 3 * k; brillo(g, c, col, 10 * k);
    g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.cos(a) * (R + 4 * k), cy + Math.sin(a) * (R + 4 * k)); g.stroke();
    g.shadowBlur = 0;
    texto(g, num(v, 1), cx, cy - R * 0.45, 20 * k, col);
    texto(g, "°/s", cx, cy - R * 0.45 + 16 * k, 9 * k, c.tenue, "center", 600);
  }

  /* Gráfico de telemetría: varias series con escala propia. */
  function grafico(lienzo, series) {
    const c = colores();
    const r = lienzo.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(60, Math.round(r.width * dpr)), h = Math.max(40, Math.round(r.height * dpr));
    if (lienzo.width !== w || lienzo.height !== h) { lienzo.width = w; lienzo.height = h; }
    const g = lienzo.getContext("2d");
    g.clearRect(0, 0, w, h);
    g.strokeStyle = c.bg2; g.lineWidth = 1;
    for (let i = 1; i < 4; i++) { g.beginPath(); g.moveTo(0, (h * i) / 4); g.lineTo(w, (h * i) / 4); g.stroke(); }
    for (const s of series) {
      const d = s.datos;
      if (d.length < 2) continue;
      let mn = s.min, mx = s.max;
      if (mn === undefined || mx === undefined) { mn = Math.min(...d); mx = Math.max(...d); if (mx - mn < 1e-6) { mx += 1; mn -= 1; } }
      g.strokeStyle = c[s.color] || s.color; g.lineWidth = 1.6 * dpr; g.beginPath();
      for (let i = 0; i < d.length; i++) {
        const x = (i / (d.length - 1)) * w, y = h - 4 * dpr - ((d[i] - mn) / (mx - mn)) * (h - 8 * dpr);
        if (i) g.lineTo(x, y); else g.moveTo(x, y);
      }
      g.stroke();
    }
  }

  /* ---------- Capa sobre la cámara ----------
   * d: {W, H, rect (área del video en px de lienzo), paso, base, ultimo, mascara, mw, mh,
   *     cam (Camara deserializada) , rol, radioAnillo, sectores, theta}
   */
  function capa(lienzo, d) {
    const c = colores();
    const r = lienzo.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(r.width * dpr), h = Math.round(r.height * dpr);
    if (lienzo.width !== w || lienzo.height !== h) { lienzo.width = w; lienzo.height = h; }
    const g = lienzo.getContext("2d");
    g.clearRect(0, 0, w, h);
    if (!d || !d.W) return;
    const rv = d.rect; // en px CSS relativos al lienzo
    const ox = rv.x * dpr, oy = rv.y * dpr, sx = (rv.w * dpr) / d.W, sy = (rv.h * dpr) / d.H;
    const P = (u, v) => [ox + (u + 0.5) * sx, oy + (v + 0.5) * sy];
    const k = dpr;

    // Esquinas del encuadre.
    g.strokeStyle = c.cian; g.lineWidth = 2 * k; g.globalAlpha = 0.85;
    const L = 22 * k, x0 = ox + 6 * k, y0 = oy + 6 * k, x1 = ox + rv.w * dpr - 6 * k, y1 = oy + rv.h * dpr - 6 * k;
    g.beginPath();
    g.moveTo(x0, y0 + L); g.lineTo(x0, y0); g.lineTo(x0 + L, y0);
    g.moveTo(x1 - L, y0); g.lineTo(x1, y0); g.lineTo(x1, y0 + L);
    g.moveTo(x0, y1 - L); g.lineTo(x0, y1); g.lineTo(x0 + L, y1);
    g.moveTo(x1 - L, y1); g.lineTo(x1, y1); g.lineTo(x1, y1 - L);
    g.stroke();
    g.globalAlpha = 1;

    // Horizonte artificial (paso de encuadre).
    if (d.paso <= 1 && d.rol !== null && d.rol !== undefined && !isNaN(d.rol)) {
      const cx = ox + (rv.w * dpr) / 2, cy = oy + (rv.h * dpr) / 2, a = -d.rol * GRAD, Lh = rv.w * dpr * 0.32;
      const ok = Math.abs(d.rol) < 4;
      g.strokeStyle = ok ? c.lima : c.naranja; g.lineWidth = 2 * k; g.setLineDash([10 * k, 6 * k]);
      g.beginPath(); g.moveTo(cx - Math.cos(a) * Lh, cy - Math.sin(a) * Lh); g.lineTo(cx + Math.cos(a) * Lh, cy + Math.sin(a) * Lh); g.stroke();
      g.setLineDash([]);
      g.beginPath(); g.moveTo(cx - 8 * k, cy); g.lineTo(cx + 8 * k, cy); g.moveTo(cx, cy - 8 * k); g.lineTo(cx, cy + 8 * k); g.stroke();
    }

    // Silueta del objeto.
    if (d.mascara && d.paso >= 3 && d.paso <= 4) {
      const kx = d.W / d.mw, ky = d.H / d.mh;
      g.fillStyle = c.magenta; g.globalAlpha = 0.28;
      for (let y = 0; y < d.mh; y++) {
        let x = 0;
        while (x < d.mw) {
          if (!d.mascara[y * d.mw + x]) { x++; continue; }
          let x2 = x;
          while (x2 < d.mw && d.mascara[y * d.mw + x2]) x2++;
          const a = P(x * kx - 0.5, y * ky - 0.5);
          g.fillRect(a[0], a[1], (x2 - x) * kx * sx + 0.5, ky * sy + 0.5);
          x = x2;
        }
      }
      g.globalAlpha = 1;
      // Contorno (celdas de borde).
      g.fillStyle = c.magenta;
      for (let y = 0; y < d.mh; y++) for (let x = 0; x < d.mw; x++) {
        const i = y * d.mw + x;
        if (!d.mascara[i]) continue;
        const borde = x === 0 || y === 0 || x === d.mw - 1 || y === d.mh - 1 || !d.mascara[i - 1] || !d.mascara[i + 1] || !d.mascara[i - d.mw] || !d.mascara[i + d.mw];
        if (!borde) continue;
        const a = P(x * kx - 0.5, y * ky - 0.5);
        g.fillRect(a[0], a[1], Math.max(1.5 * k, kx * sx * 0.6), Math.max(1.5 * k, ky * sy * 0.6));
      }
      // Caja con cotas en píxeles.
      const u = d.ultimo;
      if (u && u.area > 0 && u.caja) {
        const a = P(u.caja[0] - 0.5, u.caja[1] - 0.5), b = P(u.caja[2] + 0.5, u.caja[3] + 0.5);
        g.strokeStyle = u.tocaBorde ? c.rojo : c.magenta; g.lineWidth = 1.5 * k;
        const t = 10 * k;
        g.beginPath();
        g.moveTo(a[0], a[1] + t); g.lineTo(a[0], a[1]); g.lineTo(a[0] + t, a[1]);
        g.moveTo(b[0] - t, a[1]); g.lineTo(b[0], a[1]); g.lineTo(b[0], a[1] + t);
        g.moveTo(a[0], b[1] - t); g.lineTo(a[0], b[1]); g.lineTo(a[0] + t, b[1]);
        g.moveTo(b[0] - t, b[1]); g.lineTo(b[0], b[1]); g.lineTo(b[0], b[1] - t);
        g.stroke();
        texto(g, "OBJ " + (u.caja[2] - u.caja[0] + 1) + "×" + (u.caja[3] - u.caja[1] + 1) + " px", a[0], a[1] - 9 * k, 10 * k, u.tocaBorde ? c.rojo : c.magenta, "left");
      }
    }

    // Anillo de cobertura en realidad aumentada, sobre el plano de la base (gira con la base).
    if (d.cam && d.paso >= 3 && d.paso <= 4 && d.ultimo && d.ultimo.pose && window.Camara) {
      anilloAR(g, c, d, P, k);
    }

    // Puntos seguidos y eje de la base.
    const u = d.ultimo;
    if (u && u.puntos && d.paso >= 3 && d.paso <= 4) {
      const pts = u.puntos;
      for (let i = 0; i < pts.length; i += 3) {
        const a = P(pts[i], pts[i + 1]), tipo = pts[i + 2];
        if (tipo === 2) { g.fillStyle = c.magenta; g.fillRect(a[0] - 1.5 * k, a[1] - 1.5 * k, 3 * k, 3 * k); }
        else if (tipo === 1) {
          g.strokeStyle = c.cian; g.lineWidth = 1.2 * k;
          g.beginPath(); g.moveTo(a[0] - 3 * k, a[1]); g.lineTo(a[0] + 3 * k, a[1]); g.moveTo(a[0], a[1] - 3 * k); g.lineTo(a[0], a[1] + 3 * k); g.stroke();
        } else { g.fillStyle = c.amarillo; g.globalAlpha = 0.6; g.fillRect(a[0] - k, a[1] - k, 2 * k, 2 * k); g.globalAlpha = 1; }
      }
      if (u.eje) {
        const a = P(u.eje[0], u.eje[1]), b = P(u.eje[2], u.eje[3]);
        g.strokeStyle = c.lima; g.lineWidth = 1.5 * k; g.setLineDash([6 * k, 4 * k]);
        g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke(); g.setLineDash([]);
      }
    }

    // Retícula del centro de la base.
    if (d.base) {
      const a = P(d.base[0], d.base[1]);
      g.strokeStyle = c.lima; g.lineWidth = 2 * k; brillo(g, c, c.lima, 8 * k);
      g.beginPath(); g.arc(a[0], a[1], 11 * k, 0, 2 * Math.PI);
      g.moveTo(a[0] - 18 * k, a[1]); g.lineTo(a[0] - 5 * k, a[1]); g.moveTo(a[0] + 5 * k, a[1]); g.lineTo(a[0] + 18 * k, a[1]);
      g.moveTo(a[0], a[1] - 18 * k); g.lineTo(a[0], a[1] - 5 * k); g.moveTo(a[0], a[1] + 5 * k); g.lineTo(a[0], a[1] + 18 * k);
      g.stroke(); g.shadowBlur = 0;
      if (d.paso <= 2) texto(g, "CENTRO BASE", a[0] + 22 * k, a[1] - 12 * k, 10 * k, c.lima, "left");
    } else if (d.paso === 1) {
      const cx = ox + (rv.w * dpr) / 2, cy = oy + rv.h * dpr * 0.62;
      texto(g, "TOCÁ EL CENTRO DE LA BASE", cx, cy, 12 * k, c.amarillo);
    }
  }

  function anilloAR(g, c, d, P, k) {
    const C = window.Camara, cam = d.cam, u = d.ultimo;
    const t = [u.pose.tx, 0, u.pose.tz];
    let cw = [cam.C[0] - t[0], 0, cam.C[2] - t[2]];
    const n = Math.hypot(cw[0], cw[2]) || 1;
    cw = [cw[0] / n, 0, cw[2] / n];
    const r = d.radioAnillo || 0.3;
    const fiAhora = (u.thetaGrados || 0) * GRAD;
    const sect = d.sectores || [];
    const punto = (fi) => {
      const a = fiAhora - fi, ca = Math.cos(a), sa = Math.sin(a);
      const dx = ca * cw[0] + sa * cw[2], dz = -sa * cw[0] + ca * cw[2];
      const q = C.proyectarMundo(cam, [t[0] + r * dx, 0, t[2] + r * dz]);
      return q[2] > 0 ? P(q[0], q[1]) : null;
    };
    const maxN = Math.max(3, ...sect);
    for (let s = 0; s < 36; s++) {
      const fi0 = (s * 10 + 1) * GRAD, fi1 = ((s + 1) * 10 - 1) * GRAD;
      const nS = sect[s] || 0;
      g.beginPath();
      let ok = true;
      for (let j = 0; j <= 4; j++) {
        const p = punto(fi0 + ((fi1 - fi0) * j) / 4);
        if (!p) { ok = false; break; }
        if (j) g.lineTo(p[0], p[1]); else g.moveTo(p[0], p[1]);
      }
      if (!ok) continue;
      g.lineWidth = (nS ? 5 : 3) * k;
      g.strokeStyle = nS ? c.lima : c.magenta;
      g.globalAlpha = nS ? 0.5 + 0.5 * Math.min(1, nS / maxN) : 0.35;
      g.stroke();
    }
    g.globalAlpha = 1;
    // Marca del sector que la cámara está viendo ahora.
    const pa = punto(fiAhora - 4 * GRAD), pb = punto(fiAhora + 4 * GRAD);
    if (pa && pb) {
      g.strokeStyle = c.cian; g.lineWidth = 7 * k; brillo(g, c, c.cian, 10 * k);
      g.beginPath(); g.moveTo(pa[0], pa[1]); g.lineTo(pb[0], pb[1]); g.stroke(); g.shadowBlur = 0;
    }
  }

  window.HUD = { colores, inclinometro, nivel, anillo, cobertura, velocimetro, grafico, capa };
})();
