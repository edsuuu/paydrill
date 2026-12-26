import { AttackCommand } from './cli/AttackCommand.ts';
import { CardsCommand } from './cli/CardsCommand.ts';
import { ReplayCommand } from './cli/ReplayCommand.ts';
import { ServeCommand } from './cli/ServeCommand.ts';
import { VERSION } from './contract.ts';
import { UsageError } from './UsageError.ts';

const USAGE = `paydrill ${VERSION}: simulador local de pagamentos. Nenhum dinheiro de verdade.

  paydrill [serve] [opções]     sobe o simulador
  paydrill replay <diário>      repete um diário e confere o hash
  paydrill attack [opções]      ataca o seu app com avisos e pedidos ao mesmo tempo
  paydrill cards                lista os cartões de teste

Opções do serve:
  --port N ou N-M        porta, ou a primeira livre da faixa (padrão 4490)
  --seed N               semente; sem ela, uma é sorteada
  --journal arquivo      grava o diário; se já existe, continua dele
  --webhook url          registra um endpoint na subida
  --profile nome         perfil de entrega (padrão ordenado)
  --clock auto|manual    modo do relógio
  --start iso            horário virtual inicial
  --host endereço        onde escuta (padrão 127.0.0.1)
  --allow-host nome      host de fora aceito como endpoint ou alvo; pode repetir

Opções do attack:
  --config arquivo       o que atacar (paydrill.attack.json)
  --sim url              onde está o simulador (padrão http://127.0.0.1:4490)
  --rounds N             rodadas de cada ataque
  --parallel N           pedidos ao mesmo tempo, até 64
  --settle ms            quanto o valor precisa ficar parado
  --wait ms              quanto esperar o app processar um aviso
  --only nome            só este ataque; pode repetir
  --json                 relatório em JSON

  Códigos: 0 nenhuma duplicidade, 1 achado, 2 inconclusivo, 64 configuração ou alvo recusado`;

const EXIT_USAGE = 64;

class Cli {
  private readonly commands = {
    serve: new ServeCommand(),
    replay: new ReplayCommand(),
    attack: new AttackCommand(),
    cards: new CardsCommand(),
  };

  async run(args: string[]): Promise<number> {
    const [first = 'serve'] = args;
    if (['help', '--help', '-h'].includes(first)) {
      console.log(USAGE);
      return 0;
    }
    if (first === '--version') {
      console.log(VERSION);
      return 0;
    }
    const name = first.startsWith('--') ? 'serve' : first;
    const rest = first.startsWith('--') ? args : args.slice(1);
    try {
      if (!Object.hasOwn(this.commands, name)) {
        throw new UsageError(`Comando "${name}" não existe.\n\n${USAGE}`);
      }
      return await this.commands[name as keyof typeof this.commands].run(rest);
    } catch (error) {
      if (error instanceof Error && 'code' in error && String(error.code).startsWith('ERR_PARSE_ARGS')) {
        console.error(`Opção inválida (${error.message}). Veja paydrill --help.`);
        return EXIT_USAGE;
      }
      console.error(error instanceof Error ? error.message : error);
      return error instanceof UsageError ? EXIT_USAGE : 1;
    }
  }
}

process.exitCode = await new Cli().run(process.argv.slice(2));
