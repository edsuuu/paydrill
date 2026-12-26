<?php

declare(strict_types=1);

use Paydrill\ApiException;
use Paydrill\Client;
use Paydrill\Probe;
use Paydrill\SignatureException;
use Paydrill\Webhook;

require __DIR__.'/../../vendor/autoload.php';
require __DIR__.'/Store.php';

$secret = (string) getenv('PAYDRILL_WEBHOOK_SECRET');
$store = new Store(
    new Client((string) getenv('PAYDRILL_URL'), (string) getenv('PAYDRILL_API_KEY')),
    getenv('LOJA_DB') ?: __DIR__.'/loja.sqlite',
    (string) getenv('BUG'),
);
$rawBody = (string) file_get_contents('php://input');
$route = $_SERVER['REQUEST_METHOD'].' '.parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);

$input = static function () use ($rawBody): array {
    $data = json_decode($rawBody, true, 512, JSON_THROW_ON_ERROR);

    return is_array($data) ? $data : [];
};
$isIdentifier = static fn (mixed $value): bool => is_string($value) && preg_match('/^[\w-]{1,64}$/D', $value) === 1;

$checkout = static function () use ($store, $input, $isIdentifier): array {
    ['cart' => $cart, 'method' => $method] = $input() + ['cart' => null, 'method' => null];
    if (! $isIdentifier($cart) || ! in_array($method, ['pix', 'card'], true)) {
        return [422, ['error' => 'Envie {"cart": "abc-1", "method": "pix" ou "card"}.']];
    }
    $charge = $store->checkout($cart, $method);

    return [201, ['reference' => $charge['reference'], 'charge_id' => $charge['id'], 'amount' => $charge['amount'], 'copy_paste' => $charge['pix']['copy_paste'] ?? null]];
};

$refund = static function (string $reference) use ($store, $input, $isIdentifier): array {
    ['amount' => $amount, 'request_id' => $requestId] = $input() + ['amount' => null, 'request_id' => null];
    if (! is_int($amount) || $amount < 1 || ! $isIdentifier($requestId)) {
        return [422, ['error' => 'Envie {"amount": centavos, "request_id": "abc-1"}.']];
    }
    $refund = $store->refund($reference, $amount, $requestId);

    return is_null($refund)
        ? [404, ['error' => 'Pedido sem cobrança.']]
        : [201, ['refund_id' => $refund['id'], 'amount' => $refund['amount']]];
};

$webhook = static function () use ($store, $rawBody, $secret): array {
    $store->receive(Webhook::verify($rawBody, getallheaders(), $secret));

    return [200, ['received' => true]];
};

$probe = static function () use ($store, $secret): array {
    ['status' => $status, 'body' => $body] = Probe::respond($_SERVER['REQUEST_URI'], getallheaders(), $secret, $store->order(...));

    return [$status, $body];
};

try {
    [$status, $body] = match (true) {
        $route === 'POST /checkout' => $checkout(),
        $route === 'POST /webhooks/paydrill' => $webhook(),
        $route === 'GET /paydrill/probe' => $probe(),
        preg_match('#^POST /orders/([\w-]+)/refund$#D', $route, $match) === 1 => $refund($match[1]),
        default => [404, ['error' => 'Rota não encontrada.']],
    };
} catch (SignatureException $exception) {
    [$status, $body] = [401, ['error' => $exception->getMessage()]];
} catch (JsonException) {
    [$status, $body] = [400, ['error' => 'Corpo inválido.']];
} catch (ApiException $exception) {
    error_log("[ERRO] O provedor recusou: {$exception->errorCode}, status {$exception->status}.");
    [$status, $body] = [in_array($exception->status, [409, 422], true) ? $exception->status : 502, ['error' => $exception->getMessage(), 'code' => $exception->errorCode]];
} catch (Throwable $exception) {
    error_log("[ERRO] A loja falhou. {$exception}");
    [$status, $body] = [500, ['error' => 'A loja falhou.']];
}

http_response_code($status);
header('Content-Type: application/json; charset=utf-8');
echo json_encode($body, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE);
