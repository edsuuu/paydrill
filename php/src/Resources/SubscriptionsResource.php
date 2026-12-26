<?php

declare(strict_types=1);

namespace Paydrill\Resources;

use Paydrill\ApiException;
use Paydrill\Transport;

final readonly class SubscriptionsResource
{
    public function __construct(private Transport $transport) {}

    /**
     * @param  array{card_token: string, amount: int, interval: 'day'|'week'|'month', reference: string}  $subscription
     * @return array<string, mixed>
     *
     * @throws ApiException
     */
    public function create(array $subscription, ?string $idempotencyKey = null): array
    {
        return $this->transport->write('POST', '/v1/subscriptions', $subscription, $idempotencyKey);
    }

    /**
     * @return array<string, mixed>
     *
     * @throws ApiException
     */
    public function get(string $id): array
    {
        return $this->transport->get('/v1/subscriptions/'.rawurlencode($id));
    }

    /**
     * @return array<string, mixed>
     *
     * @throws ApiException
     */
    public function cancel(string $id, ?string $idempotencyKey = null): array
    {
        return $this->transport->write('POST', '/v1/subscriptions/'.rawurlencode($id).'/cancel', idempotencyKey: $idempotencyKey);
    }
}
