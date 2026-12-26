<?php

declare(strict_types=1);

namespace Paydrill;

final readonly class Event
{
    /**
     * @param  array<string, mixed>  $object  A cobrança, o estorno, a contestação ou a assinatura, como na API.
     */
    public function __construct(
        public string $id,
        public string $type,
        public int $sequence,
        public string $createdAt,
        public array $object,
    ) {}

    /**
     * @param  array<string, mixed>  $data
     */
    public static function fromArray(array $data): self
    {
        return new self($data['id'], $data['type'], $data['sequence'], $data['created_at'], $data['data']['object']);
    }
}
