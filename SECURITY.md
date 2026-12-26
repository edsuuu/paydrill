# Segurança

Não abra issue pública para uma falha de segurança. Use "Report a vulnerability" na aba Security do repositório (relato privado do GitHub), com os passos para reproduzir e a saída de `node bin/paydrill.js --version`.

Interessam em especial:

- aviso ou ataque que saia do computador sem `--allow-host`;
- página aberta no navegador que consiga comandar o simulador;
- assinatura aceita com corpo, segredo ou horário errado, nas bibliotecas de TypeScript e PHP;
- sonda que responda sem assinatura, ou em produção na integração Laravel;
- número de cartão, ou valor de cabeçalho do ataque, em saída, fita, diário ou relatório;
- texto vindo do app que rode como código na tela.

As chaves `sk_sim_`, `pk_sim_` e `whsec_sim_` não são segredo: saem da semente e só servem no simulador que as criou.

Só a versão mais recente recebe correção. O modelo de segurança está em [docs/arquitetura.md](docs/arquitetura.md#segurança).
