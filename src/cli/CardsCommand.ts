import { parseArgs } from 'node:util';
import { TestCards } from '../core/TestCards.ts';

export class CardsCommand {
  async run(args: string[]): Promise<number> {
    parseArgs({ args });
    console.log('Cartões de teste. Nenhum emissor usa a faixa 000000 e nenhum outro número é aceito.\n');
    for (const { token, number, description } of TestCards.all) {
      console.log(`${number}  ${token.padEnd(24)}${description}`);
    }
    return 0;
  }
}
