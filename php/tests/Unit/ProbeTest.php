<?php

declare(strict_types=1);

namespace Paydrill\Tests\Unit;

use Paydrill\Probe;
use Paydrill\Tests\Support\SignedHeaders;
use PHPUnit\Framework\TestCase;

final class ProbeTest extends TestCase
{
    private const string SECRET = 'whsec_sim_teste';

    private int $lookups = 0;

    public function test_signed_request_gets_amounts(): void
    {
        $this->assertSame(['status' => 200, 'body' => ['credited' => 1990, 'refunded' => 500]], $this->ask('/p?reference='.rawurlencode('pedido ação')));
        $this->assertSame(['status' => 200, 'body' => ['credited' => 0, 'refunded' => 0]], $this->ask('/p?reference=ninguem'));
        $this->assertSame(400, $this->ask('/p')['status']);
        $this->assertSame(400, $this->ask('/p?reference[]=a')['status']);
    }

    public function test_unsigned_tampered_or_stale_is_401(): void
    {
        $target = '/p?reference=pedido';
        $refused = [
            'sem assinatura' => [],
            'caminho alterado' => SignedHeaders::for('/p?reference=outro', self::SECRET),
            'segredo errado' => SignedHeaders::for($target, 'outro'),
            'velha' => SignedHeaders::for($target, self::SECRET, time() - 301),
            'do futuro' => SignedHeaders::for($target, self::SECRET, time() + 302),
        ];
        foreach ($refused as $name => $headers) {
            $this->assertSame(401, $this->ask($target, $headers)['status'], $name);
        }
        $this->assertSame(401, $this->ask('/p?hold=500', SignedHeaders::for('/p?hold=1', self::SECRET))['status']);
        $this->assertSame(0, $this->lookups);
    }

    public function test_hold_caps_at_500ms(): void
    {
        foreach ([100 => 100, 60_000 => 500] as $asked => $held) {
            $start = hrtime(true);
            $this->assertSame(['status' => 200, 'body' => ['held' => $held]], $this->ask("/p?hold={$asked}"));
            $waited = (hrtime(true) - $start) / 1e6;
            $this->assertTrue($waited >= $held && $waited < $held + 400, "{$asked} levou {$waited} ms");
        }
        $this->assertSame(400, $this->ask('/p?hold=-1')['status']);
    }

    /**
     * @param  array<string, string>|null  $headers
     * @return array{status: int, body: array<string, mixed>}
     */
    private function ask(string $target, ?array $headers = null): array
    {
        return Probe::respond($target, $headers ?? SignedHeaders::for($target, self::SECRET), self::SECRET, function (string $reference): ?array {
            $this->lookups++;

            return $reference === 'pedido ação' ? ['credited' => 1990, 'refunded' => 500] : null;
        });
    }
}
