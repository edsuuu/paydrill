import type { ErrorBody, ErrorCode } from '../contract.ts';

interface RefusalDetails {
  param?: string;
  current_status?: string;
}

export class Refusal extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly details: RefusalDetails;

  constructor(status: number, code: ErrorCode, message: string, details: RefusalDetails = {}) {
    super(message);
    this.name = 'Refusal';
    this.status = status;
    this.code = code;
    this.details = details;
  }

  static invalid(param: string, message: string): Refusal {
    return new Refusal(400, 'invalid_request', message, { param });
  }

  static notFound(message: string): Refusal {
    return new Refusal(404, 'not_found', message);
  }

  static notImplemented(): Refusal {
    return new Refusal(501, 'not_implemented', 'Esta parte do simulador ainda não foi construída.');
  }

  toBody(): ErrorBody {
    return { error: { code: this.code, message: this.message, ...this.details }, simulation: true };
  }
}
