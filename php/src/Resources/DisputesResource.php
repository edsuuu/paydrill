<?php

declare(strict_types=1);

namespace Paydrill\Resources;

use Paydrill\ApiException;
use Paydrill\Transport;

final readonly class DisputesResource
{
    public function __construct(private Transport $transport) {}

    /**
     * @return array<string, mixed>
     *
     * @throws ApiException
     */
    public function get(string $id): array
    {
        return $this->transport->get('/v1/disputes/'.rawurlencode($id));
    }

    /**
     * @return array{object: 'list', simulation: true, data: array<int, array<string, mixed>>}
     *
     * @throws ApiException
     */
    public function list(?string $chargeId = null): array
    {
        return $this->transport->get('/v1/disputes', ['charge_id' => $chargeId]);
    }
}
