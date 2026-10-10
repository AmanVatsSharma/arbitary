/**
 * GET a public JSON endpoint with a timeout. Every failure is an Error whose message starts with the exchange's
 * display name ("Binance: HTTP 429", "OKX: timed out after 15000 ms"), so a log line or an API error says which
 * exchange misbehaved. Shared by the instruments and market-data modules (both are public data, no keys).
 */
export async function getPublicJson(fetchFn: typeof fetch, label: string, url: string, ms: number): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    const res = await fetchFn(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`${label}: HTTP ${res.status}`);
    return await res.json();
  } catch (err) {
    if (controller.signal.aborted) throw new Error(`${label}: timed out after ${ms} ms`);
    const message = String((err as Error)?.message ?? err);
    throw new Error(message.startsWith(`${label}:`) ? message : `${label}: ${message}`);
  } finally {
    clearTimeout(timer);
  }
}
