#!/bin/sh
# Sobe a loja com 8 processos: com um só, os pedidos fazem fila e nenhuma corrida aparece.
set -eu
: "${PAYDRILL_URL:?Defina com a "url" que o simulador mostrou ao subir.}"
: "${PAYDRILL_API_KEY:?Defina com a "api_key" que o simulador mostrou ao subir.}"
: "${PAYDRILL_WEBHOOK_SECRET:?Defina com o "webhook_secret" que o simulador mostrou ao subir.}"

PHP_CLI_SERVER_WORKERS="${PHP_CLI_SERVER_WORKERS:-8}" php -S "127.0.0.1:${PORT:-4494}" "$(dirname "$0")/index.php" &
SERVER=$!

# Os processos do php -S ficam órfãos se só o pai morre: os filhos vão primeiro.
stop() {
    trap - EXIT INT TERM
    pkill -P "$SERVER" || true
    kill "$SERVER" 2>/dev/null || true
    wait "$SERVER" 2>/dev/null || true
}
trap stop EXIT
trap 'exit 0' INT TERM
wait "$SERVER"
