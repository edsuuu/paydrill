# Primeiras tarefas

Pequenas, soltas umas das outras e com um jeito claro de saber que acabou. Abra uma issue dizendo qual pegou.

- [ ] **Ajuda por comando.** `node bin/paydrill.js attack --help` responde "Opção inválida". Deve mostrar o uso do comando e sair com 0, e o mesmo para `replay` e `cards`. Onde: `src/cli/`. Pronto quando `test/cli` cobrir os três.
- [ ] **`cards --json`.** A lista de cartões em JSON, para um teste automático escolher o token. Onde: `src/cli/CardsCommand.ts`. Pronto quando a saída passar por `JSON.parse` num teste.
- [ ] **PHP 8.5 na CI.** Acrescente a versão ao trabalho `php` de `.github/workflows/ci.yml` e corrija o que aparecer. Pronto quando `composer test` passar nas duas.
- [ ] **Node no Windows.** Acrescente `windows-latest` ao trabalho `node` da CI. Pronto quando `npm test` passar, ou quando o que não passa estiver anotado nos limites do README.
- [ ] **A sonda no Express de verdade.** O teste de hoje imita o `originalUrl` que o Router do Express preenche. Monte um app mínimo numa pasta temporária, como em `scripts/prova-pacote.mjs`, sem pôr o Express no `package.json`. Pronto quando o ataque rodar contra ele.
- [ ] **Guia para Symfony.** Um `docs/integracao/symfony.md` com `Paydrill\Webhook::verify` num controller e o crédito uma vez só. Pronto quando quem seguir o guia receber um aviso assinado.
- [ ] **Leitor de tela.** Percorra a tela com VoiceOver ou NVDA: criar uma cobrança, abrir a segunda via, pagar e rodar o ataque. Pronto quando cada tropeço virar uma issue.
- [ ] **`docs/integracao.md` em inglês.** O `README.en.md` manda para um guia em português. Pronto quando houver `docs/integracao.en.md`, com os mesmos comandos, ligado no README em inglês.
- [ ] **Exemplo com fila.** A `loja-php` credita na hora. Acrescente um modo que credita num processo à parte, como `CREDITO=adiado` na `loja-ts`, e mostre com que `settle_ms` o ataque acha o defeito.
