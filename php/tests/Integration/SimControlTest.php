<?php

declare(strict_types=1);

namespace Paydrill\Tests\Integration;

final class SimControlTest extends SimulatorTestCase
{
    public function test_clock_moves_only_when_told_and_expires_pix(): void
    {
        $charge = $this->client->charges()->create(['method' => 'pix', 'amount' => 1990, 'reference' => 'a']);
        $before = $this->control->state()['clock'];
        $this->assertSame('manual', $before['mode']);
        $after = $this->control->advance('31m')['clock'];
        $this->assertSame(31 * 60, strtotime($after['now']) - strtotime($before['now']));
        $this->assertSame('expired', $this->client->charges()->get($charge['id'])['status']);
        $this->assertRefused(fn () => $this->control->pay($charge['id']), 409, 'invalid_state', 'expired');
    }

    public function test_payer_bank_and_dispute(): void
    {
        $pix = $this->client->charges()->create(['method' => 'pix', 'amount' => 1990, 'reference' => 'a']);
        $this->assertSame('paid', $this->control->pay($pix['id'])['status']);

        $review = $this->client->charges()->create(['method' => 'card', 'amount' => 100, 'reference' => 'b', 'card_token' => 'tok_analise_aprova']);
        $this->assertSame('paid', $this->control->review($review['id'], 'paid')['status']);

        $dispute = $this->control->openDispute($review['id']);
        $this->assertSame('lost', $this->control->resolveDispute($dispute['id'], 'lost')['status']);
        $this->assertSame('charged_back', $this->client->charges()->get($review['id'])['status']);
    }

    public function test_profile_and_reset(): void
    {
        $this->assertSame(2, $this->control->setProfile('duplicado')['profile']['duplicate']);
        $this->assertSame([10, 20], $this->control->setProfile(['delay_ms' => [10, 20]])['profile']['delay_ms']);

        $this->client->charges()->create(['method' => 'pix', 'amount' => 1, 'reference' => 'a']);
        $state = $this->control->reset();
        $this->assertSame([42, 0, 0], [$state['seed'], $state['counts']['charges'], $state['profile']['delay_ms'][0]]);
    }
}
