import { AttackConfig } from '../attack/AttackConfig.ts';
import { Refusal } from '../core/Refusal.ts';
import type { Simulator } from '../simulator.ts';
import type { Route, RouteReply, RouteRequest } from './Route.ts';

export class AttackRoutes {
  private readonly simulator: Simulator;

  constructor(simulator: Simulator) {
    this.simulator = simulator;
  }

  routes(): Route[] {
    return [
      { method: 'POST', path: '/_sim/attack', access: 'control', handle: (request) => this.start(request) },
      { method: 'GET', path: '/_sim/attack/:id', access: 'control', handle: ({ params }) => ({ result: this.simulator.attack.report(params.id ?? '') }) },
    ];
  }

  /** O CLI manda `env` com o ambiente dele. Sem o campo, que é o caso da tela, vale o ambiente do simulador. */
  private async start({ body }: RouteRequest): Promise<RouteReply> {
    const { config, env = process.env } = body.all();
    if (env === null || typeof env !== 'object' || Object.values(env).some((value) => typeof value !== 'string')) {
      throw Refusal.invalid('env', '"env" precisa ser um objeto de textos.');
    }
    const attack = new AttackConfig(config, env as Record<string, string>);
    await this.simulator.target.check(attack.target);
    return { status: 202, result: this.simulator.attack.start(attack, this.simulator.target) };
  }
}
