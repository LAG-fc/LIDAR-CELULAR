/* visor3d.js — Visor 3D WebGL del modelo escaneado (sin bibliotecas).
 * Modos: color por vértice, sólido técnico, normales (RGB). Capas: alambre, nube de puntos
 * triangulados, órbita de cámaras, grilla en mm y caja de cotas. Gestos: arrastrar = girar,
 * pellizcar/rueda = acercar, dos dedos = desplazar, doble toque = centrar.
 * Coordenadas: las de la base (Y arriba), como las entrega el worker.
 */
(() => {
  "use strict";

  // ---------- Matrices 4×4 (columna mayor, como espera WebGL) ----------
  function mul(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
      o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
    return o;
  }
  function perspectiva(fov, asp, n, f) {
    const t = 1 / Math.tan(fov / 2), o = new Float32Array(16);
    o[0] = t / asp; o[5] = t; o[10] = (f + n) / (n - f); o[11] = -1; o[14] = (2 * f * n) / (n - f);
    return o;
  }
  function mirar(ojo, obj, arr) {
    let zx = ojo[0] - obj[0], zy = ojo[1] - obj[1], zz = ojo[2] - obj[2];
    let l = Math.hypot(zx, zy, zz); zx /= l; zy /= l; zz /= l;
    let xx = arr[1] * zz - arr[2] * zy, xy = arr[2] * zx - arr[0] * zz, xz = arr[0] * zy - arr[1] * zx;
    l = Math.hypot(xx, xy, xz) || 1; xx /= l; xy /= l; xz /= l;
    const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
    return new Float32Array([
      xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0,
      -(xx * ojo[0] + xy * ojo[1] + xz * ojo[2]), -(yx * ojo[0] + yy * ojo[1] + yz * ojo[2]), -(zx * ojo[0] + zy * ojo[1] + zz * ojo[2]), 1
    ]);
  }

  const VS_MALLA = `
    attribute vec3 p; attribute vec3 n; attribute vec3 c;
    uniform mat4 mvp; uniform mat4 mv; uniform mat3 nm;
    varying vec3 vn; varying vec3 vno; varying vec3 vc; varying vec3 vp;
    void main() {
      vec4 q = mv * vec4(p, 1.0);
      vp = q.xyz; vn = nm * n; vno = n; vc = c;
      gl_Position = mvp * vec4(p, 1.0);
    }`;
  const FS_MALLA = `
    precision mediump float;
    uniform int modo; uniform vec3 borde;
    varying vec3 vn; varying vec3 vno; varying vec3 vc; varying vec3 vp;
    void main() {
      vec3 N = normalize(vn);
      vec3 V = normalize(-vp);
      if (dot(N, V) < 0.0) N = -N;
      vec3 L1 = normalize(vec3(0.35, 0.7, 0.6));
      vec3 L2 = normalize(vec3(-0.6, -0.2, 0.4));
      float d = max(dot(N, L1), 0.0) * 0.75 + max(dot(N, L2), 0.0) * 0.25;
      vec3 base = vc;
      if (modo == 1) base = vec3(0.64, 0.72, 0.88);
      if (modo == 2) base = normalize(vno) * 0.5 + 0.5;
      float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0);
      vec3 col = modo == 2 ? base * (0.55 + 0.45 * d) : base * (0.30 + 0.75 * d) + borde * rim * 0.6;
      gl_FragColor = vec4(col, 1.0);
    }`;
  const VS_LINEA = `
    attribute vec3 p; uniform mat4 mvp; uniform float tam;
    void main() { gl_Position = mvp * vec4(p, 1.0); gl_PointSize = tam; }`;
  const FS_LINEA = `
    precision mediump float; uniform vec4 col;
    void main() { gl_FragColor = col; }`;

  function programa(gl, vs, fs) {
    const s = (tipo, src) => {
      const o = gl.createShader(tipo); gl.shaderSource(o, src); gl.compileShader(o);
      if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o));
      return o;
    };
    const p = gl.createProgram();
    gl.attachShader(p, s(gl.VERTEX_SHADER, vs)); gl.attachShader(p, s(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return p;
  }

  function hexARgb(h, a) {
    const m = /^#?([0-9a-f]{6})$/i.exec((h || "").trim());
    const v = m ? parseInt(m[1], 16) : 0x00e5ff;
    return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255, a === undefined ? 1 : a];
  }

  function crear(lienzo) {
    const gl = lienzo.getContext("webgl", { antialias: true, preserveDrawingBuffer: true, alpha: false });
    if (!gl) return null;
    const u32 = !!gl.getExtension("OES_element_index_uint");
    let pM, pL;
    try { pM = programa(gl, VS_MALLA, FS_MALLA); pL = programa(gl, VS_LINEA, FS_LINEA); } catch (e) { console.error(e); return null; }
    const loc = {
      p: gl.getAttribLocation(pM, "p"), n: gl.getAttribLocation(pM, "n"), c: gl.getAttribLocation(pM, "c"),
      mvp: gl.getUniformLocation(pM, "mvp"), mv: gl.getUniformLocation(pM, "mv"), nm: gl.getUniformLocation(pM, "nm"),
      modo: gl.getUniformLocation(pM, "modo"), borde: gl.getUniformLocation(pM, "borde"),
      lp: gl.getAttribLocation(pL, "p"), lmvp: gl.getUniformLocation(pL, "mvp"), lcol: gl.getUniformLocation(pL, "col"), ltam: gl.getUniformLocation(pL, "tam")
    };
    const est = {
      modo: 0, capas: { alambre: false, nube: false, orbita: false, caja: true, giro: true },
      yaw: 0.7, pitch: 0.42, zoom: 1, objetivo: [0, 0, 0], centro: [0, 0, 0], radio: 1, radioOrbita: 0,
      mmPorUnidad: 0, sucio: true, interactuando: 0
    };
    const buf = {};
    let nTri = 0, nIdx = 0, tipoIdx = gl.UNSIGNED_SHORT, nAristas = 0, nNube = 0, nOrbita = 0, nGrilla = 0, nGrillaMayor = 0, nCaja = 0;
    let caja = null;

    function bufArr(datos, objetivo) {
      const b = gl.createBuffer();
      gl.bindBuffer(objetivo || gl.ARRAY_BUFFER, b);
      gl.bufferData(objetivo || gl.ARRAY_BUFFER, datos, gl.STATIC_DRAW);
      return b;
    }
    function liberar() { for (const k in buf) { gl.deleteBuffer(buf[k]); delete buf[k]; } }

    function cargar(d) {
      liberar();
      const P = d.pos, T = d.tri, nv = P.length / 3;
      // Normales de vértice.
      const N = new Float32Array(P.length);
      for (let t = 0; t < T.length; t += 3) {
        const a = T[t], b = T[t + 1], c = T[t + 2];
        const ux = P[3 * b] - P[3 * a], uy = P[3 * b + 1] - P[3 * a + 1], uz = P[3 * b + 2] - P[3 * a + 2];
        const vx = P[3 * c] - P[3 * a], vy = P[3 * c + 1] - P[3 * a + 1], vz = P[3 * c + 2] - P[3 * a + 2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        for (const v of [a, b, c]) { N[3 * v] += nx; N[3 * v + 1] += ny; N[3 * v + 2] += nz; }
      }
      for (let i = 0; i < N.length; i += 3) { const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1; N[i] /= l; N[i + 1] /= l; N[i + 2] /= l; }
      let C = d.color;
      if (!C) { C = new Uint8Array(P.length); C.fill(170); }
      buf.pos = bufArr(P instanceof Float32Array ? P : Float32Array.from(P));
      buf.nor = bufArr(N);
      buf.col = bufArr(C instanceof Uint8Array ? C : Uint8Array.from(C));
      // Índices (si no hay Uint32 y hay más de 65 535 vértices, se dibuja sin índices).
      if (u32 || nv <= 65535) {
        tipoIdx = nv > 65535 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
        buf.idx = bufArr(nv > 65535 ? Uint32Array.from(T) : Uint16Array.from(T), gl.ELEMENT_ARRAY_BUFFER);
        nIdx = T.length;
      } else nIdx = 0;
      nTri = T.length / 3;
      // Aristas únicas para el alambre.
      const vistas = new Set(), ar = [];
      for (let t = 0; t < T.length; t += 3) for (let e = 0; e < 3; e++) {
        const a = T[t + e], b = T[t + (e + 1) % 3];
        const k = a < b ? a * 4294967296 + b : b * 4294967296 + a;
        if (!vistas.has(k)) { vistas.add(k); ar.push(a, b); }
      }
      if (u32 || nv <= 65535) { buf.ari = bufArr(nv > 65535 ? Uint32Array.from(ar) : Uint16Array.from(ar), gl.ELEMENT_ARRAY_BUFFER); nAristas = ar.length; }
      // Caja envolvente.
      const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) { if (P[i + k] < mn[k]) mn[k] = P[i + k]; if (P[i + k] > mx[k]) mx[k] = P[i + k]; }
      caja = { mn, mx };
      est.centro = [(mn[0] + mx[0]) / 2, (mn[1] + mx[1]) / 2, (mn[2] + mx[2]) / 2];
      est.radio = 0.5 * Math.hypot(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]) || 1;
      const cj = [];
      const v = (i) => [i & 1 ? mx[0] : mn[0], i & 2 ? mx[1] : mn[1], i & 4 ? mx[2] : mn[2]];
      for (const [a, b] of [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]]) cj.push(...v(a), ...v(b));
      buf.caja = bufArr(Float32Array.from(cj)); nCaja = 24;
      // Nube y órbita.
      if (d.nube && d.nube.length) { buf.nube = bufArr(Float32Array.from(d.nube)); nNube = d.nube.length / 3; } else nNube = 0;
      if (d.camaras && d.camaras.length) {
        const cam = Array.from(d.camaras);
        // Ordena por ángulo alrededor del eje para dibujar la órbita como una línea.
        const pts = [];
        for (let i = 0; i < cam.length; i += 3) pts.push([cam[i], cam[i + 1], cam[i + 2]]);
        pts.sort((a, b) => Math.atan2(a[2], a[0]) - Math.atan2(b[2], b[0]));
        const lin = [];
        pts.forEach((p) => lin.push(...p));
        if (pts.length) lin.push(...pts[0]);
        buf.orb = bufArr(Float32Array.from(lin)); nOrbita = pts.length + 1;
        est.radioOrbita = Math.max(...pts.map((p) => Math.hypot(p[0] - est.centro[0], p[1] - est.centro[1], p[2] - est.centro[2])));
      } else nOrbita = 0;
      grilla();
      reiniciar();
    }

    // Grilla del plano de la base: separación "redonda" en mm si ya se conoce la escala.
    function grilla() {
      if (!caja) return;
      const R = Math.max(est.radio * 1.6, 0.05);
      let paso = R / 8, mayor = 5;
      if (est.mmPorUnidad > 0) {
        const mm = [1, 2, 5, 10, 20, 50, 100, 200, 500];
        const ladoMm = 2 * R * est.mmPorUnidad;
        let p = mm.find((x) => ladoMm / x <= 24) || 500;
        paso = p / est.mmPorUnidad;
        mayor = p < 10 ? 10 / p : 5;
      }
      const n = Math.ceil(R / paso), lin = [], linM = [];
      const cx = est.centro[0], cz = est.centro[2];
      const x0 = Math.round(cx / paso) * paso, z0 = Math.round(cz / paso) * paso;
      for (let i = -n; i <= n; i++) {
        const dest = Math.round(Math.abs((x0 + i * paso) / paso)) % mayor === 0 ? linM : lin;
        dest.push(x0 + i * paso, 0, z0 - n * paso, x0 + i * paso, 0, z0 + n * paso);
        const dest2 = Math.round(Math.abs((z0 + i * paso) / paso)) % mayor === 0 ? linM : lin;
        dest2.push(x0 - n * paso, 0, z0 + i * paso, x0 + n * paso, 0, z0 + i * paso);
      }
      if (buf.gri) gl.deleteBuffer(buf.gri);
      if (buf.griM) gl.deleteBuffer(buf.griM);
      buf.gri = bufArr(Float32Array.from(lin)); nGrilla = lin.length / 3;
      buf.griM = bufArr(Float32Array.from(linM)); nGrillaMayor = linM.length / 3;
      est.pasoGrillaMm = est.mmPorUnidad > 0 ? paso * est.mmPorUnidad : 0;
      est.sucio = true;
    }

    function reiniciar() {
      est.yaw = 0.7; est.pitch = 0.42; est.zoom = 1;
      est.objetivo = est.centro.slice();
      est.sucio = true;
    }

    function ajustarTam() {
      const r = lienzo.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.max(64, Math.round(r.width * dpr)), h = Math.max(64, Math.round(r.height * dpr));
      if (lienzo.width !== w || lienzo.height !== h) { lienzo.width = w; lienzo.height = h; est.sucio = true; }
    }

    function linea(b, n, modoGl, color, tam) {
      gl.useProgram(pL);
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.enableVertexAttribArray(loc.lp);
      gl.vertexAttribPointer(loc.lp, 3, gl.FLOAT, false, 0, 0);
      gl.uniform4fv(loc.lcol, color);
      gl.uniform1f(loc.ltam, tam || 1);
      gl.drawArrays(modoGl, 0, n);
      gl.disableVertexAttribArray(loc.lp);
    }

    function dibujar() {
      ajustarTam();
      const W = lienzo.width, H = lienzo.height;
      gl.viewport(0, 0, W, H);
      const C = window.HUD ? window.HUD.colores() : {};
      const fondo = C.maximo ? [0, 0, 0] : [0.016, 0.024, 0.067];
      gl.clearColor(fondo[0], fondo[1], fondo[2], 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      if (!buf.pos) return;
      gl.enable(gl.DEPTH_TEST);
      const R = est.capas.orbita && est.radioOrbita ? Math.max(est.radio, est.radioOrbita * 0.8) : est.radio;
      const dist = (R * 2.7) / est.zoom;
      const o = est.objetivo, cp = Math.cos(est.pitch);
      const ojo = [o[0] + dist * cp * Math.sin(est.yaw), o[1] + dist * Math.sin(est.pitch), o[2] + dist * cp * Math.cos(est.yaw)];
      const V = mirar(ojo, o, [0, 1, 0]);
      const Pm = perspectiva(38 * Math.PI / 180, W / H, dist / 100, dist * 20);
      const MVP = mul(Pm, V);
      const NM = new Float32Array([V[0], V[1], V[2], V[4], V[5], V[6], V[8], V[9], V[10]]);
      // Grilla.
      if (buf.gri) {
        gl.depthMask(false); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.useProgram(pL); gl.uniformMatrix4fv(loc.lmvp, false, MVP);
        linea(buf.gri, nGrilla, gl.LINES, hexARgb(C.cian, 0.10));
        linea(buf.griM, nGrillaMayor, gl.LINES, hexARgb(C.cian, 0.28));
        gl.depthMask(true); gl.disable(gl.BLEND);
      }
      // Malla.
      gl.useProgram(pM);
      gl.uniformMatrix4fv(loc.mvp, false, MVP);
      gl.uniformMatrix4fv(loc.mv, false, V);
      gl.uniformMatrix3fv(loc.nm, false, NM);
      gl.uniform1i(loc.modo, est.modo);
      gl.uniform3fv(loc.borde, hexARgb(C.cian).slice(0, 3));
      gl.bindBuffer(gl.ARRAY_BUFFER, buf.pos); gl.enableVertexAttribArray(loc.p); gl.vertexAttribPointer(loc.p, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf.nor); gl.enableVertexAttribArray(loc.n); gl.vertexAttribPointer(loc.n, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf.col); gl.enableVertexAttribArray(loc.c); gl.vertexAttribPointer(loc.c, 3, gl.UNSIGNED_BYTE, true, 0, 0);
      gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1, 1);
      if (buf.idx) { gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buf.idx); gl.drawElements(gl.TRIANGLES, nIdx, tipoIdx, 0); }
      gl.disable(gl.POLYGON_OFFSET_FILL);
      gl.disableVertexAttribArray(loc.p); gl.disableVertexAttribArray(loc.n); gl.disableVertexAttribArray(loc.c);
      gl.useProgram(pL); gl.uniformMatrix4fv(loc.lmvp, false, MVP);
      // Alambre.
      if (est.capas.alambre && buf.ari) {
        gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.bindBuffer(gl.ARRAY_BUFFER, buf.pos); gl.enableVertexAttribArray(loc.lp); gl.vertexAttribPointer(loc.lp, 3, gl.FLOAT, false, 0, 0);
        gl.uniform4fv(loc.lcol, hexARgb(C.cian, 0.22)); gl.uniform1f(loc.ltam, 1);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buf.ari);
        gl.drawElements(gl.LINES, nAristas, tipoIdx, 0);
        gl.disableVertexAttribArray(loc.lp);
        gl.disable(gl.BLEND);
      }
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (est.capas.nube && buf.nube) linea(buf.nube, nNube, gl.POINTS, hexARgb(C.magenta), 3.5 * dpr);
      if (est.capas.orbita && buf.orb) {
        linea(buf.orb, nOrbita, gl.LINE_STRIP, hexARgb(C.lima, 0.9));
        linea(buf.orb, nOrbita - 1, gl.POINTS, hexARgb(C.amarillo), 3 * dpr);
      }
      if (est.capas.caja && buf.caja) linea(buf.caja, nCaja, gl.LINES, hexARgb(C.amarillo, 0.85));
      est.sucio = false;
    }

    let rafId = 0, vivo = true;
    function bucle() {
      if (!vivo) return;
      if (est.capas.giro && est.interactuando === 0 && buf.pos) { est.yaw += 0.006; est.sucio = true; }
      if (est.sucio) dibujar();
      rafId = requestAnimationFrame(bucle);
    }
    rafId = requestAnimationFrame(bucle);

    // ---------- Gestos ----------
    const punteros = new Map();
    let distPrev = 0, medioPrev = null;
    lienzo.addEventListener("pointerdown", (ev) => {
      lienzo.setPointerCapture(ev.pointerId);
      punteros.set(ev.pointerId, [ev.clientX, ev.clientY]);
      est.interactuando = punteros.size;
      distPrev = 0; medioPrev = null;
    });
    lienzo.addEventListener("pointermove", (ev) => {
      if (!punteros.has(ev.pointerId)) return;
      const ant = punteros.get(ev.pointerId);
      punteros.set(ev.pointerId, [ev.clientX, ev.clientY]);
      if (punteros.size === 1) {
        est.yaw -= (ev.clientX - ant[0]) * 0.008;
        est.pitch = Math.max(-1.45, Math.min(1.45, est.pitch + (ev.clientY - ant[1]) * 0.008));
      } else if (punteros.size === 2) {
        const [a, b] = [...punteros.values()];
        const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        if (distPrev) est.zoom = Math.max(0.3, Math.min(8, est.zoom * d / distPrev));
        if (medioPrev) desplazar(m[0] - medioPrev[0], m[1] - medioPrev[1]);
        distPrev = d; medioPrev = m;
      }
      est.sucio = true;
    });
    const fin = (ev) => { punteros.delete(ev.pointerId); est.interactuando = punteros.size; distPrev = 0; medioPrev = null; };
    lienzo.addEventListener("pointerup", fin);
    lienzo.addEventListener("pointercancel", fin);
    lienzo.addEventListener("wheel", (ev) => { ev.preventDefault(); est.zoom = Math.max(0.3, Math.min(8, est.zoom * Math.exp(-ev.deltaY * 0.0015))); est.sucio = true; }, { passive: false });
    lienzo.addEventListener("dblclick", () => reiniciar());
    function desplazar(dx, dy) {
      const r = lienzo.getBoundingClientRect();
      const R = (est.radio * 2.7) / est.zoom, f = R / r.height;
      const cy = Math.cos(est.yaw), sy = Math.sin(est.yaw);
      est.objetivo[0] -= dx * f * cy; est.objetivo[2] += dx * f * sy;
      est.objetivo[1] += dy * f;
    }
    window.addEventListener("resize", () => { est.sucio = true; });

    return {
      cargar,
      modo(m) { est.modo = m === "solido" ? 1 : m === "normales" ? 2 : 0; est.sucio = true; },
      capa(nombre, on) { est.capas[nombre] = on; est.sucio = true; },
      reiniciar,
      escala(mmPorUnidad) { est.mmPorUnidad = mmPorUnidad; grilla(); return est.pasoGrillaMm; },
      triangulos: () => nTri,
      redibujar() { est.sucio = true; },
      miniaturaPng() {
        dibujar();
        return new Promise((res) => {
          const c = document.createElement("canvas");
          c.width = 256; c.height = 256;
          const k = Math.min(256 / lienzo.width, 256 / lienzo.height);
          const w = lienzo.width * k, h = lienzo.height * k;
          const g = c.getContext("2d");
          g.fillStyle = "#04060f"; g.fillRect(0, 0, 256, 256);
          g.drawImage(lienzo, (256 - w) / 2, (256 - h) / 2, w, h);
          c.toBlob((b) => (b ? b.arrayBuffer().then(res) : res(null)), "image/png");
        });
      },
      destruir() { vivo = false; cancelAnimationFrame(rafId); liberar(); }
    };
  }

  window.Visor3D = { crear };
})();
