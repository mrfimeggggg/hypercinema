// HYPERCINEMA — client config + fast API cache
const CONFIG = {
  API_BASE: '/api',
  PLACEHOLDER:
    'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="400" height="600" viewBox="0 0 400 600"%3E%3Crect fill="%2314141f" width="400" height="600"/%3E%3Ctext x="50%25" y="50%25" fill="%236b6b80" font-family="system-ui" font-size="18" text-anchor="middle" dy=".3em"%3ENo poster%3C/text%3E%3C/svg%3E',
  CACHE_TTL_MS: 90 * 1000
};

const _apiCache = new Map();
const _inflight = new Map();

function isFileProtocol() {
  return location.protocol === 'file:';
}

function AuthTokenHeader() {
  try { const session = JSON.parse(localStorage.getItem('hypercinema_session') || 'null'); return session?.token ? { Authorization: `Bearer ${session.token}` } : {}; } catch { return {}; }
}

async function api(path, opts = {}) {
  if (isFileProtocol()) {
    throw new Error('Open the app via the Node server: run  node server.js  then visit http://localhost:3000');
  }

  const useCache = opts.cache !== false && !opts.method;
  const key = path;

  if (useCache) {
    const hit = _apiCache.get(key);
    if (hit && Date.now() - hit.at < CONFIG.CACHE_TTL_MS) return hit.data;
    if (_inflight.has(key)) return _inflight.get(key);
  }

  const run = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 52000);
    let res;
    try {
      res = await fetch(`${CONFIG.API_BASE}${path}`, {
        method: opts.method || 'GET',
        signal: controller.signal,
        headers: { ...(opts.body ? { 'Content-Type': 'application/json' } : {}), ...(AuthTokenHeader()) },
        body: opts.body ? JSON.stringify(opts.body) : undefined
      });
    } catch (error) {
      if (error.name === 'AbortError') throw new Error('The media server is taking too long to respond. Please try again in a moment.');
      throw error;
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) {
      let msg = `Request failed (${res.status})`;
      try {
        const body = await res.json();
        if (body.error) msg = body.error;
      } catch (_) {}
      throw new Error(msg);
    }
    const data = await res.json();
    if (useCache) _apiCache.set(key, { at: Date.now(), data });
    return data;
  })();

  if (useCache) {
    _inflight.set(key, run);
    try {
      return await run;
    } finally {
      _inflight.delete(key);
    }
  }
  return run;
}

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
