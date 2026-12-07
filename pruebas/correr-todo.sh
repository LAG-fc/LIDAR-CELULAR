#!/usr/bin/env bash
# Corre todas las pruebas de Node (unitarias + integración sintética).
# Uso: bash pruebas/correr-todo.sh        (≈ 3 minutos)
set -euo pipefail
cd "$(dirname "$0")/.."
SAL="${TMPDIR:-/tmp}/ehlom-pruebas"; mkdir -p "$SAL"
echo "== imagen + LK";            node pruebas/prueba-imagen.js
echo "== pose";                   node pruebas/prueba-pose.js
echo "== tallado + malla";        node pruebas/prueba-tallado.js 15 1 240 4
echo "== exportación";            node pruebas/prueba-exportar.js "$SAL"
echo "== integración (base con textura)"; SALIDA="$SAL" node pruebas/prueba-integracion.js 240 1 1.1
echo "== integración (base lisa)";        SALIDA="$SAL" node pruebas/prueba-integracion.js 240 0 1.1
echo "TODO OK"
