<?php

declare(strict_types=1);

namespace Paydrill\Tests\Integration;

use Paydrill\ApiException;
use Paydrill\Client;
use Paydrill\SimControl;
use Paydrill\Tests\Support\SimulatorProcess;
use PHPUnit\Framework\TestCase;

abstract class SimulatorTestCase extends TestCase
{
    protected const string APPROVED_CARD = '0000000000000018';

    protected static SimulatorProcess $simulator;

    protected Client $client;

    protected SimControl $control;

    public static function setUpBeforeClass(): void
    {
        self::$simulator = SimulatorProcess::start();
    }

    public static function tearDownAfterClass(): void
    {
        self::$simulator->stop();
    }

    protected function setUp(): void
    {
        ['url' => $url, 'api_key' => $apiKey] = self::$simulator->startLine;
        $this->client = new Client($url, $apiKey);
        $this->control = new SimControl($url);
        $this->control->reset();
    }

    protected function assertRefused(callable $action, int $status, string $code, ?string $currentStatus = null): void
    {
        try {
            $action();
        } catch (ApiException $exception) {
            $this->assertSame([$status, $code, $currentStatus], [$exception->status, $exception->errorCode, $exception->currentStatus]);

            return;
        }
        $this->fail("Esperava a recusa {$code}.");
    }
}
