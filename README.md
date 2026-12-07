# 3D LIDAR EHLOM

Escáner 3D que funciona **en el navegador del celular**. Filma un objeto durante 30 segundos mientras
lo hacés girar sobre una base, reconstruye su forma en 3D y te deja guardar el modelo como **STL** y
**3MF** en la app **Archivos** de tu celular.

- **Privado:** todo se calcula en tu celular, en memoria. No se sube nada a ningún servidor y no se
  guarda nada en el navegador. El único archivo que queda es el que vos guardás.
- **Listo para imprimir:** la malla sale cerrada (estanca, sin bordes abiertos), con la base plana
  apoyada en z = 0 y en milímetros.
- **3MF con color:** el 3MF incluye el color de cada vértice, el nombre de la figura y una miniatura.

> Nota: los navegadores no dan acceso al sensor LiDAR del iPhone. «LIDAR» es el nombre del proyecto:
> la profundidad se obtiene por visión computacional (siluetas + movimiento), con la cámara común.

---

## Cómo se usa (paso a paso)

**Qué necesitás**
- Una base que gire: un plato, una tapa o una bandeja giratoria (si no gira sola, la girás con la mano
  desde el borde).
- **Recomendado:** una hoja de diario o revista abajo del objeto (o un plato con dibujo). La textura de
  la base permite medir el giro con precisión de centésimas de grado. Con una base lisa también
  funciona, pero menos preciso.
- Algo para dejar el celular **quieto** (un vaso, libros, un trípode).

**Pasos** (la app te guía: cada paso tiene una lista de verificación que se pone en verde ✓)
1. **Preparar:** escribí el nombre de la figura y tocá **«Activar cámara y sensores»**. Aceptá los
   permisos (cámara y movimiento).
2. **Encuadrar:** apoyá el celular quieto mirando la base un poco desde arriba. El inclinómetro marca
   en verde la zona ideal (15°–35°) y el nivel muestra si está derecho. Con la base **vacía**, tocá en
   la imagen el **centro de la base** y después **«Capturar base vacía»**.
3. **Base:** 1 segundo sin mover nada. La app te dice si la base tiene textura suficiente.
4. **Objeto:** poné el objeto en el centro y sacá las manos. Cuando la silueta (magenta) está estable,
   tocá **«Escanear 30 s»**.
5. **Escanear:** girá la base **despacio y parejo**. El velocímetro marca la velocidad ideal, el anillo
   de cobertura se va llenando (también aparece dibujado sobre la base, en la imagen) y un mensaje te
   dice si a ese ritmo completás la vuelta.
6. **Modelo:** revisá el modelo en 3D (girá con el dedo), poné una **medida real** para la escala (por
   ejemplo, la altura del objeto en mm) y tocá **«Guardar ambos en Archivos»**:
   - **iPhone/iPad:** se abre la hoja de compartir → **«Guardar en Archivos»** → elegí la carpeta.
   - **Android:** se guarda en **Descargas** (visible en la app Archivos).
   - **Computadora:** se abre «Guardar como» (Chrome/Edge) o se descarga.

**Botones de arriba:** `TEC` muestra u oculta la telemetría técnica (fps, ángulo θ, velocidad ω,
puntos seguidos, cobertura, memoria, consola de eventos); `◐` activa el **contraste máximo**; `?`
abre la ayuda con el significado de cada indicador.

**Instalarla como app:** en el iPhone, en Safari → Compartir → **«Agregar a inicio»**. En Android,
Chrome → menú → **«Instalar app»**. Abre a pantalla completa y funciona sin conexión (solo se guarda
el código de la app, nunca tus escaneos).

**Consejos para mejores resultados**
- Luz pareja, sin sol directo (las sombras duras complican la silueta).
- Que el objeto **contraste** con la base y con el fondo.
- Que el objeto entre entero en la imagen durante toda la vuelta.
- **No muevas el celular** durante el escaneo: si se mueve, la página lo avisa.
- Objetos transparentes o espejados no se pueden escanear con este método.

**Limitaciones (propias del método de siluetas)**
- Las concavidades que no se ven en ninguna silueta (el interior de una taza, una hendidura en una
  cara) quedan "rellenas".
- Una cara plana mirando hacia la cámara (por ejemplo, la tapa de una caja vista desde arriba) puede
  quedar un poco "abombada": cuanto más baja esté la cámara (cerca de la altura del objeto), menor es
  ese efecto.

---

## Publicar la página (GitHub Pages, una sola vez)

La cámara del navegador solo funciona con `https`, y GitHub Pages lo da gratis.

1. Entrá al repositorio en GitHub → pestaña **Settings**.
2. En el menú de la izquierda, **Pages**.
3. En **Build and deployment → Source**, elegí **Deploy from a branch**.
4. En **Branch** elegí **`main`** y la carpeta **`/ (root)`**. Tocá **Save**.
5. Esperá 1–2 minutos. La dirección queda en esa misma pantalla, normalmente
   **https://lag-fc.github.io/LIDAR-CELULAR/**. Abrila desde el celular (Safari o Chrome).

---

## Para desarrolladores

Sin dependencias, sin compilación: JavaScript puro. Los módulos de `js/nucleo/` no tocan el DOM y se
cargan igual en el navegador, en el *worker* y en Node.

```
index.html, css/app.css      interfaz: asistente de 6 pasos, HUD y telemetría (docs/DISENO.md)
js/app.js                    controlador del asistente
js/hud.js                    instrumentos y realidad aumentada sobre la cámara
js/visor3d.js                visor 3D WebGL del modelo
manifest.webmanifest, sw.js  instalación como app (íconos en iconos/)
js/captura.js                cámara (hasta 60 fps) + sensores de orientación y giro
js/guardar.js                guardado en Archivos (compartir / «Guardar como» / descarga)
js/vista.js                  vista previa 3D por software (si no hay WebGL)
js/worker.js                 hilo de procesamiento (todo el cálculo pesado)
js/nucleo/                   algoritmos (ver docs/ALGORITMO.md)
pruebas/                     pruebas unitarias, de integración sintética y de punta a punta
```

Probar en la computadora:

```bash
python3 -m http.server 8000
```

Correr todas las pruebas de Node (≈ 3 min):

```bash
bash pruebas/correr-todo.sh
```

Prueba de punta a punta en Chromium con cámara falsa (genera un video sintético de 136 MB):

```bash
node pruebas/generar-y4m.js /tmp/escena.y4m
```

```bash
node pruebas/e2e.js /tmp/escena.y4m /tmp 8000
```

Parámetros de URL útiles para pruebas: `?duracion=30` (segundos de escaneo), `?fondo=30` (cuadros
de fondo), `?guardar=descarga|compartir|selector`, `?lado=480` (lado mayor de la imagen de proceso).
