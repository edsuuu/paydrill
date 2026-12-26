<?php

declare(strict_types=1);

namespace Paydrill;

use SensitiveParameter;

/**
 * Rota de teste que o modo ataque lê para saber o que o app gravou. Não vai para produção.
 */
final class Probe
{
    private const int MAX_HOLD_MS = 500;

    /**
     * @param  string  $target  Caminho com a query, como chegou: `/paydrill/probe?reference=pedido-1`.
     * @param  array<string, string|array<int, string|null>|null>  $headers
     * @param  callable(string): (array{credited: int, refunded: int}|null)  $lookup  Centavos por referência; `null` quando o app não a conhece.
     * @return array{status: int, body: array<string, mixed>}
     */
    public static function respond(
        string $target,
        array $headers,
        #[SensitiveParameter] string $secret,
        callable $lookup,
        int $toleranceSeconds = SignedRequest::DEFAULT_TOLERANCE_SECONDS,
        ?int $now = null,
    ): array {
        try {
            SignedRequest::check($target, $headers, $secret, $toleranceSeconds, $now);
        } catch (SignatureException $exception) {
            return self::refusal(401, $exception->reason, $exception->getMessage());
        }

        parse_str((string) parse_url($target, PHP_URL_QUERY), $query);
        if (isset($query['hold'])) {
            return self::hold($query['hold']);
        }
        $reference = $query['reference'] ?? '';
        if (! is_string($reference) || $reference === '') {
            return self::refusal(400, 'invalid_request', 'Envie ?reference= ou ?hold=.');
        }
        $amounts = $lookup($reference);

        return ['status' => 200, 'body' => ['credited' => $amounts['credited'] ?? 0, 'refunded' => $amounts['refunded'] ?? 0]];
    }

    /**
     * @return array{status: int, body: array<string, mixed>}
     */
    private static function hold(mixed $asked): array
    {
        if (! is_string($asked) || preg_match('/^\d{1,6}$/D', $asked) !== 1) {
            return self::refusal(400, 'invalid_request', '"hold" precisa ser um número inteiro de milissegundos.');
        }
        $held = min((int) $asked, self::MAX_HOLD_MS);
        usleep($held * 1_000);

        return ['status' => 200, 'body' => ['held' => $held]];
    }

    /**
     * @return array{status: int, body: array<string, mixed>}
     */
    private static function refusal(int $status, string $code, string $message): array
    {
        return ['status' => $status, 'body' => ['error' => ['code' => $code, 'message' => $message]]];
    }
}
