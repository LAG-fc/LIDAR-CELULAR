/* escaner.js — Orquestador del escaneo (módulo puro: corre en el worker y en Node).
 *
 * Estados:
 *   "fondo"       → se acumulan cuadros de la base vacía (modelo de fondo).
 *   "listo"       → fondo aprendido; se sigue la base; se espera el objeto.
 *   "escaneando"  → se registran cuadros (pose, silueta, miniaturas, color).
 *   "terminado"   → listo para reconstruir.
 *
 * Por cuadro: gris → pirámide → LK ida y vuelta → pose de la base → triangulación →
 * segmentación (fondo estático + base rotada) → limpieza de silueta → reposición de puntos →
 * registro. Todo queda en memoria; nada se guarda en disco ni en la web.
 */
(function (root) {
  "use strict";
  const enNode = typeof module === "object" && module.exports;
  const req = (n, g) => (enNode ? require("./" + n) : root[g]);
  const M = req("mat.js", "Mat3D"), Cm = req("camara.js", "Camara"), Im = req("imagen.js", "Imagen");
  const Fo = req("fondo.js", "Fondo"), Sg = req("seguimiento.js", "Seguimiento"), Po = req("pose.js", "Pose");
  const Ta = req("tallado.js", "Tallado"), Ma = req("malla.js", "Malla"), Ex = req("exportar.js", "Exportar");
  const Al = req("alineacion.js", "Alineacion");

  const OPC = {
    fov: 66,                 // campo de visión del lado largo (grados)
    elevacionDefecto: 25,    // si no hay sensores
    niveles: 3, radioLK: 3,
    maxPlano: 110, maxObjeto: 150, distMin: 9,
    erosionObjeto: 4, radioCandidatos: 1.0,
    tauCD: 7, alfaSombra: 0.4, alfaBrillo: 1.4, alfaPenumbra: 0.8,
    cadaColor: 6, escalaColor: 3, miniW: 64,
    maxVistas: 240, resolucion: 160, triangulos: 150000, suavizado: 2,
    giroMax: 10,             // °/s del giróscopo por encima del cual el celular "se movió"
    condicionDirecta: 50     // condición mínima (autovalor/píxel) para confiar en la alineación directa
  };

  function crearEscaner(cfg) {
    const W = cfg.W, H = cfg.H, n = W * H;
    const op = Object.assign({}, OPC, cfg.opciones || {});
    const wm = op.miniW, hm = Math.max(8, Math.round(op.miniW * H / W));
    const e = {
      W, H, n, op, wm, hm,
      estado: "fondo",
      modelo: Fo.crearModelo(W, H),
      ups: [], cam: null, P0: null,
      planoX: null, planoZ: null, planoOk: null,
      grises: [new Float32Array(n), new Float32Array(n)], gi: 0,
      pirAnt: null,
      pistas: [], sigId: 1, cuadro: 0,
      pose: { theta: 0, tx: 0, tz: 0 }, poseAnt: { theta: 0, tx: 0, tz: 0 },
      etiqueta: new Uint8Array(n), mascara: new Uint8Array(n), mascaraAnt: null,
      estatico: new Uint8Array(n),
      registros: [], theta0: 0, ganancia: [1, 1, 1], sectores: new Uint16Array(36),
      ultimo: null, modoBase: "sin textura"
    };
    return e;
  }

  // ---------------- Fondo ----------------
  function agregarFondo(e, rgba, sens) {
    Fo.agregarCuadro(e.modelo, rgba);
    if (sens && sens.up) e.ups.push(sens.up);
    e.ultimoFondo = rgba;
  }

  /* Cierra el aprendizaje del fondo. base: [u, v] (toque del usuario en el centro de la base). */
  function finalizarFondo(e, base, fondoRGBA) {
    Fo.finalizar(e.modelo);
    let up = null;
    if (e.ups.length) {
      const s = [0, 0, 0];
      for (const u of e.ups) { s[0] += u[0]; s[1] += u[1]; s[2] += u[2]; }
      up = M.normalize(s);
    }
    e.sensores = !!up;
    e.cam = Cm.crearCamara({ W: e.W, H: e.H, fovLargo: e.op.fov, arriba: up || Cm.arribaPorDefecto(e.op.elevacionDefecto), base });
    prepararPlano(e);
    e.ref = Al.prepararReferencia(e, 2);
    e.radioBase = 0;
    e.estado = "listo";
    // Pirámide inicial con el último cuadro de fondo.
    const rgba = fondoRGBA || e.ultimoFondo;
    if (rgba) {
      const g = e.grises[e.gi];
      Im.grisDesdeRGBA(rgba, e.n, g);
      e.pirAnt = Im.piramide(g, e.W, e.H, e.op.niveles);
      e.gi ^= 1;
    }
    e.ultimoFondo = null;
    return infoCamara(e);
  }

  function infoCamara(e) {
    const c = e.cam;
    return {
      elevacion: Cm.elevacionDe(c.up), rol: Cm.rolDe(c.up), sensores: e.sensores,
      distanciaBase: M.norm(c.C), fx: c.fx, base: c.base,
      camara: Cm.serializar(c), textura: texturaBase(e)
    };
  }

  /* ¿Cuánta textura tiene la base? (fracción de píxeles del plano, a menos de 0,45 unidades del
   * centro, con gradiente apreciable en la imagen de referencia). Con textura, la pose se mide por
   * alineación directa (centésimas de grado); lisa, se usa el respaldo con puntos del objeto.
   */
  function texturaBase(e) {
    if (!e.ref) return null;
    const R = e.ref, r2 = 0.45 * 0.45;
    let tot = 0, con = 0;
    for (let q = 0; q < R.idx.length; q++) {
      const i = R.idx[q];
      if (e.planoX[i] * e.planoX[i] + e.planoZ[i] * e.planoZ[i] > r2) continue;
      tot++;
      if (R.gx[i] * R.gx[i] + R.gy[i] * R.gy[i] > 16) con++;
    }
    const frac = tot ? con / tot : 0;
    return { fraccion: frac, muestras: tot, nivel: frac > 0.3 ? "alta" : frac > 0.1 ? "media" : "baja" };
  }

  function prepararPlano(e) {
    const { W, H, n, cam } = e;
    e.planoX = new Float32Array(n); e.planoZ = new Float32Array(n); e.planoOk = new Uint8Array(n);
    const lim = 4;
    for (let v = 0; v < H; v++) {
      for (let u = 0; u < W; u++) {
        const P = Cm.planoDesdePixel(cam, u, v);
        if (!P) continue;
        if (Math.hypot(P[0], P[2]) > lim) continue;
        const i = v * W + u;
        e.planoX[i] = P[0]; e.planoZ[i] = P[2]; e.planoOk[i] = 1;
      }
    }
    e.P0 = Cm.matrizProyeccion(cam, { theta: 0, tx: 0, tz: 0 });
  }

  // ---------------- Cuadro a cuadro ----------------
  function procesar(e, rgba, t, sens) {
    if (e.estado === "fondo") { agregarFondo(e, rgba, sens); return { estado: e.estado, fondo: e.modelo.cuadros.length }; }
    const { W, H, n, op, cam } = e;
    const f = ++e.cuadro;
    const g = e.grises[e.gi]; e.gi ^= 1;
    Im.grisDesdeRGBA(rgba, n, g);
    const pir = Im.piramide(g, W, H, op.niveles);
    const movido = !!(sens && sens.giro > op.giroMax);

    // 1) Seguimiento de todas las pistas vivas.
    const vivas = e.pistas.filter((p) => p.viva);
    if (e.pirAnt && vivas.length) {
      const k = vivas.length, A = new Float32Array(2 * k), B = new Float32Array(2 * k), est = new Uint8Array(k);
      for (let i = 0; i < k; i++) { A[2 * i] = vivas[i].ul; A[2 * i + 1] = vivas[i].vl; }
      Sg.seguirIdaVuelta(e.pirAnt, pir, A, k, B, est, { radio: op.radioLK, niveles: op.niveles });
      for (let i = 0; i < k; i++) {
        const p = vivas[i];
        if (!est[i]) { p.viva = false; continue; }
        p.ul = B[2 * i]; p.vl = B[2 * i + 1];
      }
    }
    e.pirAnt = pir;

    // 2) Clasificación de pistas del plano y armado de observaciones.
    const pred = {
      theta: e.pose.theta + (e.pose.theta - e.poseAnt.theta),
      tx: e.pose.tx, tz: e.pose.tz
    };
    const cands = [], objs = [];
    for (const p of e.pistas) {
      if (!p.viva) continue;
      if (p.tipo === Po.PLANO) {
        const d = Math.hypot(p.ul - p.u0, p.vl - p.v0);
        if (p.movil) cands.push(p);
        else if (d > 1.5) cands.push(p);
        else {
          // ¿Quieta mientras la base se movió? → es la mesa: se descarta.
          const q = Cm.proyectarMundo(cam, Cm.aMundo(e.pose, p.X));
          if (Math.hypot(q[0] - p.u0, q[1] - p.v0) > 3 && d < 0.8) {
            p.viva = false;
            marcarEstatico(e, p.ul, p.vl);
          }
        }
      } else if (p.X) objs.push(p);
    }
    const modoPlano = cands.length >= 6;
    const plano = { m: cands.length, Xb: new Float64Array(2 * cands.length), u: new Float64Array(cands.length), v: new Float64Array(cands.length) };
    cands.forEach((p, i) => { plano.Xb[2 * i] = p.X[0]; plano.Xb[2 * i + 1] = p.X[2]; plano.u[i] = p.ul; plano.v[i] = p.vl; });
    const usarObj = objs.filter((p) => modoPlano ? (p.angulo || 0) > 25 : true);
    const objeto = { k: usarObj.length, X: new Float64Array(3 * usarObj.length), u: new Float64Array(usarObj.length), v: new Float64Array(usarObj.length), w: new Float64Array(usarObj.length) };
    usarObj.forEach((p, i) => {
      objeto.X[3 * i] = p.X[0]; objeto.X[3 * i + 1] = p.X[1]; objeto.X[3 * i + 2] = p.X[2];
      objeto.u[i] = p.ul; objeto.v[i] = p.vl; objeto.w[i] = modoPlano ? 0.15 : Math.max(0.25, p.calidad);
    });

    // 3) Pose.
    e.ganancia = Fo.estimarGanancia(e.modelo, rgba);
    let r;
    if (e.estado === "listo" && !modoPlano) r = { pose: { theta: e.pose.theta, tx: e.pose.tx, tz: e.pose.tz }, modo: "quieta", nInPlano: 0, rms: 0 };
    else r = Po.estimarPose(cam, plano.m >= 3 ? plano : null, objeto.k >= 4 ? objeto : null, pred, { azar: M.azar(f) });
    if (r.modo === "plano") {
      cands.forEach((p, i) => {
        if (r.inPlano[i]) { p.movil = 1; p.fallas = 0; }
        else if (p.movil && ++p.fallas > 4) p.viva = false;
      });
      e.modoBase = "textura";
      // Radio de la base que gira (percentil 90 del radio de los puntos que se mueven con ella).
      const radios = [];
      cands.forEach((p, i) => { if (r.inPlano[i]) radios.push(Math.hypot(p.X[0], p.X[2])); });
      if (radios.length >= 6) {
        radios.sort((a, b) => a - b);
        e.radioBase = Math.max(e.radioBase, radios[Math.floor(0.9 * (radios.length - 1))]);
      }
    }
    // 3b) Alineación directa contra la referencia del fondo (base con textura): no acumula deriva.
    if (e.modoBase === "textura" && e.radioBase > 0.03) {
      const gg = 0.299 * e.ganancia[0] + 0.587 * e.ganancia[1] + 0.114 * e.ganancia[2];
      const excl = e.cerca ? Im.dilatar(e.cerca, W, H, 6) : null;
      const rd = Al.refinar(e, e.ref, g, r.pose, { etiqueta: e.etiqueta, excluir: excl, radioBase: e.radioBase, ganancia: gg });
      if (rd && rd.condicion > op.condicionDirecta) {
        r.pose = rd.pose; r.modo = "directo"; r.rmsFoto = rd.rms; r.pixeles = rd.usados;
        // Las pistas de la base que se alejaron de la pose exacta derivaron: afuera.
        for (const p of cands) {
          if (p.viva && p.movil && Po.errorReproy(cam, r.pose, p.X, p.ul, p.vl) > 1.2) p.viva = false;
        }
      }
    }
    e.poseAnt = e.pose;
    e.pose = r.pose;

    // 4) Triangulación de puntos del objeto y control de error.
    if (e.estado !== "listo" || r.modo === "plano" || r.modo === "directo") {
      const Co = Cm.centroEnObjeto(cam, e.pose);
      for (const p of objs) {
        if (!p.viva) continue;
        const d = Cm.rayoEnObjeto(cam, e.pose, p.ul, p.vl);
        Po.agregarRayo(p, Co, d);
        Po.resolverPista(p);
        const err = Po.errorReproy(cam, e.pose, p.X, p.ul, p.vl);
        if (p.calidad > 0.5 && err > 3) { if (++p.fallas > 4) p.viva = false; }
        else p.fallas = Math.max(0, p.fallas - 1);
      }
    }
    if (e.estado === "escaneando") {
      for (const p of e.pistas) if (p.viva) p.obs.push(f, p.ul, p.vl);
    }

    // 5) Segmentación.
    const baseMovida = e.modoBase === "textura" && (Math.abs(e.pose.theta) > 0.003 || Math.abs(e.pose.tx) + Math.abs(e.pose.tz) > 1e-3);
    const seg = Fo.segmentar(e.modelo, rgba, {
      ganancia: e.ganancia, tauCD: op.tauCD, alfaSombra: op.alfaSombra, alfaBrillo: op.alfaBrillo, alfaPenumbra: op.alfaPenumbra,
      rotada: baseMovida ? { P0: e.P0, pose: e.pose, planoX: e.planoX, planoZ: e.planoZ, planoOk: e.planoOk } : null
    }, e.etiqueta);
    const mask = e.mascara;
    for (let i = 0; i < n; i++) mask[i] = e.etiqueta[i] === 3 ? 1 : 0;
    const info = Fo.limpiarMascara(mask, W, H, {
      semillas: semillasEje(e), previa: e.mascaraAnt, areaMin: Math.max(30, 0.0008 * n), huecoMax: 0.05, mayorSiNada: false
    });
    e.mascaraAnt = info.area > 0 ? mask.slice() : null;
    // Pistas de la base pegadas a la silueta o en sombra: sesgan la pose (el borde no gira con la base).
    const cerca = info.area > 0 ? Im.dilatar(mask, W, H, 8) : null;
    for (const p of e.pistas) {
      if (!p.viva || p.tipo !== Po.PLANO) continue;
      const i = Math.round(p.vl) * W + Math.round(p.ul);
      if ((cerca && cerca[i]) || e.etiqueta[i] === 4) p.viva = false;
    }
    e.cerca = cerca;

    // 6) Reposición de puntos.
    reponer(e, pir[0], info, f);

    // 7) Registro.
    const rel = e.pose.theta - e.theta0;
    if (e.estado === "escaneando") {
      const reg = {
        f, t, pose: { theta: e.pose.theta, tx: e.pose.tx, tz: e.pose.tz }, modo: r.modo, nIn: r.nInPlano, rms: r.rms,
        area: info.area, tocaBorde: info.tocaBorde, movido,
        bits: Im.empaquetar(mask, n),
        mini: Im.reducirMascara(mask, W, H, e.wm, e.hm),
        gris: Im.reducirGris(g, W, H, e.wm, e.hm),
        color: null
      };
      if (e.registros.length % op.cadaColor === 0) {
        const cw = Math.round(W / op.escalaColor), ch = Math.round(H / op.escalaColor);
        reg.color = { w: cw, h: ch, rgb: Im.reducirRGB(rgba, W, H, cw, ch) };
      }
      e.registros.push(reg);
      sumarSector(e, reg.pose.theta);
    }

    // 8) Resumen para la interfaz.
    let nMov = 0, nObj = 0;
    for (const p of e.pistas) if (p.viva) { if (p.tipo === Po.PLANO) { if (p.movil) nMov++; } else nObj++; }
    const puntos = new Float32Array(3 * Math.min(400, e.pistas.length));
    let q = 0;
    for (const p of e.pistas) {
      if (!p.viva || q >= puntos.length) continue;
      puntos[q++] = p.ul; puntos[q++] = p.vl; puntos[q++] = p.tipo === Po.PLANO ? (p.movil ? 1 : 0) : 2;
    }
    e.ultimo = {
      estado: e.estado, cuadro: f, t, modo: r.modo, rms: r.rms,
      thetaGrados: rel * 180 / Math.PI, pose: e.pose, pixelesDirectos: r.pixeles || 0, rmsFoto: r.rmsFoto || 0,
      nPlano: nMov, nObjeto: nObj, area: info.area, caja: [info.x0, info.y0, info.x1, info.y1],
      tocaBorde: info.tocaBorde, movido, modoBase: e.modoBase,
      cobertura: cobertura(e), sectores: Array.from(e.sectores), registros: e.registros.length,
      puntos: puntos.subarray(0, q), eje: ejeImagen(e),
      ganancia: e.ganancia
    };
    return e.ultimo;
  }

  function marcarEstatico(e, u, v) {
    const r = 5, W = e.W, H = e.H;
    for (let y = Math.max(0, Math.round(v) - r); y <= Math.min(H - 1, Math.round(v) + r); y++) {
      for (let x = Math.max(0, Math.round(u) - r); x <= Math.min(W - 1, Math.round(u) + r); x++) e.estatico[y * W + x] = 1;
    }
  }

  // Píxeles del eje de la base (vertical sobre el origen de la base), para elegir el objeto.
  function semillasEje(e) {
    const out = [];
    const c = e.cam, W = e.W, H = e.H;
    for (let y = 0.004; y < 3; y *= 1.08) {
      const p = Cm.proyectarMundo(c, [e.pose.tx, y, e.pose.tz]);
      if (p[2] <= 0) break;
      const u = Math.round(p[0]), v = Math.round(p[1]);
      if (v < 0) break;
      if (u >= 0 && u < W && v < H) out.push(v * W + u);
    }
    return Int32Array.from(out);
  }

  function ejeImagen(e) {
    const c = e.cam;
    const a = Cm.proyectarMundo(c, [e.pose.tx, 0, e.pose.tz]);
    const b = Cm.proyectarMundo(c, [e.pose.tx, 0.6, e.pose.tz]);
    return [a[0], a[1], b[0], b[1]];
  }

  // Sectores de 10° de la vuelta: cuántos cuadros se registraron en cada uno.
  function sumarSector(e, theta) {
    let a = ((theta - e.theta0) * 180 / Math.PI) % 360;
    if (a < 0) a += 360;
    e.sectores[Math.min(35, (a / 10) | 0)]++;
  }
  function cobertura(e) {
    let s = 0;
    for (let i = 0; i < 36; i++) if (e.sectores[i]) s++;
    return s / 36;
  }

  function reponer(e, nivel0, info, f) {
    const { W, H, n, op, cam } = e;
    let nPlano = 0, nObj = 0;
    for (const p of e.pistas) if (p.viva) { if (p.tipo === Po.PLANO) nPlano++; else nObj++; }
    const existentes = [];
    for (const p of e.pistas) if (p.viva) existentes.push(p.ul, p.vl);
    const ex = Float32Array.from(existentes);
    // Plano: si la base ya se mueve, solo donde la base rotada explica el píxel; si no, alrededor del origen.
    if (nPlano < op.maxPlano * 0.7) {
      const m = new Uint8Array(n);
      const movil = e.modoBase === "textura";
      const R2 = op.radioCandidatos * op.radioCandidatos;
      for (let i = 0; i < n; i++) {
        if (!e.planoOk[i] || e.mascara[i] || e.estatico[i] || e.etiqueta[i] === 3 || e.etiqueta[i] === 4) continue;
        if (movil) { if (e.etiqueta[i] === 2) m[i] = 1; }
        else {
          const dx = e.planoX[i] - e.pose.tx, dz = e.planoZ[i] - e.pose.tz;
          if (dx * dx + dz * dz < R2) m[i] = 1;
        }
      }
      // Lejos de la silueta (los bordes del objeto no son del plano) y de las sombras.
      const lejos = e.cerca ? Im.dilatar(e.cerca, W, H, 4) : null;
      if (lejos) for (let i = 0; i < n; i++) if (lejos[i]) m[i] = 0;
      const sombra = new Uint8Array(n);
      for (let i = 0; i < n; i++) if (e.etiqueta[i] === 4) sombra[i] = 1;
      const sombraD = Im.dilatar(sombra, W, H, 5);
      for (let i = 0; i < n; i++) if (sombraD[i]) m[i] = 0;
      const nuevos = Sg.detectarEsquinas(nivel0, m, ex, ex.length / 2, { max: op.maxPlano - nPlano, distMin: op.distMin, calidad: 0.03, minLambda: 4 });
      for (let i = 0; i < nuevos.length; i += 2) {
        const u = nuevos[i], v = nuevos[i + 1];
        const Pw = Cm.planoDesdePixel(cam, u, v);
        if (!Pw) continue;
        const p = Po.crearPista(e.sigId++, Po.PLANO, f, u, v);
        p.X = Cm.aObjeto(e.pose, Pw);
        p.ul = u; p.vl = v;
        p.movil = movil ? 1 : 0;
        e.pistas.push(p);
      }
    }
    // Objeto: dentro de la silueta erosionada (lejos del contorno, que no es un punto fijo).
    if (info.area > 200 && nObj < op.maxObjeto * 0.7 && e.estado !== "terminado") {
      const m = Im.erosionar(e.mascara, W, H, op.erosionObjeto);
      const nuevos = Sg.detectarEsquinas(nivel0, m, ex, ex.length / 2, { max: op.maxObjeto - nObj, distMin: op.distMin, calidad: 0.02, minLambda: 3 });
      for (let i = 0; i < nuevos.length; i += 2) {
        const u = nuevos[i], v = nuevos[i + 1];
        const p = Po.crearPista(e.sigId++, Po.OBJETO, f, u, v);
        p.ul = u; p.vl = v;
        const radio = 0.65 * radioFila(e, Math.round(v)); // el punto visible suele estar más cerca del eje que el contorno
        p.prior = Po.previaCilindro(cam, e.pose, u, v, radio);
        p.wPrior = 0.02;
        p.X = p.prior.slice();
        e.pistas.push(p);
      }
    }
    // Limpieza periódica de pistas muertas.
    if (e.pistas.length > 3000 && e.estado !== "escaneando") e.pistas = e.pistas.filter((p) => p.viva);
  }

  // Media anchura de la silueta en la fila v, medida como distancia de los rayos extremos al eje.
  function radioFila(e, v) {
    const W = e.W, m = e.mascara;
    let a = -1, b = -1;
    for (let x = 0; x < W; x++) if (m[v * W + x]) { if (a < 0) a = x; b = x; }
    if (a < 0) return 0.05;
    return Math.max(Po.distanciaRayoEje(e.cam, e.pose, a, v), Po.distanciaRayoEje(e.cam, e.pose, b, v), 0.01);
  }

  function iniciarEscaneo(e) {
    if (e.estado !== "listo") throw new Error("Primero hay que capturar la base vacía");
    e.estado = "escaneando";
    e.theta0 = e.pose.theta;
    e.registros = [];
    e.sectores.fill(0);
    for (const p of e.pistas) if (p.viva) p.obs = [];
  }

  function terminarEscaneo(e) {
    e.estado = "terminado";
    e.pirAnt = null;
    return { registros: e.registros.length, cobertura: cobertura(e) };
  }

  // ---------------- Reconstrucción ----------------
  function reconstruir(e, opciones, progreso) {
    const op = Object.assign({}, e.op, opciones || {});
    const prog = progreso || (() => {});
    const regs = e.registros;
    if (regs.length < 20) throw new Error("Muy pocos cuadros escaneados");
    const cam = e.cam, W = e.W, H = e.H, n = e.n;
    const info = { cuadros: regs.length };

    // 1) Refinamiento de poses por bloques.
    prog("Refinando poses", 0);
    const indice = new Map();
    regs.forEach((r, i) => indice.set(r.f, i));
    const porCuadro = regs.map(() => ({ plano: [], objeto: [] }));
    const pistas = e.pistas.filter((p) => p.obs.length >= 9);
    for (const p of pistas) {
      for (let k = 0; k < p.obs.length; k += 3) {
        const i = indice.get(p.obs[k]);
        if (i === undefined) continue;
        (p.tipo === Po.PLANO ? porCuadro[i].plano : porCuadro[i].objeto).push(p, p.obs[k + 1], p.obs[k + 2]);
      }
    }
    let nDir0 = 0;
    for (const r of regs) if (r.modo === "directo") nDir0++;
    // 1a) Sin alineación directa (base lisa): búsqueda global del factor de escala angular k.
    //     Las trayectorias de los puntos son senoides en θ: con k equivocado ninguna profundidad
    //     las explica y el error de reproyección sube.
    if (nDir0 < 0.5 * regs.length) {
      const kOpt = buscarEscalaAngular(e, regs, pistas, indice);
      info.escalaAngular = kOpt;
    }
    const iteraciones = nDir0 >= 0.5 * regs.length ? 1 : 3;
    for (let it = 0; it < iteraciones; it++) {
      // a) Puntos: plano → mediana de la posición en la base; objeto → re-triangular.
      for (const p of pistas) {
        if (p.tipo === Po.PLANO) {
          if (!p.movil) continue;
          const xs = [], zs = [];
          for (let k = 0; k < p.obs.length; k += 3) {
            const i = indice.get(p.obs[k]);
            if (i === undefined) continue;
            const Pw = Cm.planoDesdePixel(cam, p.obs[k + 1], p.obs[k + 2]);
            if (!Pw) continue;
            const Xb = Cm.aObjeto(regs[i].pose, Pw);
            xs.push(Xb[0]); zs.push(Xb[2]);
          }
          if (xs.length >= 3) p.X = [M.mediana(xs), 0, M.mediana(zs)];
        } else {
          Po.reiniciarTriangulacion(p);
          for (let k = 0; k < p.obs.length; k += 3) {
            const i = indice.get(p.obs[k]);
            if (i === undefined) continue;
            const pose = regs[i].pose;
            Po.agregarRayo(p, Cm.centroEnObjeto(cam, pose), Cm.rayoEnObjeto(cam, pose, p.obs[k + 1], p.obs[k + 2]));
          }
          Po.resolverPista(p);
          // Error de reproyección medio de la pista.
          let s = 0, c = 0;
          for (let k = 0; k < p.obs.length; k += 3) {
            const i = indice.get(p.obs[k]);
            if (i === undefined) continue;
            s += Po.errorReproy(cam, regs[i].pose, p.X, p.obs[k + 1], p.obs[k + 2]); c++;
          }
          p.errMedio = c ? s / c : 1e9;
        }
      }
      // b) Pose de cada cuadro.
      for (let i = 0; i < regs.length; i++) {
        const pc = porCuadro[i];
        const pl = { m: 0, Xb: [], u: [], v: [] };
        for (let k = 0; k < pc.plano.length; k += 3) {
          const p = pc.plano[k];
          if (!p.movil || !p.X) continue;
          pl.Xb.push(p.X[0], p.X[2]); pl.u.push(pc.plano[k + 1]); pl.v.push(pc.plano[k + 2]); pl.m++;
        }
        const ob = { k: 0, X: [], u: [], v: [], w: [] };
        for (let k = 0; k < pc.objeto.length; k += 3) {
          const p = pc.objeto[k];
          if (!p.X || p.calidad < 0.4 || p.errMedio > 2.5) continue;
          ob.X.push(p.X[0], p.X[1], p.X[2]); ob.u.push(pc.objeto[k + 1]); ob.v.push(pc.objeto[k + 2]); ob.w.push(p.calidad); ob.k++;
        }
        const plA = pl.m >= 6 ? { m: pl.m, Xb: Float64Array.from(pl.Xb), u: Float64Array.from(pl.u), v: Float64Array.from(pl.v) } : null;
        const obA = ob.k >= 4 ? { k: ob.k, X: Float64Array.from(ob.X), u: Float64Array.from(ob.u), v: Float64Array.from(ob.v), w: Float64Array.from(ob.w) } : null;
        if (regs[i].modo === "directo" || iteraciones === 1) { regs[i].poseConfiable = regs[i].modo !== "prediccion"; continue; }
        if (!plA && !obA) { regs[i].poseConfiable = false; continue; }
        const r = Po.estimarPose(cam, plA, plA ? (obA && obA.k > 0 ? obA : null) : obA, regs[i].pose, { azar: M.azar(i + 1) });
        if (r.modo !== "prediccion") { regs[i].pose = r.pose; regs[i].rms = r.rms; regs[i].poseConfiable = true; }
        else regs[i].poseConfiable = false;
      }
      // c) Suavizado temporal robusto (no hace falta si la pose vino de la alineación directa).
      const nR = regs.length;
      if (iteraciones > 1) for (const campo of ["theta", "tx", "tz"]) {
        const s = Po.suavizar(Float64Array.from(regs.map((r) => r.pose[campo])), nR, 3);
        for (let i = 0; i < nR; i++) regs[i].pose[campo] = s[i];
      }
      prog("Refinando poses", (it + 1) / iteraciones);
    }

    // 2) Cierre de vuelta (360°): solo si las poses no vienen de la alineación directa (que no deriva).
    let nDirectos = 0;
    for (const r of regs) if (r.modo === "directo") nDirectos++;
    info.fraccionDirecta = nDirectos / regs.length;
    const cuadrosC = regs.map((r) => ({ theta: r.pose.theta, mini: r.mini, gris: r.gris }));
    const cierre = Po.detectarCierre(cuadrosC, 0, e.wm, e.hm);
    info.cierre = null;
    if (cierre) {
      const fino = refinarCierre(regs, cierre.indice, n);
      const th0 = regs[0].pose.theta;
      const giro = fino.theta - th0;
      const k = (2 * Math.PI * Math.sign(giro)) / giro;
      const confiable = cierre.puntaje > 0.6 && cierre.contraste > 0.04 && Math.abs(k - 1) < 0.2 && fino.iou > 0.9;
      const aplicar = confiable && info.fraccionDirecta < 0.5;
      info.cierre = { indice: fino.indice, giroGrados: giro * 180 / Math.PI, factor: k, puntaje: cierre.puntaje, contraste: cierre.contraste, iou: fino.iou, aplicado: aplicar };
      if (aplicar) for (const r of regs) r.pose.theta = th0 + k * (r.pose.theta - th0);
    }
    const thetaTot = Math.abs(regs[regs.length - 1].pose.theta - regs[0].pose.theta);
    info.giroTotalGrados = thetaTot * 180 / Math.PI;
    prog("Seleccionando vistas", 0);

    // 3) Selección de vistas repartidas en ángulo.
    const nb = op.maxVistas;
    const elegido = new Int32Array(nb).fill(-1), puntaje = new Float64Array(nb).fill(Infinity);
    const th0 = regs[0].pose.theta;
    for (let i = 0; i < regs.length; i++) {
      const r = regs[i];
      if (r.movido || r.area < 50 || r.poseConfiable === false) continue;
      let a = (r.pose.theta - th0) / (2 * Math.PI);
      a = a - Math.floor(a);
      const b = Math.min(nb - 1, (a * nb) | 0);
      const s = (r.rms || 1) + (r.tocaBorde ? 2 : 0);
      if (s < puntaje[b]) { puntaje[b] = s; elegido[b] = i; }
    }
    const sel = [];
    for (let b = 0; b < nb; b++) if (elegido[b] >= 0) sel.push(elegido[b]);
    if (sel.length < 12) throw new Error("No hay suficientes vistas útiles (" + sel.length + "). Girá la base una vuelta completa.");
    info.vistas = sel.length;
    info.coberturaAngular = sel.length / nb;

    // 4) Campos de distancia con signo de cada silueta.
    const mask = new Uint8Array(n);
    let vistas = sel.map((i, q) => {
      if ((q & 7) === 0) prog("Calculando siluetas", q / sel.length);
      const r = regs[i];
      Im.desempaquetar(r.bits, n, mask);
      const vw = Ta.vistaDesdeMascara(mask, W, H, Cm.matrizProyeccion(cam, r.pose), cam.fx, 64);
      vw.reg = i;
      return vw;
    });

    // 5) Caja inicial: volumen visible alrededor del eje.
    const D = M.norm(cam.C);
    const R0 = 0.5 * Math.max(W, H) * D / cam.fx;
    let H0 = 0;
    for (let y = 0.02; y < 4; y += 0.02) { const p = Cm.proyectarMundo(cam, [0, y, 0]); if (p[1] < 0 || p[2] <= 0) break; H0 = y; }
    const cajaIni = { min: [-R0, 0, -R0], max: [R0, Math.max(0.1, H0 * 1.3), R0] };

    // 6) Tallado robusto.
    const K = op.K !== undefined ? op.K : (vistas.length >= 60 ? 1 : 0);
    let res = Ta.tallarDosPasadas(vistas, cajaIni, { resolucion: op.resolucion, K, alProgreso: (fr) => prog("Tallando volumen", fr) });
    if (!res) throw new Error("No se encontró el objeto en el volumen. Revisá que se vea entero y contraste con la base.");
    // 7) Vistas inconsistentes: su silueta "corta" puntos que el resto ve adentro → se descartan.
    const malas = vistasInconsistentes(res, vistas);
    info.vistasDescartadas = malas.length;
    if (malas.length) {
      const fuera = new Set(malas);
      vistas = vistas.filter((_, q) => !fuera.has(q));
      res = Ta.tallarDosPasadas(vistas, cajaIni, { resolucion: op.resolucion, K, alProgreso: (fr) => prog("Retallando sin vistas malas", fr) });
      if (!res) throw new Error("No se encontró el objeto tras descartar vistas.");
    }
    // 7b) Espacio libre desde la nube de puntos triangulados.
    if (op.espacioLibre === true) {
      const segs = [];
      for (const p of pistas) {
        if (p.tipo !== Po.OBJETO || !p.X || p.calidad < 0.9 || !(p.errMedio < 1.0) || (p.angulo || 0) < 30) continue;
        const obsIdx = [];
        for (let k = 0; k < p.obs.length; k += 3) { const i = indice.get(p.obs[k]); if (i !== undefined) obsIdx.push(i); }
        if (obsIdx.length < 15) continue;
        const pasoO = Math.max(1, Math.floor(obsIdx.length / 16));
        for (let q = 0; q < obsIdx.length; q += pasoO) {
          const Co = Cm.centroEnObjeto(cam, regs[obsIdx[q]].pose);
          segs.push(Co[0], Co[1], Co[2], p.X[0], p.X[1], p.X[2], p.id);
        }
      }
      info.espacioLibre = { segmentos: segs.length / 7, voxeles: Ta.espacioLibre(res, Float64Array.from(segs), { margen: 2.5, minVotos: 2 }) };
    }
    info.K = K;
    info.voxel = res.h;
    info.grilla = res.dims;

    // 8) Malla.
    prog("Generando malla", 0);
    let malla = Ma.tetraedrosMarchantes(res);
    if (!malla.tri.length) throw new Error("La superficie quedó vacía.");
    malla = Ma.conservarGrandes(malla, 0.1);
    prog("Suavizando", 0);
    malla = Ma.suavizarTaubin(malla, op.suavizado);
    prog("Simplificando", 0);
    malla = Ma.decimar(malla, op.triangulos, { alProgreso: (fr) => prog("Simplificando", fr) });

    // 9) Color por vértice.
    prog("Coloreando", 0);
    try { colorear(e, malla, regs); } catch (err) { info.errorColor = String(err); }
    const ver = Ma.verificar(malla);
    info.malla = ver;
    const bb = Ma.caja(malla);
    info.tamUnidades = bb.tam;
    prog("Listo", 1);
    e.malla = malla;
    e.infoReconstruccion = info;
    // Nube de puntos triangulados (para mostrar).
    const nube = [];
    for (const p of pistas) if (p.tipo === Po.OBJETO && p.X && p.calidad > 0.6 && p.errMedio < 2) nube.push(p.X[0], p.X[1], p.X[2]);
    info.puntosNube = nube.length / 3;
    // Órbita de la cámara vista desde el objeto (centros de cámara de las vistas usadas).
    const camaras = new Float32Array(3 * vistas.length);
    vistas.forEach((v, q) => {
      const C = Cm.centroEnObjeto(cam, regs[v.reg].pose);
      camaras[3 * q] = C[0]; camaras[3 * q + 1] = C[1]; camaras[3 * q + 2] = C[2];
    });
    return { malla, info, nube: Float32Array.from(nube), camaras };
  }

  // Costo (error de reproyección robusto medio por pista) de las pistas del objeto con ángulos dados.
  function costoAngulos(e, regs, pistas, indice, thetas) {
    const cam = e.cam;
    const poses = regs.map((r, i) => ({ theta: thetas[i], tx: r.pose.tx, tz: r.pose.tz }));
    let costo = 0, n = 0;
    const tmp = Po.crearPista(-1, Po.OBJETO, 0, 0, 0);
    for (const p of pistas) {
      if (p.tipo !== Po.OBJETO || p.obs.length < 45) continue;
      Po.reiniciarTriangulacion(tmp);
      tmp.wPrior = 1e-4; tmp.prior = p.prior || [0, 0, 0];
      for (let q = 0; q < p.obs.length; q += 3) {
        const i = indice.get(p.obs[q]);
        if (i === undefined) continue;
        Po.agregarRayo(tmp, Cm.centroEnObjeto(cam, poses[i]), Cm.rayoEnObjeto(cam, poses[i], p.obs[q + 1], p.obs[q + 2]));
      }
      if (tmp.nRayos < 15) continue;
      Po.resolverPista(tmp);
      if (!tmp.X) continue;
      let s = 0, c = 0;
      for (let q = 0; q < p.obs.length; q += 3) {
        const i = indice.get(p.obs[q]);
        if (i === undefined) continue;
        const err = Po.errorReproy(cam, poses[i], tmp.X, p.obs[q + 1], p.obs[q + 2]);
        s += Math.min(err, 6) ** 2; c++;
      }
      costo += Math.sqrt(s / c); n++;
    }
    return n ? costo / n : Infinity;
  }

  function seccionAurea(f, a, b, iter) {
    const g = (Math.sqrt(5) - 1) / 2;
    let x1 = b - g * (b - a), x2 = a + g * (b - a), f1 = f(x1), f2 = f(x2);
    for (let it = 0; it < iter; it++) {
      if (f1 < f2) { b = x2; x2 = x1; f2 = f1; x1 = b - g * (b - a); f1 = f(x1); }
      else { a = x1; x1 = x2; f1 = f2; x2 = a + g * (b - a); f2 = f(x2); }
    }
    return f1 < f2 ? { x: x1, f: f1 } : { x: x2, f: f2 };
  }

  /* Sin alineación directa (base lisa): θ(t) = forma estimada en línea × escala por tramo.
   * 1) escala global k (barrido + sección áurea); 2) escalas por tramo por descenso coordenado.
   * La información viene de la curvatura de las trayectorias: con escalas equivocadas ninguna
   * posición 3D explica las senoides que describen los puntos al girar.
   */
  function buscarEscalaAngular(e, regs, pistas, indice) {
    const N = regs.length, th0 = regs[0].pose.theta;
    const forma = regs.map((r) => r.pose.theta - th0);
    const conK = (k) => forma.map((x) => th0 + k * x);
    let mejorK = 1, mejor = Infinity;
    for (let q = 0; q <= 30; q++) {
      const k = 0.4 * Math.pow(2.5 / 0.4, q / 30);
      const c = costoAngulos(e, regs, pistas, indice, conK(k));
      if (c < mejor) { mejor = c; mejorK = k; }
    }
    const rk = seccionAurea((lk) => costoAngulos(e, regs, pistas, indice, conK(Math.exp(lk))), Math.log(mejorK) - 0.07, Math.log(mejorK) + 0.07, 12);
    const k = Math.exp(rk.x);
    // Escalas por tramo.
    const nT = Math.max(2, Math.min(12, Math.floor(N / 30)));
    const lim = Array.from({ length: nT + 1 }, (_, j) => Math.round(j * (N - 1) / nT));
    const esc = new Float64Array(nT).fill(k);
    const thetasDe = (sc) => {
      const out = new Float64Array(N);
      let acum = 0;
      for (let j = 0; j < nT; j++) {
        const a = lim[j], b = lim[j + 1];
        for (let i = a; i <= b; i++) out[i] = th0 + acum + sc[j] * (forma[i] - forma[a]);
        acum += sc[j] * (forma[b] - forma[a]);
      }
      return out;
    };
    let costo = rk.f;
    for (let barrido = 0; barrido < 3; barrido++) {
      for (let j = 0; j < nT; j++) {
        const s0 = esc[j];
        const r = seccionAurea((ls) => { esc[j] = Math.exp(ls); return costoAngulos(e, regs, pistas, indice, thetasDe(esc)); }, Math.log(s0) - 0.3, Math.log(s0) + 0.3, 9);
        if (r.f < costo) { esc[j] = Math.exp(r.x); costo = r.f; } else esc[j] = s0;
      }
    }
    const th = thetasDe(esc);
    for (let i = 0; i < N; i++) regs[i].pose.theta = th[i];
    return { k, tramos: Array.from(esc).map((x) => +x.toFixed(3)), costoGlobal: rk.f, costo };
  }

  // Refina el cierre con las siluetas completas (IoU contra el primer cuadro), ±12 cuadros.
  function refinarCierre(regs, indice, n) {
    const a = Im.desempaquetar(regs[0].bits, n);
    const b = new Uint8Array(n);
    const i0 = Math.max(1, Math.round(indice) - 12), i1 = Math.min(regs.length - 1, Math.round(indice) + 12);
    const iou = [];
    for (let i = i0; i <= i1; i++) {
      Im.desempaquetar(regs[i].bits, n, b);
      let inter = 0, uni = 0;
      for (let k = 0; k < n; k++) { const x = a[k], y = b[k]; if (x | y) { uni++; if (x & y) inter++; } }
      iou.push(uni ? inter / uni : 0);
    }
    let q = 0;
    for (let k = 1; k < iou.length; k++) if (iou[k] > iou[q]) q = k;
    let frac = 0;
    if (q > 0 && q < iou.length - 1) {
      const den = iou[q - 1] - 2 * iou[q] + iou[q + 1];
      if (den < 0) frac = Math.max(-0.5, Math.min(0.5, 0.5 * (iou[q - 1] - iou[q + 1]) / den));
    }
    const i = i0 + q;
    const j = Math.max(0, Math.min(regs.length - 1, i + (frac < 0 ? -1 : 1)));
    const theta = regs[i].pose.theta + Math.abs(frac) * (regs[j].pose.theta - regs[i].pose.theta);
    return { indice: i + frac, theta, iou: iou[q] };
  }

  function vistasInconsistentes(res, vistas) {
    const [nx, ny, nz] = res.dims, c = res.campo, h = res.h, o = res.origen;
    const pts = [];
    for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      if (c[(k * ny + j) * nx + i] > 0.5 * h) pts.push(o[0] + i * h, o[1] + j * h, o[2] + k * h);
    }
    const nP = pts.length / 3;
    if (nP < 50) return [];
    const paso = Math.max(1, Math.floor(nP / 4000));
    const malas = [];
    vistas.forEach((v, q) => {
      let tot = 0, fuera = 0;
      for (let s = 0; s < nP; s += paso) {
        const x = pts[3 * s], y = pts[3 * s + 1], z = pts[3 * s + 2], P = v.P;
        const w = P[8] * x + P[9] * y + P[10] * z + P[11];
        const u = (P[0] * x + P[1] * y + P[2] * z + P[3]) / w, vv = (P[4] * x + P[5] * y + P[6] * z + P[7]) / w;
        tot++;
        if (u < 0 || vv < 0 || u > v.W - 1 || vv > v.H - 1) continue;
        if (Ta.sdVista(v, u, vv, false) < -1.5) fuera++;
      }
      if (tot && fuera / tot > 0.02) malas.push(q);
    });
    // Nunca descartar más de un 15 % de las vistas.
    if (malas.length > 0.15 * vistas.length) return [];
    return malas;
  }

  /* Color por vértice: para cada vértice se eligen las vistas de color más frontales en las que es
   * visible (z-buffer por vista) y se promedia el color.
   */
  function colorear(e, malla, regs) {
    const cam = e.cam;
    const conColor = regs.filter((r) => r.color && r.poseConfiable !== false && !r.movido);
    if (!conColor.length) return;
    // Hasta 36 vistas de color repartidas en ángulo.
    const th0 = regs[0].pose.theta;
    const bins = new Array(36).fill(null);
    for (const r of conColor) {
      let a = (r.pose.theta - th0) / (2 * Math.PI); a -= Math.floor(a);
      const b = Math.min(35, (a * 36) | 0);
      if (!bins[b] || (r.rms || 1) < (bins[b].rms || 1)) bins[b] = r;
    }
    const vc = bins.filter(Boolean);
    const P = malla.pos, T = malla.tri, nv = P.length / 3;
    const N = Ma.normalesVertice(malla);
    const acum = new Float64Array(4 * nv);
    const esc = e.op.escalaColor;
    for (const r of vc) {
      const cw = r.color.w, ch = r.color.h, rgb = r.color.rgb;
      // Proyección a la miniatura de color.
      const Pm = Cm.matrizProyeccion(cam, r.pose);
      const s = 1 / esc;
      const proy = new Float32Array(3 * nv);
      for (let v = 0; v < nv; v++) {
        const x = P[3 * v], y = P[3 * v + 1], z = P[3 * v + 2];
        const w = Pm[8] * x + Pm[9] * y + Pm[10] * z + Pm[11];
        proy[3 * v] = ((Pm[0] * x + Pm[1] * y + Pm[2] * z + Pm[3]) / w + 0.5) * s - 0.5;
        proy[3 * v + 1] = ((Pm[4] * x + Pm[5] * y + Pm[6] * z + Pm[7]) / w + 0.5) * s - 0.5;
        proy[3 * v + 2] = w;
      }
      // Z-buffer.
      const zb = new Float32Array(cw * ch).fill(Infinity);
      for (let t = 0; t < T.length; t += 3) rasterZ(proy, T[t], T[t + 1], T[t + 2], zb, cw, ch);
      const Co = Cm.centroEnObjeto(cam, r.pose);
      for (let v = 0; v < nv; v++) {
        const u = proy[3 * v], vv = proy[3 * v + 1], z = proy[3 * v + 2];
        if (!(u >= 0 && vv >= 0 && u <= cw - 1 && vv <= ch - 1)) continue;
        const dx = Co[0] - P[3 * v], dy = Co[1] - P[3 * v + 1], dz = Co[2] - P[3 * v + 2];
        const l = Math.hypot(dx, dy, dz);
        const cosA = (N[3 * v] * dx + N[3 * v + 1] * dy + N[3 * v + 2] * dz) / l;
        if (cosA < 0.25) continue;
        const zi = zb[Math.round(vv) * cw + Math.round(u)];
        if (z > zi * 1.01 + 0.002) continue; // tapado
        const w = cosA * cosA * cosA;
        for (let k = 0; k < 3; k++) acum[4 * v + k] += w * muestraRGB(rgb, cw, ch, u, vv, k);
        acum[4 * v + 3] += w;
      }
    }
    const color = new Uint8Array(3 * nv);
    const tiene = new Uint8Array(nv);
    for (let v = 0; v < nv; v++) {
      if (acum[4 * v + 3] > 0) {
        for (let k = 0; k < 3; k++) color[3 * v + k] = Math.max(0, Math.min(255, Math.round(acum[4 * v + k] / acum[4 * v + 3])));
        tiene[v] = 1;
      }
    }
    // Vértices sin vista (base, huecos): se difunde el color de los vecinos.
    for (let pasada = 0; pasada < 30; pasada++) {
      let faltan = 0;
      for (let t = 0; t < T.length; t += 3) {
        for (let k = 0; k < 3; k++) {
          const a = T[t + k], b = T[t + (k + 1) % 3];
          if (!tiene[a] && tiene[b] === 1) { color[3 * a] = color[3 * b]; color[3 * a + 1] = color[3 * b + 1]; color[3 * a + 2] = color[3 * b + 2]; tiene[a] = 2; }
        }
      }
      for (let v = 0; v < nv; v++) { if (tiene[v] === 2) tiene[v] = 1; if (!tiene[v]) faltan++; }
      if (!faltan) break;
    }
    for (let v = 0; v < nv; v++) if (!tiene[v]) { color[3 * v] = 160; color[3 * v + 1] = 160; color[3 * v + 2] = 160; }
    malla.color = color;
  }

  function muestraRGB(rgb, w, h, u, v, k) {
    const x0 = Math.min(u | 0, w - 2), y0 = Math.min(v | 0, h - 2), ax = u - x0, ay = v - y0;
    const i = (y0 * w + x0) * 3 + k;
    return (rgb[i] * (1 - ax) + rgb[i + 3] * ax) * (1 - ay) + (rgb[i + 3 * w] * (1 - ax) + rgb[i + 3 * w + 3] * ax) * ay;
  }

  function rasterZ(p, a, b, c, zb, w, h) {
    const ax = p[3 * a], ay = p[3 * a + 1], az = p[3 * a + 2];
    const bx = p[3 * b], by = p[3 * b + 1], bz = p[3 * b + 2];
    const cx = p[3 * c], cy = p[3 * c + 1], cz = p[3 * c + 2];
    if (az <= 0 || bz <= 0 || cz <= 0) return;
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), x1 = Math.min(w - 1, Math.ceil(Math.max(ax, bx, cx)));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy))), y1 = Math.min(h - 1, Math.ceil(Math.max(ay, by, cy)));
    if (x0 > x1 || y0 > y1) return;
    const den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(den) < 1e-12) {
      const zm = Math.min(az, bz, cz), i = Math.round((ay + by + cy) / 3) * w + Math.round((ax + bx + cx) / 3);
      if (i >= 0 && i < zb.length && zm < zb[i]) zb[i] = zm;
      return;
    }
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const l1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / den;
        const l2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / den;
        const l3 = 1 - l1 - l2;
        if (l1 < -0.05 || l2 < -0.05 || l3 < -0.05) continue;
        const z = l1 * az + l2 * bz + l3 * cz;
        const i = y * w + x;
        if (z < zb[i]) zb[i] = z;
      }
    }
  }

  /* Escala a milímetros.
   *  escala: {tipo: "alturaCamara" | "alturaObjeto" | "anchoObjeto", mm}
   */
  function factorEscala(e, malla, escala) {
    const bb = Ma.caja(malla);
    const s = escala || { tipo: "alturaCamara", mm: 300 };
    if (s.tipo === "alturaObjeto" && bb.tam[1] > 0) return s.mm / bb.tam[1];
    if (s.tipo === "anchoObjeto") return s.mm / Math.max(bb.tam[0], bb.tam[2]);
    return s.mm || 300;
  }

  async function exportar(e, op) {
    op = op || {};
    const malla = e.malla;
    if (!malla) throw new Error("Todavía no hay malla");
    const k = factorEscala(e, malla, op.escala);
    const imp = Ma.aImpresion(malla, k);
    const ver = Ma.verificar(imp);
    const nombre = op.nombre || "objeto-3d";
    const stl = Ex.stlBinario(imp, nombre);
    const tmf = await Ex.archivo3mf(imp, {
      nombre, color: op.color !== false,
      descripcion: "Escaneado con " + Ex.APP + " (" + (e.infoReconstruccion ? e.infoReconstruccion.vistas : "?") + " vistas)",
      miniaturaPng: op.miniaturaPng || null
    });
    const bb = Ma.caja(imp);
    return {
      stl, tmf, nombreStl: Ex.nombreArchivo(nombre, "stl"), nombre3mf: Ex.nombreArchivo(nombre, "3mf"),
      escala: k, tamMm: bb.tam, volumenMm3: ver.volumen, areaMm2: ver.area, estanca: ver.estanca, triangulos: ver.triangulos
    };
  }

  const api = {
    OPC, crearEscaner, agregarFondo, finalizarFondo, procesar, iniciarEscaneo, terminarEscaneo,
    reconstruir, exportar, factorEscala, infoCamara
  };
  if (enNode) module.exports = api;
  else root.Escaner = api;
})(typeof self !== "undefined" ? self : this);
