/* sw.js — Service worker de 3D LIDAR EHLOM.
 * Guarda SOLO el código de la aplicación para que abra sin conexión. Nunca guarda imágenes,
 * escaneos ni modelos: esos viven en la memoria del worker hasta que el usuario los guarda.
 * Estrategia: primero la red (siempre la última versión publicada), y si no hay red, la copia.
 */
"use strict";
const VERSION = "ehlom-v2.0.0";
const ARCHIVOS = [
  "./", "index.html", "css/app.css", "manifest.webmanifest",
  "iconos/icono.svg", "iconos/icono-192.png", "iconos/icono-512.png", "iconos/icono-maskable-512.png", "iconos/apple-touch-icon.png",
  "js/app.js", "js/captura.js", "js/guardar.js", "js/hud.js", "js/visor3d.js", "js/vista.js", "js/worker.js",
  "js/nucleo/mat.js", "js/nucleo/camara.js", "js/nucleo/imagen.js", "js/nucleo/fondo.js", "js/nucleo/seguimiento.js",
  "js/nucleo/pose.js", "js/nucleo/alineacion.js", "js/nucleo/tallado.js", "js/nucleo/malla.js", "js/nucleo/exportar.js",
  "js/nucleo/escaner.js"
];

self.addEventListener("install", (ev) => {
  ev.waitUntil(caches.open(VERSION).then((c) => c.addAll(ARCHIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (ev) => {
  ev.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", (ev) => {
  const req = ev.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;
  ev.respondWith(
    fetch(req).then((r) => {
      if (r.ok) { const copia = r.clone(); caches.open(VERSION).then((c) => c.put(req, copia)); }
      return r;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || caches.match("index.html")))
  );
});
