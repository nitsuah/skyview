import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { generateSessionToken } from '../../netlify/functions/utils/portal.js';

// Private client-portal delivery (GHSA-33vq-w39r-53w7): files live in a
// private blob store, are looked up per client, and the function streams the
// bytes itself. Nothing is ever redirected to a public path.
const SALT = 'test-salt-do-not-use-in-prod';

const blobs = new Map();
let storeFailure = false;
vi.mock('@netlify/blobs', () => ({
  getStore: () => ({
    async get(key, opts = {}) {
      if (storeFailure) throw new Error('blob backend exploded: secret-internal-detail');
      if (!blobs.has(key)) return null;
      const value = blobs.get(key);
      if (opts.type === 'json') return JSON.parse(Buffer.from(value).toString('utf8'));
      if (opts.type === 'stream') return new Blob([value]).stream();
      return Buffer.from(value).toString('utf8');
    },
  }),
}));

const { default: handler } = await import('../../netlify/functions/api-portal.mjs');

function seed(clientId, manifest, files) {
  blobs.set(`clients/${clientId}/manifest.json`, Buffer.from(JSON.stringify(manifest)));
  for (const [id, bytes] of Object.entries(files)) {
    blobs.set(`clients/${clientId}/files/${id}`, Buffer.from(bytes));
  }
}

const session = (clientId, ttl) => generateSessionToken(clientId, SALT, ttl).token;
const call = (route, { token, headers = {}, method = 'GET' } = {}) =>
  handler(new Request(`http://localhost/api/portal${route}`, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
  }));

beforeEach(() => {
  blobs.clear();
  storeFailure = false;
  process.env.PORTAL_SALT = SALT;
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  seed('client-a', {
    projectName: 'A project', deliveredAt: '2026-01-02',
    files: [{ id: 'a-photo', title: 'A "Photo"\r\nX-Injected: 1', type: 'photo', meta: 'Photo', contentType: 'image/jpeg', fileName: 'we"ird\r\nname.jpg' }],
  }, { 'a-photo': 'AAAA-bytes' });
  seed('client-b', {
    projectName: 'B project', deliveredAt: '2026-01-03',
    files: [{ id: 'b-secret', title: 'B Secret', type: 'photo', meta: 'Photo', contentType: 'text/html', fileName: 'b.html' }],
  }, { 'b-secret': 'BBBB-secret-bytes' });
});
afterEach(() => { delete process.env.PORTAL_SALT; vi.restoreAllMocks(); });

describe('manifest is scoped to the session client', () => {
  it('lists only the caller\'s files', async () => {
    const res = await call('/files', { token: session('client-a') });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.projectName).toBe('A project');
    expect(body.files.map((f) => f.id)).toEqual(['a-photo']);
    expect(JSON.stringify(body)).not.toMatch(/clients\/|b-secret|path/);
  });

  it('returns an empty manifest for a client with nothing delivered', async () => {
    const res = await call('/files', { token: session('client-new') });
    expect(res.status).toBe(200);
    expect((await res.json()).files).toEqual([]);
  });

  it('rejects a signed client id that is not a safe key segment', async () => {
    const res = await call('/files', { token: session('../client-b') });
    expect(res.status).toBe(200);
    expect((await res.json()).files).toEqual([]);
  });
});

describe('file bytes are streamed from the private store', () => {
  it('serves the bytes with private, no-store, attachment, nosniff headers', async () => {
    const res = await call('/file?file=a-photo', { token: session('client-a') });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('AAAA-bytes');
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    const disposition = res.headers.get('content-disposition');
    expect(disposition).toMatch(/^attachment; filename="[A-Za-z0-9._ -]+"/);
    expect(disposition).not.toMatch(/[\r\n]/);
    expect(res.headers.get('x-injected')).toBeNull();
  });

  it('never redirects to a public path', async () => {
    const res = await call('/file?file=a-photo', { token: session('client-a') });
    expect(res.status).toBe(200);
    expect(res.headers.get('location')).toBeNull();
    const src = fs.readFileSync(path.join(process.cwd(), 'netlify/functions/api-portal.mjs'), 'utf8');
    expect(src).not.toMatch(/redirect\(/);
    expect(src).not.toMatch(/\/assets\/gallery/);
  });

  it('downgrades an unlisted content type to octet-stream', async () => {
    const res = await call('/file?file=b-secret', { token: session('client-b') });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/octet-stream');
    expect(res.headers.get('content-disposition')).toMatch(/^attachment;/);
  });
});

describe('cross-client and key-abuse attempts get a generic 404', () => {
  it('denies client A another client\'s file id', async () => {
    const res = await call('/file?file=b-secret', { token: session('client-a') });
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain('BBBB');
  });

  it.each([
    '../client-b/files/b-secret',
    '..%2Fclient-b%2Ffiles%2Fb-secret',
    '%2e%2e/client-b/files/b-secret',
    'a-photo/../../client-b/files/b-secret',
    'manifest.json',
    'does-not-exist',
    '',
  ])('rejects file id %j', async (id) => {
    const res = await call(`/file?file=${id}`, { token: session('client-a') });
    expect([400, 404]).toContain(res.status);
    expect(await res.text()).not.toContain('BBBB');
  });

  it('does not reveal whether a file exists for someone else', async () => {
    const other = await call('/file?file=b-secret', { token: session('client-a') });
    const missing = await call('/file?file=nope', { token: session('client-a') });
    expect(other.status).toBe(missing.status);
    expect(await other.text()).toBe(await missing.text());
  });

  it('refuses a file that is in the manifest but missing from the store', async () => {
    blobs.delete('clients/client-a/files/a-photo');
    const res = await call('/file?file=a-photo', { token: session('client-a') });
    expect(res.status).toBe(404);
  });
});

describe('tokens', () => {
  it.each([
    ['missing', undefined],
    ['forged signature', 'sess.Y2xpZW50LWE.9999999999.' + 'ab'.repeat(32)],
    ['garbage', 'not-a-token'],
    ['expired', session('client-a', -10)],
  ])('denies a %s session', async (_l, token) => {
    for (const route of ['/files', '/file?file=a-photo']) {
      const res = await call(route, { token });
      expect(res.status).toBe(401);
      expect(await res.text()).not.toMatch(/signature|malformed|not_configured/i);
    }
  });

  it('denies a session signed for client A but re-labelled as client B', async () => {
    const [p, , exp, sig] = session('client-a').split('.');
    const forged = [p, Buffer.from('client-b').toString('base64url'), exp, sig].join('.');
    expect((await call('/file?file=b-secret', { token: forged })).status).toBe(401);
  });

  it.each(['token', 'session', 'access_token', 'sessionToken'])('does not accept a %s from the query string', async (param) => {
    const valid = session('client-a');
    for (const route of ['/files', '/file?file=a-photo']) {
      const sep = route.includes('?') ? '&' : '?';
      const res = await call(`${route}${sep}${param}=${valid}`);
      expect(res.status).toBe(401);
    }
  });

  it('no longer exposes a signed-download-link route', async () => {
    const res = await call('/download?file=a-photo', { token: session('client-a') });
    expect(res.status).toBe(404);
  });

  it('fails closed when PORTAL_SALT is not configured', async () => {
    const token = session('client-a');
    delete process.env.PORTAL_SALT;
    expect((await call('/file?file=a-photo', { token })).status).toBe(503);
    expect((await call('/files', { token })).status).toBe(503);
  });
});

describe('store failures do not leak internals', () => {
  it('returns a generic 503', async () => {
    storeFailure = true;
    for (const route of ['/files', '/file?file=a-photo']) {
      const res = await call(route, { token: session('client-a') });
      expect(res.status).toBe(503);
      expect(await res.text()).not.toMatch(/secret-internal-detail|blob backend/);
    }
  });
});
