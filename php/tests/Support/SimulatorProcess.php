<?php

declare(strict_types=1);

namespace Paydrill\Tests\Support;

use RuntimeException;

final class SimulatorProcess
{
    /**
     * @param  resource  $process
     * @param  array{url: string, api_key: string, publishable_key: string, webhook_secret: string, seed: int}  $startLine
     */
    private function __construct(private $process, public readonly array $startLine) {}

    public static function start(): self
    {
        $ports = getenv('PAYDRILL_PORTS') ?: '0';
        $command = ['node', dirname(__DIR__, 3).'/src/cli.ts', '--port', $ports, '--seed', '42', '--clock', 'manual'];
        $process = proc_open($command, [1 => ['pipe', 'w'], 2 => STDERR], $pipes);
        $line = is_resource($process) ? fgets($pipes[1]) : false;
        if ($line === false) {
            throw new RuntimeException('O simulador não subiu.');
        }

        return new self($process, json_decode($line, true, 512, JSON_THROW_ON_ERROR));
    }

    public function stop(): void
    {
        proc_terminate($this->process);
        proc_close($this->process);
    }
}
