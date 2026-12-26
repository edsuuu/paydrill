<?php

declare(strict_types=1);

namespace Paydrill\Resources;

use Paydrill\ApiException;
use Paydrill\Transport;

final readonly class RefundsResource
{
    public function __construct(private Transport $transport) {}

    /**
     * @param  array{charge_id: string, amount?: int}  $refund  Sem `amount`, estorna o saldo.
     * @return array<string, mixed>
     *
     * @throws ApiException
     */
    public function create(array $refund, ?string $idempotencyKey = null): array
    {
        return $this->transport->write('POST', '/v1/refunds', $refund, $idempotencyKey);
    }

    /**
     * @return array<string, mixed>
     *
     * @throws ApiException
     */
    public function get(string $id): array
    {
        return $this->transport->get('/v1/refunds/'.rawurlencode($id));
    }

    /**
     * @return array{object: 'list', simulation: true, data: array<int, array<string, mixed>>}
     *
     * @throws ApiException
     */
    public function list(?string $chargeId = null): array
    {
        return $this->transport->get('/v1/refunds', ['charge_id' => $chargeId]);
    }
}
