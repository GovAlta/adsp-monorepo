interface ErrorWithResponse {
  response?: { status?: number; data?: { error?: string } };
  responseData?: { error?: string };
}

// The admin client's token request throws a NetworkError with the parsed body as responseData.
export function isInvalidScopeError(err: unknown): boolean {
  const { responseData, response } = (err ?? {}) as ErrorWithResponse;
  return (responseData?.error ?? response?.data?.error) === 'invalid_scope';
}

export function isConflictError(err: unknown): boolean {
  return (err as ErrorWithResponse)?.response?.status === 409;
}
