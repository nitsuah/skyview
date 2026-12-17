import { describe, it, expect } from 'vitest';
import { buildEntry, uploadFiles, DEMO_FILES } from '../../scripts/portal-upload.js';
import { getManifestForClient } from '../../netlify/functions/utils/portal-manifest.js';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

function memoryStore() {
  const m = new Map();
  return {
    m,
    async get(k, { type } = {}) { if (!m.has(k)) return null; return type === 'json' ? JSON.parse(m.get(k)) : m.get(k); },
    async set(k, v) { m.set(k, v); },
    async setJSON(k, v) { m.set(k, JSON.stringify(v)); },
  };
}

describe('portal-upload', () => {
  it('builds entries only for servable types and safe ids', () => {
    expect(buildEntry({ file: 'x/My Shot.JPG' })).toMatchObject({ id: 'my-shot', contentType: 'image/jpeg', type: 'photo' });
    expect(buildEntry({ file: 'clip.mp4' }).type).toBe('video');
    expect(() => buildEntry({ file: 'page.html' })).toThrow(/Unsupported/);
    expect(() => buildEntry({ file: 'a.jpg', id: '../x' })).toThrow(/Invalid file id/);
  });

  it('writes files under the client prefix and a manifest the portal can read', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-up-'));
    const f = path.join(dir, 'one.jpg');
    fs.writeFileSync(f, 'bytes');
    const store = memoryStore();
    await uploadFiles(store, { clientId: 'client-x', project: 'P', delivered: '2026-01-01', items: [{ file: f, title: 'One' }] });
    expect([...store.m.keys()].sort()).toEqual(['clients/client-x/files/one', 'clients/client-x/manifest.json']);
    const manifest = await getManifestForClient('client-x', store);
    expect(manifest.files.map((x) => x.id)).toEqual(['one']);
    await expect(uploadFiles(store, { clientId: '../evil', items: [] })).rejects.toThrow(/Invalid client id/);
  });

  it('demo seed list points at private-assets files that exist', () => {
    for (const d of DEMO_FILES) {
      expect(fs.existsSync(path.join(process.cwd(), 'private-assets', d.file))).toBe(true);
    }
  });
});
