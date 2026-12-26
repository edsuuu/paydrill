<?php

declare(strict_types=1);

namespace Paydrill\Tests\Support;

use Illuminate\Support\ServiceProvider;

final class DocumentedAppProvider extends ServiceProvider
{
    public function boot(): void
    {
        DocumentedApp::registerClasses();
        DocumentedApp::loadRoutes();
    }
}
