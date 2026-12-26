#!/bin/sh
# Compra, paga, recebe o aviso e estorna na loja em PHP, com processos de verdade; depois repete tudo em dobro.
set -eu
cd "$(dirname "$0")/../.."

DIRECTORY=$(mktemp -d "${TMPDIR:-/tmp}/paydrill-XXXXXX")
SHOP=
SIMULATOR=

stop() {
    for pid in $SHOP $SIMULATOR; do
        kill "$pid" 2>/dev/null || true
        wait "$pid" 2>/dev/null || true
    done
    SHOP=
    SIMULATOR=
}
trap 'stop; rm -r "$DIRECTORY"' EXIT
trap 'exit 1' INT TERM

field() {
    php -r 'echo json_decode((string) file_get_contents($argv[1]), true, 512, JSON_THROW_ON_ERROR)[$argv[2]];' "$DIRECTORY/simulador.json" "$1"
}

prove() {
    BUG="$1"
    node src/cli.ts --port "${PAYDRILL_PORTS:-4490-4499}" --seed 42 >"$DIRECTORY/simulador.json" &
    SIMULATOR=$!
    tries=0
    until [ -s "$DIRECTORY/simulador.json" ]; do
        tries=$((tries + 1))
        [ "$tries" -lt 100 ] || { echo 'O simulador não subiu.' >&2; exit 1; }
        sleep 0.1
    done
    PAYDRILL_URL=$(field url)
    PAYDRILL_API_KEY=$(field api_key)
    PAYDRILL_WEBHOOK_SECRET=$(field webhook_secret)
    PORT=$(node --input-type=module -e "import { Sandbox } from './scripts/Sandbox.mjs'; console.log(await Sandbox.freePort())")
    LOJA_DB="$DIRECTORY/loja${BUG}.sqlite"
    export BUG PAYDRILL_URL PAYDRILL_API_KEY PAYDRILL_WEBHOOK_SECRET PORT LOJA_DB
    sh examples/loja-php/start.sh 2>"$DIRECTORY/loja.log" &
    SHOP=$!
    php <<'PHP' || { grep -v 'Accepted\|Closing' "$DIRECTORY/loja.log" >&2; exit 1; }
<?php

declare(strict_types=1);

use Paydrill\Client;
use Paydrill\SimControl;
use Paydrill\Tests\Support\SignedHeaders;

require 'vendor/autoload.php';

$check = static function (bool $ok, string $what): void {
    if (! $ok) {
        fwrite(STDERR, "FALHOU: {$what}\n");
        exit(1);
    }
};
$shop = 'http://127.0.0.1:'.getenv('PORT');
$secret = (string) getenv('PAYDRILL_WEBHOOK_SECRET');
$client = new Client((string) getenv('PAYDRILL_URL'), (string) getenv('PAYDRILL_API_KEY'));
$control = new SimControl((string) getenv('PAYDRILL_URL'));

/** Manda as cópias do pedido de uma vez e devolve [status, corpo] de cada uma. */
$call = static function (string $path, ?array $body = null, array $headers = [], int $copies = 1) use ($shop): array {
    $multi = curl_multi_init();
    $calls = [];
    for ($copy = 0; $copy < $copies; $copy++) {
        $calls[] = $curl = curl_init($shop.$path);
        curl_setopt_array($curl, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 10, CURLOPT_HTTPHEADER => $headers]);
        if (! is_null($body)) {
            curl_setopt($curl, CURLOPT_POSTFIELDS, json_encode($body, JSON_THROW_ON_ERROR));
        }
        curl_multi_add_handle($multi, $curl);
    }
    do {
        curl_multi_exec($multi, $running);
        curl_multi_select($multi, 0.01);
    } while ($running > 0);

    return array_map(static fn (CurlHandle $curl): array => [curl_getinfo($curl, CURLINFO_RESPONSE_CODE), json_decode((string) curl_multi_getcontent($curl), true)], $calls);
};
$probe = static function (string $reference, ?string $with = null) use ($call, $secret): array {
    $target = "/paydrill/probe?reference={$reference}";
    $headers = [];
    foreach (SignedHeaders::for($target, $with ?? $secret) as $name => $value) {
        $headers[] = "{$name}: {$value}";
    }

    return $call($target, headers: $headers)[0];
};
/** Espera todo aviso ter resposta: a fita para de mudar. */
$settled = static function (string $reference) use ($control, $probe): array {
    for ($still = 0, $last = '', $try = 0; $still < 6 && $try < 200; $try++) {
        $hash = $control->state()['hash'];
        $still = $hash === $last ? $still + 1 : 0;
        $last = $hash;
        usleep(50_000);
    }

    return $probe($reference)[1];
};

for ($try = 0; $call('/')[0][0] !== 404; $try++) {
    $check($try < 100, 'a loja subir');
    usleep(100_000);
}
$client->webhookEndpoints()->create(['url' => "{$shop}/webhooks/paydrill"]);
$bug = (string) getenv('BUG');

if ($bug === '') {
    [[$status, $order]] = $call('/checkout', ['cart' => 'c1', 'method' => 'pix']);
    $check($status === 201, 'checkout');
    $check($probe($order['reference']) === [200, ['credited' => 0, 'refunded' => 0]], 'sonda em zero antes de pagar');
    $control->pay($order['charge_id']);
    $check($settled($order['reference']) === ['credited' => 4990, 'refunded' => 0], 'creditado igual ao pago');

    $path = "/orders/{$order['reference']}/refund";
    $refunds = [];
    foreach ([[1000, 'r1'], [500, 'r2'], [1000, 'r1']] as [$amount, $requestId]) {
        $refunds[] = $call($path, ['amount' => $amount, 'request_id' => $requestId])[0][1]['refund_id'] ?? null;
    }
    $check($refunds[0] === $refunds[2] && count($client->refunds()->list($order['charge_id'])['data']) === 2, 'mesmo request_id, mesmo estorno');
    $check($settled($order['reference']) === ['credited' => 4990, 'refunded' => 1500], 'dois estornos parciais');
    $check($call($path, ['amount' => 4000, 'request_id' => 'r3'])[0][0] === 422, 'estorno acima do saldo');

    $check($probe('pedido-c1', 'outro')[0] === 401 && $call('/paydrill/probe?reference=pedido-c1')[0][0] === 401, 'sonda sem assinatura válida');
    $check($call('/webhooks/paydrill', ['type' => 'charge.paid'])[0][0] === 401, 'aviso sem assinatura');
    $check($call('/checkout', ['cart' => '../x', 'method' => 'pix'])[0][0] === 422, 'carrinho inválido');
    echo "loja correta: aviso assinado, creditado = pago, dois parciais, pedido repetido não duplica\n";
}

$control->setProfile(['duplicate' => 8]);
$charges = 0;
$doubled = 0;
for ($round = 1; $round <= 10; $round++) {
    [[, $order]] = $call('/checkout', ['cart' => "dobro-{$round}", 'method' => 'card'], copies: 8);
    $charges += count($client->charges()->list($order['reference'])['data']);
    $doubled += $settled($order['reference'])['credited'] > 4990 ? 1 : 0;
}
$check($charges === 10, "8 checkouts iguais de uma vez deviam dar 1 cobrança; 10 pedidos deram {$charges}");
$check($bug === '' ? $doubled === 0 : $doubled > 0, "crédito em dobro em {$doubled} de 10 rodadas");
echo ($bug === '' ? 'loja correta' : "BUG={$bug}").": crédito em dobro em {$doubled} de 10 rodadas de 8 avisos iguais\n";
PHP
    stop
    : >"$DIRECTORY/simulador.json"
}

prove ''
prove credito
echo 'LOJA-PHP OK'
