#!/usr/bin/env bash
# Prueba del index.js completo con un WhatsApp de mentira, SIN internet. Correr en una COPIA
# del bot con sus dependencias instaladas (cambia node_modules y escribe archivos de prueba):
#   docker run --rm --network none -v "$PWD":/app -w /app node:24 bash tests/e2e/correr.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
if [ ! -d node_modules/.real-baileys ]; then
  mv node_modules/@whiskeysockets/baileys node_modules/.real-baileys
fi
mkdir -p node_modules/@whiskeysockets/baileys
cp tests/e2e/mock-baileys.mjs node_modules/@whiskeysockets/baileys/index.mjs
printf '{"name":"@whiskeysockets/baileys","type":"module","main":"index.mjs","exports":{".":"./index.mjs"}}' > node_modules/@whiskeysockets/baileys/package.json
mkdir -p sessions
echo '{"registered":true}' > sessions/creds.json
echo '[["5070000111"]]' > owner.json
timeout 120 node index.js 2>&1 | grep -E "✅ |E2E_|AssertionError|Error|❌" | grep -v "Plugin cargado\|plugins cargados\|Plugin con eventos" | tail -40
