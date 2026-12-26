import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

const WAIT_MS = 60_000;

export class Ports {
  static range(): string {
    return process.env.PAYDRILL_PORTS ?? '0';
  }

  /** Tenta de novo enquanto a faixa inteira estiver ocupada por outros testes. */
  static async open<Opened>(start: (range: string) => Promise<Opened>): Promise<Opened> {
    const deadline = Date.now() + WAIT_MS;
    for (;;) {
      try {
        return await start(Ports.range());
      } catch (error) {
        if (!(error instanceof Error) || !/ocupadas?\b/.test(error.message) || Date.now() > deadline) {
          throw error;
        }
        await sleep(100);
      }
    }
  }

  static async listen(server: Server): Promise<number> {
    return Ports.open(async (range) => {
      const [from = 0, to = from] = range.split('-').map(Number);
      for (let port = from; port <= to; port += 1) {
        if (await Ports.tryListen(server, port)) {
          return (server.address() as AddressInfo).port;
        }
      }
      throw new Error('Portas ocupadas.');
    });
  }

  private static tryListen(server: Server, port: number): Promise<boolean> {
    return new Promise((resolve) => {
      const busy = (): void => resolve(false);
      server.once('error', busy);
      server.listen(port, '127.0.0.1', () => {
        server.off('error', busy);
        resolve(true);
      });
    });
  }
}
