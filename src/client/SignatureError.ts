export type SignatureErrorReason = 'missing_header' | 'wrong_signature' | 'outside_tolerance';

export class SignatureError extends Error {
  readonly reason: SignatureErrorReason;

  constructor(reason: SignatureErrorReason, message: string) {
    super(message);
    this.name = 'SignatureError';
    this.reason = reason;
  }
}
