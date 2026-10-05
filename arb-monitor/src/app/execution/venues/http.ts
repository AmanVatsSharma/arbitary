export interface FetchResponseLike {
  ok: boolean;
  status: number;
  text(): Promise<string>;
}

export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; signal?: AbortSignal; body?: string },
) => Promise<FetchResponseLike>;

const TIMEOUT_MS = 10_000;

/**
 * One HTTP call to an exchange, always with a timeout (a hung exchange becomes an unconfirmed error, not a
 * hung request). A non-2xx answer throws "<label> <method> <path> -> HTTP <status>: <body>", which the shared
 * classifier reads (4xx is a definitive refusal). A 2xx with an unreadable body is NOT a refusal: the order
 * may exist.
 */
export async function venueRequest(
  fetchFn: FetchLike,
  label: string,
  method: string,
  path: string,
  url: string,
  headers: Record<string, string> = {},
  body?: string,
  timeoutMs = TIMEOUT_MS,
): Promise<unknown> {
  const res = await fetchFn(url, { method, headers, signal: AbortSignal.timeout(timeoutMs), ...(body !== undefined ? { body } : {}) });
  const text = await res.text().catch(() => '');
  if (!res.ok) throw new Error(`${label} ${method} ${path} -> HTTP ${res.status}: ${text.slice(0, 300)}`);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${label} ${method} ${path} -> unreadable response`);
  }
}
