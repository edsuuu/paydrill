import qrcode from 'qrcode-generator';

export const PIX_KEY = 'simulacao@paydrill.invalid';

export class BrCode {
  static copyPaste(amount: number, chargeId: string): string {
    const payload = [
      BrCode.field('00', '01'),
      BrCode.field('26', BrCode.field('00', 'br.gov.bcb.pix') + BrCode.field('01', PIX_KEY)),
      BrCode.field('52', '0000'),
      BrCode.field('53', '986'),
      BrCode.field('54', BrCode.decimal(amount)),
      BrCode.field('58', 'BR'),
      BrCode.field('59', 'SIMULACAO SEM VALOR'),
      BrCode.field('60', 'SIMULACAO'),
      BrCode.field('62', BrCode.field('05', chargeId.replace('_', ''))),
      '6304',
    ].join('');
    return payload + BrCode.crc16(payload);
  }

  /** CRC16-CCITT-FALSE: polinômio 0x1021, início 0xFFFF. */
  static crc16(text: string): string {
    let crc = 0xffff;
    for (const byte of Buffer.from(text)) {
      crc ^= byte << 8;
      for (let bit = 0; bit < 8; bit += 1) {
        crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
      }
    }
    return crc.toString(16).toUpperCase().padStart(4, '0');
  }

  static qrSvg(copyPaste: string): string {
    const code = qrcode(0, 'M');
    code.addData(copyPaste);
    code.make();

    const margin = 4;
    const modules = code.getModuleCount();
    const width = modules + margin * 2;
    const height = width + 6;
    let path = '';
    for (let row = 0; row < modules; row += 1) {
      for (let column = 0; column < modules; column += 1) {
        if (code.isDark(row, column)) {
          path += `M${column + margin} ${row + margin}h1v1h-1z`;
        }
      }
    }
    return [
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="QR de Pix simulado, sem valor">`,
      `<path fill="#fff" d="M0 0h${width}v${height}H0z"/>`,
      `<path fill="#000" shape-rendering="crispEdges" d="${path}"/>`,
      `<text x="${width / 2}" y="${width + 2}" font-family="monospace" font-size="5" font-weight="700" text-anchor="middle">SIMULAÇÃO</text>`,
      '</svg>',
    ].join('');
  }

  private static field(id: string, value: string): string {
    return id + String(value.length).padStart(2, '0') + value;
  }

  private static decimal(amount: number): string {
    return `${Math.floor(amount / 100)}.${String(amount % 100).padStart(2, '0')}`;
  }
}
