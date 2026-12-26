<?php

declare(strict_types=1);

namespace Paydrill\Resources;

use Paydrill\ApiException;
use Paydrill\Transport;

final readonly class WebhookEndpointsResource
{
    public function __construct(private Transport $transport) {}

    /**
     * @param  array{url: string, events?: array<int, string>}  $endpoint  Sem `events`, recebe todos.
     * @return array<string, mixed>
     *
     * @throws ApiException
     */
    public function create(array $endpoint, ?string $idempotencyKey = null): array
    {
        return $this->transport->write('POST', '/v1/webhook_endpoints', $endpoint, $idempotencyKey);
    }

    /**
     * @return array{object: 'list', simulation: true, data: array<int, array<string, mixed>>}
     *
     * @throws ApiException
     */
    public function list(): array
    {
        return $this->transport->get('/v1/webhook_endpoints');
    }

    /**
     * @return array<string, mixed>
     *
     * @throws ApiException
     */
    public function delete(string $id): array
    {
        return $this->transport->write('DELETE', '/v1/webhook_endpoints/'.rawurlencode($id));
    }
}
