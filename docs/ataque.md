# Modo ataque

O ataque faz com o seu app o que a vida real faz de vez em quando: manda o mesmo aviso várias vezes, entrega o estorno antes do pagamento, repete o checkout e repete o pedido de estorno, tudo ao mesmo tempo. Depois compara o que o app registrou com o que o simulador sabe que foi pago e estornado.

Ele só fala com o seu computador. Alvo de fora é recusado com código 64, antes de qualquer pedido, a menos que o simulador tenha subido com `--allow-host`.

## Rodar

```sh
paydrill --seed 42 --webhook http://127.0.0.1:8000/webhooks/paydrill
paydrill attack --config paydrill.attack.json
```

A tela do simulador tem o mesmo ataque na tecla 4. Um ataque roda por vez, e com ele em andamento todo aviso fica retido até o ataque soltar.

| Código | Quando |
|---|---|
| 0 | a conferência passou, todas as rodadas assentaram e nada saiu em dobro |
| 1 | pelo menos um achado |
| 2 | inconclusivo: não deu para medir. O texto diz por quê |
| 64 | configuração inválida, variável de ambiente ausente, alvo recusado ou simulador fora do ar |

Código 1 é só para achado. Numa esteira de testes, 2 também deve parar: ele quer dizer que o ataque não provou nada.

## O que o app precisa oferecer

| Porta | Pedido | Resposta |
|---|---|---|
| Checkout | o que estiver em `checkout` | 2xx com JSON que tenha `reference`, a mesma que o app mandou na cobrança |
| Estorno (opcional) | o que estiver em `refund` | qualquer; o que conta são os estornos que chegaram ao simulador |
| Sonda | `GET ?reference=R`, assinado | `{"credited": centavos, "refunded": centavos}`; zeros para referência que não existe |
| Sonda, espera | `GET ?hold=100`, assinado | espera 100 ms e responde `{"held": 100}` |

- **Cópias com o mesmo `{{run}}` são o mesmo pedido.** É o que o ataque testa: oito checkouts com o mesmo carrinho devem dar uma cobrança; oito estornos com o mesmo identificador devem dar um estorno. Sem `{{run}}` no checkout ou no estorno, o ataque correspondente fica "não configurado", porque pedidos sem identificador são compras diferentes.
- **A sonda é assinada como um aviso**, com o segredo do aviso, e as bibliotecas já entregam a rota pronta: `Probe` em [TypeScript](integracao/node.md) e em [PHP e Laravel](integracao/laravel.md). Registre a rota só fora de produção.

## Configuração

```json
{
  "target": "http://127.0.0.1:8000",
  "checkout": {
    "method": "POST",
    "path": "/ataque/checkout",
    "headers": { "Authorization": "Bearer {{env.PAYDRILL_ATTACK_TOKEN}}" },
    "body": { "cart": "{{run}}", "method": "card" }
  },
  "refund": {
    "path": "/ataque/orders/{{reference}}/refund",
    "headers": { "Authorization": "Bearer {{env.PAYDRILL_ATTACK_TOKEN}}" },
    "body": { "amount": "{{partial}}", "request_id": "{{run}}" }
  },
  "probe": { "path": "/paydrill/probe" }
}
```

| Campo | Padrão | Limite |
|---|---|---|
| `target` | obrigatório | só o endereço, sem caminho |
| `checkout.method`, `refund.method` | `POST` | `POST`, `PUT` ou `PATCH` |
| `rounds` (`--rounds`) | 30 | 1 a 200, por ataque |
| `parallel` (`--parallel`) | 8 | 2 a 64 |
| `settle_ms` (`--settle`) | 250 | até 5 000 |
| `wait_ms` (`--wait`) | 5 000 | 100 a 30 000 |
| `attacks` (`--only`) | os quatro | |

| Marcador | Valor | Onde vale |
|---|---|---|
| `{{run}}` | identificador do pedido, igual em todas as cópias da rodada | em tudo |
| `{{reference}}` | a referência que o checkout devolveu | `refund` e `probe` |
| `{{partial}}` | centavos, menos que o valor pago | `refund` |
| `{{env.NOME}}` | variável de ambiente | só em `headers` |

Um texto que é só o marcador fica com o tipo dele: `"{{partial}}"` vira o número `500`.

Credencial entra por `{{env.NOME}}`, nunca escrita no arquivo. O comando lê do ambiente de quem o roda; a tela, do ambiente do simulador. O valor fica na memória e não aparece no relatório, na fita, no diário nem na saída. O ataque não faz login: quem precisa de sessão manda `Cookie` e `X-CSRF-TOKEN` em `headers` ou abre uma rota só de teste.

## A conferência antes do ataque

Quatro passos, um pedido por vez. Enquanto não passam, nenhuma rajada sai. Se um para, o código é 2.

| Passo | Mensagem quando para | O que fazer |
|---|---|---|
| sonda | "sonda ausente ou fora do formato" | registrar a rota da sonda; com `status 401`, conferir o segredo do aviso no app |
| checkout | "checkout falhou" | conferir caminho e corpo; com 401, 403 ou 419, conferir `headers`; com 500 ou 502 depois de reiniciar o simulador com a mesma semente, limpar o banco do app, que pode estar pedindo ao provedor uma cobrança da sessão anterior |
| checkout | "o app não está usando o paydrill" | o checkout respondeu e nenhuma cobrança chegou aqui: conferir a URL e a chave do provedor no ambiente do app. Foi feito um pedido só, de propósito |
| checkout | "o app guarda dados de uma sessão anterior com esta semente" | voltar o banco do app ao início ou subir o simulador com outra semente |
| aviso | "nenhum aviso charge.paid saiu" | registrar o endereço de aviso com `--webhook` |
| aviso | "o app não processou o aviso em 5000 ms" | conferir a rota do aviso e a fila; o status que o app deu vem na mensagem |
| aviso | "com um aviso só, o app creditou..." | o erro aparece sem ataque nenhum: acertar antes |
| paralelismo | "o app atende um pedido por vez" | subir com vários processos, com o comando que vem na mensagem |

Um servidor de um processo só faz fila e esconde toda corrida. Por isso o passo do paralelismo existe: sem ele, o ataque daria "nenhuma duplicidade" a um app com defeito.

O `php -S` com vários processos também junta parte da rajada num processo só, então cada rodada corre menos do que `parallel` sugere. É por isso que são 30 rodadas, e não uma.

## Os quatro ataques

| Nome | O que faz | O que espera |
|---|---|---|
| `aviso-duplicado` | paga e solta `charge.paid` em `parallel` cópias ao mesmo tempo | creditado igual ao pago |
| `aviso-fora-de-ordem` | paga, estorna uma parte e entrega o estorno antes do pagamento | saldo igual ao do simulador |
| `cobranca-dupla` | `parallel` checkouts com o mesmo `{{run}}` ao mesmo tempo | uma cobrança |
| `estorno-duplo` | `parallel` estornos com o mesmo `{{run}}` ao mesmo tempo | um estorno |

Em todas as rodadas, cada evento é entregue antes da leitura final. O aviso que o app recusou é reenviado uma vez, depois dos outros, como faria o provedor.

## Como ler o resultado

- **"Nenhuma duplicidade em 30 rodadas de cada ataque."** Nada saiu em dobro nessas rodadas. Não é prova de que nunca sai: corrida depende de tempo. Mais rodadas e mais pedidos ao mesmo tempo aumentam a chance de achar.
- **"O app creditou 2 vezes no pedido X (aviso-duplicado, rodada 3)."** O relatório traz a referência, a rodada, o esperado e o encontrado. Na tela, a fita marca as linhas do pedido.
- **"Inconclusivo: 2 de 120 rodadas não assentaram."** O valor não chegou ao certo dentro de `wait_ms`. Ver a seção seguinte.
- **"Não configurado: estorno-duplo."** Faltou `refund`, ou o `{{run}}` dele.

Um app que nunca credita o pagamento quando o estorno chegou antes sai inconclusivo, não com achado: sem crédito não há o que comparar.

## App que credita em fila

O app pode responder 200 ao aviso e creditar depois. O ataque lê a sonda a cada 50 ms até o valor chegar ao esperado e ficar parado por `settle_ms`, e desiste em `wait_ms`. No fim, espera `settle_ms` mais uma vez, lê todos os pedidos de novo, e o veredito sai dessa leitura.

**Limite:** um crédito em dobro processado depois da leitura final não é visto. Se a sua fila demora mais que `settle_ms` entre dois avisos iguais, aumente `settle_ms` ou rode a fila em modo síncrono no teste. O relatório mostra em quanto tempo um aviso só foi creditado ("crédito em N ms"): `settle_ms` precisa ser bem maior que isso.

## Repetir um achado

Com a mesma semente, o simulador repete identificadores, chaves e `{{run}}`. Por isso o **banco do app precisa voltar ao início** antes de repetir: com o banco antigo, um app correto ignora os eventos que já viu e devolve o pedido antigo no checkout. A conferência percebe e para com código 2.

```sh
php artisan migrate:fresh                 # ou apague o banco de teste do seu app
paydrill --seed 42 --webhook http://127.0.0.1:8000/webhooks/paydrill
paydrill attack --config paydrill.attack.json
```

A semente repete o que o simulador manda. A corrida dentro do app depende do sistema operacional, então a rodada do achado pode mudar.
