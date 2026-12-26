<?php

declare(strict_types=1);

namespace Paydrill;

use JsonException;
use SensitiveParameter;

/**
 * @internal
 */
final readonly class Transport
{
    private const int TIMEOUT_MS = 10_000;

    private string $baseUrl;

    public function __construct(string $baseUrl, #[SensitiveParameter] private ?string $apiKey = null)
    {
        $this->baseUrl = rtrim($baseUrl, '/');
    }

    /**
     * @param  array<string, string|int|null>  $query
     * @return array<string, mixed>
     *
     * @throws ApiException
     */
    public function get(string $path, array $query = []): array
    {
        $search = http_build_query($query);

        return $this->decode(...$this->send('GET', $search === '' ? $path : "{$path}?{$search}"));
    }

    /**
     * @throws ApiException
     */
    public function text(string $path): string
    {
        return $this->send('GET', $path)[1];
    }

    /**
     * @param  array<string, mixed>  $body
     * @return array<string, mixed>
     *
     * @throws ApiException
     * @throws JsonException
     */
    public function write(string $method, string $path, array $body = [], ?string $idempotencyKey = null): array
    {
        $json = json_encode((object) $body, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);

        return $this->decode(...$this->send($method, $path, $json, $idempotencyKey));
    }

    /**
     * @return array{int, string}
     *
     * @throws ApiException
     */
    private function send(string $method, string $path, ?string $json = null, ?string $idempotencyKey = null): array
    {
        $headers = ['Accept: application/json'];
        if (! is_null($this->apiKey)) {
            $headers[] = "Authorization: Bearer {$this->apiKey}";
        }
        if (! is_null($json)) {
            $headers[] = 'Content-Type: application/json';
        }
        if (! is_null($idempotencyKey)) {
            $headers[] = "Idempotency-Key: {$idempotencyKey}";
        }
        if (preg_match('/[\r\n\0]/', implode('', $headers)) === 1) {
            throw new ApiException('invalid_request', 0, 'A chave da API e a de idempotência não podem ter quebra de linha.');
        }

        $curl = curl_init($this->baseUrl.$path);
        curl_setopt_array($curl, [
            CURLOPT_CUSTOMREQUEST => $method,
            CURLOPT_HTTPHEADER => $headers,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT_MS => self::TIMEOUT_MS,
            CURLOPT_PROTOCOLS_STR => 'http,https',
        ]);
        if (! is_null($json)) {
            curl_setopt($curl, CURLOPT_POSTFIELDS, $json);
        }
        $body = curl_exec($curl);
        if (! is_string($body)) {
            throw new ApiException('connection_failed', 0, "O paydrill não respondeu em {$this->baseUrl}. Ele está no ar? (".curl_error($curl).')');
        }
        $status = curl_getinfo($curl, CURLINFO_RESPONSE_CODE);
        if ($status < 200 || $status > 299) {
            throw $this->refusal($status, $body);
        }

        return [$status, $body];
    }

    /**
     * @return array<string, mixed>
     *
     * @throws ApiException
     */
    private function decode(int $status, string $body): array
    {
        try {
            $data = json_decode($body, true, 512, JSON_THROW_ON_ERROR);
        } catch (JsonException $exception) {
            throw $this->unexpected($status, $exception);
        }
        if (! is_array($data)) {
            throw $this->unexpected($status);
        }

        return $data;
    }

    private function refusal(int $status, string $body): ApiException
    {
        try {
            $error = $this->decode($status, $body)['error'] ?? null;
        } catch (ApiException $exception) {
            return $exception;
        }
        if (! is_array($error) || ! isset($error['code'], $error['message'])) {
            return $this->unexpected($status);
        }

        return new ApiException($error['code'], $status, $error['message'], $error['param'] ?? null, $error['current_status'] ?? null);
    }

    private function unexpected(int $status, ?JsonException $previous = null): ApiException
    {
        return new ApiException('unexpected_response', $status, "Resposta {$status} fora do formato do paydrill. Confira o endereço configurado.", previous: $previous);
    }
}
