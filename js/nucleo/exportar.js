/* exportar.js — Escritura de STL binario y 3MF (paquete ZIP/OPC escrito a mano).
 * Las coordenadas que recibe ya están en milímetros con Z hacia arriba (Malla.aImpresion).
 */
(function (root) {
  "use strict";

  const APP = "3D LIDAR EHLOM";

  function normalTriangulo(P, a, b, c) {
    const ux = P[3 * b] - P[3 * a], uy = P[3 * b + 1] - P[3 * a + 1], uz = P[3 * b + 2] - P[3 * a + 2];
    const vx = P[3 * c] - P[3 * a], vy = P[3 * c + 1] - P[3 * a + 1], vz = P[3 * c + 2] - P[3 * a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    return [nx / l, ny / l, nz / l];
  }

  // ASCII seguro para el encabezado del STL (80 bytes, sin empezar con "solid").
  function ascii(s, max) {
    let r = "";
    for (const ch of String(s || "")) {
      const c = ch.codePointAt(0);
      r += c >= 32 && c < 127 ? ch : (/[áàä]/i.test(ch) ? "a" : /[éèë]/i.test(ch) ? "e" : /[íìï]/i.test(ch) ? "i" : /[óòö]/i.test(ch) ? "o" : /[úùü]/i.test(ch) ? "u" : /ñ/i.test(ch) ? "n" : "_");
      if (r.length >= max) break;
    }
    return r.slice(0, max);
  }

  function stlBinario(malla, nombre) {
    const P = malla.pos, T = malla.tri, nt = T.length / 3;
    const buf = new ArrayBuffer(84 + 50 * nt);
    const dv = new DataView(buf);
    const enc = ascii(APP + " | " + (nombre || "objeto") + " | mm", 80);
    for (let i = 0; i < enc.length; i++) dv.setUint8(i, enc.charCodeAt(i));
    dv.setUint32(80, nt, true);
    let o = 84;
    for (let t = 0; t < nt; t++) {
      const a = T[3 * t], b = T[3 * t + 1], c = T[3 * t + 2];
      const n = normalTriangulo(P, a, b, c);
      dv.setFloat32(o, n[0], true); dv.setFloat32(o + 4, n[1], true); dv.setFloat32(o + 8, n[2], true);
      o += 12;
      for (const v of [a, b, c]) {
        dv.setFloat32(o, P[3 * v], true); dv.setFloat32(o + 4, P[3 * v + 1], true); dv.setFloat32(o + 8, P[3 * v + 2], true);
        o += 12;
      }
      dv.setUint16(o, 0, true);
      o += 2;
    }
    return buf;
  }

  // Lector de STL binario (para verificar).
  function leerStl(buf) {
    const dv = new DataView(buf);
    const nt = dv.getUint32(80, true);
    const pos = new Float32Array(9 * nt);
    let o = 84;
    for (let t = 0; t < nt; t++) {
      o += 12;
      for (let k = 0; k < 9; k++) { pos[9 * t + k] = dv.getFloat32(o, true); o += 4; }
      o += 2;
    }
    return { triangulos: nt, pos };
  }

  function xmlEsc(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
  }

  function hex2(v) { return (v < 16 ? "0" : "") + v.toString(16).toUpperCase(); }

  // Texto del modelo 3MF (núcleo + extensión de materiales para color por vértice).
  function modelo3mf(malla, op) {
    op = op || {};
    const P = malla.pos, T = malla.tri, nv = P.length / 3, nt = T.length / 3;
    const nombre = op.nombre || "objeto";
    const fecha = op.fecha || new Date().toISOString().slice(0, 10);
    const conColor = !!(malla.color && op.color !== false);
    const partes = [];
    partes.push('<?xml version="1.0" encoding="UTF-8"?>\n');
    partes.push('<model unit="millimeter" xml:lang="es-AR" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"' +
      (conColor ? ' xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/02"' : "") + ">\n");
    partes.push(' <metadata name="Title">' + xmlEsc(nombre) + "</metadata>\n");
    partes.push(' <metadata name="Application">' + APP + "</metadata>\n");
    partes.push(' <metadata name="CreationDate">' + fecha + "</metadata>\n");
    if (op.descripcion) partes.push(' <metadata name="Description">' + xmlEsc(op.descripcion) + "</metadata>\n");
    partes.push(" <resources>\n");
    if (conColor) {
      partes.push('  <m:colorgroup id="2">\n');
      const C = malla.color;
      const lineas = new Array(nv);
      for (let v = 0; v < nv; v++) lineas[v] = '   <m:color color="#' + hex2(C[3 * v]) + hex2(C[3 * v + 1]) + hex2(C[3 * v + 2]) + '"/>';
      partes.push(lineas.join("\n"), "\n  </m:colorgroup>\n");
    }
    partes.push('  <object id="1" type="model" name="' + xmlEsc(nombre) + '"' + (conColor ? ' pid="2" pindex="0"' : "") + ">\n   <mesh>\n    <vertices>\n");
    const vs = new Array(nv);
    for (let v = 0; v < nv; v++) {
      vs[v] = '     <vertex x="' + num(P[3 * v]) + '" y="' + num(P[3 * v + 1]) + '" z="' + num(P[3 * v + 2]) + '"/>';
    }
    partes.push(vs.join("\n"), "\n    </vertices>\n    <triangles>\n");
    const ts = new Array(nt);
    for (let t = 0; t < nt; t++) {
      const a = T[3 * t], b = T[3 * t + 1], c = T[3 * t + 2];
      ts[t] = '     <triangle v1="' + a + '" v2="' + b + '" v3="' + c + '"' + (conColor ? ' p1="' + a + '" p2="' + b + '" p3="' + c + '"' : "") + "/>";
    }
    partes.push(ts.join("\n"), "\n    </triangles>\n   </mesh>\n  </object>\n </resources>\n");
    partes.push(' <build>\n  <item objectid="1"/>\n </build>\n</model>\n');
    return partes.join("");
  }

  function num(x) {
    const s = (Math.round(x * 10000) / 10000).toString();
    return s === "-0" ? "0" : s;
  }

  const TIPOS = '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">\n' +
    ' <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>\n' +
    ' <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>\n' +
    ' <Default Extension="png" ContentType="image/png"/>\n' +
    "</Types>\n";

  function relaciones(conMiniatura) {
    return '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n' +
      ' <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>\n' +
      (conMiniatura ? ' <Relationship Target="/Metadata/thumbnail.png" Id="rel1" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/thumbnail"/>\n' : "") +
      "</Relationships>\n";
  }

  /* Archivo 3MF completo. Devuelve Promise<Uint8Array>.
   * op: {nombre, descripcion, miniaturaPng (Uint8Array), comprimir (true)}
   */
  async function archivo3mf(malla, op) {
    op = op || {};
    const enc = new TextEncoder();
    const entradas = [
      { nombre: "[Content_Types].xml", datos: enc.encode(TIPOS) },
      { nombre: "_rels/.rels", datos: enc.encode(relaciones(!!op.miniaturaPng)) },
      { nombre: "3D/3dmodel.model", datos: enc.encode(modelo3mf(malla, op)) }
    ];
    if (op.miniaturaPng) entradas.push({ nombre: "Metadata/thumbnail.png", datos: op.miniaturaPng, guardar: true });
    return zip(entradas, op.comprimir !== false);
  }

  // ---------- ZIP ----------
  let tablaCrc = null;
  function crc32(datos) {
    if (!tablaCrc) {
      tablaCrc = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
        tablaCrc[n] = c >>> 0;
      }
    }
    let c = 0xFFFFFFFF;
    for (let i = 0; i < datos.length; i++) c = tablaCrc[(c ^ datos[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  async function deflateRaw(datos) {
    if (typeof CompressionStream === "undefined") return null;
    try {
      const cs = new CompressionStream("deflate-raw");
      const w = cs.writable.getWriter();
      w.write(datos); w.close();
      const partes = [];
      const r = cs.readable.getReader();
      let total = 0;
      for (;;) {
        const { value, done } = await r.read();
        if (done) break;
        partes.push(value); total += value.length;
      }
      const out = new Uint8Array(total);
      let o = 0;
      for (const p of partes) { out.set(p, o); o += p.length; }
      return out;
    } catch (e) {
      return null;
    }
  }

  async function zip(entradas, comprimir) {
    const enc = new TextEncoder();
    const d = new Date();
    const hora = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const fecha = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    const locales = [], central = [];
    let offset = 0;
    for (const e of entradas) {
      const nombre = enc.encode(e.nombre);
      const crc = crc32(e.datos);
      let datos = e.datos, metodo = 0;
      if (comprimir && !e.guardar) {
        const c = await deflateRaw(e.datos);
        if (c && c.length < e.datos.length) { datos = c; metodo = 8; }
      }
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
      lh.setUint16(8, metodo, true); lh.setUint16(10, hora, true); lh.setUint16(12, fecha, true);
      lh.setUint32(14, crc, true); lh.setUint32(18, datos.length, true); lh.setUint32(22, e.datos.length, true);
      lh.setUint16(26, nombre.length, true); lh.setUint16(28, 0, true);
      locales.push(new Uint8Array(lh.buffer), nombre, datos);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true);
      ch.setUint16(10, metodo, true); ch.setUint16(12, hora, true); ch.setUint16(14, fecha, true);
      ch.setUint32(16, crc, true); ch.setUint32(20, datos.length, true); ch.setUint32(24, e.datos.length, true);
      ch.setUint16(28, nombre.length, true); ch.setUint16(30, 0, true); ch.setUint16(32, 0, true);
      ch.setUint16(34, 0, true); ch.setUint16(36, 0, true); ch.setUint32(38, 0, true); ch.setUint32(42, offset, true);
      central.push(new Uint8Array(ch.buffer), nombre);
      offset += 30 + nombre.length + datos.length;
    }
    let tamCentral = 0;
    for (const p of central) tamCentral += p.length;
    const fin = new DataView(new ArrayBuffer(22));
    fin.setUint32(0, 0x06054b50, true); fin.setUint16(4, 0, true); fin.setUint16(6, 0, true);
    fin.setUint16(8, entradas.length, true); fin.setUint16(10, entradas.length, true);
    fin.setUint32(12, tamCentral, true); fin.setUint32(16, offset, true); fin.setUint16(20, 0, true);
    const partes = locales.concat(central, [new Uint8Array(fin.buffer)]);
    let total = 0;
    for (const p of partes) total += p.length;
    const out = new Uint8Array(total);
    let o = 0;
    for (const p of partes) { out.set(p, o); o += p.length; }
    return out;
  }

  // Nombre de archivo seguro (conserva acentos, quita caracteres prohibidos en iOS/Android/Windows).
  function nombreArchivo(nombre, ext) {
    let s = String(nombre || "").normalize("NFC").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "").replace(/\s+/g, " ").trim();
    if (!s) s = "objeto-3d";
    if (s.length > 80) s = s.slice(0, 80).trim();
    return s + "." + ext;
  }

  const api = { APP, stlBinario, leerStl, modelo3mf, archivo3mf, zip, crc32, nombreArchivo };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.Exportar = api;
})(typeof self !== "undefined" ? self : this);
