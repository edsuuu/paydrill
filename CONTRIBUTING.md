# Como contribuir

1. Abra uma issue antes de mudar comportamento. Para começar, veja [docs/primeiras-tarefas.md](docs/primeiras-tarefas.md).
2. Teste primeiro. Toda correção traz o teste que falhava sem ela.
3. Antes do PR, rode `sh scripts/ci.sh`: são os passos da CI sem a parte de navegador. Precisa de Node 24, PHP 8.4 e Composer.
4. Sem dependência nova sem combinar na issue.

| Mudou | Rode também |
|---|---|
| `src/attack` ou as lojas de exemplo | `node scripts/prova-ataque.mjs` (perto de 15 minutos) |
| a biblioteca TypeScript ou o `package.json` | `node scripts/prova-pacote.mjs` e `node examples/loja-ts/prova.mjs` |
| a biblioteca PHP ou o `composer.json` | `php scripts/prova-composer.php`, `sh examples/loja-php/prova.sh` e `sh scripts/prova-serve-laravel.sh` |
| `ui/` ou `site/` | `npx playwright install` e `npm run e2e`; a CI roda nos três navegadores |
| a sessão que a página mostra | `node scripts/gravar-fita.mjs`, que grava `site/midia/fita.json` e imprime as linhas em `site/index.html` |

Código em inglês; tela, mensagens, comentários e documentos em português. TypeScript em classes, uma por arquivo, e só com sintaxe que o Node apaga. Nada em `src/core/` toca rede, disco ou relógio de parede: a repetição exata depende disso, e um teste confere.

Não use nome, número de cartão nem texto de documentação de provedor real. `scripts/sem-marca.sh` procura os nomes conhecidos.

Commits curtos, um assunto cada, com `tipo: descrição`. O desenho está em [docs/arquitetura.md](docs/arquitetura.md) e os motivos em [docs/decisoes.md](docs/decisoes.md).

Ao contribuir, você concorda em licenciar o trabalho sob a Apache-2.0 e em seguir o [código de conduta](CODE_OF_CONDUCT.md).
