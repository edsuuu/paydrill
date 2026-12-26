# Usar o paydrill em Laravel

Do zero até o app creditar um Pix de mentira com aviso assinado, e depois como deixar o app pronto para o modo ataque. Precisa de PHP 8.4, Laravel 13 e Node 24 (o simulador roda em Node).

Os blocos de código marcados com um caminho na primeira linha (`// routes/paydrill.php`) não são ilustração: a suíte de testes lê este arquivo, carrega os blocos e roda o app que eles formam (`php/tests/Laravel/DocumentedAppTest.php`).

## 1. Instalar

O pacote ainda não está no Packagist. Aponte o Composer para a cópia local do repositório:

```sh
composer config repositories.paydrill path ../paydrill
composer require --dev paydrill/paydrill:@dev
```

O Laravel descobre o `PaydrillServiceProvider` e a facade `Paydrill` sozinho. Use `--dev` se o app só fala com o paydrill em desenvolvimento e teste; as rotas abaixo dependem dele, então, nesse caso, elas também não podem ir para produção.

Suba o simulador em outro terminal, de dentro da pasta do repositório (`npm ci` antes, na primeira vez):

```sh
node bin/paydrill.js --webhook http://127.0.0.1:8000/webhooks/paydrill
```

A primeira linha que ele imprime traz o endereço e as chaves. Copie para o `.env` do app:

```ini
PAYDRILL_URL=http://127.0.0.1:4490
PAYDRILL_API_KEY=sk_sim_...
PAYDRILL_WEBHOOK_SECRET=whsec_sim_...
PAYDRILL_ATTACK_TOKEN=escolha-um-texto-qualquer
```

Sem `--seed`, as chaves mudam a cada subida. Com `--seed 42` são sempre as mesmas, e aí vale o aviso da seção 6.

Quer mudar os nomes ou os padrões? `php artisan vendor:publish --tag=paydrill-config`.

## 2. Cobrar

```php
<?php // app/Http/Controllers/CheckoutController.php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Models\Order;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Paydrill\Laravel\Facades\Paydrill;

final class CheckoutController
{
    public function store(Request $request): JsonResponse
    {
        $data = $request->validate(['cart' => ['required', 'string', 'alpha_dash:ascii', 'max:64']]);
        $order = Order::createOrFirst(['reference' => "pedido-{$data['cart']}"], ['amount' => 4990]);

        $charge = Paydrill::charges()->create(
            ['method' => 'pix', 'amount' => $order->amount, 'reference' => $order->reference],
            idempotencyKey: "checkout:{$order->reference}",
        );
        $order->update(['charge_id' => $charge['id']]);

        return response()->json(['reference' => $order->reference, 'copy_paste' => $charge['pix']['copy_paste']], 201);
    }
}
```

A chave de idempotência sai do pedido. Clique duplo, duas abas ou nova tentativa chegam ao provedor com a mesma chave e recebem a mesma cobrança.

O modelo e as tabelas:

```php
<?php // app/Models/Order.php

declare(strict_types=1);

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

final class Order extends Model
{
    protected $fillable = ['reference', 'amount', 'charge_id'];
}
```

```php
<?php // database/migrations/2026_01_01_000000_create_orders_table.php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('orders', function (Blueprint $table): void {
            $table->id();
            $table->string('reference')->unique();
            $table->string('charge_id')->nullable();
            $table->unsignedBigInteger('amount');
            $table->unsignedBigInteger('credited')->default(0);
            $table->unsignedBigInteger('refunded')->default(0);
            $table->timestamps();
        });

        Schema::create('processed_events', function (Blueprint $table): void {
            $table->string('id')->primary();
        });
    }
};
```

## 3. Receber o aviso

O middleware `VerifyWebhook` confere a assinatura e responde `401` quando ela não bate. Dentro da rota, `VerifyWebhook::event()` devolve o evento já conferido.

```php
<?php // app/Http/Controllers/PaydrillWebhookController.php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Models\Order;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\DB;
use Paydrill\Laravel\VerifyWebhook;

final class PaydrillWebhookController
{
    public function __invoke(Request $request): Response
    {
        $event = VerifyWebhook::event($request);

        DB::transaction(function () use ($event): void {
            if (DB::table('processed_events')->insertOrIgnore(['id' => $event->id]) === 0) {
                return;
            }
            $order = Order::query()->where('reference', $event->object['reference']);
            match ($event->type) {
                'charge.paid' => $order->increment('credited', $event->object['amount']),
                'refund.succeeded' => $order->increment('refunded', $event->object['amount']),
                default => null,
            };
        });

        return response()->noContent();
    }
}
```

O que impede o crédito em dobro é a chave primária de `processed_events` dentro da mesma transação do crédito. Perguntar antes "já vi este evento?" com um `SELECT` não basta: duas cópias do aviso que chegam juntas recebem "não" as duas.

## 4. Rotas

Rota em `routes/web.php` pede sessão e token CSRF, que nem o provedor nem o ataque têm. Ponha as rotas do paydrill num arquivo próprio, fora do grupo `web`:

```php
<?php // routes/paydrill.php

declare(strict_types=1);

use App\Http\Controllers\CheckoutController;
use App\Http\Controllers\PaydrillWebhookController;
use App\Http\Controllers\RefundController;
use App\Http\Middleware\EnsureAttackToken;
use App\Models\Order;
use Illuminate\Http\Request;
use Illuminate\Routing\Middleware\SubstituteBindings;
use Illuminate\Support\Facades\Route;
use Paydrill\Laravel\Facades\Paydrill;
use Paydrill\Laravel\VerifyWebhook;

Route::post('/webhooks/paydrill', PaydrillWebhookController::class)->middleware(VerifyWebhook::class);

if (app()->environment('local', 'testing')) {
    Route::get('/paydrill/probe', fn (Request $request) => Paydrill::probe(
        $request,
        fn (string $reference): ?array => Order::query()->where('reference', $reference)->first(['credited', 'refunded'])?->toArray(),
    ));

    Route::middleware([EnsureAttackToken::class, SubstituteBindings::class])->prefix('ataque')->group(function (): void {
        Route::post('/checkout', [CheckoutController::class, 'store']);
        Route::post('/orders/{order:reference}/refund', [RefundController::class, 'store']);
    });
}
```

`SubstituteBindings` é quem troca `{order:reference}` pelo pedido; ele vem no grupo `web`, então aqui é preciso pedir.

Carregue o arquivo em `bootstrap/app.php`, sem grupo de middleware:

```php
->withRouting(
    web: __DIR__.'/../routes/web.php',
    commands: __DIR__.'/../routes/console.php',
    then: fn () => Route::group([], base_path('routes/paydrill.php')),
)
```

(com `use Illuminate\Support\Facades\Route;` no topo do arquivo).

A essa altura o app já recebe aviso. Crie o middleware `EnsureAttackToken` e o `RefundController` da próxima seção, que este arquivo usa, e suba o app com `php artisan migrate` e `php artisan serve`. Depois crie um pedido, pague pelo simulador e veja o crédito:

```sh
curl -X POST http://127.0.0.1:8000/ataque/checkout \
  -H 'Authorization: Bearer escolha-um-texto-qualquer' -H 'Accept: application/json' -d cart=teste-1
php artisan tinker --execute '
  $charge = Paydrill::charges()->list("pedido-teste-1")["data"][0]["id"];
  (new Paydrill\SimControl(config("paydrill.url")))->pay($charge);
  sleep(1);
  dump(App\Models\Order::first()->credited);'
```

## 5. Preparar para o modo ataque

O ataque precisa de três portas no app: checkout, estorno e sonda. As rotas acima já são elas. O que as protege:

- **Só existem em `local` e `testing`.** Em qualquer outro ambiente a rota não é registrada.
- **Checkout e estorno exigem um token** que está no `.env` e que o ataque manda no cabeçalho. Sem token configurado, recusam tudo.
- **A sonda só responde a pedido assinado** com o segredo do aviso (`401` sem isso) e `Paydrill::probe` devolve `404` quando o ambiente é `production`, mesmo que alguém registre a rota lá.

```php
<?php // app/Http/Middleware/EnsureAttackToken.php

declare(strict_types=1);

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

final class EnsureAttackToken
{
    public function handle(Request $request, Closure $next): Response
    {
        $token = (string) config('paydrill.attack_token');
        abort_if($token === '' || ! hash_equals($token, (string) $request->bearerToken()), 401);

        return $next($request);
    }
}
```

O estorno recebe `request_id`: o mesmo é o mesmo estorno, outro é outro parcial.

```php
<?php // app/Http/Controllers/RefundController.php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Models\Order;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Paydrill\ApiException;
use Paydrill\Laravel\Facades\Paydrill;

final class RefundController
{
    public function store(Request $request, Order $order): JsonResponse
    {
        $data = $request->validate([
            'amount' => ['required', 'integer', 'min:1'],
            'request_id' => ['required', 'string', 'alpha_dash:ascii', 'max:64'],
        ]);

        try {
            $refund = Paydrill::refunds()->create(
                ['charge_id' => (string) $order->charge_id, 'amount' => (int) $data['amount']],
                idempotencyKey: "refund:{$order->reference}:{$data['request_id']}",
            );
        } catch (ApiException $exception) {
            $status = in_array($exception->status, [409, 422], true) ? $exception->status : 502;

            return response()->json(['message' => $exception->getMessage(), 'code' => $exception->errorCode], $status);
        }

        return response()->json(['refund_id' => $refund['id']], 201);
    }
}
```

A configuração do ataque, em `paydrill.attack.json`. O valor do token não vai no arquivo: `{{env.PAYDRILL_ATTACK_TOKEN}}` é lido do ambiente de quem roda o ataque.

```json
{
  "target": "http://127.0.0.1:8000",
  "checkout": {
    "method": "POST",
    "path": "/ataque/checkout",
    "headers": { "Authorization": "Bearer {{env.PAYDRILL_ATTACK_TOKEN}}", "Accept": "application/json" },
    "body": { "cart": "{{run}}" }
  },
  "refund": {
    "method": "POST",
    "path": "/ataque/orders/{{reference}}/refund",
    "headers": { "Authorization": "Bearer {{env.PAYDRILL_ATTACK_TOKEN}}", "Accept": "application/json" },
    "body": { "amount": "{{partial}}", "request_id": "{{run}}" }
  },
  "probe": { "path": "/paydrill/probe" },
  "rounds": 30,
  "parallel": 8,
  "settle_ms": 250,
  "wait_ms": 5000,
  "attacks": ["aviso-duplicado", "aviso-fora-de-ordem", "cobranca-dupla", "estorno-duplo"]
}
```

### Suba o app com vários processos

`php artisan serve` atende um pedido por vez. Assim nenhuma corrida acontece, e o resultado do ataque é sempre "inconclusivo". Suba com:

```sh
PHP_CLI_SERVER_WORKERS=8 php artisan serve --no-reload
```

Medido com 8 sondas de 100 ms ao mesmo tempo: 226 ms com a variável, 962 ms sem ela (`scripts/prova-serve-laravel.sh`, que roda o mesmo comando de servidor pelo Testbench). Mantenha o `--no-reload`: há versões do Laravel que ignoram a variável sem ele. O próprio ataque mede isso antes de começar e avisa se o app atende um por vez.

## 6. Repetir com a mesma semente

Com `--seed 42` o simulador dá os mesmos identificadores a cada subida: mesmas cobranças, mesmos eventos. O banco do app não sabe disso. Se ele ainda tem os eventos da vez anterior, descarta os novos como "já vistos", que é o certo, e nada é creditado. Antes de repetir, volte o banco ao início:

```sh
php artisan migrate:fresh
```

Sem `--seed` isso não acontece, porque cada subida sorteia outra semente.

## Fora das rotas

- **Cliente:** `Paydrill::charges()`, `refunds()`, `subscriptions()`, `disputes()`, `events()`, `webhookEndpoints()` e `tokens()`, ou `Paydrill\Client` por injeção. As respostas são arrays, com os mesmos campos da API.
- **Erro:** `Paydrill\ApiException`, com `errorCode` (`invalid_state`, `refund_exceeds_balance`...), `status`, `param` e `currentStatus`. Com `status` 0 o simulador não respondeu.
- **Nos testes do app:** suba o simulador com `--clock manual` e use `Paydrill\SimControl` para pagar, contestar e avançar o relógio (`advance('30m')` vence um Pix). `Http::fake()` não alcança o cliente, que usa a extensão curl direto.
- **Aviso perdido:** `Paydrill::events()->list(after: $ultimaSequencia)` lista o que o app não recebeu.
- **Fora do Laravel:** as mesmas classes servem em PHP puro. Veja `examples/loja-php`.
