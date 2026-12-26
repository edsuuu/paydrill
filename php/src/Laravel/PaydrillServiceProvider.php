<?php

declare(strict_types=1);

namespace Paydrill\Laravel;

use Illuminate\Support\ServiceProvider;
use Override;
use Paydrill\Client;

final class PaydrillServiceProvider extends ServiceProvider
{
    private const string CONFIG_PATH = __DIR__.'/../../config/paydrill.php';

    #[Override]
    public function register(): void
    {
        $this->mergeConfigFrom(self::CONFIG_PATH, 'paydrill');

        $this->app->bind(Client::class, fn (): Client => new Client(
            (string) config('paydrill.url'),
            (string) config('paydrill.api_key'),
        ));
    }

    public function boot(): void
    {
        $this->publishes([self::CONFIG_PATH => config_path('paydrill.php')], 'paydrill-config');
    }
}
