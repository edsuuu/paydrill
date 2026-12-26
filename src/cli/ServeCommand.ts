import { once } from 'node:events';
import { parseArgs } from 'node:util';
import { LocalTarget } from '../delivery/LocalTarget.ts';
import { Simulator } from '../simulator.ts';

export class ServeCommand {
  async run(args: string[]): Promise<number> {
    const { values } = parseArgs({
      args,
      options: {
        port: { type: 'string' },
        seed: { type: 'string' },
        journal: { type: 'string' },
        webhook: { type: 'string' },
        profile: { type: 'string' },
        clock: { type: 'string' },
        start: { type: 'string' },
        host: { type: 'string' },
        'allow-host': { type: 'string', multiple: true },
      },
    });
    const { 'allow-host': allowHosts, ...options } = values;
    const simulator = await Simulator.start({ ...options, ...(allowHosts && { allowHosts }) });

    const { host } = simulator.options;
    if (host !== 'localhost' && !LocalTarget.isLoopback(host)) {
      console.error(`[AVISO] Escutando em ${host}: outras máquinas alcançam o simulador. /_sim passa a exigir a chave.`);
    }
    const stopped = Promise.race([once(process, 'SIGINT'), once(process, 'SIGTERM')]);
    console.log(JSON.stringify(simulator.startLine()));
    await stopped;
    await simulator.close();
    return 0;
  }
}
