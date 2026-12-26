<?php

declare(strict_types=1);

namespace Paydrill\Tests\Laravel;

use Illuminate\Filesystem\Filesystem;
use Illuminate\Foundation\PackageManifest;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Route;
use Illuminate\Testing\TestResponse;
use Orchestra\Testbench\Attributes\DefineEnvironment;
use Paydrill\Client;
use Paydrill\Laravel\Facades\Paydrill;
use Paydrill\Laravel\PaydrillServiceProvider;
use Paydrill\Laravel\VerifyWebhook;
use Paydrill\Tests\Support\SignedHeaders;

final class PackageTest extends LaravelTestCase
{
    private const string BODY = '{"id":"evt_1","type":"charge.paid","sequence":2,"created_at":"2026-01-31T12:00:00.000Z","simulation":true,"data":{"object":{"id":"ch_1","reference":"ação","amount":1990}}}';

    protected function defineRoutes($router): void
    {
        Route::post('/avisos', fn (Request $request): string => VerifyWebhook::event($request)->object['reference'])->middleware(VerifyWebhook::class);
        Route::get('/sonda', fn (Request $request) => Paydrill::probe($request, fn (): array => ['credited' => 1990, 'refunded' => 0]));
    }

    /**
     * Roda a descoberta do próprio Laravel sobre um projeto que tem só este pacote instalado.
     */
    public function test_provider_is_discovered(): void
    {
        $files = new Filesystem;
        $project = sys_get_temp_dir().'/paydrill-'.bin2hex(random_bytes(6));
        $files->makeDirectory("{$project}/vendor/composer", recursive: true);
        try {
            $files->put("{$project}/composer.json", '{}');
            $files->put("{$project}/vendor/composer/installed.json", json_encode(['packages' => [self::composer()]], JSON_THROW_ON_ERROR));
            $manifest = new PackageManifest($files, $project, "{$project}/packages.php");
            $this->assertSame([PaydrillServiceProvider::class], $manifest->providers());
            $this->assertSame(['Paydrill' => Paydrill::class], $manifest->aliases());
        } finally {
            $files->deleteDirectory($project);
        }
        $this->assertTrue($this->app->providerIsLoaded(PaydrillServiceProvider::class));
    }

    public function test_config_reads_env(): void
    {
        $this->assertSame(self::SECRET, config('paydrill.webhook_secret'));
        $this->assertSame('token-de-teste', config('paydrill.attack_token'));
        $this->assertSame('http://127.0.0.1:4490', config('paydrill.url'));
    }

    public function test_facade_resolves_client(): void
    {
        $this->assertInstanceOf(Client::class, Paydrill::getFacadeRoot());
        $this->assertSame($this->app->make(Client::class)->charges()::class, Paydrill::charges()::class);
    }

    public function test_middleware_returns_401_on_bad_signature_and_passes_good_one(): void
    {
        $this->deliver(SignedHeaders::for(self::BODY, self::SECRET))->assertOk()->assertContent('ação');
        $this->deliver(SignedHeaders::for(self::BODY, 'outro'))->assertUnauthorized()->assertJsonPath('error.code', 'wrong_signature');
        $this->deliver(SignedHeaders::for(self::BODY, self::SECRET, time() - 301))->assertUnauthorized();
        $this->deliver([])->assertUnauthorized();

        config(['paydrill.webhook_secret' => null]);
        $this->deliver(SignedHeaders::for(self::BODY, ''))->assertUnauthorized();
    }

    public function test_probe_answers_only_signed_requests(): void
    {
        $target = '/sonda?reference='.rawurlencode('ação 1').'&a=b';
        $this->get($target, SignedHeaders::for($target, self::SECRET))->assertOk()->assertExactJson(['credited' => 1990, 'refunded' => 0]);
        $this->get($target)->assertUnauthorized();
        $this->get('/sonda?reference=outra', SignedHeaders::for($target, self::SECRET))->assertUnauthorized();
    }

    #[DefineEnvironment('usesProduction')]
    public function test_probe_is_404_in_production(): void
    {
        $target = '/sonda?reference=a';
        $this->get($target, SignedHeaders::for($target, self::SECRET))->assertNotFound();
    }

    /**
     * @param  array<string, string>  $headers
     */
    private function deliver(array $headers): TestResponse
    {
        return $this->call('POST', '/avisos', server: $this->transformHeadersToServerVars($headers), content: self::BODY);
    }
}
