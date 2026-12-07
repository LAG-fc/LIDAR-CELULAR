/* camara.js — Modelo de cámara estenopeica + gravedad + plano de la base.
 *
 * Sistemas de coordenadas:
 *  - Cámara: x a la derecha de la imagen, y hacia ABAJO, z hacia adelante (visión por computadora).
 *    El centro del píxel (i, j) está en la coordenada (i, j).
 *  - Mundo: Y hacia arriba (contrario a la gravedad que miden los sensores). El plano de apoyo
 *    (la base giratoria) es y = 0. La unidad de longitud es la ALTURA de la cámara sobre ese
 *    plano (la cámara está en y = 1). La escala real (mm) se fija al exportar.
 *  - Objeto (= base): sistema solidario a la base giratoria. Pose por cuadro {theta, tx, tz}:
 *        X_mundo = Ry(theta) · X_objeto + (tx, 0, tz)
 *    Al capturar el fondo la pose es la identidad (objeto = mundo).
 */
(function (root) {
  "use strict";
  const M = (typeof module === "object" && module.exports) ? require("./mat.js") : root.Mat3D;
  const GRAD = Math.PI / 180;

  /* Vector "arriba" en coordenadas de cámara a partir de DeviceOrientationEvent (beta, gamma).
   * W3C: R = Rz(alpha)·Rx(beta)·Ry(gamma) lleva del dispositivo a la Tierra; el "arriba" de la
   * Tierra (0,0,1) en coordenadas del dispositivo es la 3.ª fila de R, que no depende de alpha:
   *   up_disp = (−cosβ·sinγ, sinβ, cosβ·cosγ)
   * Dispositivo: x derecha, y hacia el borde superior, z saliendo de la pantalla. La cámara trasera
   * mira hacia −z. Si la pantalla está girada (apaisado), los cuadros de video vienen girados igual.
   */
  function arribaDesdeOrientacion(beta, gamma, anguloPantalla) {
    const b = beta * GRAD, g = gamma * GRAD;
    const ux = -Math.cos(b) * Math.sin(g), uy = Math.sin(b), uz = Math.cos(b) * Math.cos(g);
    return dispositivoACamara(ux, uy, uz, anguloPantalla);
  }

  // A partir de accelerationIncludingGravity. `signo` = +1 si el sensor informa la reacción
  // (en reposo boca arriba da z ≈ +9,8, como pide el W3C); −1 si informa al revés.
  function arribaDesdeAceleracion(ax, ay, az, anguloPantalla, signo) {
    const s = signo || 1;
    return dispositivoACamara(ax * s, ay * s, az * s, anguloPantalla);
  }

  function dispositivoACamara(ux, uy, uz, anguloPantalla) {
    const a = (anguloPantalla || 0) * GRAD;
    const sx = ux * Math.cos(a) - uy * Math.sin(a);
    const sy = ux * Math.sin(a) + uy * Math.cos(a);
    return M.normalize([sx, -sy, -uz]);
  }

  // Sin sensores: cámara inclinada `elev` grados hacia abajo y girada `rol` grados.
  function arribaPorDefecto(elev, rol) {
    const e = (elev === undefined ? 25 : elev) * GRAD, r = (rol || 0) * GRAD;
    const x = 0, y = -Math.cos(e), z = -Math.sin(e);
    return [x * Math.cos(r) - y * Math.sin(r), x * Math.sin(r) + y * Math.cos(r), z];
  }

  // Elevación (grados, positiva = mirando hacia abajo) y rol de la cámara.
  function elevacionDe(up) { return Math.asin(Math.max(-1, Math.min(1, -up[2]))) / GRAD; }
  function rolDe(up) { return Math.atan2(up[0], -up[1]) / GRAD; }

  /* Crea la cámara.
   *  op.W, op.H: tamaño de la imagen de proceso.
   *  op.fovLargo: campo de visión (grados) sobre el lado largo de la imagen (≈ 66° en la cámara
   *               principal de la mayoría de los celulares).
   *  op.arriba: vector arriba en coordenadas de cámara (de los sensores).
   *  op.base: [u, v] píxel del centro de la base (toque del usuario). Define el origen.
   */
  function crearCamara(op) {
    const W = op.W, H = op.H;
    const fov = op.fovLargo || 66;
    const f = (Math.max(W, H) / 2) / Math.tan(fov * GRAD / 2);
    const cam = {
      W, H, fov, fx: f, fy: f, cx: (W - 1) / 2, cy: (H - 1) / 2,
      up: M.normalize(op.arriba || arribaPorDefecto(25)),
      R: null, Rt: null, C: [0, 1, 0], base: null
    };
    orientar(cam);
    const base = op.base || [cam.cx, cam.cy + 0.12 * H];
    fijarOrigen(cam, base[0], base[1]);
    return cam;
  }

  // Construye la rotación mundo→cámara a partir del vector arriba.
  function orientar(cam) {
    const up = cam.up;
    let adelante = M.sub([0, 0, 1], M.scale(up, up[2]));
    if (M.norm(adelante) < 1e-3) adelante = M.sub([0, -1, 0], M.scale(up, -up[1])); // mirando al piso
    const Zw = M.normalize(adelante), Yw = up, Xw = M.cross(Yw, Zw);
    cam.R = [Xw[0], Yw[0], Zw[0], Xw[1], Yw[1], Zw[1], Xw[2], Yw[2], Zw[2]];
    cam.Rt = M.m3T(cam.R);
  }

  // Ubica el origen del mundo en el punto del plano que se ve en el píxel (u, v).
  function fijarOrigen(cam, u, v) {
    cam.C = [0, 1, 0];
    let P = planoDesdePixel(cam, u, v);
    if (!P) {
      const d = rayoMundo(cam, cam.cx, cam.cy);
      const h = M.normalize([d[0], 0, d[2]]);
      P = [h[0] * 1.5, 0, h[2] * 1.5];
    }
    cam.C = [-P[0], 1, -P[2]];
    cam.base = [u, v];
    return cam;
  }

  // Cambia la orientación (refinamiento de elevación/rol) conservando el píxel de la base.
  function reorientar(cam, up) {
    cam.up = M.normalize(up);
    orientar(cam);
    fijarOrigen(cam, cam.base[0], cam.base[1]);
    return cam;
  }

  function rayoMundo(cam, u, v) {
    return M.normalize(M.m3vec(cam.Rt, [(u - cam.cx) / cam.fx, (v - cam.cy) / cam.fy, 1]));
  }

  // Intersección del rayo del píxel con el plano y = 0 (o null si el rayo no baja).
  function planoDesdePixel(cam, u, v) {
    const d = rayoMundo(cam, u, v);
    if (d[1] > -1e-6) return null;
    const s = -cam.C[1] / d[1];
    return [cam.C[0] + s * d[0], 0, cam.C[2] + s * d[2]];
  }

  function proyectarMundo(cam, X) {
    const Xc = M.m3vec(cam.R, M.sub(X, cam.C));
    return [cam.fx * Xc[0] / Xc[2] + cam.cx, cam.fy * Xc[1] / Xc[2] + cam.cy, Xc[2]];
  }

  function aMundo(pose, Xo) {
    const c = Math.cos(pose.theta), s = Math.sin(pose.theta);
    return [c * Xo[0] + s * Xo[2] + pose.tx, Xo[1], -s * Xo[0] + c * Xo[2] + pose.tz];
  }
  function aObjeto(pose, Xw) {
    const c = Math.cos(pose.theta), s = Math.sin(pose.theta);
    const x = Xw[0] - pose.tx, z = Xw[2] - pose.tz;
    return [c * x - s * z, Xw[1], s * x + c * z];
  }

  /* Matriz de proyección 3×4 (Float64Array de 12, por filas) que lleva un punto en coordenadas
   * de OBJETO a la imagen: [u·z, v·z, z] = P · [X; 1].  P = K · [R·Ry | R·(t − C)].
   */
  function matrizProyeccion(cam, pose) {
    const A = M.m3mul(cam.R, M.rotY(pose.theta));
    const b = M.m3vec(cam.R, [pose.tx - cam.C[0], -cam.C[1], pose.tz - cam.C[2]]);
    const P = new Float64Array(12);
    for (let j = 0; j < 3; j++) {
      P[j] = cam.fx * A[j] + cam.cx * A[6 + j];
      P[4 + j] = cam.fy * A[3 + j] + cam.cy * A[6 + j];
      P[8 + j] = A[6 + j];
    }
    P[3] = cam.fx * b[0] + cam.cx * b[2];
    P[7] = cam.fy * b[1] + cam.cy * b[2];
    P[11] = b[2];
    return P;
  }

  function proyectarConMatriz(P, X) {
    const z = P[8] * X[0] + P[9] * X[1] + P[10] * X[2] + P[11];
    return [(P[0] * X[0] + P[1] * X[1] + P[2] * X[2] + P[3]) / z,
            (P[4] * X[0] + P[5] * X[1] + P[6] * X[2] + P[7]) / z, z];
  }

  function centroEnObjeto(cam, pose) { return aObjeto(pose, cam.C); }
  function rayoEnObjeto(cam, pose, u, v) {
    const d = rayoMundo(cam, u, v);
    const c = Math.cos(pose.theta), s = Math.sin(pose.theta);
    return [c * d[0] - s * d[2], d[1], s * d[0] + c * d[2]];
  }

  // Copia serializable (para enviar entre hilos).
  function serializar(cam) {
    return { W: cam.W, H: cam.H, fov: cam.fov, up: cam.up.slice(), base: cam.base.slice() };
  }
  function deserializar(o) {
    return crearCamara({ W: o.W, H: o.H, fovLargo: o.fov, arriba: o.up, base: o.base });
  }

  const api = {
    GRAD, arribaDesdeOrientacion, arribaDesdeAceleracion, arribaPorDefecto, elevacionDe, rolDe,
    crearCamara, reorientar, fijarOrigen, rayoMundo, planoDesdePixel, proyectarMundo,
    aMundo, aObjeto, matrizProyeccion, proyectarConMatriz, centroEnObjeto, rayoEnObjeto,
    serializar, deserializar
  };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.Camara = api;
})(typeof self !== "undefined" ? self : this);
