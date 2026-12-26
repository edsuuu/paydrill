<?php

declare(strict_types=1);

namespace Paydrill\Resources;

use Paydrill\ApiException;
use Paydrill\Transport;

final readonly class TokensResource
{
    public function __construct(private Transport $transport) {}

    /**
     * @param  array{number: string}  $card  Só número de cartão de teste (`paydrill cards`).
     * @return array<string, mixed>
     *
     * @throws ApiException
     */
    public function create(array $card, ?string $idempotencyKey = null): array
    {
        return $this->transport->write('POST', '/v1/tokens', $card, $idempotencyKey);
    }
}
