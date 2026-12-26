<?php

declare(strict_types=1);

namespace Paydrill\Tests\Integration;

use Paydrill\ApiException;
use Paydrill\Client;

final class ClientTest extends SimulatorTestCase
{
    public function test_charges(): void
    {
        $charge = $this->client->charges()->create(['method' => 'pix', 'amount' => 1990, 'reference' => 'pedido ação/1', 'metadata' => ['loja' => 'centro']]);
        $this->assertSame(['pending', true, ['loja' => 'centro']], [$charge['status'], $charge['simulation'], $charge['metadata']]);
        $this->assertStringStartsWith('<svg', $this->client->charges()->qrSvg($charge['id']));
        $this->assertSame([$charge], $this->client->charges()->list('pedido ação/1')['data']);
        $this->assertCount(1, $this->client->charges()->list()['data']);
        $this->assertSame('canceled', $this->client->charges()->cancel($charge['id'])['status']);
        $this->assertSame('canceled', $this->client->charges()->get($charge['id'])['status']);
    }

    public function test_tokens_refunds_and_disputes(): void
    {
        $token = $this->client->tokens()->create(['number' => self::APPROVED_CARD]);
        $charge = $this->client->charges()->create(['method' => 'card', 'amount' => 5000, 'reference' => 'a', 'card_token' => $token['id']]);
        $this->assertSame('paid', $charge['status']);

        $refund = $this->client->refunds()->create(['charge_id' => $charge['id'], 'amount' => 500]);
        $this->assertSame($refund, $this->client->refunds()->get($refund['id']));
        $this->assertSame([$refund], $this->client->refunds()->list($charge['id'])['data']);
        $this->assertRefused(fn () => $this->client->refunds()->create(['charge_id' => $charge['id'], 'amount' => 4501]), 422, 'refund_exceeds_balance');

        $dispute = $this->control->openDispute($charge['id']);
        $this->assertSame($dispute, $this->client->disputes()->get($dispute['id']));
        $this->assertSame([$dispute], $this->client->disputes()->list($charge['id'])['data']);
    }

    public function test_subscriptions(): void
    {
        $subscription = $this->client->subscriptions()->create(['card_token' => 'tok_aprovado', 'amount' => 990, 'interval' => 'month', 'reference' => 'plano']);
        $this->assertSame('active', $this->client->subscriptions()->get($subscription['id'])['status']);
        $this->assertSame('canceled', $this->client->subscriptions()->cancel($subscription['id'])['status']);
    }

    public function test_webhook_endpoints_and_events(): void
    {
        $endpoint = $this->client->webhookEndpoints()->create(['url' => 'http://127.0.0.1:9/avisos', 'events' => ['charge.paid']]);
        $this->assertSame(self::$simulator->startLine['webhook_secret'], $endpoint['secret']);
        $this->assertCount(1, $this->client->webhookEndpoints()->list()['data']);
        $this->client->webhookEndpoints()->delete($endpoint['id']);
        $this->assertCount(0, $this->client->webhookEndpoints()->list()['data']);

        $this->client->charges()->create(['method' => 'card', 'amount' => 100, 'reference' => 'a', 'card_token' => 'tok_aprovado']);
        [$created, $paid] = $this->client->events()->list()['data'];
        $this->assertSame(['charge.created', 'charge.paid'], [$created['type'], $paid['type']]);
        $this->assertSame([$paid], $this->client->events()->list(after: 1, limit: 1)['data']);
        $this->assertSame($paid, $this->client->events()->get($paid['id']));
    }

    public function test_same_idempotency_key_does_not_repeat_the_write(): void
    {
        $order = ['method' => 'card', 'amount' => 1990, 'reference' => 'a', 'card_token' => 'tok_aprovado'];
        $charge = $this->client->charges()->create($order, idempotencyKey: 'pedido-a');
        $this->assertSame($charge['id'], $this->client->charges()->create($order, idempotencyKey: 'pedido-a')['id']);
        $this->assertRefused(fn () => $this->client->charges()->create(['amount' => 1] + $order, 'pedido-a'), 422, 'idempotency_key_reused');

        $refund = ['charge_id' => $charge['id'], 'amount' => 100];
        $writes = [
            fn (): array => $this->client->refunds()->create($refund, 'estorno'),
            fn (): array => $this->client->subscriptions()->create(['card_token' => 'tok_aprovado', 'amount' => 1, 'interval' => 'day', 'reference' => 'p'], 'plano'),
            fn (): array => $this->client->webhookEndpoints()->create(['url' => 'http://127.0.0.1:9/'], 'endpoint'),
            fn (): array => $this->client->tokens()->create(['number' => self::APPROVED_CARD], 'token'),
        ];
        foreach ($writes as $write) {
            $this->assertSame($write()['id'], $write()['id']);
        }
        $subscription = $writes[1]()['id'];
        $this->assertSame($this->client->subscriptions()->cancel($subscription, 'cancelar'), $this->client->subscriptions()->cancel($subscription, 'cancelar'));
        $pix = $this->client->charges()->create(['method' => 'pix', 'amount' => 1, 'reference' => 'b'])['id'];
        $this->assertSame($this->client->charges()->cancel($pix, 'desistir'), $this->client->charges()->cancel($pix, 'desistir'));
    }

    public function test_api_exception_carries_code_status_and_param(): void
    {
        $url = self::$simulator->startLine['url'];
        $this->assertRefused(fn () => new Client($url, 'errada')->charges()->list(), 401, 'unauthorized');
        $this->assertRefused(fn () => $this->client->charges()->get('../events'), 404, 'not_found');
        $this->assertRefused(fn () => new Client('http://127.0.0.1:9', 'sk')->charges()->list(), 0, 'connection_failed');
        $this->assertRefused(fn () => new Client("{$url}/v1/charges/x/qr.svg?", 'sk')->charges()->list(), 404, 'not_found');
        $this->assertRefused(fn () => $this->client->tokens()->create(['number' => self::APPROVED_CARD], "a\r\nX-Outro: 1"), 0, 'invalid_request');
        try {
            $this->client->charges()->create(['method' => 'pix', 'amount' => 0, 'reference' => 'a']);
            $this->fail('Valor zero foi aceito.');
        } catch (ApiException $exception) {
            $this->assertSame(['invalid_request', 'amount', 400], [$exception->errorCode, $exception->param, $exception->getCode()]);
        }
    }
}
