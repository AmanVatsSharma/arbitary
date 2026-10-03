import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

// Pictographs, arrows, miscellaneous symbols and dingbats, plus the emoji variation selector.
// The UI is icons only: use a lucide icon (components/ui/icons.ts) or a word instead.
const BANNED = /[\u{1F000}-\u{1FAFF}\u{2190}-\u{21FF}\u{2300}-\u{23FF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}]/u;

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(tsx?|css)$/.test(name) && !name.endsWith('.spec.ts')) out.push(p);
  }
  return out;
}

describe('UI source has no emoji, arrows or pictograph symbols (icons only)', () => {
  const root = join(__dirname, '..');
  it('contains none', () => {
    const offenders = walk(root).flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .flatMap((line, i) => (BANNED.test(line) ? [`${file.replace(root, 'src')}:${i + 1}: ${line.trim().slice(0, 80)}`] : [])),
    );
    expect(offenders).toEqual([]);
  });
});
