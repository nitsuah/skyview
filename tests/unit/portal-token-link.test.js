import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { describe, it, expect } from 'vitest';

const script = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'portal-token.js');

describe('portal-token.js generated link', () => {
  it('puts the access code in the fragment, never the query string', () => {
    const out = execFileSync(process.execPath, [script, '--client', 'client-1', '--days', '30'], {
      env: { ...process.env, PORTAL_SALT: 'test-salt-for-link-shape' },
      encoding: 'utf8',
    });
    const link = out.split('\n').map((l) => l.trim()).find((l) => l.startsWith('https://'));
    expect(link).toBeTruthy();
    const url = new URL(link);
    expect(url.searchParams.has('code')).toBe(false);
    expect(new URLSearchParams(url.hash.slice(1)).get('code')).toMatch(/^[a-zA-Z0-9_-]+\.[0-9]+\.[a-f0-9]{64}$/);
  });
});
