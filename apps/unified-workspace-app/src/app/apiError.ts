export const SESSION_EXPIRED_MESSAGE = 'Your session has expired. Sign out and sign in again to continue.';
export const SERVICE_UNAVAILABLE_MESSAGE = 'The service is temporarily unavailable. Try again in a moment.';

export function errorMessage(status: number, body?: { error?: string } | null): string {
  if (status === 401) return SESSION_EXPIRED_MESSAGE;
  if (body?.error) return body.error;
  return status >= 500 ? SERVICE_UNAVAILABLE_MESSAGE : `HTTP ${status}`;
}

export async function responseError(res: Response): Promise<string> {
  return errorMessage(res.status, await res.json().catch(() => null));
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function responseFailure(res: Response): Promise<ApiError> {
  return new ApiError(res.status, await responseError(res));
}

export function isForbidden(err: Error): boolean {
  return err instanceof ApiError && err.status === 403;
}
