<?php

declare(strict_types=1);

namespace Paydrill\Tests\Laravel;

use Illuminate\Support\Facades\Route;
use Illuminate\Testing\TestResponse;
use Orchestra\Testbench\Attributes\DefineEnvironment;
use Paydrill\Laravel\Facades\Paydrill;
use Paydrill\SimControl;
use Paydrill\Tests\Support\DocumentedApp;
use Paydrill\Tests\Support\SignedHeaders;
use Paydrill\Tests\Support\SimulatorProcess;

final class DocumentedAppTest extends LaravelTestCase
{
    private const array TOKEN = ['Authorization' => 'Bearer token-de-teste'];

    private static SimulatorProcess $simulator;

    public static function setUpBeforeClass(): void
    {
        parent::setUpBeforeClass();
        DocumentedApp::registerClasses();
        self::$simulator = SimulatorProcess::start();
    }

    public static function tearDownAfterClass(): void
    {
        self::$simulator->stop();
        parent::tearDownAfterClass();
    }

    protected function defineEnvironment($app): void
    {
        ['url' => $url, 'api_key' => $apiKey] = self::$simulator->startLine;
        $app['config']->set(['paydrill.url' => $url, 'paydrill.api_key' => $apiKey]);
    }

    protected function defineRoutes($router): void
    {
        DocumentedApp::loadRoutes();
    }

    protected function setUp(): void
    {
        parent::setUp();
        DocumentedApp::migration()->up();
        $this->control()->reset();
    }

    public function test_attack_routes_exist_only_in_local(): void
    {
        $this->postJson('/ataque/checkout', ['cart' => 'c1'], self::TOKEN)->assertCreated()->assertJsonPath('reference', 'pedido-c1');
        $this->postJson('/ataque/checkout', ['cart' => 'c1'])->assertUnauthorized();
        $this->postJson('/ataque/checkout', ['cart' => 'c1'], ['Authorization' => 'Bearer outro'])->assertUnauthorized();

        config(['paydrill.attack_token' => null]);
        $this->postJson('/ataque/checkout', ['cart' => 'c1'], ['Authorization' => 'Bearer '])->assertUnauthorized();
    }

    #[DefineEnvironment('usesProduction')]
    public function test_attack_routes_do_not_exist_in_production(): void
    {
        $this->postJson('/ataque/checkout', ['cart' => 'c1'], self::TOKEN)->assertNotFound();
        $this->probe('pedido-c1')->assertNotFound();
        $this->assertCount(1, array_filter(Route::getRoutes()->getRoutes(), fn ($route): bool => $route->uri() === 'webhooks/paydrill'));
    }

    public function test_repeated_checkout_notice_and_refund_count_once(): void
    {
        $this->postJson('/ataque/checkout', ['cart' => 'c1'], self::TOKEN)->assertCreated();
        $this->postJson('/ataque/checkout', ['cart' => 'c1'], self::TOKEN)->assertCreated();
        $charges = Paydrill::charges()->list('pedido-c1')['data'];
        $this->assertCount(1, $charges);
        $this->probe('pedido-c1')->assertExactJson(['credited' => 0, 'refunded' => 0]);

        $this->control()->pay($charges[0]['id']);
        $this->deliverEveryEventTwice();
        $this->probe('pedido-c1')->assertExactJson(['credited' => 4990, 'refunded' => 0]);

        foreach ([[1000, 'r1'], [500, 'r2'], [1000, 'r1']] as [$amount, $requestId]) {
            $this->postJson('/ataque/orders/pedido-c1/refund', ['amount' => $amount, 'request_id' => $requestId], self::TOKEN)->assertCreated();
        }
        $this->postJson('/ataque/orders/pedido-c1/refund', ['amount' => 4000, 'request_id' => 'r3'], self::TOKEN)
            ->assertUnprocessable()->assertJsonPath('code', 'refund_exceeds_balance');
        $this->deliverEveryEventTwice();
        $this->probe('pedido-c1')->assertExactJson(['credited' => 4990, 'refunded' => 1500]);
        $this->probe('ninguem')->assertExactJson(['credited' => 0, 'refunded' => 0]);
    }

    public function test_attack_config_points_to_the_documented_routes(): void
    {
        $config = DocumentedApp::attackConfig();
        $routes = array_map(fn ($route): string => $route->uri(), Route::getRoutes()->getRoutes());
        $this->assertContains(ltrim($config['checkout']['path'], '/'), $routes);
        $this->assertContains(ltrim(str_replace('{{reference}}', '{order}', $config['refund']['path']), '/'), $routes);
        $this->assertContains(ltrim($config['probe']['path'], '/'), $routes);
    }

    private function control(): SimControl
    {
        return new SimControl(self::$simulator->startLine['url']);
    }

    private function probe(string $reference): TestResponse
    {
        $target = "/paydrill/probe?reference={$reference}";

        return $this->getJson($target, SignedHeaders::for($target, self::SECRET));
    }

    private function deliverEveryEventTwice(): void
    {
        foreach (Paydrill::events()->list()['data'] as $event) {
            $body = json_encode($event, JSON_THROW_ON_ERROR);
            foreach ([1, 2] as $copy) {
                $headers = $this->transformHeadersToServerVars(SignedHeaders::for($body, self::SECRET));
                $this->call('POST', '/webhooks/paydrill', server: $headers, content: $body)->assertNoContent();
            }
        }
    }
}
