import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { Journal } from '../core/Journal.ts';
import { Session } from '../Session.ts';
import { UsageError } from '../UsageError.ts';

export class ReplayCommand {
  /** Não toca no arquivo: a linha cortada é só avisada. */
  async run(args: string[]): Promise<number> {
    const { positionals } = parseArgs({ args, allowPositionals: true });
    const [path] = positionals;
    if (!path || positionals.length > 1) {
      throw new UsageError('Uso: paydrill replay <diário>');
    }

    const journal = Journal.parse(readFileSync(path, 'utf8'));
    if (journal.warning) {
      console.error(`[AVISO] ${journal.warning}`);
    }
    const { header } = journal;
    if (!header) {
      throw new Error('O diário está vazio.');
    }

    const session = new Session(header, { wall: () => header.start });
    const report = session.kernel.restore(journal.entries);
    console.log(JSON.stringify({ ok: report.diverged === null, seed: header.seed, ...report }));
    if (report.diverged) {
      console.error(`O ponto de conferência ${report.diverged.checkpoint}, na linha ${report.diverged.line}, não bate com o diário.`);
      return 1;
    }
    return 0;
  }
}
