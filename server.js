/**
 * HYPERCINEMA — Node.js server (Node 18+)
 * UG MOV API primary source. MarzPay for mobile money subscriptions.
 * Keys stay server-side in .env
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { URL } = require('url');

(function loadEnv() {
  try {
    const envPath = path.join(__dirname, '.env');
    if (!fs.existsSync(envPath)) return;
    fs.readFileSync(envPath, 'utf8').split('\n').forEach((line) => {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
      if (!m) return;
      let v = m[2].trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      if (!process.env[m[1]]) process.env[m[1]] = v;
    });
  } catch (_) {}
})();

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const DATABASE_URL = String(process.env.DATABASE_URL || '').trim();
let pgPool = null;
const pgCache = new Map();
const pgWrites = new Map();
const PG_COLLECTION_FILES = {
  'users.json': 'users',
  'payments.json': 'payments',
  'admin-movies.json': 'movies',
  'admin-activity.json': 'activity',
  'admin-settings.json': 'settings',
  'admins.json': 'admins'
};
async function initPostgres() {
  if (!DATABASE_URL) {
    if (process.env.NODE_ENV === 'production' && process.env.ALLOW_EPHEMERAL_STORAGE !== 'true') throw new Error('DATABASE_URL is required in production for persistent accounts and payments. Attach a managed PostgreSQL database, or explicitly set ALLOW_EPHEMERAL_STORAGE=true for a temporary demo only.');
    console.warn('[database] DATABASE_URL not set; using local JSON storage for development only.');
    return;
  }
  const { Pool } = require('pg');
  pgPool = new Pool({ connectionString: DATABASE_URL, ssl: process.env.PGSSL === 'disable' ? false : { rejectUnauthorized: false }, max: 10, idleTimeoutMillis: 30000, connectionTimeoutMillis: 10000 });
  await pgPool.query(`CREATE TABLE IF NOT EXISTS hc_json_store (
    collection TEXT PRIMARY KEY,
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  for (const [filename, collection] of Object.entries(PG_COLLECTION_FILES)) {
    const result = await pgPool.query('SELECT payload FROM hc_json_store WHERE collection = $1', [collection]);
    if (result.rows.length) pgCache.set(filename, result.rows[0].payload || {});
    else {
      const local = readJson(path.join(DATA_DIR, filename));
      await pgPool.query('INSERT INTO hc_json_store(collection,payload) VALUES($1,$2::jsonb) ON CONFLICT(collection) DO NOTHING', [collection, JSON.stringify(local)]);
      pgCache.set(filename, local);
    }
  }
  console.log('[database] PostgreSQL connected; user, payment, movie, settings and activity collections ready.');
}
function persistPgCollection(filename, value) {
  const collection = PG_COLLECTION_FILES[path.basename(filename)];
  if (!pgPool || !collection) return;
  const previous = pgWrites.get(collection) || Promise.resolve();
  const next = previous.catch(()=>{}).then(()=>pgPool.query(
    'INSERT INTO hc_json_store(collection,payload,updated_at) VALUES($1,$2::jsonb,NOW()) ON CONFLICT(collection) DO UPDATE SET payload=EXCLUDED.payload,updated_at=NOW()',
    [collection, JSON.stringify(value)]
  ));
  pgWrites.set(collection, next);
  next.catch(err=>console.error('[database] Failed to persist '+collection+':',err.message));
}

const USERS_FILE = path.join(DATA_DIR, 'users.json');
const PAYMENTS_FILE = path.join(DATA_DIR, 'payments.json');
const ADMIN_MOVIES_FILE = path.join(DATA_DIR, 'admin-movies.json');
const ADMIN_LOG_FILE = path.join(DATA_DIR, 'admin-activity.json');
const ADMIN_SETTINGS_FILE = path.join(DATA_DIR, 'admin-settings.json');
const ADMINS_FILE = path.join(DATA_DIR, 'admins.json');
const ADMIN_SESSIONS = new Map();
const AUTH_SESSIONS = new Map();
const AUTH_SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const ADMIN_SESSION_MS = 8 * 60 * 60 * 1000;

function base32Decode(input) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '', out = [];
  for (const ch of String(input || '').toUpperCase().replace(/=|\s/g, '')) {
    const n = alphabet.indexOf(ch);
    if (n < 0) return Buffer.alloc(0);
    bits += n.toString(2).padStart(5, '0');
    while (bits.length >= 8) { out.push(parseInt(bits.slice(0, 8), 2)); bits = bits.slice(8); }
  }
  return Buffer.from(out);
}
function verifyAdminOtp(secret, token) {
  if (!secret || !/^\d{6}$/.test(String(token || ''))) return false;
  const key = base32Decode(secret);
  if (!key.length) return false;
  const counter = Math.floor(Date.now() / 30000);
  for (let drift = -1; drift <= 1; drift++) {
    const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(counter + drift));
    const h = crypto.createHmac('sha1', key).update(msg).digest();
    const off = h[h.length - 1] & 15;
    const code = (h.readUInt32BE(off) & 0x7fffffff) % 1000000;
    if (safeEqualText(String(code).padStart(6, '0'), token)) return true;
  }
  return false;
}
function adminSession(req) {
  const token = parseCookies(req).hc_admin;
  const session = token && ADMIN_SESSIONS.get(token);
  if (!session || session.expires < Date.now()) { if (token) ADMIN_SESSIONS.delete(token); return null; }
  return session;
}
function adminLog(actor, action, target, details = '') {
  const logs = readJson(ADMIN_LOG_FILE);
  const id = crypto.randomUUID();
  logs[id] = { id, actor, action, target, details: String(details).slice(0, 500), at: Date.now() };
  const entries = Object.values(logs).sort((a,b)=>b.at-a.at).slice(0,500);
  writeJson(ADMIN_LOG_FILE, Object.fromEntries(entries.map(x=>[x.id,x])));
}
function adminRequired(req, res) {
  const session = adminSession(req);
  if (!session) { send(res, 401, { error: 'Admin login required' }); return null; }
  return session;
}

const BASE = (process.env.UGMOV_API_URL || 'https://movapi.ugbigbrands.com').replace(/\/$/, '');
const KEY = process.env.UGMOV_API_KEY || '';
const MARZ_KEY = process.env.MARZPAY_API_KEY || '';
const MARZ_SECRET = process.env.MARZPAY_API_SECRET || '';
const MARZ_AUTH = Buffer.from(`${MARZ_KEY}:${MARZ_SECRET}`).toString('base64');
const MARZ_API = 'https://wallet.wearemarz.com/api/v1';

const PLANS = [
  { id: '1d', label: '1 Day Pass', days: 1, price: 990 },
  { id: '3d', label: '3 Day Pass', days: 3, price: 1700 },
  { id: '7d', label: '7 Day Pass', days: 7, price: 4500 },
  { id: '14d', label: '14 Day Pass', days: 14, price: 9000 },
  { id: '30d', label: 'Monthly', days: 30, price: 11500, featured: true },
  { id: '3m', label: '3 Months', days: 90, price: 23000 },
  { id: '6m', label: '6 Months', days: 180, price: 55000 },
  { id: '1y', label: 'Yearly', days: 365, price: 99000, best: true }
];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2'
};

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(USERS_FILE)) fs.writeFileSync(USERS_FILE, '{}');
  if (!fs.existsSync(PAYMENTS_FILE)) fs.writeFileSync(PAYMENTS_FILE, '{}');
  if (!fs.existsSync(ADMIN_MOVIES_FILE)) fs.writeFileSync(ADMIN_MOVIES_FILE, '{}');
  if (!fs.existsSync(ADMIN_LOG_FILE)) fs.writeFileSync(ADMIN_LOG_FILE, '{}');
  if (!fs.existsSync(ADMIN_SETTINGS_FILE)) fs.writeFileSync(ADMIN_SETTINGS_FILE, '{}');
  if (!fs.existsSync(ADMINS_FILE)) fs.writeFileSync(ADMINS_FILE, '{}');
}

function readJson(file) {
  const key = path.basename(file);
  if (pgPool && PG_COLLECTION_FILES[key] && pgCache.has(key)) return pgCache.get(key);
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8') || '{}');
  } catch {
    return {};
  }
}

function writeJson(file, obj) {
  ensureDataDir();
  const key = path.basename(file);
  if (pgPool && PG_COLLECTION_FILES[key]) {
    pgCache.set(key, obj);
    persistPgCollection(file, obj);
    return;
  }
  fs.writeFileSync(file, JSON.stringify(obj, null, 2));
}

function send(res, status, body, headers = {}) {
  const isObj = body !== null && typeof body === 'object' && !Buffer.isBuffer(body);
  const data = isObj ? JSON.stringify(body) : body;
  res.writeHead(status, {
    'Content-Type': headers['Content-Type'] || (isObj ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8'),
    'Cache-Control': headers['Cache-Control'] || 'no-store',
    ...headers
  });
  res.end(data);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        resolve({ _raw: raw });
      }
    });
    req.on('error', reject);
  });
}

function normalizePhone(phone) {
  let p = String(phone || '').replace(/\s+/g, '').replace(/-/g, '');
  if (p.startsWith('0')) p = '+256' + p.slice(1);
  if (p.startsWith('256')) p = '+' + p;
  if (!p.startsWith('+')) p = '+256' + p;
  return p;
}

const ugmovCache = new Map();
const UGMOV_CACHE_TTL_MS = 3 * 60 * 1000; // 3 minute catalogue cache
const UGMOV_MAX_RETRIES = 3;

async function ugmov(pathAndQuery, opts = {}) {
  const cacheable = !opts.noCache && (pathAndQuery === '/dashboard' || pathAndQuery.startsWith('/api/channels') || pathAndQuery.startsWith('/api/non-translated') || pathAndQuery.startsWith('/api/adult'));
  if (cacheable) {
    const hit = ugmovCache.get(pathAndQuery);
    if (hit && Date.now() - hit.at < UGMOV_CACHE_TTL_MS) return hit.data;
  }

  const sep = pathAndQuery.includes('?') ? '&' : '?';
  const url = `${BASE}${pathAndQuery}${sep}apikey=${encodeURIComponent(KEY)}`;

  let lastErr;
  for (let attempt = 1; attempt <= UGMOV_MAX_RETRIES; attempt++) {
    try {
      const controller = new AbortController();
      const requestTimer = setTimeout(() => controller.abort(), 45000);
      let res;
      try {
        res = await fetch(url, {
          signal: controller.signal,
          headers: {
            'x-api-key': KEY,
            'X-API-Key': KEY,
            Accept: 'application/json',
            'User-Agent': 'HYPERCINEMA/1.0 (Node; +https://localhost)',
            'x-device-id': 'hypercinema-web'
          }
        });
      } finally {
        clearTimeout(requestTimer);
      }
      if (res.status === 403 || res.status === 429) {
        const wait = attempt * 800;
        lastErr = Object.assign(new Error(`UG MOV ${res.status}: rate limited or temporarily blocked. Retrying…`), { status: res.status });
        await new Promise((r) => setTimeout(r, wait));
        continue;
      }
      if (!res.ok) {
        let detail = '';
        try {
          const j = await res.json();
          detail = j.error || j.message || '';
        } catch (_) {}
        throw Object.assign(new Error(`UG MOV ${res.status}${detail ? ': ' + detail : ''}`), { status: res.status });
      }
      const data = await res.json();
      if (cacheable) ugmovCache.set(pathAndQuery, { at: Date.now(), data });
      return data;
    } catch (e) {
      lastErr = e;
      if (e.status && e.status !== 403 && e.status !== 429 && e.status !== 502 && e.status !== 503) throw e;
      if (attempt < UGMOV_MAX_RETRIES) await new Promise((r) => setTimeout(r, attempt * 800));
    }
  }
  throw lastErr || new Error('UG MOV request failed');
}

function firstValue(...values) {
  return values.find((v) => v !== undefined && v !== null && String(v).trim() !== '') || null;
}

function mapItem(it) {
  if (!it || typeof it !== 'object') return null;
  // Providers have used several field names for the same media properties.
  const id = firstValue(it.id, it.movie_id, it.series_code, it.channel_id, it.code, '');
  const rawType = String(firstValue(it.type, it.media_type, it.content_type, '')).toLowerCase();
  const isSeries = it.is_series === true || ['series', 'serie', 'tv'].includes(rawType);
  const isChannel = ['channel', 'live', 'live_tv', 'livetv'].includes(rawType) || String(id).startsWith('ch-');
  let streamUrl = firstValue(
    it.streamurl, it.stream_url, it.streamUrl, it.playingurl, it.playing_url,
    it.play_url, it.playUrl, it.playpage, it.play_page, it.hls_url, it.hls,
    it.video_url, it.url, it.stream && (it.stream.url || it.stream.src),
    it.playback && (it.playback.url || it.playback.src)
  );
  if (streamUrl) {
    try {
      const parsedStream = new URL(streamUrl, BASE);
      if (KEY && (parsedStream.hostname === 'movapi.ugbigbrands.com' || parsedStream.hostname.endsWith('.ugbigbrands.com')) && !parsedStream.searchParams.has('apikey')) {
        parsedStream.searchParams.set('apikey', KEY);
      }
      streamUrl = parsedStream.href;
    } catch (_) {}
  }
  return {
    id,
    title: firstValue(it.title, it.name, it.series_title, it.movie_title, 'Untitled'),
    overview: firstValue(it.description, it.overview, it.currentShow, it.current_show, ''),
    poster: firstValue(it.image, it.poster, it.thumbnail, it.logo, it.cover, null),
    backdrop: firstValue(it.backdrop, it.image, it.poster, it.thumbnail, null),
    year: firstValue(it.year, it.release_year, null),
    rating: firstValue(it.quality, it.resolution, it.rating, it.vj, null),
    duration: firstValue(it.duration, it.runtime, null),
    size: it.size || null,
    vj: it.vj || null,
    category: firstValue(it.category_name, it.category, it.genre, null),
    type: isSeries ? 'series' : isChannel ? 'channel' : 'movie',
    isSeries,
    streamUrl,
    downloadUrl: withApiKey(firstValue(it.downloadurl, it.download_url, it.dlurl, null)),
    source: 'ugmov'
  };
}

function mapList(arr) {
  return (Array.isArray(arr) ? arr : []).map(mapItem).filter(Boolean);
}

function extractList(payload, preferredKeys = []) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  for (const key of [...preferredKeys, 'items', 'results', 'channels', 'movies', 'series', 'matches', 'events', 'data']) {
    const value = payload[key];
    if (Array.isArray(value)) return value;
    if (value && typeof value === 'object') {
      const nested = extractList(value, preferredKeys);
      if (nested.length) return nested;
    }
  }
  return [];
}

function withApiKey(value) {
  if (!value) return null;
  try {
    const u = new URL(value, BASE);
    if (KEY && (u.hostname === 'movapi.ugbigbrands.com' || u.hostname.endsWith('.ugbigbrands.com')) && !u.searchParams.has('apikey')) {
      u.searchParams.set('apikey', KEY);
    }
    return u.href;
  } catch (_) {
    return value;
  }
}

/** Proxy UG MOV media. HLS playlists are rewritten; MP4/DASH bodies are streamed
 * through with Range support so large videos are not buffered in server memory. */
async function handleStreamProxy(req, res, searchParams) {
  const target = searchParams.get('url');
  if (!target) return send(res, 400, { error: 'Missing url' });
  let parsed;
  try { parsed = new URL(target); } catch { return send(res, 400, { error: 'Invalid url' }); }
  if (!['https:', 'http:'].includes(parsed.protocol) ||
      !(parsed.hostname === 'movapi.ugbigbrands.com' || parsed.hostname.endsWith('.ugbigbrands.com') || parsed.hostname.endsWith('.ugshacks.api'))) {
    return send(res, 403, { error: 'Host not allowed' });
  }
  // Some provider stream URLs omit the query key even though the catalogue URLs include it.
  if (KEY && !parsed.searchParams.has('apikey')) parsed.searchParams.set('apikey', KEY);
  try {
    const controller = new AbortController();
    const requestTimer = setTimeout(() => controller.abort(), 45000);
    let upstream;
    try {
      upstream = await fetch(parsed.href, {
        signal: controller.signal,
        headers: {
          'x-api-key': KEY,
          Accept: '*/*',
          'User-Agent': 'HYPERCINEMA/1.0',
          ...(req.headers.range ? { Range: req.headers.range } : {})
        },
        redirect: 'follow'
      });
    } finally {
      clearTimeout(requestTimer);
    }
    const ct = (upstream.headers.get('content-type') || 'application/octet-stream').toLowerCase();
    const isPlaylist = ct.includes('mpegurl') || ct.includes('m3u8') || /\.m3u8(?:$|\?)/i.test(parsed.href);

    if (!upstream.ok && upstream.status !== 206) {
      const detail = await upstream.text().catch(() => '');
      return send(res, upstream.status, { error: `UG MOV stream returned HTTP ${upstream.status}`, detail: detail.slice(0, 500) });
    }

    if (isPlaylist) {
      const textBody = await upstream.text();
      const rewritten = textBody.split(/\r?\n/).map((line) => {
        const trimmed = line.trim();
        if (!trimmed) return line;
        if (trimmed.startsWith('#')) {
          return line.replace(/URI="([^"]+)"/g, (_, uri) => {
            try {
              const nested = new URL(uri, parsed.href);
              if (KEY && !nested.searchParams.has('apikey')) nested.searchParams.set('apikey', KEY);
              return `URI="/api/stream-proxy?url=${encodeURIComponent(nested.href)}"`;
            } catch { return `URI="${uri}"`; }
          });
        }
        try {
          const nested = new URL(trimmed, parsed.href);
          if (KEY && !nested.searchParams.has('apikey')) nested.searchParams.set('apikey', KEY);
          return `/api/stream-proxy?url=${encodeURIComponent(nested.href)}`;
        } catch { return line; }
      }).join('\n');
      return send(res, 200, rewritten, {
        'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
        'Cache-Control': 'no-cache',
        'Access-Control-Allow-Origin': '*'
      });
    }

    const headers = {
      'Content-Type': upstream.headers.get('content-type') || 'application/octet-stream',
      'Cache-Control': 'no-cache',
        'Accept-Ranges': upstream.headers.get('accept-ranges') || 'bytes'
    };
    for (const h of ['content-length', 'content-range', 'last-modified', 'etag']) {
      const value = upstream.headers.get(h);
      if (value) headers[h === 'content-length' ? 'Content-Length' : h === 'content-range' ? 'Content-Range' : h === 'last-modified' ? 'Last-Modified' : 'ETag'] = value;
    }
    res.writeHead(upstream.status, headers);
    if (!upstream.body) return res.end();
    const { Readable } = require('stream');
    Readable.fromWeb(upstream.body).pipe(res);
    req.on('close', () => { if (!res.writableEnded) res.destroy(); });
  } catch (e) {
    if (!res.headersSent) send(res, 502, { error: e.message || 'Stream proxy failed' });
    else res.destroy(e);
  }
}

/** Proxy large MP4 downloads with proper headers for the browser */
async function handleDownloadProxy(req, res, searchParams) {
  const target = searchParams.get('url');
  const filename = (searchParams.get('filename') || 'hypercinema-download.mp4').replace(/[^\w.\- ()]+/g, '_');
  if (!target) return send(res, 400, { error: 'Missing url' });
  let parsed;
  try {
    parsed = new URL(target);
  } catch {
    return send(res, 400, { error: 'Invalid url' });
  }
  if (!parsed.hostname.endsWith('ugbigbrands.com') && !parsed.hostname.includes('ugshacks')) {
    return send(res, 403, { error: 'Host not allowed' });
  }

  try {
    const upstream = await fetch(target, {
      headers: {
        'x-api-key': KEY,
        Accept: '*/*',
        'User-Agent': 'HYPERCINEMA/1.0',
        ...(req.headers.range ? { Range: req.headers.range } : {})
      },
      redirect: 'follow'
    });
    if (!upstream.ok && upstream.status !== 206) {
      return send(res, upstream.status, { error: `Upstream download failed (${upstream.status})` });
    }
    const ct = upstream.headers.get('content-type') || 'video/mp4';
    const len = upstream.headers.get('content-length');
    const headers = {
      'Content-Type': ct,
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'private, max-age=0',
      'Access-Control-Allow-Origin': '*'
    };
    if (len) headers['Content-Length'] = len;
    if (upstream.status === 206) {
      headers['Content-Range'] = upstream.headers.get('content-range') || '';
      headers['Accept-Ranges'] = 'bytes';
    }
    res.writeHead(upstream.status, headers);

    // Stream body to client without buffering entire file
    const reader = upstream.body && upstream.body.getReader ? upstream.body.getReader() : null;
    if (!reader) {
      const buf = Buffer.from(await upstream.arrayBuffer());
      res.end(buf);
      return;
    }
    const pump = async () => {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!res.write(Buffer.from(value))) {
          await new Promise((r) => res.once('drain', r));
        }
      }
      res.end();
    };
    pump().catch(() => {
      try { res.end(); } catch (_) {}
    });
  } catch (e) {
    if (!res.headersSent) send(res, 502, { error: e.message || 'Download proxy failed' });
    else try { res.end(); } catch (_) {}
  }
}

function applySubscription(userId, plan) {
  const users = readJson(USERS_FILE);
  const now = Date.now();
  const existing = users[userId] || { id: userId };
  const base = existing.planEnds && existing.planEnds > now ? existing.planEnds : now;
  existing.plan = plan.id;
  existing.planLabel = plan.label;
  existing.planEnds = base + plan.days * 24 * 60 * 60 * 1000;
  existing.trial = false;
  existing.updatedAt = now;
  users[userId] = existing;
  writeJson(USERS_FILE, users);
  return existing;
}


// 18+ access control: administrator passcode stays server-side; cookie is signed and HttpOnly.
const ADULT_PASSCODE = process.env.ADULT_ACCESS_PASSCODE || '';
const ADULT_SECRET = process.env.ADULT_ACCESS_SECRET || process.env.SESSION_SECRET || '';
const adultFailures = new Map();
const ADULT_COOKIE = 'hc_adult_access';
const ADULT_UNLOCK_MS = 8 * 60 * 60 * 1000;
function parseCookies(req) {
  const out = {};
  String(req.headers.cookie || '').split(';').forEach((part) => {
    const at = part.indexOf('=');
    if (at > 0) out[part.slice(0, at).trim()] = decodeURIComponent(part.slice(at + 1).trim());
  });
  return out;
}
function adultToken(req) {
  if (!ADULT_SECRET) return false;
  const token = parseCookies(req)[ADULT_COOKIE];
  if (!token) return false;
  const pieces = token.split('.');
  if (pieces.length !== 2) return false;
  const expected = crypto.createHmac('sha256', ADULT_SECRET).update(pieces[0]).digest();
  const actual = Buffer.from(pieces[1], 'base64url');
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return false;
  try {
    const payload = JSON.parse(Buffer.from(pieces[0], 'base64url').toString('utf8'));
    return payload.age === true && Number(payload.exp) > Date.now();
  } catch (_) { return false; }
}
function adultAccessRequired(req, res) {
  if (adultToken(req)) return false;
  send(res, 403, { error: '18+ access verification required', code: 'ADULT_ACCESS_REQUIRED' });
  return true;
}
function issueAuthToken(email) {
  const token = crypto.randomBytes(32).toString('hex');
  AUTH_SESSIONS.set(token, { email, expires: Date.now() + AUTH_SESSION_MS });
  return token;
}
function authenticatedEmail(req) {
  const header = String(req.headers.authorization || '');
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : parseCookies(req).hc_session;
  const session = token && AUTH_SESSIONS.get(token);
  if (!session || session.expires <= Date.now()) {
    if (token) AUTH_SESSIONS.delete(token);
    return null;
  }
  return session.email;
}
function publicUser(u) {
  return { id: u.id, email: u.email, name: u.name, trial: !!u.trial, trialEnds: u.trialEnds || null, plan: u.plan || null, planLabel: u.planLabel || null, planEnds: u.planEnds || null };
}
function passwordRecord(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return { passwordSalt: salt, passwordHash: hash, passwordScheme: 'scrypt' };
}
function verifyPassword(password, user) {
  if (user.passwordScheme === 'scrypt' && user.passwordSalt) {
    const candidate = crypto.scryptSync(String(password), user.passwordSalt, 64).toString('hex');
    return safeEqualText(candidate, user.passwordHash);
  }
  // Legacy SHA-256 records are verified once and upgraded on successful login.
  const legacy = crypto.createHash('sha256').update(String(password)).digest('hex');
  return safeEqualText(legacy, user.passwordHash);
}

function safeEqualText(a, b) {
  const aa = Buffer.from(String(a || ''), 'utf8');
  const bb = Buffer.from(String(b || ''), 'utf8');
  return aa.length === bb.length && aa.length > 0 && crypto.timingSafeEqual(aa, bb);
}
function adultClientKey(req) {
  return String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown').split(',')[0].trim();
}

async function handleApi(req, res, pathname, searchParams) {
  try {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
            'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization'
      });
      return res.end();
    }


    // Public hero feed: expose only published movie display fields (never admin/user secrets).
    if (pathname === '/api/featured-movies' && req.method === 'GET') {
      const stored = readJson(ADMIN_MOVIES_FILE);
      const results = Object.values(stored || {})
        .filter((m) => String(m.status || 'Publish').toLowerCase() === 'publish')
        .map((m) => ({
          id: String(m.id || ''),
          title: String(m.title || ''),
          image: String(m.poster || m.image || ''),
          poster: String(m.poster || m.image || ''),
          description: String(m.description || m.overview || ''),
          vj: String(m.vj || ''),
          quality: String(m.quality || '1080p HD'),
          releaseDate: String(m.releaseDate || m.createdAt || ''),
          type: 'movie'
        }))
        .filter((m) => m.id && m.title && m.image);
      return send(res, 200, { results });
    }

    // Separate administrator API. Credentials and TOTP secret are server-side only.
    if (pathname === '/api/admin/login' && req.method === 'POST') {
      const body = await readBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const configuredEmail = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
      const configuredPassword = String(process.env.ADMIN_PASSWORD || '');
      const admins = readJson(ADMINS_FILE);
      const isSuperAdmin = !!configuredEmail && safeEqualText(email, configuredEmail) && safeEqualText(body.password, configuredPassword);
      const promoted = admins[email];
      const promotedHash = promoted && promoted.passwordHash ? crypto.scryptSync(String(body.password || ''), promoted.salt, 64).toString('hex') : '';
      const isPromotedAdmin = !!promoted && promoted.active !== false && !!promotedHash && safeEqualText(promotedHash, promoted.passwordHash);
      if (!configuredEmail || !configuredPassword) {
        return send(res, 503, { error: 'Super admin is not configured. Set ADMIN_EMAIL and ADMIN_PASSWORD on Render.' });
      }
      if (!isSuperAdmin && !isPromotedAdmin) return send(res, 401, { error: 'Email or password is incorrect.' });
      const role = isSuperAdmin ? 'superadmin' : 'admin';
      const token = crypto.randomBytes(32).toString('hex');
      ADMIN_SESSIONS.set(token, { email, role, expires: Date.now() + ADMIN_SESSION_MS });
      const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
      adminLog(email, 'LOGIN', 'admin', 'Successful administrator login');
      return send(res, 200, { ok: true, email, role }, { 'Set-Cookie': `hc_admin=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${ADMIN_SESSION_MS/1000}${secure}` });
    }
    if (pathname === '/api/admin/logout' && req.method === 'POST') {
      const token = parseCookies(req).hc_admin;
      if (token) ADMIN_SESSIONS.delete(token);
      const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
      return send(res, 200, { ok: true }, { 'Set-Cookie': `hc_admin=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure}` });
    }
    if (pathname.startsWith('/api/admin/')) {
      const session = adminRequired(req, res);
      if (!session) return;
      if (pathname === '/api/admin/database-status' && req.method === 'GET') {
        return send(res, 200, { connected: !!pgPool, provider: pgPool ? 'PostgreSQL' : 'Local JSON (development only)' });
      }
      const users = readJson(USERS_FILE), payments = readJson(PAYMENTS_FILE);
      const movies = readJson(ADMIN_MOVIES_FILE), settings = readJson(ADMIN_SETTINGS_FILE);
      const admins = readJson(ADMINS_FILE);
      const values = Object.values;
      if (pathname === '/api/admin/admins' && req.method === 'GET') {
        if (session.role !== 'superadmin') return send(res, 403, { error: 'Only the super admin can manage administrators.' });
        return send(res, 200, { results: values(admins).map(({password, ...a})=>a), superAdminEmail: String(process.env.ADMIN_EMAIL || '').toLowerCase() });
      }
      if (pathname === '/api/admin/admins' && req.method === 'POST') {
        if (session.role !== 'superadmin') return send(res, 403, { error: 'Only the super admin can promote administrators.' });
        const body = await readBody(req), target = String(body.email || '').trim().toLowerCase(), password = String(body.password || '');
        if (!/^\S+@\S+\.\S+$/.test(target) || password.length < 12) return send(res, 400, { error: 'Enter a valid email and a password of at least 12 characters.' });
        if (target === String(process.env.ADMIN_EMAIL || '').trim().toLowerCase()) return send(res, 409, { error: 'That account is already the super admin.' });
        const salt = crypto.randomBytes(16).toString('hex');
        const passwordHash = crypto.scryptSync(password, salt, 64).toString('hex');
        admins[target] = { email: target, name: String(body.name || target).slice(0,100), salt, passwordHash, role: 'admin', active: true, createdAt: Date.now(), createdBy: session.email };
        writeJson(ADMINS_FILE, admins); adminLog(session.email, 'PROMOTE_ADMIN', 'admin:'+target);
        return send(res, 201, { ok: true, email: target });
      }
      const adminAction = pathname.match(/^\/api\/admin\/admins\/([^/]+)\/(revoke|reactivate)$/);
      if (adminAction && req.method === 'POST') {
        if (session.role !== 'superadmin') return send(res, 403, { error: 'Only the super admin can change administrator access.' });
        const target = decodeURIComponent(adminAction[1]).toLowerCase();
        if (!admins[target]) return send(res, 404, { error: 'Administrator not found.' });
        admins[target].active = adminAction[2] === 'reactivate';
        writeJson(ADMINS_FILE, admins); adminLog(session.email, adminAction[2].toUpperCase()+'_ADMIN', 'admin:'+target);
        return send(res, 200, { ok: true });
      }
      if (pathname === '/api/admin/overview' && req.method === 'GET') {
        const now = new Date(), day = new Date(now.getFullYear(),now.getMonth(),now.getDate()).getTime();
        const month = new Date(now.getFullYear(),now.getMonth(),1).getTime();
        const paid = values(payments).filter(p => ['completed','success','approved'].includes(String(p.status).toLowerCase()));
        const today = paid.filter(p => Number(p.createdAt || p.webhookAt) >= day);
        const thisMonth = paid.filter(p => Number(p.createdAt || p.webhookAt) >= month);
        const revenue = arr => arr.reduce((sum,p)=>sum+Number(p.amount||0),0);
        const active = values(users).filter(u=>Number(u.lastSeenAt||0)>Date.now()-15*60*1000).length;
        const createdToday = values(users).filter(u=>Number(u.createdAt||0)>=day).length;
        return send(res,200,{totalUsers:values(users).length,totalMovies:values(movies).length,revenueToday:revenue(today),revenueMonth:revenue(thisMonth),activeNow:active,newUsersToday:createdToday,earningsToday:revenue(today),earningsWeek:revenue(paid.filter(p=>Number(p.createdAt||0)>Date.now()-7*86400000)),earningsMonth:revenue(thisMonth),currency:'UGX',revenueByDay:[],mostWatched:[],note:'Watch/search analytics require event tracking to be enabled.'});
      }
      if (pathname === '/api/admin/users' && req.method === 'GET') {
        const q=String(searchParams.get('q')||'').toLowerCase();
        const list=values(users).map(u=>({id:u.id,name:u.name||'Member',phone:u.phone||'',email:u.email||u.id,createdAt:u.createdAt||0,planLabel:u.planLabel||'None',planEnds:u.planEnds||0,blocked:!!u.blocked,vip:!!u.vip,totalSpent:values(payments).filter(p=>p.userId===u.id&&['completed','success','approved'].includes(String(p.status).toLowerCase())).reduce((a,p)=>a+Number(p.amount||0),0)})).filter(u=>!q||`${u.name} ${u.email} ${u.phone}`.toLowerCase().includes(q));
        return send(res,200,{results:list});
      }
      const userAction=pathname.match(/^\/api\/admin\/users\/([^/]+)\/(block|unblock|vip|premium)$/);
      if(userAction&&req.method==='POST'){
        const id=decodeURIComponent(userAction[1]); if(!users[id]) return send(res,404,{error:'User not found'});
        const action=userAction[2]; users[id].blocked=action==='block'; if(action==='vip'||action==='premium'){users[id].vip=true;users[id].plan='premium';users[id].planLabel='Premium (Admin)';users[id].planEnds=Date.now()+365*86400000;}
        writeJson(USERS_FILE,users); adminLog(session.email,action.toUpperCase(),'user:'+id); return send(res,200,{ok:true});
      }
      if(pathname==='/api/admin/movies'&&req.method==='GET') return send(res,200,{results:values(movies)});
      if(pathname==='/api/admin/movies'&&req.method==='POST'){
        const b=await readBody(req); if(!String(b.title||'').trim()) return send(res,400,{error:'Movie title is required'});
        const id=crypto.randomUUID(); movies[id]={...b,id,createdAt:Date.now(),updatedAt:Date.now()}; writeJson(ADMIN_MOVIES_FILE,movies); adminLog(session.email,'CREATE','movie:'+id,b.title); return send(res,201,movies[id]);
      }
      const movieAction=pathname.match(/^\/api\/admin\/movies\/([^/]+)$/);
      if(movieAction){
        const id=decodeURIComponent(movieAction[1]);
        if(req.method==='PUT'){if(!movies[id])return send(res,404,{error:'Movie not found'});const b=await readBody(req);movies[id]={...movies[id],...b,id,updatedAt:Date.now()};writeJson(ADMIN_MOVIES_FILE,movies);adminLog(session.email,'UPDATE','movie:'+id,movies[id].title);return send(res,200,movies[id]);}
        if(req.method==='DELETE'){if(!movies[id])return send(res,404,{error:'Movie not found'});const title=movies[id].title;delete movies[id];writeJson(ADMIN_MOVIES_FILE,movies);adminLog(session.email,'DELETE','movie:'+id,title);return send(res,200,{ok:true});}
      }
      if(pathname==='/api/admin/payments'&&req.method==='GET') return send(res,200,{results:values(payments).sort((a,b)=>(b.createdAt||0)-(a.createdAt||0))});
      const payAction=pathname.match(/^\/api\/admin\/payments\/([^/]+)\/(approve|reject|refund)$/);
      if(payAction&&req.method==='POST'){const ref=decodeURIComponent(payAction[1]);if(!payments[ref])return send(res,404,{error:'Payment not found'});payments[ref].status=payAction[2]==='approve'?'completed':payAction[2]==='reject'?'failed':'refunded';payments[ref].adminUpdatedAt=Date.now();writeJson(PAYMENTS_FILE,payments);adminLog(session.email,payAction[2].toUpperCase(),'payment:'+ref);return send(res,200,{ok:true});}
      if(pathname==='/api/admin/settings'&&req.method==='GET') return send(res,200,settings);
      if(pathname==='/api/admin/settings'&&req.method==='POST'){const b=await readBody(req);const next={...settings,...b};writeJson(ADMIN_SETTINGS_FILE,next);adminLog(session.email,'UPDATE','site-settings');return send(res,200,{ok:true,settings:next});}
      if(pathname==='/api/admin/activity'&&req.method==='GET') return send(res,200,{results:values(readJson(ADMIN_LOG_FILE)).sort((a,b)=>b.at-a.at).slice(0,200)});
      return send(res,404,{error:'Admin endpoint not found'});
    }

    if (pathname === '/api/adult/access') {
      return send(res, 200, { unlocked: adultToken(req) });
    }
    if (pathname === '/api/adult/unlock' && req.method === 'POST') {
      if (!ADULT_PASSCODE || !ADULT_SECRET) return send(res, 503, { error: 'Adult access is not configured by the administrator.' });
      const key = adultClientKey(req), now = Date.now(), record = adultFailures.get(key);
      if (record && record.blockedUntil > now) return send(res, 429, { error: `Too many attempts. Try again in ${Math.ceil((record.blockedUntil-now)/1000)} seconds.` });
      const body = await readBody(req);
      if (body.ageConfirmed !== true || !safeEqualText(body.passcode, ADULT_PASSCODE)) {
        const next = record && record.windowStart > now - 900000
          ? { count: record.count + 1, windowStart: record.windowStart, blockedUntil: 0 }
          : { count: 1, windowStart: now, blockedUntil: 0 };
        if (next.count >= 5) next.blockedUntil = now + 900000;
        adultFailures.set(key, next);
        return send(res, 401, { error: 'Age confirmation or administrator passcode is incorrect.' });
      }
      adultFailures.delete(key);
      const payload = Buffer.from(JSON.stringify({ age: true, exp: now + ADULT_UNLOCK_MS })).toString('base64url');
      const signature = crypto.createHmac('sha256', ADULT_SECRET).update(payload).digest('base64url');
      const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
      return send(res, 200, { ok: true, expiresIn: ADULT_UNLOCK_MS }, {
        'Set-Cookie': `${ADULT_COOKIE}=${payload}.${signature}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.floor(ADULT_UNLOCK_MS/1000)}${secure}`
      });
    }
    if (pathname === '/api/adult/lock' && req.method === 'POST') {
      const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
      return send(res, 200, { ok: true }, { 'Set-Cookie': `${ADULT_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure}` });
    }

    const adultStreamMatch = pathname.match(/^\/api\/adult\/(stream|download)\/([^/]+)$/);
    if (adultStreamMatch) {
      if (adultAccessRequired(req, res)) return;
      const action = adultStreamMatch[1], id = decodeURIComponent(adultStreamMatch[2]);
      const upstreamPath = action === 'stream' ? `/api/adult/stream/${encodeURIComponent(id)}` : `/api/adult/download/${encodeURIComponent(id)}`;
      return handleStreamProxy(req, res, new URLSearchParams({ url: `${BASE}${upstreamPath}?apikey=${encodeURIComponent(KEY)}` }));
    }

    if (pathname === '/api/stream-proxy' || pathname === '/api/download-proxy') {
      return send(res, 503, { error: 'Protected playback proxy is disabled until authenticated subscription and provider entitlement verification are configured.' });
    }

    if ((pathname === '/api/adult' || pathname.startsWith('/api/title/adult/')) && adultAccessRequired(req, res)) return;

    if (pathname === '/api/health') {
      return send(res, 200, {
        ok: true,
        service: 'HYPERCINEMA',
        ugmov: Boolean(KEY),
        marzpay: Boolean(MARZ_KEY && MARZ_SECRET),
        time: new Date().toISOString()
      });
    }

    if (pathname === '/api/home') {
      const data = await ugmov('/dashboard');
      const feedItems = Array.isArray(data) ? data : (data.movies || data.items || data.results || data.data || []);
      const movies = mapList(feedItems);
      const onlyMovies = movies.filter((m) => m.type === 'movie');
      const onlySeries = movies.filter((m) => m.type === 'series');
      const hero = onlyMovies[0] || movies[0] || null;
      return send(res, 200, {
        source: 'ugmov',
        hero,
        trending: onlyMovies.slice(0, 20),
        popular: onlyMovies.slice(20, 40),
        topRated: onlyMovies.slice(40, 60),
        upcoming: onlySeries.slice(0, 20).length ? onlySeries.slice(0, 20) : onlyMovies.slice(60, 80),
        sections: (data.sections || []).map((s) => ({ id: s.id, category: s.category, count: s.count })),
        totals: {
          catalog: data.total_catalog,
          series: data.total_series,
          returned: data.returned_count
        }
      });
    }

    if (pathname === '/api/movies') {
      const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10));
      const data = await ugmov('/dashboard');
      const feedItems = Array.isArray(data) ? data : (data.movies || data.items || data.results || data.data || []);
      const all = mapList(feedItems).filter((m) => m.type === 'movie');
      const per = 24;
      const start = (page - 1) * per;
      const slice = all.slice(start, start + per);
      return send(res, 200, {
        source: 'ugmov',
        page,
        totalPages: Math.max(1, Math.ceil(all.length / per)),
        results: slice
      });
    }

    if (pathname === '/api/series') {
      const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10));
      const data = await ugmov('/dashboard');
      const feedItems = Array.isArray(data) ? data : (data.movies || data.items || data.results || data.data || []);
      let all = mapList(feedItems).filter((m) => m.type === 'series');
      if (all.length < 8) {
        try {
          const s = await ugmov('/search?q=series&type_filter=series');
          all = mapList(s.items || s.results || []);
        } catch (_) {}
      }
      const per = 24;
      const start = (page - 1) * per;
      return send(res, 200, {
        source: 'ugmov',
        page,
        totalPages: Math.max(1, Math.ceil(all.length / per)),
        results: all.slice(start, start + per)
      });
    }

    if (pathname === '/api/search') {
      const q = (searchParams.get('q') || '').trim();
      if (q.length < 1) return send(res, 200, { results: [] });
      const data = await ugmov(`/search?q=${encodeURIComponent(q)}`);
      return send(res, 200, {
        source: 'ugmov',
        query: data.query || q,
        total: data.total,
        results: mapList(data.items || data.results || data.movies || data.data || (Array.isArray(data) ? data : []))
      });
    }

    const titleMatch = pathname.match(/^\/api\/title\/(?:movie|tv|series|channel|adult)\/(.+)$/);
    if (titleMatch) {
      const id = decodeURIComponent(titleMatch[1]);
      let raw;
      try {
        if (id.startsWith('ch-')) {
          // The documented API exposes channel metadata at /api/channels and playback at /stream/:id.
          const channelFeed = await ugmov('/api/channels');
          const channels = Array.isArray(channelFeed)
            ? channelFeed
            : (channelFeed.channels || channelFeed.items || channelFeed.results || channelFeed.data || []);
          raw = channels.find((c) => String(c.id || c.channel_id || c.code) === id) || { id, name: id };
          raw.type = 'channel';
          raw.id = raw.id || raw.channel_id || raw.code || id;
          raw.streamurl = raw.streamurl || raw.stream_url || raw.streamUrl || raw.playingurl || raw.play_url || `${BASE}/stream/${encodeURIComponent(id)}?apikey=${encodeURIComponent(KEY)}`;
          raw.playingurl = raw.playingurl || raw.streamurl;
        } else if (id.startsWith('ad-')) {
          raw = {
            id,
            title: id,
            type: 'adult',
            streamurl: `${BASE}/api/adult/stream/${id}?apikey=${KEY}`,
            playingurl: `${BASE}/api/adult/stream/${id}?apikey=${KEY}`,
            image: `${BASE}/api/adult/img/${id}.jpg?apikey=${KEY}`
          };
        } else {
          try {
            raw = await ugmov(req.url && pathname.includes('/series/') ? `/series/${id}` : `/movie/${id}`);
          } catch (firstError) {
            raw = await ugmov(`/series/${id}`);
          }
        }
      } catch (e) {
        return send(res, e.status || 404, { error: e.message });
      }
      // UG MOV's documented browser stream route is /stream/:id. Use it when
      // metadata does not include an explicit playable URL.
      if (raw && !id.startsWith('ad-')) {
        raw.id = raw.id || raw.movie_id || raw.series_code || id;
        const hasStream = raw.streamurl || raw.stream_url || raw.streamUrl || raw.playingurl || raw.playing_url || raw.play_url || raw.hls_url || raw.hls || raw.video_url;
        if (!hasStream) {
          raw.streamurl = `${BASE}/stream/${encodeURIComponent(id)}?apikey=${encodeURIComponent(KEY)}`;
          raw.playingurl = raw.streamurl;
        }
      }
      let detailPayload = raw;
      for (let depth = 0; depth < 4 && detailPayload && typeof detailPayload === 'object'; depth++) {
        const nested = detailPayload.item || detailPayload.movie || detailPayload.series || detailPayload.channel || detailPayload.data;
        if (!nested || nested === detailPayload) break;
        detailPayload = nested;
      }
      if (typeof detailPayload === 'string') {
        detailPayload = { id, title: id, type: id.startsWith('ch-') ? 'channel' : 'movie', streamurl: detailPayload };
      }
      const item = mapItem(detailPayload);
      if (item && id.startsWith('ch-')) item.type = 'channel';
      if (!item) return send(res, 404, { error: 'Title not found in UG MOV response' });
      if (id.startsWith('ad-')) {
        item.type = 'adult';
        item.streamUrl = `/api/adult/stream/${encodeURIComponent(id)}`;
        item.downloadUrl = `/api/adult/download/${encodeURIComponent(id)}`;
      }
      return send(res, 200, item);
    }

    if (pathname === '/api/live' || pathname === '/api/channels') {
      const channelsPayload = await ugmov('/api/channels', { noCache: true });
      const channels = extractList(channelsPayload, ['channels']);
      const results = channels.map((c) => {
        const id = String(c.id || c.channel_id || c.code || '');
        const stream = withApiKey(
          c.streamurl || c.stream_url || c.streamUrl ||
          c.playingurl || c.playing_url || c.play_url || c.hls_url ||
          c.playpage || c.play_page ||
          (id ? `${BASE}/stream/${encodeURIComponent(id)}` : '')
        );
        return {
          id,
          title: c.name || c.title || c.channel_name || id || 'Live channel',
          overview: c.currentShow || c.current_show || c.category || '',
          poster: c.thumbnail || c.image || c.logo || c.poster || null,
          backdrop: c.thumbnail || c.image || c.logo || c.poster || null,
          rating: c.resolution || c.viewers || null,
          category: c.category || 'Live',
          type: 'channel',
          streamUrl: stream,
          downloadUrl: null,
          source: 'ugmov',
          enabled: c.enabled !== false
        };
      }).filter((c) => c.id && c.streamUrl);
      return send(res, 200, { source: 'ugmov', results, total: results.length });
    }

    if (pathname === '/api/football' || pathname === '/api/football/live' || pathname === '/api/football/upcoming') {
      const data = await ugmov(pathname, { noCache: true });
      const matches = extractList(data, ['matches', 'events', 'fixtures']);
      return send(res, 200, {
        source: 'ugmov',
        ...(Array.isArray(data) ? {} : data),
        results: matches
      });
    }

    const channelDetailMatch = pathname.match(/^\/api\/channels\/([^/]+)$/);
    if (channelDetailMatch) {
      const channelId = decodeURIComponent(channelDetailMatch[1]);
      const raw = await ugmov(`/api/channels/${encodeURIComponent(channelId)}`, { noCache: true });
      const detail = raw && (raw.channel || raw.item || raw.data) || raw;
      const item = mapItem({ ...detail, id: detail.id || detail.channel_id || channelId, type: 'channel' });
      if (item && !item.streamUrl) item.streamUrl = withApiKey(`${BASE}/stream/${encodeURIComponent(channelId)}`);
      return send(res, item ? 200 : 404, item || { error: 'Channel not found' });
    }

    if (pathname === '/api/non-translated') {
      const q = (searchParams.get('q') || '').trim();
      const page = searchParams.get('page') || '1';
      const pathQ = q
        ? `/api/non-translated/search?q=${encodeURIComponent(q)}`
        : `/api/non-translated?page=${page}`;
      const data = await ugmov(pathQ);
      const movies = mapList(data.movies || data.items || data.results || []);
      return send(res, 200, {
        source: 'ugmov',
        page: data.page || 1,
        genres: data.genres || [],
        total: data.total_indexed || data.total || movies.length,
        results: movies
      });
    }

    if (pathname === '/api/adult') {
      const data = await ugmov('/api/adult/dashboard');
      const videos = (data.videos || []).map((v) => ({
        id: v.id,
        title: v.title,
        overview: v.category || '',
        poster: v.poster || v.image || null,
        backdrop: v.poster || v.image || null,
        rating: v.quality || v.views || null,
        duration: v.duration || null,
        category: v.category || null,
        type: 'adult',
        streamUrl: v.id ? `/api/adult/stream/${encodeURIComponent(v.id)}` : null,
        downloadUrl: v.id ? `/api/adult/download/${encodeURIComponent(v.id)}` : null,
        source: 'ugmov'
      }));
      return send(res, 200, {
        source: 'ugmov',
        categories: data.categories || [],
        results: videos
      });
    }

    if (pathname === '/api/plans') {
      return send(res, 200, {
        trialDays: 1,
        currency: 'UGX',
        plans: PLANS
      });
    }

    // --- Auth helpers (lightweight, file-backed) ---
    if (pathname === '/api/auth/register' && req.method === 'POST') {
      const body = await readBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const name = String(body.name || '').trim() || 'Member';
      const password = String(body.password || '');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 8 || name.length < 2 || name.length > 60) {
        return send(res, 400, { error: 'Enter a valid email, a name of 2–60 characters, and a password of at least 8 characters.' });
      }
      const users = readJson(USERS_FILE);
      if (users[email]) return send(res, 409, { error: 'Account already exists' });
      const trialEnds = Date.now() + 24 * 60 * 60 * 1000;
      users[email] = {
        id: email,
        email,
        name,
        ...passwordRecord(password),
        trial: true,
        trialEnds,
        plan: 'trial',
        planLabel: 'Free trial',
        planEnds: trialEnds,
        createdAt: Date.now()
      };
      writeJson(USERS_FILE, users);
      const token = issueAuthToken(email);
      return send(res, 201, {
        session: { token, email },
        user: {
          id: email,
          email,
          name,
          trial: true,
          trialEnds,
          plan: 'trial',
          planLabel: 'Free trial',
          planEnds: trialEnds
        }
      });
    }

    if (pathname === '/api/auth/login' && req.method === 'POST') {
      const body = await readBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const users = readJson(USERS_FILE);
      const u = users[email];
      if (!u) return send(res, 401, { error: 'Invalid email or password' });
      if (u.blocked) return send(res, 403, { error: 'This account has been blocked. Contact support.' });
      if (!verifyPassword(password, u)) return send(res, 401, { error: 'Invalid email or password' });
      if (u.passwordScheme !== 'scrypt') { Object.assign(u, passwordRecord(password)); writeJson(USERS_FILE, users); }
      const token = issueAuthToken(email);
      return send(res, 200, {
        session: { token, email },
        user: {
          id: u.id,
          email: u.email,
          name: u.name,
          trial: u.trial,
          trialEnds: u.trialEnds,
          plan: u.plan,
          planLabel: u.planLabel,
          planEnds: u.planEnds
        }
      });
    }

    if (pathname === '/api/auth/logout' && req.method === 'POST') {
      const header = String(req.headers.authorization || '');
      const token = header.startsWith('Bearer ') ? header.slice(7).trim() : parseCookies(req).hc_session;
      if (token) AUTH_SESSIONS.delete(token);
      return send(res, 200, { ok: true });
    }

    if (pathname === '/api/auth/me') {
      const email = authenticatedEmail(req);
      if (!email) return send(res, 401, { error: 'Sign in required.' });
      const users = readJson(USERS_FILE);
      const u = users[email];
      if (!u) return send(res, 404, { error: 'User not found' });
      return send(res, 200, {
        id: u.id,
        email: u.email,
        name: u.name,
        trial: u.trial,
        trialEnds: u.trialEnds,
        plan: u.plan,
        planLabel: u.planLabel,
        planEnds: u.planEnds
      });
    }

    // --- MarzPay payments ---
    if (pathname === '/api/payments/initiate' && req.method === 'POST') {
      const authenticatedUser = authenticatedEmail(req);
      if (!authenticatedUser) return send(res, 401, { error: 'Sign in before starting a payment.' });
      if (!MARZ_KEY || !MARZ_SECRET) {
        return send(res, 503, { error: 'MarzPay is not configured on the server' });
      }
      const body = await readBody(req);
      const planId = body.planId;
      const plan = PLANS.find((p) => p.id === planId);
      if (!plan) return send(res, 400, { error: 'Invalid plan' });
      const phone = normalizePhone(body.phone);
      if (!/^\+256\d{9}$/.test(phone)) {
        return send(res, 400, { error: 'Enter a valid Uganda phone number (e.g. 07XXXXXXXX)' });
      }
      const userId = authenticatedUser;

      const reference = crypto.randomUUID();
      const host = req.headers.host || `localhost:${PORT}`;
      const proto = (req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
      const callbackUrl =
        process.env.MARZPAY_CALLBACK_URL || `${proto}://${host}/api/payments/webhook`;

      const payload = {
        amount: plan.price,
        phone_number: phone,
        country: 'UG',
        reference,
        description: `HYPERCINEMA ${plan.label}`,
        callback_url: callbackUrl
      };

      // MarzPay sends the USSD/STK approval request to the supplied MTN/Airtel
      // number. Keep this server-to-server call short and never expose credentials.
      let mr;
      let result = {};
      const controller = new AbortController();
      const initiateTimer = setTimeout(() => controller.abort(), 20000);
      try {
        mr = await fetch(`${MARZ_API}/collect-money`, {
          method: 'POST',
          headers: {
            Authorization: `Basic ${MARZ_AUTH}`,
            'Content-Type': 'application/json',
            Accept: 'application/json'
          },
          body: JSON.stringify({ ...payload, currency: 'UGX', method: 'mobile_money' }),
          signal: controller.signal
        });
        result = await mr.json().catch(() => ({}));
      } catch (err) {
        const timeout = err && err.name === 'AbortError';
        return send(res, 502, { error: timeout
          ? 'MarzPay did not respond in time. Please check your phone before trying again.'
          : 'Could not connect to MarzPay. Please try again.' });
      } finally {
        clearTimeout(initiateTimer);
      }
      const transaction = result?.data?.transaction || result?.transaction || result?.data || {};
      const providerStatus = String(transaction.status || result?.status || '').toLowerCase();
      if (!mr.ok || providerStatus === 'error' || providerStatus === 'failed') {
        const msg = result.message || result.error ||
          (result.errors && JSON.stringify(result.errors)) || `MarzPay rejected the request (${mr.status})`;
        return send(res, mr.status >= 400 ? mr.status : 502, { error: msg });
      }
      if (!transaction.uuid && !transaction.reference && !result?.data?.collection) {
        return send(res, 502, { error: result.message || 'MarzPay did not confirm that the payment prompt was created. Please try again.' });
      }

      const payments = readJson(PAYMENTS_FILE);
      payments[reference] = {
        reference,
        uuid: transaction.uuid || null,
        userId,
        planId: plan.id,
        planLabel: plan.label,
        days: plan.days,
        amount: plan.price,
        phone,
        status: transaction.status || 'processing',
        createdAt: Date.now()
      };
      writeJson(PAYMENTS_FILE, payments);

      return send(res, 200, {
        ok: true,
        reference,
        status: payments[reference].status,
        message: result.message || 'Payment request sent. Check your phone for the MTN/Airtel Mobile Money PIN prompt and approve it to complete payment.',
        transaction: { uuid: transaction.uuid || null, status: payments[reference].status }
      });
    }

    if (pathname === '/api/payments/status') {
      const authenticatedUser = authenticatedEmail(req);
      if (!authenticatedUser) return send(res, 401, { error: 'Sign in required.' });
      const reference = searchParams.get('reference');
      if (!reference) return send(res, 400, { error: 'reference required' });
      const payments = readJson(PAYMENTS_FILE);
      const p = payments[reference];
      if (!p || p.userId !== authenticatedUser) return send(res, 404, { error: 'Payment not found' });

      // Optional live check with MarzPay when we have uuid
      if (p.uuid && p.status !== 'completed' && p.status !== 'success') {
        try {
          const tr = await fetch(`${MARZ_API}/collect-money/${p.uuid}`, {
            headers: { Authorization: `Basic ${MARZ_AUTH}`, Accept: 'application/json' }
          });
          if (tr.ok) {
            const tj = await tr.json();
            const st =
              tj?.data?.transaction?.status ||
              tj?.transaction?.status ||
              tj?.data?.status ||
              tj?.status ||
              p.status;
            p.status = st;
            // Provider status is informational only until its signed callback,
            // amount, currency and merchant-reference contract is verified.
            // Do not activate entitlements from an unverified status response.
            if (['completed', 'success', 'successful'].includes(String(st).toLowerCase())) {
              p.providerReportedStatus = st;
              p.status = 'awaiting_verification';
            }
            payments[reference] = p;
            writeJson(PAYMENTS_FILE, payments);
          }
        } catch (_) {}
      }

      let user = null;
      if (p.userId) {
        const users = readJson(USERS_FILE);
        const u = users[p.userId];
        if (u) {
          user = {
            id: u.id,
            email: u.email,
            name: u.name,
            trial: u.trial,
            trialEnds: u.trialEnds,
            plan: u.plan,
            planLabel: u.planLabel,
            planEnds: u.planEnds
          };
        }
      }
      return send(res, 200, { ...p, user });
    }

    if (pathname === '/api/payments/webhook' && (req.method === 'POST' || req.method === 'GET')) {
      // Never grant paid access from an unsigned or unverified callback.
      // Configure a provider-documented signature verifier before enabling this route.
      return send(res, 503, { error: 'Payment callbacks are disabled until the official MarzPay webhook signature and amount-verification contract is configured.' });
      const body = req.method === 'POST' ? await readBody(req) : {};
      // MarzPay may send different shapes; normalize
      const event = body.event_type || body.event || body.type || '';
      const data = body.data || body;
      const reference =
        body?.transaction?.reference ||
        data.reference ||
        data?.transaction?.reference ||
        body.reference ||
        searchParams.get('reference');
      const statusRaw =
        body?.transaction?.status ||
        data?.transaction?.status ||
        data?.status ||
        body.status ||
        (String(event).includes('completed') ? 'completed' : 'pending');

      if (reference) {
        const payments = readJson(PAYMENTS_FILE);
        const p = payments[reference] || { reference };
        p.status = statusRaw;
        p.webhookAt = Date.now();
        p.webhook = body;
        const done =
          String(statusRaw).toLowerCase() === 'completed' ||
          String(statusRaw).toLowerCase() === 'success' ||
          String(event).includes('completed');
        if (done && p.userId && p.planId && !p.applied) {
          const plan = PLANS.find((x) => x.id === p.planId);
          if (plan) {
            const user = applySubscription(p.userId, plan);
            p.applied = true;
            p.planEnds = user.planEnds;
            p.status = 'completed';
          }
        }
        payments[reference] = p;
        writeJson(PAYMENTS_FILE, payments);
      }
      return send(res, 200, { received: true });
    }

    if (pathname.startsWith('/api/ugmov/proxy/')) {
      return send(res, 503, { error: 'Generic provider proxy is disabled. Use the documented catalogue routes.' });
      const sub = pathname.replace('/api/ugmov/proxy', '') || '/';
      const q = searchParams.toString();
      const full = q ? `${sub}?${q}` : sub;
      const data = await ugmov(full);
      return send(res, 200, data);
    }

    return send(res, 404, { error: 'API route not found' });
  } catch (e) {
    return send(res, e.status || 500, { error: e.message || 'Server error' });
  }
}

function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  if (pathname === '/admin' || pathname === '/admin/') rel = '/admin/index.html';
  const clean = {
    '/movies': '/movies.html',
    '/series': '/series.html',
    '/pricing': '/pricing.html',
    '/about': '/about.html',
    '/privacy': '/privacy.html',
    '/login': '/login.html',
    '/register': '/register.html',
    '/live': '/live.html',
    '/adult': '/adult.html',
    '/non-translated': '/non-translated.html',
    '/profile': '/profile.html',
    '/watch': '/watch.html',
    '/title': '/title.html'
  };
  if (clean[rel]) rel = clean[rel];
  // /title/movie/id or /title/channel/id → title.html
  if (/^\/title\//.test(pathname)) rel = '/title.html';

  const filePath = path.normalize(path.join(PUBLIC, rel));
  if (!filePath.startsWith(PUBLIC)) return send(res, 403, 'Forbidden');

  fs.readFile(filePath, (err, data) => {
    if (err) {
      return fs.readFile(path.join(PUBLIC, 'index.html'), (e2, data2) => {
        if (e2) return send(res, 404, 'Not found');
        send(res, 200, data2, { 'Content-Type': 'text/html; charset=utf-8' });
      });
    }
    const ext = path.extname(filePath).toLowerCase();
    const isAsset = ['.css', '.js', '.png', '.jpg', '.jpeg', '.svg', '.webp', '.woff2', '.ico', '.webmanifest'].includes(ext);
    send(res, 200, data, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': isAsset ? 'public, max-age=86400, stale-while-revalidate=604800' : 'no-store'
    });
  });
}

ensureDataDir();

async function handleProviderRoute(req, res, pathname, searchParams) {
  if (req.method !== 'GET') return false;
  const idPath = (pattern) => {
    const match = pathname.match(pattern);
    return match ? decodeURIComponent(match[1]) : null;
  };

  // Provider media endpoints: keep the API key server-side.
  let id = idPath(/^\/movie\/([^/]+)$/);
  if (id) { return send(res, 200, await ugmov(`/movie/${encodeURIComponent(id)}`, { noCache: true })); }

  id = idPath(/^\/series\/([^/]+)$/);
  if (id) { return send(res, 200, await ugmov(`/series/${encodeURIComponent(id)}`, { noCache: true })); }

  id = idPath(/^\/search$/);
  if (pathname === '/search') {
    const q = (searchParams.get('q') || '').trim();
    return send(res, 200, await ugmov(`/search?q=${encodeURIComponent(q)}`, { noCache: true }));
  }

  if (pathname === '/dashboard') {
    return send(res, 200, await ugmov('/dashboard'));
  }

  // Provider's shorthand GET /:vid detail route (only IDs, never app page slugs).
  id = idPath(/^\/((?:sha|mv|vid)-[A-Za-z0-9_-]+)$/);
  if (id) return send(res, 200, await ugmov(`/${encodeURIComponent(id)}`, { noCache: true }));

  id = idPath(/^\/(?:stream|download|dl)\/([^/]+)$/);
  if (id) {
    const suffix = pathname.startsWith('/download/') ? 'download' : pathname.startsWith('/dl/') ? 'dl' : 'stream';
    const target = `${BASE}/${suffix}/${encodeURIComponent(id)}?apikey=${encodeURIComponent(KEY)}`;
    return handleStreamProxy(req, res, new URLSearchParams({ url: target }));
  }

  id = idPath(/^\/movie\/([^/]+)\/play$/);
  if (id) {
    const target = `${BASE}/stream/${encodeURIComponent(id)}?apikey=${encodeURIComponent(KEY)}`;
    return handleStreamProxy(req, res, new URLSearchParams({ url: target }));
  }

  if (pathname === '/api/football' || pathname === '/api/football/live' || pathname === '/api/football/upcoming') {
    const suffix = pathname.slice('/api/football'.length);
    const data = await ugmov(`/api/football${suffix}`, { noCache: true });
    return send(res, 200, data);
  }

  if (pathname === '/api/channels') {
    const data = await ugmov('/api/channels', { noCache: true });
    return send(res, 200, data);
  }
  id = idPath(/^\/api\/channels\/([^/]+)$/);
  if (id) return send(res, 200, await ugmov(`/api/channels/${encodeURIComponent(id)}`, { noCache: true }));

  const imgMatch = pathname.match(/^\/img\/([^/]+)\/([^/]+)$/);
  if (imgMatch) {
    const target = `${BASE}/img/${encodeURIComponent(imgMatch[1])}/${encodeURIComponent(imgMatch[2])}?apikey=${encodeURIComponent(KEY)}`;
    return handleStreamProxy(req, res, new URLSearchParams({ url: target }));
  }
  return false;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = decodeURIComponent(url.pathname);
  try {
    if (pathname === '/health' || pathname === '/healthz') {
      const healthy = !pgPool || !DATABASE_URL ? process.env.NODE_ENV !== 'production' || process.env.ALLOW_EPHEMERAL_STORAGE === 'true' : true;
      return send(res, healthy ? 200 : 503, { status: healthy ? 'ok' : 'degraded', service: 'hypercinema', database: pgPool ? 'connected' : 'not_configured' });
    }
    if (pathname.startsWith('/api/')) return handleApi(req, res, pathname, url.searchParams);
    const handled = await handleProviderRoute(req, res, pathname, url.searchParams);
    if (handled !== false) return;
  } catch (e) {
    return send(res, e.status || 502, { error: e.message || 'UG MOV route failed' });
  }
  return serveStatic(req, res, pathname);
});

initPostgres().then(() => server.listen(PORT, () => {
  console.log('');
  console.log('  HYPERCINEMA — Beyond the Screen');
  console.log('  http://localhost:' + PORT);
  console.log('  UG MOV API: ' + (KEY ? 'connected' : 'missing key'));
  console.log('  MarzPay:    ' + (MARZ_KEY ? 'configured' : 'not configured'));
  console.log('');
})).catch(err => {
  console.error('[startup] Database initialization failed:', err);
  process.exit(1);
});
