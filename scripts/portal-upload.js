#!/usr/bin/env node
/**
 * Upload client deliverables to the private `portal-files` Netlify Blobs store.
 *
 *   NETLIFY_SITE_ID=... NETLIFY_AUTH_TOKEN=... \
 *     node scripts/portal-upload.js --client wedding-johnson \
 *       --project "Johnson Wedding" --delivered 2026-12-01 \
 *       --file ./out/ceremony.jpg --title "Ceremony" --type photo
 *
 *   ... node scripts/portal-upload.js --seed-demo     # demo client from assets/gallery
 *
 * Repeat --file (with its own --title/--type/--id) for several files in one
 * run. Files are added to the client's manifest; re-uploading an id replaces it.
 * Layout and rules: netlify/functions/utils/portal-manifest.js, docs/CLIENT_PORTAL.md.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { getStore } from '@netlify/blobs';
import {
    PORTAL_STORE_NAME, isSafeClientId, isSafeFileId, fileKey, manifestKey, safeFilename,
} from '../netlify/functions/utils/portal-manifest.js';

const MIME = {
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif',
    '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.avi': 'video/x-msvideo',
    '.pdf': 'application/pdf', '.zip': 'application/zip',
};

export const DEMO_CLIENT = 'demo';
export const DEMO_FILES = [
    { id: 'aerial-waterfront', title: 'Aerial Waterfront Overview', type: 'photo', meta: 'Photo · JPG', file: 'aerial-waterfront.jpg' },
    { id: 'dji-example-1', title: 'DJI Capture 1', type: 'photo', meta: 'Photo · JPG', file: 'dji-example-1.jpg' },
    { id: 'dji-example-2', title: 'DJI Capture 2', type: 'photo', meta: 'Photo · JPG', file: 'dji-example-2.jpg' },
    { id: 'dji-example-3', title: 'DJI Capture 3 (RAW-quality)', type: 'raw', meta: 'RAW-quality · JPG', file: 'dji-example-3.jpg' },
    { id: 'sunset-marina', title: 'Sunset Marina', type: 'video', meta: 'Video · MP4', file: 'sunset-marina.mp4' },
];

/** Builds a manifest entry for a local file; throws on anything the portal would refuse to serve. */
export function buildEntry({ file, id, title, type, meta }) {
    const rawExt = path.extname(file);
    const ext = rawExt.toLowerCase();
    const stem = path.basename(file, rawExt);
    const contentType = MIME[ext];
    if (!contentType) throw new Error(`Unsupported file type "${ext}" (allowed: ${Object.keys(MIME).join(', ')})`);
    const entryId = id || stem.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[^a-z0-9]+/, '');
    if (!isSafeFileId(entryId)) throw new Error(`Invalid file id "${entryId}" (use letters, digits, ., _, -)`);
    return {
        id: entryId,
        title: title || stem,
        type: type || (contentType.startsWith('video/') ? 'video' : 'photo'),
        meta: meta || '',
        contentType,
        fileName: safeFilename(path.basename(file)),
    };
}

export async function uploadFiles(store, { clientId, project, delivered, items }) {
    if (!isSafeClientId(clientId)) throw new Error(`Invalid client id "${clientId}"`);
    const existing = (await store.get(manifestKey(clientId), { type: 'json' })) || { files: [] };
    const manifest = {
        projectName: project || existing.projectName || 'Your Project',
        deliveredAt: delivered || existing.deliveredAt || new Date().toISOString().slice(0, 10),
        files: (existing.files || []).slice(),
    };
    for (const item of items) {
        const entry = buildEntry(item);
        await store.set(fileKey(clientId, entry.id), fs.readFileSync(item.file));
        manifest.files = manifest.files.filter((f) => f.id !== entry.id).concat(entry);
        console.log(`uploaded ${entry.id} (${entry.contentType})`);
    }
    await store.setJSON(manifestKey(clientId), manifest);
    return manifest;
}

function parseArgs(argv) {
    const opts = { items: [] };
    let current = null;
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        const next = () => argv[++i];
        if (arg === '--client') opts.clientId = next();
        else if (arg === '--project') opts.project = next();
        else if (arg === '--delivered') opts.delivered = next();
        else if (arg === '--seed-demo') opts.seedDemo = true;
        else if (arg === '--file') { current = { file: next() }; opts.items.push(current); }
        else if (['--id', '--title', '--type', '--meta'].includes(arg) && current) current[arg.slice(2)] = next();
        else throw new Error(`Unknown or misplaced argument: ${arg}`);
    }
    return opts;
}

async function main() {
    const opts = parseArgs(process.argv.slice(2));
    const { NETLIFY_SITE_ID: siteID, NETLIFY_AUTH_TOKEN: token } = process.env;
    if (!siteID || !token) throw new Error('Set NETLIFY_SITE_ID and NETLIFY_AUTH_TOKEN to upload to the portal store.');
    const store = getStore({ name: PORTAL_STORE_NAME, siteID, token, consistency: 'strong' });

    if (opts.seedDemo) {
        const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'gallery');
        await uploadFiles(store, {
            clientId: DEMO_CLIENT,
            project: 'Aerial Media Sample Delivery (demo)',
            delivered: '2025-12-10',
            items: DEMO_FILES.map(({ file, ...rest }) => ({ ...rest, file: path.join(dir, file) })),
        });
        console.log(`Demo client "${DEMO_CLIENT}" seeded. Link: PORTAL_SALT=... node scripts/portal-token.js --client ${DEMO_CLIENT}`);
        return;
    }
    if (!opts.clientId || opts.items.length === 0) throw new Error('Usage: --client <id> [--project <name>] [--delivered YYYY-MM-DD] --file <path> [--id --title --type --meta] ... | --seed-demo');
    await uploadFiles(store, { clientId: opts.clientId, project: opts.project, delivered: opts.delivered, items: opts.items });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    main().catch((err) => { console.error(err.message); process.exit(1); });
}
