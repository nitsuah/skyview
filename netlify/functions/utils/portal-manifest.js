/**
 * Private, per-client deliverable storage for the client portal.
 *
 * Deliverables live in the Netlify Blobs store `portal-files`, never under a
 * statically published path. Layout (all keys are derived server-side from
 * the clientId inside a verified session token, never from request input):
 *
 *   clients/<clientId>/manifest.json      { projectName, deliveredAt, files: [...] }
 *   clients/<clientId>/files/<fileId>     the file bytes
 *
 * A file is only readable when it is listed in the caller's own manifest,
 * so a session for client A can neither list nor fetch client B's files, and
 * ids that are not plain key segments (path traversal) are rejected before a
 * key is ever built. Upload with scripts/portal-upload.js (docs/CLIENT_PORTAL.md).
 */

import { getStore } from '@netlify/blobs';

export const PORTAL_STORE_NAME = 'portal-files';

const CLIENT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const FILE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

// Only media/archive types are served with their own Content-Type. Anything
// else (notably text/html and image/svg+xml, which can run script) is sent as
// opaque bytes, and every response is an attachment with nosniff on top.
const CONTENT_TYPES = new Set([
    'image/jpeg', 'image/png', 'image/webp', 'image/gif',
    'video/mp4', 'video/quicktime', 'video/webm', 'video/x-msvideo',
    'application/pdf', 'application/zip',
]);

export const isSafeClientId = (id) => typeof id === 'string' && CLIENT_ID_RE.test(id) && !id.includes('..');
export const isSafeFileId = (id) => typeof id === 'string' && FILE_ID_RE.test(id) && !id.includes('..');

export const manifestKey = (clientId) => `clients/${clientId}/manifest.json`;
export const fileKey = (clientId, fileId) => `clients/${clientId}/files/${fileId}`;

export function resolveContentType(type) {
    return CONTENT_TYPES.has(type) ? type : 'application/octet-stream';
}

/** A download filename that is safe inside a Content-Disposition header. */
export function safeFilename(name) {
    const cleaned = String(name ?? '')
        .replace(/[^A-Za-z0-9._ -]+/g, '_')
        .replace(/\.{2,}/g, '.')
        .replace(/^[._ ]+|[ ]+$/g, '')
        .slice(0, 100);
    return /[A-Za-z0-9]/.test(cleaned) ? cleaned : 'download';
}

function openStore() {
    return getStore({ name: PORTAL_STORE_NAME, consistency: 'strong' });
}

const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');

function cleanFile(raw) {
    if (!raw || typeof raw !== 'object' || !isSafeFileId(raw.id)) return null;
    return {
        id: raw.id,
        title: text(raw.title, 200) || raw.id,
        type: ['photo', 'raw', 'video'].includes(raw.type) ? raw.type : 'photo',
        meta: text(raw.meta, 120),
        contentType: resolveContentType(raw.contentType),
        fileName: safeFilename(raw.fileName || raw.title || raw.id),
    };
}

/**
 * @param {string} clientId from a verified session token
 * @returns {Promise<{ projectName: string, deliveredAt: string, files: Array<{id:string,title:string,type:string,meta:string,contentType:string,fileName:string}> }>}
 * Unknown or unsafe clients get an empty manifest. Backend failures throw.
 */
export async function getManifestForClient(clientId, store = openStore()) {
    const empty = { projectName: '', deliveredAt: '', files: [] };
    if (!isSafeClientId(clientId)) return empty;
    const raw = await store.get(manifestKey(clientId), { type: 'json' });
    if (!raw || typeof raw !== 'object') return empty;
    const seen = new Set();
    const files = [];
    for (const entry of Array.isArray(raw.files) ? raw.files : []) {
        const file = cleanFile(entry);
        if (file && !seen.has(file.id)) {
            seen.add(file.id);
            files.push(file);
        }
    }
    return { projectName: text(raw.projectName, 200), deliveredAt: text(raw.deliveredAt, 32), files };
}

/**
 * @returns {Promise<{ file: object, body: ReadableStream }|null>} null when the
 * id is unsafe, not in this client's manifest, or has no stored bytes.
 */
export async function openFileForClient(clientId, fileId) {
    if (!isSafeClientId(clientId) || !isSafeFileId(fileId)) return null;
    const store = openStore();
    const manifest = await getManifestForClient(clientId, store);
    const file = manifest.files.find((f) => f.id === fileId);
    if (!file) return null;
    const body = await store.get(fileKey(clientId, fileId), { type: 'stream' });
    return body ? { file, body } : null;
}
