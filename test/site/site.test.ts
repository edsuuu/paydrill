import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

process.env.TZ = 'America/Sao_Paulo';

const SITE = new URL('../../site/', import.meta.url);
/** O que scripts/gravar-midia.mjs grava num navegador. */
const RECORDED = /^midia\/(tela-.+\.png|demo\.mp4)$/;
const read = (path: string): string => readFileSync(new URL(path, SITE), 'utf8');
const page = read('index.html');

test('page_prints_exactly_the_recorded_session', async () => {
  const { PrintedTape } = await import(new URL('../../scripts/PrintedTape.mjs', import.meta.url).href);
  const { scenes, attacks } = JSON.parse(read('midia/fita.json'));
  const printed = [...Object.entries(scenes).map(([name, scene]) => [name, PrintedTape.print(scene)]), ...Object.entries(attacks).map(([name, attack]) => [name, PrintedTape.attack(attack)])];
  assert.equal(printed.length, 7);
  for (const [name, html] of printed) {
    assert.ok(page.includes(`<!-- fita:${name} -->\n${html}\n<!-- /fita:${name} -->`), `"${name}" não é o que está em fita.json: rode scripts/gravar-fita.mjs`);
  }
  assert.deepEqual([scenes.capa.balance.shop, attacks['ataque-achado'].exit_code, attacks['ataque-limpo'].exit_code], [scenes.capa.balance.provider, 1, 0]);
});

test('page_uses_the_colors_of_the_screen', () => {
  const colors = (css: string): [string, string][] => [...css.matchAll(/--([\w-]+): (#[0-9a-f]{6});/g)].map(([, name = '', value = '']) => [name, value]);
  const split = (css: string): string[] => css.split('@media (prefers-color-scheme: light)');
  const screen = split(readFileSync(new URL('../../ui/css/tokens.css', import.meta.url), 'utf8')).map((css) => Object.fromEntries(colors(css)));
  const [darkCss = '', lightCss = ''] = split(read('style.css').split('@media (max-width')[0] ?? '');
  for (const [theme, css] of [darkCss, lightCss].entries()) {
    const own = colors(css).filter(([name]) => name !== 'paper-edge');
    assert.ok(own.length >= 8);
    for (const [name, value] of own) {
      assert.equal(value, screen[theme]?.[name], `--${name}`);
    }
  }
});

test('page_links_only_to_files_and_sections_that_exist', () => {
  const links = [...page.matchAll(/(?:href|src|poster)="([^"]+)"/g)].map(([, link = '']) => link);
  const fonts = [...read('style.css').matchAll(/url\('([^']+)'\)/g)].map(([, link = '']) => link);
  const local = [...links, ...fonts].filter((one) => !one.startsWith('http') && !RECORDED.test(one));
  for (const link of local) {
    const isThere = link.startsWith('#') ? page.includes(`id="${link.slice(1)}"`) : existsSync(new URL(link, SITE));
    assert.ok(isThere, link);
  }
  assert.ok(readdirSync(new URL('fonts/', SITE)).includes('LICENSE-DepartureMono.txt'));
});

// ponytail: "todo" mostra a falta sem derrubar a CI; tire quando prints e vídeo gravados entrarem em site/midia/.
test('page_has_recorded_pictures_and_video', { todo: 'gravar no GitHub Actions com scripts/gravar-midia.mjs' }, () => {
  const recorded = [...page.matchAll(/(?:src|poster)="([^"]+)"/g)].map(([, link = '']) => link).filter((link) => RECORDED.test(link));
  assert.deepEqual(recorded.filter((link) => !existsSync(new URL(link, SITE))), []);
});
