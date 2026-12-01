export class AppError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 400,
    public retryable = false,
    public retryAfter = 60,
  ) {
    super(message);
    this.name = 'AppError';
  }
}
export function safeError(error: unknown): { code: string; message: string; retryable: boolean } {
  if (error instanceof AppError)
    return { code: error.code, message: error.message, retryable: error.retryable };
  return {
    code: 'internal_error',
    message: 'Operation failed. Check the step and retry.',
    retryable: true,
  };
}
export function invariant(value: unknown, message: string): asserts value {
  if (!value) throw new AppError('invalid_source', message, 422);
}
