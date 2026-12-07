/* vista.js — Vista previa 3D mínima (rasterizador por software con z-buffer).
 * Arrastrar = girar. Pellizco/rueda = acercar. (El O2 la reemplaza por un visor completo.)
 */
(() => {
  "use strict";

  function crear(lienzo) {
    let malla = null, yaw = 0.6, pitch = 0.35, zoom = 1, pendiente = false;
    let cx = 0, cy = 0, cz = 0, radio = 1;
    const ctx = lienzo.getContext("2d");

    function ajustarTam() {
      const r = lienzo.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.max(64, Math.round(r.width * dpr)), h = Math.max(64, Math.round(r.height * dpr));
      if (lienzo.width !== w || lienzo.height !== h) { lienzo.width = w; lienzo.height = h; }
    }

    function mostrar(m) {
      malla = m;
      const P = m.pos;
      let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], P[i + k]); max[k] = Math.max(max[k], P[i + k]); }
      cx = (min[0] + max[0]) / 2; cy = (min[1] + max[1]) / 2; cz = (min[2] + max[2]) / 2;
      radio = 0.5 * Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) || 1;
      pedir();
    }

    function pedir() { if (!pendiente) { pendiente = true; requestAnimationFrame(dibujar); } }

    function dibujar() {
      pendiente = false;
      ajustarTam();
      const W = lienzo.width, H = lienzo.height;
      const img = ctx.createImageData(W, H);
      const d = img.data;
      for (let i = 0; i < W * H; i++) { d[4 * i] = 8; d[4 * i + 1] = 10; d[4 * i + 2] = 18; d[4 * i + 3] = 255; }
      if (!malla) { ctx.putImageData(img, 0, 0); return; }
      const P = malla.pos, T = malla.tri, C = malla.color, nv = P.length / 3;
      const cyw = Math.cos(yaw), syw = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
      const esc = 0.45 * Math.min(W, H) / radio * zoom;
      const X = new Float32Array(nv), Y = new Float32Array(nv), Z = new Float32Array(nv);
      for (let v = 0; v < nv; v++) {
        const x = P[3 * v] - cx, y = P[3 * v + 1] - cy, z = P[3 * v + 2] - cz;
        const x1 = cyw * x + syw * z, z1 = -syw * x + cyw * z;
        const y2 = cp * y - sp * z1, z2 = sp * y + cp * z1;
        X[v] = W / 2 + esc * x1; Y[v] = H / 2 - esc * y2; Z[v] = z2;
      }
      const zb = new Float32Array(W * H).fill(-Infinity);
      const L = [0.35, 0.75, 0.55];
      for (let t = 0; t < T.length; t += 3) {
        const a = T[t], b = T[t + 1], c = T[t + 2];
        const ax = X[a], ay = Y[a], bx = X[b], by = Y[b], cx2 = X[c], cy2 = Y[c];
        const area = (bx - ax) * (cy2 - ay) - (by - ay) * (cx2 - ax);
        if (area >= 0) continue; // cara trasera (Y de pantalla invertido)
        // Normal en espacio de vista para el sombreado.
        const ux = bx - ax, uy = -(by - ay), uz = Z[b] - Z[a], vx = cx2 - ax, vy = -(cy2 - ay), vz = Z[c] - Z[a];
        let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
        const luz = 0.3 + 0.7 * Math.abs(nx * L[0] + ny * L[1] + nz * L[2]);
        let r = 120, g = 230, bl = 255;
        if (C) { r = (C[3 * a] + C[3 * b] + C[3 * c]) / 3; g = (C[3 * a + 1] + C[3 * b + 1] + C[3 * c + 1]) / 3; bl = (C[3 * a + 2] + C[3 * b + 2] + C[3 * c + 2]) / 3; }
        r *= luz; g *= luz; bl *= luz;
        const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx2))), x1 = Math.min(W - 1, Math.ceil(Math.max(ax, bx, cx2)));
        const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy2))), y1 = Math.min(H - 1, Math.ceil(Math.max(ay, by, cy2)));
        const den = (by - cy2) * (ax - cx2) + (cx2 - bx) * (ay - cy2);
        if (Math.abs(den) < 1e-9) continue;
        for (let y = y0; y <= y1; y++) {
          for (let x = x0; x <= x1; x++) {
            const l1 = ((by - cy2) * (x - cx2) + (cx2 - bx) * (y - cy2)) / den;
            const l2 = ((cy2 - ay) * (x - cx2) + (ax - cx2) * (y - cy2)) / den;
            const l3 = 1 - l1 - l2;
            if (l1 < 0 || l2 < 0 || l3 < 0) continue;
            const z = l1 * Z[a] + l2 * Z[b] + l3 * Z[c];
            const i = y * W + x;
            if (z <= zb[i]) continue;
            zb[i] = z;
            d[4 * i] = r; d[4 * i + 1] = g; d[4 * i + 2] = bl;
          }
        }
      }
      ctx.putImageData(img, 0, 0);
    }

    // Interacción.
    let arr = null, dist0 = 0;
    lienzo.addEventListener("pointerdown", (ev) => { arr = [ev.clientX, ev.clientY]; lienzo.setPointerCapture(ev.pointerId); });
    lienzo.addEventListener("pointermove", (ev) => {
      if (!arr) return;
      yaw += (ev.clientX - arr[0]) * 0.01;
      pitch = Math.max(-1.5, Math.min(1.5, pitch + (ev.clientY - arr[1]) * 0.01));
      arr = [ev.clientX, ev.clientY];
      pedir();
    });
    lienzo.addEventListener("pointerup", () => { arr = null; });
    lienzo.addEventListener("wheel", (ev) => { ev.preventDefault(); zoom = Math.max(0.3, Math.min(5, zoom * Math.exp(-ev.deltaY * 0.001))); pedir(); }, { passive: false });
    lienzo.addEventListener("touchmove", (ev) => {
      if (ev.touches.length !== 2) return;
      const d = Math.hypot(ev.touches[0].clientX - ev.touches[1].clientX, ev.touches[0].clientY - ev.touches[1].clientY);
      if (dist0) { zoom = Math.max(0.3, Math.min(5, zoom * d / dist0)); pedir(); }
      dist0 = d;
    }, { passive: true });
    lienzo.addEventListener("touchend", () => { dist0 = 0; });
    window.addEventListener("resize", pedir);

    // PNG de la vista actual (miniatura del 3MF).
    function miniaturaPng() {
      return new Promise((res) => {
        const c = document.createElement("canvas");
        c.width = 256; c.height = 256;
        const k = Math.min(256 / lienzo.width, 256 / lienzo.height);
        const w = lienzo.width * k, h = lienzo.height * k;
        const cx2 = c.getContext("2d");
        cx2.fillStyle = "#080a12"; cx2.fillRect(0, 0, 256, 256);
        cx2.drawImage(lienzo, (256 - w) / 2, (256 - h) / 2, w, h);
        c.toBlob((b) => (b ? b.arrayBuffer().then(res) : res(null)), "image/png");
      });
    }

    return { mostrar, dibujar: pedir, miniaturaPng };
  }

  window.Vista = { crear };
})();
