<?php

declare(strict_types=1);

namespace Paydrill\Resources;

use Paydrill\ApiException;
use Paydrill\Transport;

final readonly class ChargesResource
{
    public function __construct(private Transport $transport) {}

    /**
     * @param  array{method: 'pix'|'card', amount: int, reference: string, card_token?: string, expires_in?: int, metadata?: array<string, string>}  $charge
     * @return array<string, mixed>
     *
     * @throws ApiException
     */
    public function create(array $charge, ?string $idempotencyKey = null): array
    {
        return $this->transport->write('POST', '/v1/charges', $charge, $idempotencyKey);
    }

    /**
     * @return array<string, mixed>
     *
     * @throws ApiException
     */
    public function get(string $id): array
    {
        return $this->transport->get('/v1/charges/'.rawurlencode($id));
    }

    /**
     * @return array{object: 'list', simulation: true, data: array<int, array<string, mixed>>}
     *
     * @throws ApiException
     */
    public function list(?string $reference = null): array
    {
        return $this->transport->get('/v1/charges', ['reference' => $reference]);
    }

    /**
     * @return array<string, mixed>
     *
     * @throws ApiException
     */
    public function cancel(string $id, ?string $idempotencyKey = null): array
    {
        return $this->transport->write('POST', '/v1/charges/'.rawurlencode($id).'/cancel', idempotencyKey: $idempotencyKey);
    }

    /**
     * @throws ApiException
     */
    public function qrSvg(string $id): string
    {
        return $this->transport->text('/v1/charges/'.rawurlencode($id).'/qr.svg');
    }
}
