import type { KernelModule } from '../contract.ts';
import type { Kernel } from '../core/Kernel.ts';

export class AttackRunner implements KernelModule {
  readonly commands: KernelModule['commands'] = {};
  protected readonly kernel: Kernel;

  constructor(kernel: Kernel) {
    this.kernel = kernel;
  }
}
