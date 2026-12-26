<?php

declare(strict_types=1);

use Paydrill\ApiException;
use Paydrill\Client;
use Paydrill\Event;

/**
 * Pedidos em SQLite. Com `BUG=credito`, liga o defeito clássico; a correção está logo abaixo dele.
 */
final readonly class Store
{
    private const int PRICE = 4990;

    private PDO $database;

    public function __construct(private Client $client, string $databasePath, private string $bug = '')
    {
        $this->database = new PDO("sqlite:{$databasePath}", options: [PDO::ATTR_TIMEOUT => 10]);
        $this->database->exec((string) file_get_contents(__DIR__.'/schema.sql'));
    }

    /**
     * O mesmo carrinho é o mesmo pedido, e a chave de idempotência sai dele: cópias do pedido recebem a mesma cobrança.
     *
     * @param  'pix'|'card'  $method
     * @return array<string, mixed>
     *
     * @throws ApiException
     */
    public function checkout(string $cart, string $method): array
    {
        $reference = "pedido-{$cart}";
        $this->run('INSERT INTO orders (reference, amount) VALUES (?, ?) ON CONFLICT DO NOTHING', [$reference, self::PRICE]);
        $order = $this->order($reference);
        if (! is_null($order['charge_id'])) {
            return $this->client->charges()->get($order['charge_id']);
        }

        $payment = ['method' => $method, 'amount' => $order['amount'], 'reference' => $reference];
        if ($method === 'card') {
            $payment['card_token'] = 'tok_aprovado';
        }
        $charge = $this->client->charges()->create($payment, idempotencyKey: "checkout:{$reference}");
        $this->run('UPDATE orders SET charge_id = ? WHERE reference = ?', [$charge['id'], $reference]);

        return $charge;
    }

    /**
     * O mesmo `$requestId` é o mesmo estorno; outro é outro parcial, até o saldo.
     *
     * @return array<string, mixed>|null
     *
     * @throws ApiException
     */
    public function refund(string $reference, int $amount, string $requestId): ?array
    {
        $chargeId = $this->order($reference)['charge_id'] ?? null;
        if (is_null($chargeId)) {
            return null;
        }

        return $this->client->refunds()->create(['charge_id' => $chargeId, 'amount' => $amount], idempotencyKey: "refund:{$reference}:{$requestId}");
    }

    /**
     * @throws ApiException
     * @throws PDOException
     */
    public function receive(Event $event): void
    {
        if (! in_array($event->type, ['charge.paid', 'refund.succeeded'], true)) {
            return;
        }

        if ($this->bug === 'credito') {
            // DEFEITO: perguntar, esperar o provedor e só então gravar. Duas cópias do aviso que
            // chegam juntas, em dois processos, ouvem as duas que o evento é novo.
            $seen = $this->database->prepare('SELECT 1 FROM processed_events WHERE id = ?');
            $seen->execute([$event->id]);
            $alreadySeen = $seen->fetchColumn() !== false;
            $seen->closeCursor();
            if ($alreadySeen) {
                return;
            }
            $this->record($event, $this->confirmedAmount($event));
            $this->run('INSERT INTO processed_events (id) VALUES (?) ON CONFLICT DO NOTHING', [$event->id]);

            return;
        }

        // CORREÇÃO: marcar o evento e creditar na mesma transação. O índice único deixa uma só
        // cópia marcar; as outras esperam a vez, não inserem nada e saem sem creditar.
        $amount = $this->confirmedAmount($event);
        $this->database->exec('BEGIN IMMEDIATE');
        try {
            if ($this->run('INSERT INTO processed_events (id) VALUES (?) ON CONFLICT DO NOTHING', [$event->id]) === 1) {
                $this->record($event, $amount);
            }
            $this->database->exec('COMMIT');
        } catch (Throwable $exception) {
            $this->database->exec('ROLLBACK');
            throw $exception;
        }
    }

    /**
     * @return array{reference: string, amount: int, charge_id: string|null, credited: int, refunded: int}|null
     */
    public function order(string $reference): ?array
    {
        $statement = $this->database->prepare('SELECT * FROM orders WHERE reference = ?');
        $statement->execute([$reference]);

        return $statement->fetchAll(PDO::FETCH_ASSOC)[0] ?? null;
    }

    /**
     * @throws ApiException
     */
    private function confirmedAmount(Event $event): int
    {
        $id = $event->object['id'];
        $resource = $event->type === 'charge.paid' ? $this->client->charges()->get($id) : $this->client->refunds()->get($id);

        return $resource['amount'];
    }

    private function record(Event $event, int $amount): void
    {
        $column = $event->type === 'charge.paid' ? 'credited' : 'refunded';
        $this->run("UPDATE orders SET {$column} = {$column} + ? WHERE reference = ?", [$amount, $event->object['reference']]);
    }

    /**
     * @param  array<int, string|int>  $values
     */
    private function run(string $sql, array $values): int
    {
        $statement = $this->database->prepare($sql);
        $statement->execute($values);

        return $statement->rowCount();
    }
}
