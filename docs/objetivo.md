# paydrill: objetivo

Pedido do dono (23/12/2026): "Simulador de pagamentos: Pix, cartão recusado, estorno e aviso duplicado, anti race condition". O pedido completo, com limites e direção visual, está em `~/projects/programa/pedidos/paydrill.md` e vale mais que este documento.

## Para quem

- Quem integra pagamento em Laravel ou em Node/TypeScript e precisa provar, antes de produção, que o app não cobra, não credita e não estorna duas vezes.
- Os outros projetos do programa que têm pagamento: `banking`, `shopfold` e `seatpay`.

## O que a pessoa consegue quando estiver pronto

1. Sobe um provedor de mentira com um comando, em `127.0.0.1`, e aponta o app para ele.
2. Cria cobrança Pix com copia e cola e QR, cobra cartão de teste (aprovado, recusado por motivo, em análise, contestado), estorna tudo ou parte e cria assinatura.
3. Escolhe como o aviso (webhook) assinado chega: em ordem, duplicado, atrasado, fora de ordem ou nunca.
4. Avança o relógio para vencer Pix, renovar assinatura, fechar análise e disparar novas tentativas de entrega sem esperar.
5. Roda o modo ataque contra o próprio app e lê um veredito: cobrou, creditou ou estornou duas vezes, em qual pedido, e como repetir.
6. Repete o mesmo cenário, byte a byte, com a mesma semente (e com o banco do próprio app de volta ao início).
7. Usa a biblioteca de TypeScript ou a de PHP/Laravel para chamar a API, conferir a assinatura e responder à sonda do ataque.
8. Vê tudo numa fita de máquina de cartão: cada evento impresso e cada entrega carimbada com o que houve de errado nela.

## Critérios de aceite

Cada um é conferido por teste automático ou por evidência em `docs/validacao.md`. O teste ou arquivo citado é criado pela tarefa dona (ver `docs/plano.md`).

### Subir e segurança de simulação

1. `node bin/paydrill.js --port 4490 --seed 42` responde em até 2 s; a primeira linha da saída é um JSON com `url`, `api_key`, `publishable_key`, `webhook_secret` e `seed`; `GET /health` devolve `200` com `"simulation": true`. Com a mesma semente as chaves são sempre as mesmas e todas trazem `_sim_` no nome. Sem `--seed`, a semente é sorteada, aparece nessa linha e muda a cada subida. Teste: `test/fio.test.ts::no_seed_draws_and_prints_one`.
2. Nada sai da máquina: endpoint de webhook ou alvo de ataque que não seja loopback é recusado com `422 target_not_local`, a menos que o host esteja em `--allow-host`. Redirecionamento não é seguido. Teste: `test/delivery/target.test.ts`. Página aberta no navegador não comanda o simulador: toda escrita em `/_sim`, de qualquer rota, recusa `Origin` de outra página e corpo que não seja `application/json`. Teste: `test/http/guard.test.ts`, que percorre a tabela de rotas.
3. Toda resposta da API, todo evento e toda tela dizem que é simulação: campo `"simulation": true`, cabeçalho `X-paydrill-Simulation: true` nos avisos e a faixa "SIMULAÇÃO" fixa na tela. A chave Pix é `simulacao@paydrill.invalid`, o recebedor é `SIMULACAO SEM VALOR`.
4. Só cartão de teste: número fora da tabela devolve `422 not_a_test_card`, e o número enviado não aparece na saída do processo, na fita nem no diário. Os números de teste começam com `000000` (faixa que nenhum emissor usa) e passam no Luhn. Teste: `test/api/cards.test.ts::rejects_and_forgets_unknown_number`.
5. Nenhuma marca ou texto de provedor real no repositório: `scripts/sem-marca.sh` procura a lista de nomes em `scripts/marcas.txt` e sai com 0.

### Provedor

6. Pix: `POST /v1/charges` com `method: "pix"` devolve `pending`, `pix.copy_paste` e `pix.qr_svg_url`. O copia e cola segue o formato de TLV com CRC16 (o CRC confere, o valor está no campo e a referência é o identificador da cobrança sem sublinhado, só letras e números, até 25 caracteres); o QR, lido de volta por `jsqr`, dá exatamente o copia e cola. `POST /_sim/charges/:id/pay` leva a `paid`. Passado `expires_in` no relógio, vira `expired`, e pagar depois devolve `409 invalid_state`.
7. Cartão: `tok_aprovado` dá `paid`; cada um dos cinco motivos de recusa (`insufficient_funds`, `expired_card`, `invalid_cvv`, `card_blocked`, `suspected_fraud`) dá `declined` com `decline_reason` igual ao da tabela. `POST /v1/tokens` troca um número de teste por um token.
8. Análise: `tok_analise_aprova` fica `in_review` e vira `paid` 10 minutos depois no relógio; `tok_analise_recusa` vira `declined` com `review_rejected`. `POST /_sim/charges/:id/review` decide na hora.
9. Estorno: parcial leva a `partially_refunded` e o total a `refunded`; a soma nunca passa do valor pago (`422 refund_exceeds_balance`); estorno de cobrança não paga devolve `409`. Cada estorno gera `refund.succeeded` e `charge.refunded`.
10. Contestação: abre sozinha 7 dias depois com `tok_contestacao` ou na hora por `/_sim/charges/:id/dispute`; a cobrança fica `disputed` e recusa estorno; resolvida como `won` volta ao estado anterior, como `lost` vira `charged_back`.
11. Assinatura: cria, cobra na hora e a cada ciclo; avançar 3 meses gera exatamente 3 renovações. Com `tok_renovacao_recusada` a renovação falha, a assinatura fica `past_due`, tenta de novo em +1, +3 e +5 dias e, na terceira falha, vira `canceled`. Cancelar à mão para as cobranças.
12. Idempotência: mesma `Idempotency-Key` com o mesmo corpo devolve a mesma resposta com `Idempotent-Replayed: true`; 50 pedidos simultâneos com a mesma chave criam 1 cobrança; mesma chave com corpo diferente devolve `422 idempotency_key_reused`. Teste: `test/api/idempotency.test.ts`.
13. Estados válidos: com 200 sementes e 300 comandos aleatórios por semente, nenhuma transição sai da tabela de `docs/arquitetura.md`, a soma dos estornos nunca passa do pago e nenhum evento cita recurso inexistente. Pela API, transição inválida devolve `409` com `current_status`. Teste: `test/core/properties.test.ts`.

### Avisos, relógio e repetição

14. Assinatura: o aviso leva `X-paydrill-Signature` (HMAC-SHA256). As duas bibliotecas aceitam o aviso verdadeiro e recusam corpo alterado, segredo errado e horário com mais de 5 minutos. Os vetores de `fixtures/signature-vectors.json` passam nas duas.
15. Entrega por escolha, conferida por um receptor de teste:
    - `ordenado`: uma entrega por evento, na ordem de `sequence`, inclusive entre eventos emitidos no mesmo instante e com receptor lento: o envio é em série por endpoint.
    - `duplicado`: cada evento chega 2 vezes, com o mesmo `id` de evento e `X-paydrill-Delivery-Id` diferente.
    - `atrasado`: nada chega antes de o relógio andar 30 s.
    - `fora-de-ordem`: os eventos de uma janela de 5 s chegam na ordem inversa, um depois da resposta do outro.
    - `nunca`: nada chega; a fita marca "não enviado" e `POST /_sim/deliveries/:id/resend` entrega.
    - Resposta fora de 2xx ou sem resposta em 5 s: novas tentativas em +1, +5 e +30 minutos do relógio, 4 no total, depois `failed`.
16. Relógio: nos modos `auto` e `manual`; em `manual` nada vence e nada é entregue até avançar; avançar 1 dia dispara, na ordem do horário, tudo que vencia; o relógio não volta (`422`).
17. Repetição exata: o diário de uma sessão com 120 pedidos simultâneos, reproduzido por `paydrill replay <diario>`, dá o mesmo hash da fita; com outra semente o hash muda. O diário traz um ponto de conferência a cada 100 comandos e o `replay` aponta o primeiro que diverge. Subir de novo com o mesmo `--journal` devolve as mesmas cobranças e continua a sessão; diário com a última linha cortada abre com aviso, linha inválida no meio recusa a subida, e entrega enviada sem resultado gravado volta como tentativa falha com nova tentativa agendada. Teste: `test/core/journal.test.ts`.

### Modo ataque

18. Encontra: contra `examples/loja-ts` com `BUG=credito`, `BUG=cobranca` e `BUG=estorno`, `paydrill attack` relata "creditou 2 vezes", "cobrou 2 vezes" e "estornou 2 vezes", sai com código 1 e imprime referência, rodada e como repetir (banco do app zerado e a mesma semente). Contra `examples/loja-php` com `BUG=credito` (processos de verdade) também encontra. Contra a `loja-ts` que responde `200` e credita depois (`CREDITO=adiado`) com `BUG=credito` também encontra, porque a sonda é lida até assentar e de novo no fim.
19. Não acusa à toa: contra as duas lojas sem `BUG`, e contra a `loja-ts` com `CREDITO=adiado` sem `BUG`, 30 rodadas de 8 pedidos simultâneos terminam com "nenhuma duplicidade em 30 rodadas" e código 0, em 5 execuções seguidas. Também saem com código 0 o app que aceita vários estornos parciais, o que registra estorno só por `refund.succeeded`, o que recusa o aviso de estorno até o pagamento chegar e o que exige `Authorization` (o valor do cabeçalho não aparece em relatório, fita, diário nem saída). Teste: `test/attack/runner.test.ts`.
20. É honesto: o resultado é "inconclusivo", com o motivo e código 2, nunca "sem duplicidade" nem duplicidade, contra app que atende um pedido por vez, que não tem sonda, que nunca credita o aviso, que guarda dados de uma sessão anterior com a mesma semente ou que não está apontado para o simulador. Neste último caso só um checkout sai para o app.

### Bibliotecas

21. TypeScript: num projeto vazio criado em pasta temporária, instalar o pacote gerado por `npm pack`, compilar com `tsc` um exemplo que usa `PaydrillClient`, `Webhook.verify` e `Simulator.start` e rodar passa. A instalação direto do Git (`git+file://` do repositório local, o caminho de quem instala pelo GitHub) também passa, com o `bin` funcionando. Prova: `node scripts/prova-pacote.mjs`.
22. PHP/Laravel: `composer test` passa com Laravel 13 pelo Testbench: cliente, `Webhook::verify`, middleware `VerifyWebhook` (401 para assinatura errada), provider descoberto sozinho, facade e sonda (`401` sem assinatura válida, `404` em `production`). Num projeto vazio em pasta temporária, `composer require` por repositório `path` instala e roda o exemplo. Prova: `php scripts/prova-composer.php`.
23. Outro projeto consegue usar: seguindo `docs/integracao.md` do zero, o QA liga `examples/loja-php` ao simulador, recebe um aviso assinado e vê o crédito, sem ler código do paydrill.

### Tela e publicação

24. Fita: evento novo aparece em até 1 s; entrega duplicada, atrasada, fora de ordem ou não enviada recebe carimbo com texto; relógio, perfil de entrega, nova cobrança, pagar Pix, estornar, contestar e ataque funcionam pela tela e só pelo teclado. Estados vazio, carregando, simulador fora do ar, texto longo e 2 000 linhas conferidos. Sem rolagem horizontal em 375, 768 e 1440 px; contraste AA; `prefers-reduced-motion` respeitado. Prova: `npm run e2e` e imagens em `docs/evidencias/design/`.
25. Texto de fora não vira código: referência ou resposta de webhook com `<script>` aparece como texto. Teste: `test-e2e/escape.spec.ts`.
26. Repositório: `LICENSE` (Apache-2.0), `NOTICE`, guia de contribuição, código de conduta, política de segurança, modelos de issue e PR, CI, `docs/primeiras-tarefas.md` com 8 itens ou mais, `README.md` e `README.en.md` com os limites conhecidos. `scripts/ci.sh` passa nesta máquina.
27. Página: `site/` em HTML e CSS sem build, com a fita na primeira dobra reproduzindo uma sessão gravada do produto, prints e vídeo reais em `site/midia/`.

## Fora da v1

- Boleto, parcelamento, juros, 3DS, antifraude, pré-autorização com captura depois, divisão de pagamento, várias contas de lojista.
- Pix dinâmico com URL, devolução pelo mecanismo especial e qualquer conversa com banco ou com o Banco Central.
- Imitar a API de um provedor real (adaptador de rotas e campos). A API do paydrill é própria.
- Banco de dados: o estado vive na memória e o diário em arquivo reconstrói a sessão.
- Bibliotecas para outras linguagens, exemplo de app Laravel completo e suporte a Laravel 12 ou anterior.
- Imagem Docker, binário único e instalação global.
- Login automático no ataque: ele manda os cabeçalhos configurados (`Authorization`, `Cookie`, token CSRF vindos de variável de ambiente) e não faz o fluxo de login nem busca token sozinho.
- Enxergar crédito em dobro que o app processa depois da leitura final da sonda (fila com atraso maior que `settle_ms`). O limite fica escrito em `docs/ataque.md`.
- Ataque contra host fora da máquina em escala (o `--allow-host` existe para um ambiente de teste, um host por vez, com teto de 64 pedidos simultâneos).
- Tema claro e escuro alternável e tradução da tela.

## Depende de terceiros ou do dono

- Publicar no npm e no Packagist. Até lá a instalação é pelo GitHub, pelo caminho local ou por `git+file`, as três provadas com o npm. O repositório e a página já estão no ar.
- A CI roda no GitHub ([51912047987](https://github.com/edsuuu/paydrill/actions/runs/51912047987)); nesta máquina vale `scripts/ci.sh`.
- PHP diferente de 8.4 não é testado. Node 24 e 26 passam na CI.
