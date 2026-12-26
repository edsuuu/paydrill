<?php

declare(strict_types=1);

namespace Paydrill;

use JsonException;
use SensitiveParameter;

final class Webhook
{
    /**
     * Confere a assinatura do corpo como chegou (`php://input`, `$request->getContent()`) e devolve o evento.
     *
     * @param  array<string, string|array<int, string|null>|null>  $headers
     *
     * @throws SignatureException
     * @throws JsonException
     */
    public static function verify(
        string $rawBody,
        array $headers,
        #[SensitiveParameter] string $secret,
        int $toleranceSeconds = SignedRequest::DEFAULT_TOLERANCE_SECONDS,
        ?int $now = null,
    ): Event {
        SignedRequest::check($rawBody, $headers, $secret, $toleranceSeconds, $now);

        return Event::fromArray(json_decode($rawBody, true, 512, JSON_THROW_ON_ERROR));
    }
}
