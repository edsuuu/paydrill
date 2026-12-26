<?php

declare(strict_types=1);

namespace Paydrill\Tests\Laravel;

use Orchestra\Testbench\TestCase;

abstract class LaravelTestCase extends TestCase
{
    protected const string SECRET = 'whsec_sim_phpunit';

    /**
     * O Testbench não descobre o pacote da raiz: o que a descoberta do Laravel leria no composer.json entra por aqui.
     */
    protected function getPackageProviders($app): array
    {
        return self::composer()['extra']['laravel']['providers'];
    }

    protected function getPackageAliases($app): array
    {
        return self::composer()['extra']['laravel']['aliases'];
    }

    /**
     * @return array<string, mixed>
     */
    protected static function composer(): array
    {
        return json_decode((string) file_get_contents(dirname(__DIR__, 3).'/composer.json'), true, 512, JSON_THROW_ON_ERROR);
    }

    protected function usesProduction($app): void
    {
        $app['env'] = 'production';
    }
}
