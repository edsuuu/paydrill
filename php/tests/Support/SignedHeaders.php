<?php

declare(strict_types=1);

namespace Paydrill\Tests\Support;

final class SignedHeaders
{
    /**
     * @return array<string, string>
     */
    public static function for(string $content, string $secret, ?int $timestamp = null): array
    {
        $timestamp ??= time();

        return [
            'X-Paydrill-Timestamp' => (string) $timestamp,
            'X-Paydrill-Signature' => 'v1='.hash_hmac('sha256', "{$timestamp}.{$content}", $secret),
        ];
    }
}
