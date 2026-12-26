<?php

declare(strict_types=1);

/**
 * Instala o pacote num projeto vazio, como outra pessoa faria, e roda um exemplo contra o simulador.
 */
$root = dirname(__DIR__);
$project = exec('mktemp -d '.escapeshellarg((getenv('TMPDIR') ?: '/tmp').'/paydrill-XXXXXX'));
if (! is_string($project) || ! is_dir($project)) {
    exit(1);
}
$simulator = null;

$run = static function (array $command) use ($project): string {
    $process = proc_open($command, [1 => ['pipe', 'w'], 2 => ['file', "{$project}/erro.log", 'w']], $pipes, $project);
    $output = (string) stream_get_contents($pipes[1]);
    if (proc_close($process) !== 0) {
        throw new RuntimeException(implode(' ', $command)." falhou:\n{$output}\n".file_get_contents("{$project}/erro.log"));
    }

    return $output;
};

$example = <<<'PHP'
<?php

declare(strict_types=1);

use Paydrill\Client;
use Paydrill\SimControl;
use Paydrill\Webhook;

require __DIR__.'/vendor/autoload.php';

[, $url, $apiKey, $secret] = $argv;
$client = new Client($url, $apiKey);
$charge = $client->charges()->create(['method' => 'pix', 'amount' => 1990, 'reference' => 'pedido-1'], idempotencyKey: 'pedido-1');
(new SimControl($url))->pay($charge['id']);
$paid = $client->events()->list()['data'][1];

$rawBody = json_encode($paid, JSON_THROW_ON_ERROR);
$timestamp = (string) time();
$headers = ['X-Paydrill-Timestamp' => $timestamp, 'X-Paydrill-Signature' => 'v1='.hash_hmac('sha256', "{$timestamp}.{$rawBody}", $secret)];
$event = Webhook::verify($rawBody, $headers, $secret);
echo $event->type, ' ', $event->object['reference'], ' ', class_exists('Illuminate\Support\ServiceProvider') ? 'com' : 'sem', ' Laravel';
PHP;

try {
    file_put_contents("{$project}/composer.json", json_encode([
        'repositories' => [['type' => 'path', 'url' => $root, 'options' => ['symlink' => false]]],
    ], JSON_THROW_ON_ERROR));
    $run(['composer', 'require', '--no-interaction', '--no-progress', 'paydrill/paydrill:@dev']);
    foreach (['php/tests', 'docs', 'test', 'examples'] as $path) {
        if (file_exists("{$project}/vendor/paydrill/paydrill/{$path}")) {
            throw new RuntimeException("O pacote instalado trouxe {$path}.");
        }
    }
    echo "composer require num projeto vazio: instalado\n";

    $simulator = proc_open(['node', "{$root}/src/cli.ts", '--port', getenv('PAYDRILL_PORTS') ?: '4490-4499'], [1 => ['pipe', 'w'], 2 => STDERR], $pipes);
    ['url' => $url, 'api_key' => $apiKey, 'webhook_secret' => $secret] = json_decode((string) fgets($pipes[1]), true, 512, JSON_THROW_ON_ERROR);
    file_put_contents("{$project}/exemplo.php", $example);
    $output = $run(['php', 'exemplo.php', $url, $apiKey, $secret]);
    if ($output !== 'charge.paid pedido-1 sem Laravel') {
        throw new RuntimeException("O exemplo respondeu: {$output}");
    }
    echo "exemplo rodou fora do Laravel, sem nenhuma dependência: {$output}\n";
} finally {
    if (is_resource($simulator)) {
        proc_terminate($simulator);
        proc_close($simulator);
    }
    exec('rm -r '.escapeshellarg($project));
}
echo "COMPOSER OK\n";
