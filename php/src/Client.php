<?php

declare(strict_types=1);

namespace Paydrill;

use Paydrill\Resources\ChargesResource;
use Paydrill\Resources\DisputesResource;
use Paydrill\Resources\EventsResource;
use Paydrill\Resources\RefundsResource;
use Paydrill\Resources\SubscriptionsResource;
use Paydrill\Resources\TokensResource;
use Paydrill\Resources\WebhookEndpointsResource;
use SensitiveParameter;

final readonly class Client
{
    private Transport $transport;

    public function __construct(string $baseUrl, #[SensitiveParameter] string $apiKey)
    {
        $this->transport = new Transport($baseUrl, $apiKey);
    }

    public function charges(): ChargesResource
    {
        return new ChargesResource($this->transport);
    }

    public function refunds(): RefundsResource
    {
        return new RefundsResource($this->transport);
    }

    public function subscriptions(): SubscriptionsResource
    {
        return new SubscriptionsResource($this->transport);
    }

    public function disputes(): DisputesResource
    {
        return new DisputesResource($this->transport);
    }

    public function events(): EventsResource
    {
        return new EventsResource($this->transport);
    }

    public function webhookEndpoints(): WebhookEndpointsResource
    {
        return new WebhookEndpointsResource($this->transport);
    }

    public function tokens(): TokensResource
    {
        return new TokensResource($this->transport);
    }
}
