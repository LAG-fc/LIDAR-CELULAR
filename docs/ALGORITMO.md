# 3D LIDAR EHLOM — Algoritmo (objetivo 1)

Este documento describe, en orden, qué le pasa a cada cuadro de video desde que sale de la cámara
hasta que se convierte en un STL/3MF. Todo corre en el celular, en memoria.

## 0. Modelo geométrico

- **Cámara estenopeica** con distancia focal derivada del campo de visión del lado largo (66° por
  defecto, típico de la cámara principal de un celular).
- **Gravedad:** de `DeviceOrientationEvent` (β, γ) se obtiene el vector "arriba" en coordenadas de
  cámara: `up = (−cosβ·sinγ, sinβ, cosβ·cosγ)` del dispositivo, pasado a cámara (x, −y, −z) y girado
  según la orientación de la pantalla. Con él se fija la **inclinación y el rol** de la cámara sin
  calibrar nada.
- **Mundo:** Y hacia arriba, plano de la base `y = 0`. Unidad = altura de la cámara sobre la base
  (la escala real en mm se fija al final con una medida del usuario).
- **Origen:** el punto del plano bajo el píxel que el usuario tocó (centro de la base).
- **Pose de la base por cuadro:** `X_mundo = Ry(θ)·X_base + (tx, 0, tz)`. El objeto está quieto sobre
  la base, así que sus coordenadas son las de la base. Tres parámetros por cuadro.

## 1. Captura (rápida)

`getUserMedia` con la cámara trasera a hasta 60 fps (`requestVideoFrameCallback`). Cada cuadro se
reduce a 480 px de lado mayor y se transfiere sin copia al *worker*. Control de flujo: nunca hay más de
un cuadro en vuelo; si el procesamiento va más lento que la cámara, se descartan cuadros viejos (se
procesa siempre el más reciente). La tasa alta importa porque el movimiento entre cuadros es chico y
el seguimiento sub-píxel es más preciso.

## 2. Modelo estadístico del fondo (Horprasert et al., 1999)

Con la base vacía (30 cuadros) se aprende por píxel la media `E` y el desvío `σ` de cada canal. En cada
cuadro:

- distorsión de brillo `α = Σ I·E/σ² / Σ E²/σ²`
- distorsión de cromaticidad `CD = √Σ((I − α·E)/σ)²`, normalizada por su variación en el aprendizaje.

Un píxel es fondo si `CD` es chico y `α` está en un rango razonable; si además es más oscuro
(`α < 0,8`) es **sombra** y se le exige un color todavía más parecido (así un objeto oscuro del mismo
tono no se confunde con sombra). La ganancia automática de la cámara se compensa por canal con la
mediana del cociente `I/E` en los bordes de la imagen.

**Dos hipótesis de fondo:** fondo estático (mesa, pared) y **base rotada**: el aspecto actual de la
base es el fondo aprendido deformado por la homografía que induce el plano `y = 0` con la pose del
cuadro. Así la textura de una base giratoria no se confunde con el objeto.

La silueta se limpia (apertura 1 px, componentes conexas que tocan el eje de la base o continúan la
silueta anterior, cierre 1 px, relleno de huecos chicos).

## 3. Seguimiento de puntos (Lucas–Kanade piramidal)

Esquinas de Shi–Tomasi (autovalor mínimo del tensor de estructura con imágenes integrales) y flujo
óptico LK piramidal de Bouguet (3 niveles, ventana 7×7, iteración de Gauss–Newton con interpolación
bilineal), con verificación **ida y vuelta** (se descarta el punto si al volver se aleja > 0,6 px).

- **Puntos de base:** en la textura de la base, lejos de la silueta y de las sombras. Su posición en
  la base se conoce exactamente (rayo ∩ plano). Se clasifican por movimiento: los que quedan quietos
  mientras la base gira son de la mesa y se descartan.
- **Puntos del objeto:** dentro de la silueta erosionada (el contorno no es un punto fijo del objeto).

## 4. Pose de la base

1. **Procrustes 2D con RANSAC** (muestras de 2 puntos) sobre los puntos de base → pose inicial.
2. **Gauss–Newton robusto (Huber) en el espacio imagen** para (θ, tx, tz).
3. **Alineación directa fotométrica** contra la referencia fija (el fondo aprendido):
   `min Σ ρ(I(x)/g − E(π₀(Ry(θ)ᵀ(X(x) − t))))` sobre ~2.500 píxeles con textura de la base.
   El LK encadenado cuadro a cuadro deriva (≈ 0,035 px por cuadro); esta alineación compara siempre
   contra la misma referencia y **no deriva**: el error angular baja de ≈ 0,4° a ≈ 0,004°.
4. **Base sin textura (respaldo):** θ con eje fijo a partir de los puntos del objeto, con profundidad
   inicial supuesta sobre un cilindro alrededor del eje (radio = 0,65 × media anchura de la silueta).

Los puntos del objeto se **triangulan** acumulando rayos en coordenadas de base (método del punto
medio: `Σ(I − ddᵀ)·X = Σ(I − ddᵀ)·C`, ecuaciones normales 3×3 incrementales) con una hipótesis previa
débil.

## 5. Refinamiento al terminar

- **Base con textura:** las poses de la alineación directa ya son las mejores; se conservan.
- **Base lisa:** hay una ambigüedad escala–ángulo (un punto más lejos del eje girando menos se ve
  igual que uno más cerca girando más). Se rompe con la **curvatura de las trayectorias**: al girar,
  cada punto describe una senoide en θ, y con ángulos mal escalados ninguna posición 3D la explica.
  Se busca θ(t) = forma estimada × escala por tramo (12 tramos), minimizando el error de reproyección
  de todas las pistas (barrido + sección áurea + descenso coordenado).
- **Cierre de vuelta:** el cuadro que se ve igual al inicial (IoU de siluetas + correlación del gris,
  refinado con siluetas completas) corresponde a 360°. Se usa para corregir la escala solo cuando la
  pose no vino de la alineación directa.

## 6. Casco visual robusto (volumen)

Cada vista aporta su silueta como **campo de distancia con signo** exacto (transformada de
Felzenszwalb–Huttenlocher), recortado a una ventana alrededor del objeto. Para un punto X:

`d_k(X) = sd_k(π_k(X)) · z_k / f`   (distancia lateral en unidades de mundo)

y el campo del volumen es un **estadístico de orden**: `F(X) = (K+1)-ésimo menor de {d_k(X)}` (con
K = 1 si hay ≥ 60 vistas). Tolera vistas aisladas con silueta o pose mala sin engordar el modelo.
Luego se detectan **vistas inconsistentes** (su silueta corta > 2 % del interior que ven las demás),
se descartan y se vuelve a tallar. El campo se intersecta con el semiespacio `y ≥ 0`: la base del
objeto queda plana.

Evaluación **jerárquica** (bloques 16³ → 4³ → puntos) con la cota de Lipschitz del campo: por cada
bloque y vista se decide si queda entero adentro, entero afuera o es ambiguo; solo las vistas ambiguas
se evalúan en el nivel siguiente. Dos pasadas: gruesa (48) para encontrar la caja del objeto y fina
(160 en el lado mayor).

Hasta 240 vistas repartidas en ángulo (la de menor error por intervalo de 1,5°).

## 7. Malla

1. **Tetraedros marchantes** (6 tetraedros por cubo, descomposición de Kuhn): superficie cerrada y
   variedad (manifold) garantizada, sin los casos ambiguos de los cubos marchantes. Interpolación
   lineal sub-vóxel sobre un campo 1-Lipschitz → las esquinas quedan en su lugar.
2. Se conservan las componentes grandes (descarta restos sueltos).
3. **Suavizado de Taubin** (λ = 0,5, μ = −0,53, 2 pasadas): quita el escalonado sin encoger.
4. **Simplificación por cuádricas** (Garland–Heckbert) hasta 150.000 triángulos, con condición de
   enlace (conserva la topología) y control de inversión de caras. Al colapsar a la posición óptima
   de las cuádricas, las aristas vivas se reconstruyen como intersección de planos.
5. **Color por vértice:** de hasta 36 vistas de color, las más frontales en las que el vértice es
   visible (z-buffer por vista); promedio ponderado por cos³ del ángulo.

## 8. Exportación y guardado

- **STL binario** en mm, Z arriba, base en z = 0, centrado en XY.
- **3MF** (paquete OPC/ZIP escrito a mano, CRC-32 y compresión `deflate-raw` nativa): núcleo +
  extensión de materiales (color por vértice), metadatos (título = nombre de la figura, aplicación,
  fecha) y miniatura PNG. Validado con `lib3mf` (biblioteca oficial del consorcio 3MF) en modo
  estricto: 0 advertencias, malla "manifold y orientada".
- **Guardado:** hoja de compartir del sistema en celulares (iOS → «Guardar en Archivos»),
  «Guardar como» en computadoras, o descarga directa. Nada se sube a la web.

## 9. Validación

Escena sintética trazada por rayos (base giratoria con textura, objeto caja + cilindro con aristas
vivas y escalón, sombras duras, ruido de sensor σ = 1,5, cambios de exposición, mano que entra en
cuadro), 360 cuadros, 1,15 vueltas con velocidad no uniforme, elevación 24°. Errores en unidades de
altura de cámara (× 300 mm ≈ mm si la cámara está a 30 cm de la base):

| Caso | Error angular (mediana / máx.) | Superficie lateral (media / p95) | Volumen | Malla |
|---|---|---|---|---|
| Base con textura | 0,004° / 0,018° | 0,0010 / 0,0025 | +5 % | cerrada, género 0 |
| Base con textura + mano en cuadro | 0,004° / 0,023° | 0,0012 / 0,0031 | +5 % | cerrada, género 0 |
| Base con textura + video YUV 4:2:0 | 0,003° / 0,020° | 0,0020 / 0,0051 | +7 % | cerrada, género 0 |
| Base lisa (respaldo) | 0,75–2,9° / ≤ 5,7° | 0,0017–0,0035 | +4 % | cerrada, género 0 |

El exceso de volumen viene de las caras superiores planas vistas desde arriba (limitación del casco
visual; error medio 0,014 en esas caras). Bajar la cámara lo reduce.

Prueba de punta a punta en Chromium con cámara falsa (video Y4M): flujo completo sin errores de
consola, STL + 3MF descargados y validados.
