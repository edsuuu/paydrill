import { createHmac, timingSafeEqual } from 'node:crypto';

export class Signature {
  static sign(secret: string, timestamp: number | string, content: string | Uint8Array): string {
    return `v1=${createHmac('sha256', secret).update(`${timestamp}.`).update(content).digest('hex')}`;
  }

  static matches(signature: string, secret: string, timestamp: number | string, content: string | Uint8Array): boolean {
    const expected = Buffer.from(Signature.sign(secret, timestamp, content));
    const received = Buffer.from(signature);
    return expected.length === received.length && timingSafeEqual(expected, received);
  }
}
