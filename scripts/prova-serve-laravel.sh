#!/bin/sh
# Mede se o comando do docs/integracao/laravel.md atende pedidos em paralelo: 8 sondas com hold=100 de uma vez.
set -eu
cd "$(dirname "$0")/.."

export APP_ENV=local PAYDRILL_WEBHOOK_SECRET=whsec_sim_serve
SERVE=
LOG=$(mktemp "${TMPDIR:-/tmp}/paydrill-XXXXXX")

# Os processos do php -S ficam órfãos se só o pai morre: filhos primeiro, depois quem os criou.
stop() {
    [ -n "$SERVE" ] || return 0
    for server in $(pgrep -P "$SERVE"); do
        pkill -P "$server" || true
        kill "$server" 2>/dev/null || true
    done
    kill "$SERVE" 2>/dev/null || true
    wait "$SERVE" 2>/dev/null || true
    SERVE=
}
# O testbench deixa o testbench.yaml em cache dentro de vendor/, e os testes o leriam.
trap 'stop; rm -f "$LOG"; vendor/bin/testbench package:purge-skeleton >/dev/null' EXIT
trap 'exit 1' INT TERM

measure() {
    PORT=$(node --input-type=module -e "import { Sandbox } from './scripts/Sandbox.mjs'; console.log(await Sandbox.freePort())")
    vendor/bin/testbench serve --no-reload --port="$PORT" >"$LOG" 2>&1 &
    SERVE=$!
    php -- "$PORT" "$1" "$2" <<'PHP' || { cat "$LOG" >&2; exit 1; }
<?php

declare(strict_types=1);

use Paydrill\Tests\Support\SignedHeaders;

require 'vendor/autoload.php';

$burst = function (int $port, int $hold): float {
    $target = "/paydrill/probe?hold={$hold}";
    $headers = [];
    foreach (SignedHeaders::for($target, (string) getenv('PAYDRILL_WEBHOOK_SECRET')) as $name => $value) {
        $headers[] = "{$name}: {$value}";
    }
    $multi = curl_multi_init();
    $probes = [];
    for ($copy = 0; $copy < 8; $copy++) {
        $probe = curl_init("http://127.0.0.1:{$port}{$target}");
        curl_setopt_array($probe, [CURLOPT_HTTPHEADER => $headers, CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 10]);
        curl_multi_add_handle($multi, $probe);
        $probes[] = $probe;
    }
    $start = hrtime(true);
    do {
        curl_multi_exec($multi, $running);
        curl_multi_select($multi, 0.01);
    } while ($running > 0);
    $elapsed = (hrtime(true) - $start) / 1e6;
    foreach ($probes as $probe) {
        if (curl_multi_getcontent($probe) !== "{\"held\":{$hold}}") {
            return INF;
        }
    }

    return $elapsed;
};

[, $port, $min, $max] = array_map(intval(...), $argv);
$deadline = time() + 20;
while ($burst($port, 1) === INF) {
    if (time() > $deadline) {
        fwrite(STDERR, "O servidor não respondeu.\n");
        exit(1);
    }
    usleep(200_000);
}
$best = min($burst($port, 100), $burst($port, 100), $burst($port, 100));
printf("8 sondas com hold=100 em %d ms (esperado de %d a %d)\n", $best, $min, $max);
exit($best >= $min && $best <= $max ? 0 : 1);
PHP
    stop
}

echo 'PHP_CLI_SERVER_WORKERS=8, com --no-reload:'
export PHP_CLI_SERVER_WORKERS=8
measure 100 400
echo 'sem a variável:'
unset PHP_CLI_SERVER_WORKERS
measure 750 2000
echo 'SERVE OK'
