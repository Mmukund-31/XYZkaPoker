import { EngineError } from '@pokerroom/engine';
import { ZodError } from 'zod';

/** An error that is safe to show to the client. */
export class AppError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status = 400,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const notFound = (what = 'Resource') => new AppError('NOT_FOUND', `${what} not found`, 404);
export const forbidden = (msg = 'Not allowed') => new AppError('FORBIDDEN', msg, 403);
export const unauthorized = () => new AppError('UNAUTHORIZED', 'Sign in required', 401);

/** Map any thrown value to a client-safe error shape. Unknown errors are logged and hidden. */
export function toClientError(err: unknown): { code: string; message: string; status: number } {
  if (err instanceof AppError) return { code: err.code, message: err.message, status: err.status };
  if (err instanceof EngineError) {
    if (err.code === 'INVARIANT' || err.code === 'INTERNAL') {
      console.error('[engine]', err);
      return { code: 'INTERNAL', message: 'Internal game error', status: 500 };
    }
    return { code: err.code, message: err.message, status: 400 };
  }
  if (err instanceof ZodError) {
    return { code: 'VALIDATION', message: err.issues.map((i) => i.message).join('; '), status: 400 };
  }
  console.error('[unexpected]', err);
  return { code: 'INTERNAL', message: 'Something went wrong', status: 500 };
}
