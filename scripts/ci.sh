#!/bin/sh
# Os mesmos passos de .github/workflows/ci.yml, menos os que abrem navegador.
set -eu
cd "$(dirname "$0")/.."

npm ci
npm run check
npm test
npm run build
sh scripts/sem-marca.sh
composer install --no-interaction --no-progress
composer test
echo 'CI OK'
