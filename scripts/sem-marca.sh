#!/bin/sh
# Falha se algum nome de scripts/marcas.txt aparecer no repositório, inclusive em arquivo ainda sem commit.
# Ficam de fora a própria lista e os arquivos de trava, que trazem endereços de doação das dependências.
set -eu
cd "$(dirname "$0")/.."

if git grep --untracked -n -I -i -w -F -f scripts/marcas.txt -- . ':!scripts/marcas.txt' ':!composer.lock' ':!package-lock.json'; then
    echo 'Marca de provedor real encontrada.' >&2
    exit 1
fi
echo 'SEM MARCA OK'
