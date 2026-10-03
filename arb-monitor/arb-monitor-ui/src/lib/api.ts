export interface ApiErrorBody {
  code?: unknown;
  message?: unknown;
  error?: unknown;
  violations?: unknown;
}

/** A failed API call with the backend's machine-readable code preserved. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly violations: string[] = [],
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function toApiError(status: number, body: unknown, rawText = ''): ApiError {
  const b = (body && typeof body === 'object' ? body : {}) as ApiErrorBody;
  const code =
    typeof b.code === 'string' ? b.code : status === 404 ? 'not_found' : status >= 500 ? 'server_error' : 'request_failed';
  const message =
    typeof b.message === 'string'
      ? b.message
      : typeof b.error === 'string'
        ? b.error
        : rawText.slice(0, 200) || `Request failed (HTTP ${status})`;
  const violations = Array.isArray(b.violations)
    ? b.violations.filter((v): v is string => typeof v === 'string')
    : [];
  return new ApiError(status, code, message, violations);
}

type Init = Omit<RequestInit, 'body'> & { json?: unknown; body?: BodyInit | null };

/** fetch + JSON + structured errors. Aborts are rethrown untouched. */
export async function apiFetch<T>(path: string, init: Init = {}): Promise<T> {
  const { json, headers, body, ...rest } = init;
  let res: Response;
  try {
    res = await fetch(path, {
      cache: 'no-store',
      ...rest,
      headers: {
        Accept: 'application/json',
        ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(headers as Record<string, string> | undefined),
      },
      body: json !== undefined ? JSON.stringify(json) : body,
    });
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e;
    throw new ApiError(0, 'network_error', 'Could not reach the server. Check your connection and try again.');
  }
  const text = await res.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }
  if (!res.ok) throw toApiError(res.status, parsed, text);
  return parsed as T;
}
