// Genera STL y 3MF de una esfera tallada para validarlos con herramientas externas.
const fs = require("fs"), path = require("path");
const Ma = require("../js/nucleo/malla.js"), Ex = require("../js/nucleo/exportar.js");
const dir = process.argv[2] || ".";
// Campo: esfera de radio 0.3 centrada en (0, 0.35, 0) cortada por y ≥ 0
const n = 64, h = 0.8 / (n - 1), o = [-0.4, -0.5 * h, -0.4], campo = new Float32Array(n * n * n);
for (let k = 0; k < n; k++) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
  const x = o[0] + i * h, y = o[1] + j * h, z = o[2] + k * h;
  campo[(k * n + j) * n + i] = Math.min(0.3 - Math.hypot(x, y - 0.35, z), y);
}
let m = Ma.tetraedrosMarchantes({ campo, dims: [n, n, n], origen: o, h });
m = Ma.decimar(Ma.suavizarTaubin(m, 2), 3000);
m.color = new Uint8Array(m.pos.length);
for (let v = 0; v < m.pos.length / 3; v++) { m.color[3 * v] = 255 * (m.pos[3 * v + 1] / 0.65); m.color[3 * v + 1] = 80; m.color[3 * v + 2] = 200; }
const imp = Ma.aImpresion(m, 250); // unidad = 250 mm
const v = Ma.verificar(imp);
console.log("malla", JSON.stringify({ t: v.triangulos, estanca: v.estanca, genero: v.genero, vol_mm3: v.volumen.toFixed(0) }));
fs.writeFileSync(path.join(dir, "esfera.stl"), Buffer.from(Ex.stlBinario(imp, "Esfera de prueba ñandú")));
Ex.archivo3mf(imp, { nombre: "Esfera de prueba ñandú & <test>", descripcion: "prueba" }).then((z) => {
  fs.writeFileSync(path.join(dir, "esfera.3mf"), Buffer.from(z));
  console.log("3mf bytes", z.length, "nombre", Ex.nombreArchivo("Taza / de café: nº 1?", "3mf"));
});
