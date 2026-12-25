/**
 * UG MOV API client (server-side).
 * Base + key from env. Paths are configurable because provider docs are private.
 */
const base = () => (process.env.UGMOV_API_URL || 'https://movapi.ugbigbrands.com').replace(/\/$/, '');
const key = () => process.env.UGMOV_API_KEY || '';

async function ugmov(path, options = {}) {
  if (!key()) throw new Error('UGMOV_API_KEY is not configured on the server.');
  const url = path.startsWith('http') ? path : `${base()}${path.startsWith('/') ? path : `/${path}`}`;
  const headers = {
    Accept: 'application/json',
    'x-api-key': key(),
    'X-API-Key': key(),
    Authorization: `Bearer ${key()}`,
    'x-device-id': options.deviceId || 'hypercinema-web',
    ...(options.headers || {})
  };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), Number(options.timeoutMs) || 15000);
  let res;
  try {
    res = await fetch(url, {
      method: options.method || 'GET',
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
      redirect: 'error'
    });
  } finally { clearTimeout(timeout); }

  const contentType = res.headers.get('content-type') || '';
  let data;
  if (contentType.includes('application/json')) {
    data = await res.json();
  } else {
    data = await res.text();
  }

  return {
    status: res.status,
    ok: res.ok,
    data,
    headers: {
      contentType,
      contentLength: res.headers.get('content-length')
    }
  };
}

/**
 * Try common catalogue path patterns. Returns first successful JSON list-like response.
 * Update CANDIDATES once you have official docs from the API provider.
 */
const CANDIDATES = {
  movies: [
    '/api/v1/movies',
    '/api/movies',
    '/api/v1/content?type=movie',
    '/api/v1/catalog?type=movies'
  ],
  series: [
    '/api/v1/series',
    '/api/v1/tv',
    '/api/series',
    '/api/v1/content?type=series'
  ],
  live: [
    '/api/v1/live',
    '/api/v1/live-tv',
    '/api/v1/channels',
    '/api/live'
  ],
  adult: [
    '/api/v1/adult',
    '/api/v1/18',
    '/api/adult'
  ],
  nonTranslated: [
    '/api/v1/non-translated',
    '/api/v1/nontranslated',
    '/api/v1/local',
    '/api/non-translated'
  ]
};

async function tryPaths(paths) {
  const attempts = [];
  for (const p of paths) {
    try {
      const result = await ugmov(p);
      attempts.push({ path: p, status: result.status, ok: result.ok });
      if (result.ok && result.data && typeof result.data === 'object') {
        return { ...result, path: p, attempts };
      }
    } catch (e) {
      attempts.push({ path: p, error: e.message });
    }
  }
  return { ok: false, status: 404, data: { error: 'No matching UG MOV endpoint', attempts }, attempts };
}

module.exports = { ugmov, tryPaths, CANDIDATES, base, key };
