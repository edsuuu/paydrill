<?php

declare(strict_types=1);

namespace Paydrill\Tests\Laravel;

use Orchestra\Testbench\TestCase;

/**
 * O provider não é declarado aqui de propósito: quem o acha é a descoberta automática do Laravel, pelo composer.json.
 */
abstract class LaravelTestCase extends TestCase
{
    protected const string SECRET = 'whsec_sim_phpunit';

    protected $enablesPackageDiscoveries = true;

    protected function usesProduction($app): void
    {
        $app['env'] = 'production';
    }
}
