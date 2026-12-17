import {
  verifyPortalToken,
  generateSessionToken,
  verifySessionToken,
  logPortalAccess,
} from './utils/portal.js';
import { getManifestForClient, openFileForClient, safeFilename } from './utils/portal-manifest.js';
import { createHash } from 'crypto';
import { throttle, requestIp } from './utils/rate-limit.js';
import { json, error, cors } from './utils/response.js';

export const config = { path: '/api/portal/*' };

export default async (req) => {
  if (req.method === 'OPTIONS') return cors();

  const url = new URL(req.url);
  const route = url.pathname.replace('/api/portal', '');

  if (req.method === 'POST' && route === '/verify') return verify(req);
  if (req.method === 'GET' && route === '/files') return listFiles(req);
  if (req.method === 'GET' && route === '/file') return serveFile(req, url);

  return error('Not found', 404);
};

function bearerToken(req) {
  const auth = req.headers.get('authorization') || '';
  return auth.startsWith('Bearer ') ? auth.slice(7) : null;
}

function requireSession(req, salt) {
  const token = bearerToken(req);
  if (!token) return { valid: false, reason: 'missing_session' };
  return verifySessionToken(token, salt);
}

async function verify(req) {
  // Fail closed: if the production secret isn't configured, deny every
  // request rather than falling back to a weaker (or no-op) check.
  const salt = process.env.PORTAL_SALT;
  if (!salt) {
    return error('Client portal is not available', 503);
  }

  // Throttle access-code guessing per client address (fail closed if the
  // limiter store is unavailable).
  let sql;
  try {
    // Loaded here so the other portal routes don't need the database.
    ({ sql } = await import('./utils/db.js'));
    const limited = await throttle(sql, [['portal:ip', requestIp(req), { max: 10, windowSec: 600 }]]);
    if (limited) return limited;
  } catch (err) {
    console.error('portal rate limiter unavailable:', err.message);
    return error('Client portal is not available', 503);
  }

  const body = await req.json().catch(() => null);
  const code = body?.code;
  if (!code || typeof code !== 'string') {
    return error('Access code is required', 400);
  }

  const result = verifyPortalToken(code, salt);
  logPortalAccess('login_attempt', {
    valid: result.valid,
    reason: result.reason,
    clientId: result.clientId,
    ip: requestIp(req),
  });

  if (!result.valid) {
    // Deliberately generic — don't leak whether the code was malformed,
    // expired, or tampered with.
    return error('Invalid or expired access code', 401);
  }

  // Access codes are single-use: record the code on first successful
  // verification (the unique key makes this atomic) and refuse any replay.
  // The row is kept until the code's own expiry, then pruned.
  try {
    const codeHash = createHash('sha256').update(result.canonical).digest('hex');
    const [consumed] = await sql`
      INSERT INTO portal_code_uses (code_hash, client_id, expires_at)
      VALUES (${codeHash}, ${result.clientId}, to_timestamp(${result.expiresAt}))
      ON CONFLICT (code_hash) DO NOTHING
      RETURNING code_hash
    `;
    if (!consumed) {
      logPortalAccess('login_attempt', { valid: false, reason: 'already_used', clientId: result.clientId, ip: requestIp(req) });
      return error('Invalid or expired access code', 401);
    }
    if (Math.random() < 0.01) {
      await sql`DELETE FROM portal_code_uses WHERE expires_at < now()`.catch(() => {});
    }
  } catch (err) {
    console.error('portal code store unavailable:', err.message);
    return error('Client portal is not available', 503);
  }

  // Exchange the (long-lived, 30-day) access code for a short-lived (1
  // hour) session token right away. The client then uses this session —
  // never the original code — for every gallery-to-server call, and the
  // login page delivers it to the gallery via a URL fragment rather than a
  // query param (see pages/client-portal.html), so it never rides in a
  // logged URL. CWE-598 fix, PR #121 review.
  const session = generateSessionToken(result.clientId, salt);

  return json({
    valid: true,
    clientId: result.clientId,
    expiresAt: result.expiresAt,
    sessionToken: session.token,
    sessionExpiresAt: session.expiresAt,
  });
}

async function listFiles(req) {
  const salt = process.env.PORTAL_SALT;
  if (!salt) return error('Client portal is not available', 503);

  const session = requireSession(req, salt);
  logPortalAccess('list_files', {
    valid: session.valid,
    reason: session.reason,
    clientId: session.clientId,
    ip: requestIp(req),
  });

  if (!session.valid) return error('Invalid or expired session', 401);

  let manifest;
  try {
    manifest = await getManifestForClient(session.clientId);
  } catch (err) {
    console.error('portal store unavailable:', err.message);
    return error('Client portal is not available', 503);
  }
  return json({
    clientId: session.clientId,
    projectName: manifest.projectName,
    deliveredAt: manifest.deliveredAt,
    // Never include storage keys here. Bytes are only reachable through
    // GET /file, which re-checks the session and the client's own manifest.
    files: manifest.files.map(({ id, title, type, meta, fileName }) => ({ id, title, type, meta, fileName })),
  });
}

// Streams a deliverable from the private blob store. The caller must present
// a valid session in the Authorization header (query-string credentials are
// ignored), and only files in that session's own manifest can be read. There
// is deliberately no redirect to any public URL.
async function serveFile(req, url) {
  const salt = process.env.PORTAL_SALT;
  if (!salt) return error('Client portal is not available', 503);

  const session = requireSession(req, salt);
  if (!session.valid) {
    logPortalAccess('file_serve', { valid: false, reason: session.reason, ip: requestIp(req) });
    return error('Invalid or expired session', 401);
  }

  const fileId = url.searchParams.get('file') || '';
  let found;
  try {
    found = await openFileForClient(session.clientId, fileId);
  } catch (err) {
    console.error('portal store unavailable:', err.message);
    return error('Client portal is not available', 503);
  }
  logPortalAccess('file_serve', {
    valid: true,
    clientId: session.clientId,
    fileId: fileId.slice(0, 80),
    found: !!found,
    ip: requestIp(req),
  });
  if (!found) return error('File not found', 404);

  const { file, body } = found;
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': file.contentType,
      'Content-Disposition': `attachment; filename="${safeFilename(file.fileName)}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
