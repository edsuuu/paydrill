/** O ataque não conseguiu medir. Nunca vira achado nem "nenhuma duplicidade". */
export class Inconclusive extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'Inconclusive';
  }
}
