<?php

declare(strict_types=1);

namespace Paydrill;

use RuntimeException;
use Throwable;

/**
 * `$errorCode` é o código do paydrill (`invalid_state`, `refund_exceeds_balance`...) e `getCode()` é o status HTTP.
 * Com `$status` 0 o pedido não teve resposta: o simulador está fora do ar ou demorou demais.
 */
final class ApiException extends RuntimeException
{
    public function __construct(
        public readonly string $errorCode,
        public readonly int $status,
        string $message,
        public readonly ?string $param = null,
        public readonly ?string $currentStatus = null,
        ?Throwable $previous = null,
    ) {
        parent::__construct($message, $status, $previous);
    }
}
