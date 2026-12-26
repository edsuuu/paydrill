import { lookup } from 'node:dns';
import type { LookupAddress } from 'node:dns';
import { lookup as lookupAsync } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import type { LookupFunction } from 'node:net';
import { Refusal } from '../core/Refusal.ts';

export class LocalTarget {
  private static readonly loopback = LocalTarget.buildLoopback();
  private readonly allowedHosts: ReadonlySet<string>;

  constructor(allowedHosts: readonly string[]) {
    this.allowedHosts = new Set(allowedHosts);
  }

  static isLoopback(address: string): boolean {
    const family = isIP(address);
    return family !== 0 && LocalTarget.loopback.check(address, family === 6 ? 'ipv6' : 'ipv4');
  }

  static hostname(url: URL): string {
    return url.hostname.replace(/^\[|\]$/g, '');
  }

  /** @throws {Refusal} quando o endereço não é desta máquina nem foi liberado na subida. */
  async check(url: URL): Promise<void> {
    const hostname = LocalTarget.hostname(url);
    if (this.allowedHosts.has(hostname)) {
      return;
    }
    const addresses = await lookupAsync(hostname, { all: true }).catch((): LookupAddress[] => []);
    if (addresses.length === 0 || !this.allLocal(addresses)) {
      throw LocalTarget.refusal();
    }
  }

  /**
   * Endereço IP escrito na URL não passa por `lookup`. Sem esta conferência, um diário gravado
   * com --allow-host e reaberto sem ele mandaria aviso para fora da máquina.
   */
  allows(url: URL): boolean {
    const hostname = LocalTarget.hostname(url);
    return isIP(hostname) === 0 || this.allowedHosts.has(hostname) || LocalTarget.isLoopback(hostname);
  }

  /** Confere de novo na hora de conectar: o nome pode ter passado a apontar para outro lugar. */
  readonly lookup: LookupFunction = (hostname, options, callback) => {
    lookup(hostname, { ...options, all: true }, (error, addresses) => {
      const first = addresses?.[0];
      if (error || !first) {
        callback(error ?? new Error('Endereço não encontrado.'), '');
        return;
      }
      if (!this.allowedHosts.has(hostname) && !this.allLocal(addresses)) {
        callback(LocalTarget.refusal(), '');
        return;
      }
      if (options.all) {
        callback(null, addresses);
        return;
      }
      callback(null, first.address, first.family);
    });
  };

  private allLocal(addresses: LookupAddress[]): boolean {
    return addresses.every(({ address }) => LocalTarget.isLoopback(address));
  }

  private static refusal(): Refusal {
    return new Refusal(422, 'target_not_local', 'O endereço não é desta máquina. Use 127.0.0.1 ou libere o host com --allow-host.', {
      param: 'url',
    });
  }

  private static buildLoopback(): BlockList {
    const list = new BlockList();
    list.addSubnet('127.0.0.0', 8, 'ipv4');
    list.addAddress('::1', 'ipv6');
    return list;
  }
}
