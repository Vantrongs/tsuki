export interface NormalizedError {
  message: string;
  source?: string;
  detail?: string;
}

export function normalizeError(input: unknown): NormalizedError {
  if (typeof PromiseRejectionEvent !== "undefined" && input instanceof PromiseRejectionEvent) {
    return normalizeError(input.reason);
  }
  if (input instanceof ErrorEvent) {
    const error =
      input.error instanceof Error ? normalizeError(input.error) : { message: input.message };
    if (input.filename) {
      error.source = [input.filename, input.lineno, input.colno].filter(Boolean).join(":");
    }
    return error;
  }
  if (input instanceof Error) {
    return { message: input.message || input.name, detail: input.stack };
  }
  return { message: String(input) };
}
