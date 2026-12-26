import type { ErrorCode } from '../contract.ts';

/** Com `status` 0 o pedido não teve resposta: o simulador está fora do ar ou demorou demais. */
export type ApiErrorCode = ErrorCode | 'connection_failed' | 'unexpected_response';

export interface ApiErrorDetails {
  param?: string;
  currentStatus?: string;
  cause?: unknown;
}

export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;
  readonly param: string | undefined;
  readonly currentStatus: string | undefined;

  constructor(code: ApiErrorCode, status: number, message: string, details: ApiErrorDetails = {}) {
    super(message, { cause: details.cause });
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.param = details.param;
    this.currentStatus = details.currentStatus;
  }
}
