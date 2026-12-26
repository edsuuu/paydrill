# paydrill

Um provedor de pagamentos de mentira que roda no seu computador. Cobra Pix e cartão de teste, estorna, contesta, renova assinatura e manda o aviso assinado do jeito que dá problema: em dobro, atrasado, fora de ordem ou nunca. No modo ataque, ele dispara tudo ao mesmo tempo contra o seu sistema e diz se ele cobrou, creditou ou estornou duas vezes.

Nenhum dinheiro de verdade passa por aqui. A API é própria e não imita a de nenhum provedor. [English](README.en.md)

![A fita do simulador: à esquerda a ordem em que os avisos nasceram, no meio a ordem em que chegaram, à direita o que a loja respondeu](site/midia/tela-fita.png)

## O primeiro aviso, em cinco minutos

Precisa de Node 24. O pacote ainda não está no npm, então comece pelo clone:

```sh
git clone https://github.com/edsuuu/paydrill
cd paydrill
npm ci
```

Suba o simulador, já com o endereço da loja de exemplo que vem no repositório:

```sh
node bin/paydrill.js --webhook http://127.0.0.1:4493/webhooks/paydrill
```

A primeira linha que aparece é um JSON com `url`, `api_key` e `webhook_secret`. Em outro terminal, copie os três e suba a loja:

```sh
export PAYDRILL_URL=http://127.0.0.1:4490
export PAYDRILL_API_KEY=sk_sim_...
export PAYDRILL_WEBHOOK_SECRET=whsec_sim_...
node examples/loja-ts/main.ts
```

Num terceiro terminal, compre com Pix. A resposta traz o `charge_id`:

```sh
curl -X POST http://127.0.0.1:4493/checkout -d '{"cart":"c1","method":"pix"}'
```

Abra `http://127.0.0.1:4490` no navegador, clique na linha do pedido e depois em Pagar. Se preferir o terminal:

```sh
curl -X POST http://127.0.0.1:4490/_sim/charges/COLE_O_CHARGE_ID/pay -H 'Content-Type: application/json' -d '{}'
```

O aviso `charge.paid` sai na fita com "Aceitou com status 200": a loja conferiu a assinatura e creditou o pedido. Sem navegador, a mesma fita está em `curl http://127.0.0.1:4490/_sim/tape`.

Agora aperte a tecla 2 ou 3 na tela, compre outra vez e veja o mesmo aviso chegar em dobro ou ao contrário.

## Ligar ao seu sistema

| O seu sistema | Comece por |
|---|---|
| Laravel 13 | [docs/integracao/laravel.md](docs/integracao/laravel.md) |
| Node ou TypeScript | [docs/integracao/node.md](docs/integracao/node.md) |
| PHP sem Laravel | [examples/loja-php](examples/loja-php/README.md) |
| Outro projeto na pasta ao lado | [docs/integracao.md](docs/integracao.md) |

As duas bibliotecas chamam a API, conferem a assinatura do aviso e respondem à sonda do ataque. A de TypeScript também sobe o simulador dentro do seu teste.

## Como o aviso chega

Escolha com `--profile`, na tela ou por `PUT /_sim/profile`.

| Perfil | O que acontece |
|---|---|
| `ordenado` | uma entrega por aviso, na ordem (padrão) |
| `duplicado` | duas cópias do mesmo aviso, ao mesmo tempo |
| `atrasado` | sai 30 segundos depois |
| `fora-de-ordem` | junta os avisos de 5 segundos e entrega do último para o primeiro |
| `nunca` | não sai; dá para reenviar pela tela |
| `caos` | duplica, atrasa, embaralha e perde, por sorteio da semente |

Aviso recusado ou sem resposta em 5 segundos é tentado de novo em 1, 5 e 30 minutos, pelo relógio do simulador.

## Cartões de teste

Só estes são aceitos. Nenhum emissor usa a faixa `000000`, e um número de fora é recusado sem ir para a saída, a fita ou o diário. `node bin/paydrill.js cards` mostra a lista.

| Número | Token | Resultado |
|---|---|---|
| 0000000000000018 | `tok_aprovado` | aprovado na hora |
| 0000000000000026 | `tok_recusado_saldo` | recusado, `insufficient_funds` |
| 0000000000000034 | `tok_recusado_expirado` | recusado, `expired_card` |
| 0000000000000042 | `tok_recusado_cvv` | recusado, `invalid_cvv` |
| 0000000000000059 | `tok_recusado_bloqueado` | recusado, `card_blocked` |
| 0000000000000067 | `tok_recusado_fraude` | recusado, `suspected_fraud` |
| 0000000000000075 | `tok_analise_aprova` | em análise, aprovado em 10 minutos |
| 0000000000000083 | `tok_analise_recusa` | em análise, recusado em 10 minutos |
| 0000000000000091 | `tok_contestacao` | aprovado, contestado 7 dias depois |
| 0000000000000109 | `tok_renovacao_recusada` | a assinatura começa e a renovação falha |

## Relógio

O simulador tem relógio próprio. Avance pela tecla 5, por `SimControl` ou por `POST /_sim/clock` com `{"advance":"30m"}`, `"7d"` ou `"1mo"`: Pix vence, análise fecha, contestação abre e assinatura renova, na ordem do horário. Com `--clock manual` nada anda sozinho, que é o que um teste automático quer.

## Modo ataque

```sh
node bin/paydrill.js attack --config examples/loja-ts/paydrill.attack.json
```

São quatro ataques: aviso duplicado, aviso fora de ordem, cobrança dupla e estorno duplo, com 30 rodadas de 8 pedidos ao mesmo tempo. O comando sai com 0 se nada saiu em dobro, 1 se achou, 2 se não deu para medir e 64 se a configuração está errada.

Para ver um achado, pare a loja e suba de novo com `BUG=credito node examples/loja-ts/main.ts`.

![O veredito do ataque na tela: a loja com defeito creditou o mesmo pagamento mais de uma vez](site/midia/tela-ataque.png)

- **O ataque pergunta ao seu sistema quanto ele creditou.** Isso é a sonda, uma rota de leitura que as bibliotecas entregam pronta. Ela é rota de teste, só responde a pedido assinado e não vai para produção.
- **O alvo precisa atender vários pedidos por vez.** Um servidor de um processo só faz fila e esconde a corrida; nesse caso o resultado é "inconclusivo", com o comando para subir direito.

O contrato com o app, as mensagens e os limites estão em [docs/ataque.md](docs/ataque.md).

## Repetir uma sessão

Sem `--seed`, a semente é sorteada e aparece na primeira linha. Com `--seed 42`, os identificadores, as chaves e o sorteio do `caos` são os mesmos a cada subida.

**Antes de repetir com a mesma semente, volte o banco do seu app ao início.** Se ele ainda tem os avisos da vez anterior, vai ignorar os novos como "já vistos", com razão, e nada será creditado.

Com `--journal sessao.jsonl` a sessão fica gravada: subir de novo continua de onde parou, e `node bin/paydrill.js replay sessao.jsonl` refaz tudo e confere o resultado.

## Limites conhecidos

- **Estado em memória.** Sem `--journal`, fechar o simulador apaga tudo.
- **Um processo.** Serve a um computador, não a uma equipe nem a teste de carga.
- **Só Node 24 ou mais novo, PHP 8.4 e Laravel 13.** Outras versões de PHP e de Laravel não foram testadas.
- **Crédito que cai tarde não é visto.** Se o seu sistema credita numa fila mais lenta que `settle_ms` (250 ms por padrão), um crédito em dobro pode cair depois da última leitura. Aumente `settle_ms` ou rode a fila em modo síncrono no teste.
- **O ataque não faz login.** Ele manda os cabeçalhos que você configurar, lidos do ambiente.
- **"Nenhuma duplicidade em 30 rodadas" não é garantia.** Corrida depende de tempo; o ataque mostra que achou, nunca que o sistema é seguro.
- **Não é um provedor de verdade.** Não há boleto, parcelamento, 3DS nem pré-autorização, e os campos da API são os do paydrill.
- **Não testado:** Windows, leitor de tela, aparelho de verdade e a sonda dentro do Express. O que foi e o que não foi conferido está em [docs/validacao.md](docs/validacao.md).

## Segurança

Escuta só em `127.0.0.1`, não manda aviso nem ataque para fora do computador sem `--allow-host` e recusa comando vindo de outra página aberta no navegador. As chaves saem da semente, trazem `_sim_` no nome e não servem em lugar nenhum. Falha de segurança: [SECURITY.md](SECURITY.md).

## Contribuir

[CONTRIBUTING.md](CONTRIBUTING.md) explica como rodar os testes e [docs/primeiras-tarefas.md](docs/primeiras-tarefas.md) tem por onde começar. O desenho está em [docs/arquitetura.md](docs/arquitetura.md) e os motivos em [docs/decisoes.md](docs/decisoes.md).

Licença [Apache-2.0](LICENSE). Fontes, ícones e dependências em [docs/licencas-terceiros.md](docs/licencas-terceiros.md).
