<?php

declare(strict_types=1);

namespace Paydrill;

use SensitiveParameter;

/**
 * O lado de fora do app: relógio, pagador, banco e forma de entrega. Só existe no simulador.
 */
final readonly class SimControl
{
    private Transport $transport;

    /**
     * A chave só é exigida quando o simulador escuta fora de loopback (`--host`).
     */
    public function __construct(string $baseUrl, #[SensitiveParameter] ?string $apiKey = null)
    {
        $this->transport = new Transport($baseUrl, $apiKey);
    }

    /**
     * @return array<string, mixed>
     *
     * @throws ApiException
     */
    public function state(): array
    {
        return $this->transport->get('/_sim/state');
    }

    /**
     * `$time` como `30s`, `10m`, `1d` ou `1mo`; `0s` solta o que já venceu com o relógio parado.
     *
     * @return array<string, mixed>
     *
     * @throws ApiException
     */
    public function advance(string $time): array
    {
        return $this->transport->write('POST', '/_sim/clock', ['advance' => $time]);
    }

    /**
     * @param  string|array<string, mixed>  $profile  Nome pronto (`duplicado`, `fora-de-ordem`...) ou os campos do perfil.
     * @return array<string, mixed>
     *
     * @throws ApiException
     */
    public function setProfile(string|array $profile): array
    {
        return $this->transport->write('PUT', '/_sim/profile', is_string($profile) ? ['name' => $profile] : $profile);
    }

    /**
     * @return array<string, mixed>
     *
     * @throws ApiException
     */
    public function pay(string $chargeId): array
    {
        return $this->transport->write('POST', '/_sim/charges/'.rawurlencode($chargeId).'/pay');
    }

    /**
     * @param  'paid'|'declined'  $outcome
     * @return array<string, mixed>
     *
     * @throws ApiException
     */
    public function review(string $chargeId, string $outcome): array
    {
        return $this->transport->write('POST', '/_sim/charges/'.rawurlencode($chargeId).'/review', ['outcome' => $outcome]);
    }

    /**
     * @return array<string, mixed>
     *
     * @throws ApiException
     */
    public function openDispute(string $chargeId): array
    {
        return $this->transport->write('POST', '/_sim/charges/'.rawurlencode($chargeId).'/dispute');
    }

    /**
     * @param  'won'|'lost'  $outcome
     * @return array<string, mixed>
     *
     * @throws ApiException
     */
    public function resolveDispute(string $disputeId, string $outcome): array
    {
        return $this->transport->write('POST', '/_sim/disputes/'.rawurlencode($disputeId).'/resolve', ['outcome' => $outcome]);
    }

    /**
     * Sem `$seed`, recomeça com a mesma; `new` sorteia outra. Com `--journal`, apaga o que o diário tinha.
     *
     * @param  int|'new'|null  $seed
     * @return array<string, mixed>
     *
     * @throws ApiException
     */
    public function reset(int|string|null $seed = null): array
    {
        return $this->transport->write('POST', '/_sim/reset', is_null($seed) ? [] : ['seed' => $seed]);
    }
}
