<?php

declare(strict_types=1);

namespace Paydrill\Laravel;

use Closure;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use JsonException;
use LogicException;
use Paydrill\Event;
use Paydrill\SignatureException;
use Paydrill\Webhook;
use Symfony\Component\HttpFoundation\Response;

final class VerifyWebhook
{
    private const string EVENT_ATTRIBUTE = 'paydrill.event';

    /**
     * @param  Closure(Request): Response  $next
     *
     * @throws JsonException
     */
    public function handle(Request $request, Closure $next): Response
    {
        try {
            $event = Webhook::verify($request->getContent(), $request->headers->all(), (string) config('paydrill.webhook_secret'));
        } catch (SignatureException $exception) {
            return new JsonResponse(['error' => ['code' => $exception->reason, 'message' => $exception->getMessage()]], 401);
        }
        $request->attributes->set(self::EVENT_ATTRIBUTE, $event);

        return $next($request);
    }

    /**
     * O evento já conferido, para usar no controller da rota que passa por este middleware.
     */
    public static function event(Request $request): Event
    {
        return $request->attributes->get(self::EVENT_ATTRIBUTE) ?? throw new LogicException('A rota do aviso precisa do middleware VerifyWebhook.');
    }
}
