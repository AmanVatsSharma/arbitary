/** Saves text as a file in the browser (a CSV, say). Browser only. */
export function downloadText(filename: string, text: string, type = 'text/csv;charset=utf-8'): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Fetches a CSV the server builds (through the app's own proxy) and saves it. Throws with the server's message on failure. */
export async function downloadServerCsv(table: 'shadow' | 'trades', hours: number): Promise<void> {
  const res = await fetch(`/api/data/export?table=${table}&hours=${hours}`, { cache: 'no-store' });
  const text = await res.text();
  if (!res.ok) {
    let message = text.slice(0, 200);
    try {
      message = String((JSON.parse(text) as { message?: unknown }).message ?? message);
    } catch {
      /* not JSON: keep the raw text */
    }
    throw new Error(message || `The download failed (HTTP ${res.status}).`);
  }
  const day = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  downloadText(`arbitary-${table}-${day}.csv`, text);
}
