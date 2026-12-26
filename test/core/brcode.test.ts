import assert from 'node:assert/strict';
import { test } from 'node:test';
import jsqr from 'jsqr';
import vectors from '../../fixtures/brcode-vectors.json' with { type: 'json' };
import { BrCode, PIX_KEY } from '../../src/core/BrCode.ts';
import { Bench } from '../support/Bench.ts';

const readFields = (text: string): Record<string, string> => {
  const fields: Record<string, string> = {};
  let position = 0;
  while (position < text.length) {
    const length = Number(text.slice(position + 2, position + 4));
    fields[text.slice(position, position + 2)] = text.slice(position + 4, position + 4 + length);
    position += 4 + length;
  }
  return fields;
};

/** Pinta o SVG em pixels, como a tela faria, para o leitor de QR ver a imagem e não os módulos. */
const readQr = (svg: string): string | undefined => {
  const scale = 4;
  const [, width = '0', height = '0'] = /viewBox="0 0 (\d+) (\d+)"/.exec(svg) ?? [];
  const [columns, rows] = [Number(width) * scale, Number(height) * scale];
  const pixels = new Uint8ClampedArray(columns * rows * 4).fill(255);
  for (const [, x, y] of svg.matchAll(/M(\d+) (\d+)h1v1h-1z/g)) {
    for (let row = Number(y) * scale; row < (Number(y) + 1) * scale; row += 1) {
      const start = (row * columns + Number(x) * scale) * 4;
      for (let pixel = start; pixel < start + scale * 4; pixel += 4) {
        pixels.fill(0, pixel, pixel + 3);
      }
    }
  }
  return jsqr.default(pixels, columns, rows)?.data;
};

test('crc_check_value_29B1', () => {
  assert.equal(BrCode.crc16('123456789'), '29B1');
  for (const { amount, charge_id, copy_paste } of vectors) {
    assert.equal(BrCode.copyPaste(amount, charge_id), copy_paste);
    assert.equal(BrCode.crc16(copy_paste.slice(0, -4)), copy_paste.slice(-4));
  }
});

test('fields_carry_amount_and_reference', () => {
  const bench = new Bench();
  for (const [amount, written] of [[1, '0.01'], [1990, '19.90'], [9_999_999_999, '99999999.99']] as const) {
    const { result: charge } = bench.kernel.apply('charge.create', { method: 'pix', amount, reference: 'pedido' });
    const fields = readFields(charge.pix?.copy_paste ?? '');
    assert.equal(fields['54'], written);
    assert.equal(fields['53'], '986');
    assert.equal(readFields(fields['62'] ?? '')['05'], charge.id.replace('_', ''));
  }
});

test('reference_field_is_alphanumeric_up_to_25', () => {
  const bench = new Bench();
  const references = new Set<string>();
  for (let index = 0; index < 1_000; index += 1) {
    const { id, pix } = bench.pix();
    const reference = readFields(readFields(pix?.copy_paste ?? '')['62'] ?? '')['05'] ?? '';
    assert.match(reference, /^[A-Za-z0-9]{1,25}$/);
    assert.equal(reference, id.replace('_', ''));
    references.add(reference);
  }
  assert.equal(references.size, 1_000);
});

test('qr_read_back_by_jsqr_equals_copy_paste', () => {
  const bench = new Bench();
  for (const amount of [1, 1990, 9_999_999_999]) {
    const { result: charge } = bench.kernel.apply('charge.create', { method: 'pix', amount, reference: 'pedido' });
    const copyPaste = charge.pix?.copy_paste ?? '';
    assert.equal(readQr(BrCode.qrSvg(copyPaste)), copyPaste);
  }
});

test('key_is_invalid_domain', () => {
  const fields = readFields(new Bench().pix().pix?.copy_paste ?? '');
  assert.equal(PIX_KEY, 'simulacao@paydrill.invalid');
  assert.equal(readFields(fields['26'] ?? '')['01'], PIX_KEY);
  assert.deepEqual([fields['59'], fields['60']], ['SIMULACAO SEM VALOR', 'SIMULACAO']);
});
