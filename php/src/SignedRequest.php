<?php

declare(strict_types=1);

namespace Paydrill;

/**
 * O aviso assina o corpo; a sonda, o caminho com a query. A conferência é uma só.
 *
 * @internal
 */
final class SignedRequest
{
    public const int DEFAULT_TOLERANCE_SECONDS = 300;

    /**
     * @param  array<string, string|array<int, string|null>|null>  $headers
     *
     * @throws SignatureException
     */
    public static function check(string $content, array $headers, string $secret, int $toleranceSeconds, ?int $now): void
    {
        $signature = self::header($headers, 'x-paydrill-signature');
        $timestamp = self::header($headers, 'x-paydrill-timestamp');
        if ($signature === '' || preg_match('/^\d{1,12}$/D', $timestamp) !== 1) {
            throw new SignatureException('missing_header', 'O pedido veio sem assinatura ou sem horário.');
        }
        $expected = 'v1='.hash_hmac('sha256', "{$timestamp}.{$content}", $secret);
        if ($secret === '' || ! hash_equals($expected, $signature)) {
            throw new SignatureException('wrong_signature', 'A assinatura do pedido não confere.');
        }
        if (abs(($now ?? time()) - (int) $timestamp) > $toleranceSeconds) {
            throw new SignatureException('outside_tolerance', 'O horário do pedido está fora da tolerância.');
        }
    }

    /**
     * @param  array<string, string|array<int, string|null>|null>  $headers
     */
    private static function header(array $headers, string $name): string
    {
        $value = array_change_key_case($headers)[$name] ?? '';

        return (string) (is_array($value) ? reset($value) : $value);
    }
}
