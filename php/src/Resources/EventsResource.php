<?php

declare(strict_types=1);

namespace Paydrill\Resources;

use Paydrill\ApiException;
use Paydrill\Transport;

final readonly class EventsResource
{
    public function __construct(private Transport $transport) {}

    /**
     * @return array<string, mixed>
     *
     * @throws ApiException
     */
    public function get(string $id): array
    {
        return $this->transport->get('/v1/events/'.rawurlencode($id));
    }

    /**
     * `$after` é a `sequence` do último evento visto.
     *
     * @return array{object: 'list', simulation: true, data: array<int, array<string, mixed>>}
     *
     * @throws ApiException
     */
    public function list(?int $after = null, ?int $limit = null): array
    {
        return $this->transport->get('/v1/events', ['after' => $after, 'limit' => $limit]);
    }
}
