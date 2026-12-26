import { AttackRunner } from './attack/AttackRunner.ts';
import type { JournalHeader } from './contract.ts';
import { Kernel } from './core/Kernel.ts';
import type { KernelPorts } from './core/Kernel.ts';
import { DeliveryPlanner } from './delivery/DeliveryPlanner.ts';

/** O simulador e o `replay` montam o núcleo por aqui, para terem sempre os mesmos módulos. */
export class Session {
  readonly kernel: Kernel;
  readonly deliveries: DeliveryPlanner;
  readonly attack: AttackRunner;

  constructor(header: JournalHeader, ports: KernelPorts) {
    this.kernel = new Kernel(header, ports);
    this.deliveries = new DeliveryPlanner(this.kernel);
    this.attack = new AttackRunner(this.kernel);
    this.kernel.register(this.deliveries);
    this.kernel.register(this.attack);
  }
}
