import type { KernelModule } from '../contract.ts';
import type { Kernel } from './Kernel.ts';

export class Subscriptions implements KernelModule {
  readonly commands: KernelModule['commands'] = {};
  readonly timers: KernelModule['timers'] = {};
  protected readonly kernel: Kernel;

  constructor(kernel: Kernel) {
    this.kernel = kernel;
  }
}
