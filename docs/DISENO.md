# 3D LIDAR EHLOM — Diseño de la interfaz (objetivo 2)

## Concepto

Un **panel de instrumentos** (estilo HUD de cabina) sobre fondo casi negro: la app muestra en vivo lo
que el motor está midiendo, y al mismo tiempo **guía** al usuario paso a paso con verificaciones que se
ponen en verde cuando las condiciones son buenas. Dos capas de lectura:

- **Asistida** (para cualquiera): un paso por vez, una instrucción clara, una lista de verificación con
  ✓ / ! y un solo botón principal.
- **Técnica** (botón `TEC`): telemetría con 20 indicadores, gráfico de θ, ω y fps, consola de eventos
  con tiempos, y ficha técnica del modelo.

## Paleta (alto contraste cromático)

| Color | Hex | Significado |
|---|---|---|
| Cian | `#00E5FF` | datos, sistema, elemento activo |
| Magenta | `#FF2BD6` | el objeto (silueta, puntos del objeto, nube) |
| Lima | `#B6FF00` | correcto, listo, sector cubierto |
| Amarillo | `#FFE600` | atención, cotas |
| Naranja | `#FF9500` | fuera de rango recomendado |
| Rojo | `#FF3355` | error, grabando |
| Violeta | `#9B6BFF` | sensores (IMU) |
| Gris | `#7380B5` | pendiente, deshabilitado |
| Fondo | `#03040A` | casi negro con grilla tenue |

Contraste medido sobre el fondo (WCAG): texto 18,4:1, lima 16,9:1, amarillo 16,2:1, cian 13,3:1 y
naranja 9,3:1 (nivel AAA, ≥ 7:1); magenta 6,4:1, violeta 5,8:1, rojo 5,7:1 y el gris de los
elementos pendientes 5,4:1 (nivel AA, ≥ 4,5:1).
**Contraste máximo** (botón `◐`): negro puro, blanco, colores puros y bordes de 2 px, sin brillos.
También se respeta la preferencia del sistema «reducir movimiento».

Tipografía: la del sistema para textos y **monoespaciada con cifras tabulares** para todos los
números (no "bailan" al cambiar). Números con coma decimal (es-AR).

## Pasos del asistente

| # | Paso | Qué muestra | Verificaciones en vivo |
|---|---|---|---|
| 1 | Preparar | Nombre de la figura (con vista previa del nombre de archivo), lista de materiales | (orientativas, se tildan a mano) |
| 2 | Encuadrar | Inclinómetro con banda 15–35°, nivel de burbuja, barra de quietud, horizonte artificial y retícula sobre la cámara | inclinación · nivel · quietud · centro de la base marcado |
| 3 | Base | Anillo de progreso del aprendizaje del fondo | — |
| 4 | Objeto | Veredicto de textura de la base (alta / media / baja), silueta magenta con caja en px | detectado · entero · tamaño 20–80 % · silueta estable |
| 5 | Escanear | Cuenta regresiva grande, anillo de cobertura (36 sectores), velocímetro de giro con banda ideal, consejo dinámico, **anillo de cobertura en realidad aumentada** sobre la base | velocidad · completa la vuelta a tiempo · objeto dentro |
| 6 | Modelo | Etapas de la reconstrucción con tiempos, visor 3D, nombre, escala, tarjetas STL/3MF | — |

El consejo de giro predice si al ritmo actual se completa la vuelta antes de que termine el tiempo
("Bien: completás la vuelta en 9 s" / "Un poco más rápido…" / "Más despacio").

## Realidad aumentada sobre la cámara

- Esquinas del encuadre, horizonte artificial (paso 2) y retícula del centro de la base.
- Silueta del objeto en magenta con contorno y caja con cotas en píxeles.
- Puntos seguidos: cruces cian (base), puntos magenta (objeto), eje de giro en lima.
- **Anillo de cobertura AR:** se dibuja en perspectiva sobre el plano de la base usando el modelo de
  cámara del motor; cada sector de 10° gira junto con la base. Verde = ya filmado, magenta = falta,
  cian = el sector que se está filmando ahora.
- Esquinas de texto: paso y modo de pose, REC + θ + ω, inclinación y rol, tamaño de la silueta.

## Visor 3D (WebGL, sin bibliotecas)

Modos **Color** (color por vértice), **Sólido** y **Normales** (dirección de la superficie en RGB).
Capas: **Alambre**, **Nube** (puntos triangulados), **Órbita** (posiciones de cámara de las vistas
usadas), **Cotas** (caja envolvente) y grilla del plano en milímetros (paso automático 1–500 mm).
Gestos: arrastrar = girar, pellizcar o rueda = acercar, dos dedos = desplazar, doble toque = centrar.
Si el dispositivo no tiene WebGL, se usa la vista previa por software.

## Disposición

- **Celular vertical:** la cámara (o el visor 3D) queda fija arriba y la guía se desplaza debajo, así
  siempre se ve la imagen mientras se leen las verificaciones. Los chips de estado pasan a una
  segunda línea.
- **Celular apaisado y computadora:** dos columnas (escena a la izquierda, guía y telemetría a la
  derecha).

## App instalable

`manifest.webmanifest` + íconos (SVG, PNG 192/512, «maskable» y `apple-touch-icon`): en el iPhone,
Safari → Compartir → «Agregar a inicio». El *service worker* (`sw.js`) guarda **solo el código** de la
app para abrirla sin conexión; nunca guarda imágenes ni modelos.

## Archivos

```
index.html            estructura (pasos, HUD, visor, telemetría, ayuda)
css/app.css           sistema visual (variables de color, contraste máximo, disposición)
js/hud.js             instrumentos en <canvas> y capa de realidad aumentada
js/visor3d.js         visor 3D WebGL
js/app.js             controlador del asistente
manifest.webmanifest, iconos/, sw.js   instalación como app
```
