<?php

declare(strict_types=1);

namespace Paydrill\Laravel\Facades;

use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Facade;
use Override;
use Paydrill\Client;
use Paydrill\Probe;
use Paydrill\Resources\ChargesResource;
use Paydrill\Resources\DisputesResource;
use Paydrill\Resources\EventsResource;
use Paydrill\Resources\RefundsResource;
use Paydrill\Resources\SubscriptionsResource;
use Paydrill\Resources\TokensResource;
use Paydrill\Resources\WebhookEndpointsResource;

/**
 * @method static ChargesResource charges()
 * @method static RefundsResource refunds()
 * @method static SubscriptionsResource subscriptions()
 * @method static DisputesResource disputes()
 * @method static EventsResource events()
 * @method static WebhookEndpointsResource webhookEndpoints()
 * @method static TokensResource tokens()
 *
 * @see Client
 */
final class Paydrill extends Facade
{
    /**
     * Responde à sonda do modo ataque com o segredo da configuração. Em produção a rota não existe: 404.
     *
     * @param  callable(string): (array{credited: int, refunded: int}|null)  $lookup
     */
    public static function probe(Request $request, callable $lookup): JsonResponse
    {
        abort_if(app()->environment('production'), 404);
        ['status' => $status, 'body' => $body] = Probe::respond(
            $request->getRequestUri(),
            $request->headers->all(),
            (string) config('paydrill.webhook_secret'),
            $lookup,
        );

        return new JsonResponse($body, $status);
    }

    #[Override]
    protected static function getFacadeAccessor(): string
    {
        return Client::class;
    }
}
