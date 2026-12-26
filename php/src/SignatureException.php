<?php

declare(strict_types=1);

namespace Paydrill;

use RuntimeException;

final class SignatureException extends RuntimeException
{
    /**
     * @param  'missing_header'|'wrong_signature'|'outside_tolerance'  $reason
     */
    public function __construct(public readonly string $reason, string $message)
    {
        parent::__construct($message);
    }
}
