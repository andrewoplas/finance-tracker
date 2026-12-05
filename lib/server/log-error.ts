/** Server-side error logging that never records financial details.
 *
 * Logs one JSON line per failure (Vercel keeps stderr) with the scope, error
 * name/code and a redacted, truncated message. Request bodies, SMS text,
 * amounts, descriptions, tokens and Postgres `details`/`hint` are never logged.
 */
type ErrorLike = { name?: unknown; code?: unknown; status?: unknown; message?: unknown };

const MAX_MESSAGE = 160;

export function redactErrorMessage(message: string) {
  return message
    .replace(/\b(ft_[a-z]+_|sk-|Bearer\s+)\S+/gi, '$1[redacted]')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]')
    .replace(/=\([^)]*\)/g, '=(…)')
    .replace(/"[^"]*"/g, '"…"')
    // Skip apostrophes inside words (Drew's) so they don't pair with a later quote.
    .replace(/(^|[^\w])'[^']*'/g, "$1'…'")
    .replace(/\d[\d,.:-]*/g, '#')
    .slice(0, MAX_MESSAGE);
}

export function describeError(error: unknown) {
  const value: ErrorLike = error && typeof error === 'object' ? error as ErrorLike : {};
  const text = (field: unknown) => (typeof field === 'string' && field ? field.slice(0, 40) : undefined);
  return {
    name: text(value.name) ?? (error === undefined || error === null ? 'none' : typeof error),
    code: text(value.code) ?? (typeof value.status === 'number' ? String(value.status) : undefined),
    message: typeof value.message === 'string' ? redactErrorMessage(value.message) : undefined,
  };
}

export function logServerError(scope: string, error: unknown) {
  try {
    console.error(JSON.stringify({ level: 'error', scope, ...describeError(error) }));
  } catch {
    // Logging must never change the response.
  }
}

/** Logs a 503 caused by missing or invalid server configuration. */
export function logConfigError(scope: string) {
  logServerError(`${scope}.config`, { name: 'ConfigError', message: 'missing or invalid server configuration' });
}
