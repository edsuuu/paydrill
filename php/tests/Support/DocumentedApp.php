<?php

declare(strict_types=1);

namespace Paydrill\Tests\Support;

use Illuminate\Database\Migrations\Migration;
use RuntimeException;

/**
 * O app que docs/integracao/laravel.md manda escrever, lido do próprio documento: o que o leitor copia é o que os testes rodam.
 */
final class DocumentedApp
{
    private const string DOCUMENT = __DIR__.'/../../../docs/integracao/laravel.md';

    public static function registerClasses(): void
    {
        spl_autoload_register(static function (string $class): void {
            if (str_starts_with($class, 'App\\') && $class !== 'App\\Models\\User') {
                eval(self::code('app/'.str_replace('\\', '/', substr($class, 4)).'.php'));
            }
        });
    }

    public static function loadRoutes(): void
    {
        eval(self::code('routes/paydrill.php'));
    }

    public static function migration(): Migration
    {
        return eval(self::code('database/migrations/2026_01_01_000000_create_orders_table.php'));
    }

    /**
     * @return array<string, mixed>
     */
    public static function attackConfig(): array
    {
        preg_match('/^```json\n(.+?)^```$/ms', self::document(), $match);

        return json_decode($match[1] ?? '', true, 512, JSON_THROW_ON_ERROR);
    }

    private static function code(string $path): string
    {
        $block = '/^```php\n<\?php \/\/ '.preg_quote($path, '/').'\n(.+?)^```$/ms';
        if (preg_match($block, self::document(), $match) !== 1) {
            throw new RuntimeException("docs/integracao/laravel.md não tem o bloco {$path}.");
        }

        return $match[1];
    }

    private static function document(): string
    {
        return (string) file_get_contents(self::DOCUMENT);
    }
}
