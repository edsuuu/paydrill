<?php

declare(strict_types=1);

namespace Paydrill\Tests\Unit;

use Paydrill\SignatureException;
use Paydrill\Webhook;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

final class WebhookTest extends TestCase
{
    /**
     * @return array<string, array{array<string, mixed>}>
     */
    public static function vectors(): array
    {
        $vectors = json_decode((string) file_get_contents(dirname(__DIR__, 3).'/fixtures/signature-vectors.json'), true, 512, JSON_THROW_ON_ERROR);

        return array_combine(array_column($vectors, 'name'), array_map(fn (array $vector): array => [$vector], $vectors));
    }

    /**
     * @param  array<string, mixed>  $vector
     */
    #[DataProvider('vectors')]
    public function test_signature_vectors_pass(array $vector): void
    {
        $plain = ['X-Paydrill-Signature' => $vector['signature'], 'X-Paydrill-Timestamp' => (string) $vector['timestamp']];
        $laravel = array_map(fn (string $value): array => [$value], array_change_key_case($plain));

        foreach ([$plain, $laravel] as $headers) {
            $reason = null;
            try {
                $event = Webhook::verify($vector['body'], $headers, $vector['secret'], now: $vector['now']);
                $this->assertSame(['evt_1vetorassin', 'charge.paid', 2, 1990], [$event->id, $event->type, $event->sequence, $event->object['amount']]);
            } catch (SignatureException $exception) {
                $reason = $exception->reason;
            }
            $this->assertSame($vector['error'], $reason);
        }
    }

    public function test_missing_headers_or_secret_are_refused(): void
    {
        $vector = self::vectors()['aviso verdadeiro'][0];
        $unsigned = 'v1='.hash_hmac('sha256', "{$vector['timestamp']}.{$vector['body']}", '');
        $cases = [
            [[], $vector['secret']],
            [['X-Paydrill-Signature' => $vector['signature'], 'X-Paydrill-Timestamp' => "{$vector['timestamp']}\n"], $vector['secret']],
            [['X-Paydrill-Signature' => $unsigned, 'X-Paydrill-Timestamp' => (string) $vector['timestamp']], ''],
        ];
        $refused = 0;
        foreach ($cases as [$headers, $secret]) {
            try {
                Webhook::verify($vector['body'], $headers, $secret, now: $vector['now']);
            } catch (SignatureException) {
                $refused++;
            }
        }
        $this->assertSame(count($cases), $refused);
    }
}
