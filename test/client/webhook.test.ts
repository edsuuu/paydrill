import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { SignatureError, Webhook } from '../../src/client/index.ts';

interface SignatureVector {
  name: string;
  secret: string;
  timestamp: number;
  body: string;
  signature: string;
  now: number;
  error: string | null;
}

const vectors: SignatureVector[] = JSON.parse(readFileSync(new URL('../../fixtures/signature-vectors.json', import.meta.url), 'utf8'));

test('signature_vectors_pass', () => {
  assert.ok(vectors.length >= 10);
  for (const { name, secret, timestamp, body, signature, now, error: reason } of vectors) {
    const headers = { 'X-Paydrill-Signature': signature, 'x-paydrill-timestamp': String(timestamp) };
    for (const rawBody of [body, Buffer.from(body)]) {
      for (const received of [headers, new Headers(headers)]) {
        const verify = () => Webhook.verify({ rawBody, headers: received, secret, now });
        if (reason === null) {
          assert.deepEqual(verify(), JSON.parse(body), name);
          continue;
        }
        assert.throws(verify, (error) => error instanceof SignatureError && error.reason === reason, name);
      }
    }
  }
});

test('missing_secret_or_timestamp_is_refused', () => {
  const [{ body, signature, timestamp, now } = assert.fail()] = vectors;
  const headers = { 'x-paydrill-signature': signature, 'x-paydrill-timestamp': String(timestamp) };
  for (const secret of ['', undefined as unknown as string]) {
    assert.throws(() => Webhook.verify({ rawBody: body, headers, secret, now }), SignatureError);
  }
  assert.throws(() => Webhook.verify({ rawBody: body, headers: { ...headers, 'x-paydrill-timestamp': '1e9' }, secret: 'x', now }), SignatureError);
});
