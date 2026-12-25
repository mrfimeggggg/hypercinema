const express = require('express');
const { tmdb, mapMovie } = require('../services/tmdb');
const { ugmov, tryPaths, CANDIDATES } = require('../services/ugmov');

const router = express.Router();

router.get('/health', (req, res) => {
  res.json({
    ok: true,
    service: 'HYPERCINEMA',
    ugmovConfigured: Boolean(process.env.UGMOV_API_KEY),
    tmdbConfigured: Boolean(process.env.TMDB_API_KEY),
    time: new Date().toISOString()
  });
});

/** Home feed — TMDB until UG MOV paths are confirmed */
router.get('/home', async (req, res) => {
  try {
    const [trending, popular, top, upcoming] = await Promise.all([
      tmdb('/trending/all/week'),
      tmdb('/movie/popular'),
      tmdb('/movie/top_rated'),
      tmdb('/movie/upcoming')
    ]);

    const mapList = (data, type) =>
      (data.results || [])
        .filter((x) => x.poster_path)
        .slice(0, 16)
        .map((x) => mapMovie(x, x.media_type || type));

    res.json({
      source: 'tmdb',
      hero: mapList(trending, 'movie')[0] || null,
      trending: mapList(trending, 'movie'),
      popular: mapList(popular, 'movie'),
      topRated: mapList(top, 'movie'),
      upcoming: mapList(upcoming, 'movie')
    });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || 'Failed to load home' });
  }
});

router.get('/movies', async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page || '1', 10));
    const genre = req.query.genre || '';
    const path = genre
      ? `/discover/movie?with_genres=${encodeURIComponent(genre)}&sort_by=popularity.desc&page=${page}`
      : `/movie/popular?page=${page}`;
    const data = await tmdb(path);
    res.json({
      source: 'tmdb',
      page: data.page,
      totalPages: Math.min(data.total_pages || 1, 20),
      results: (data.results || []).filter((m) => m.poster_path).map((m) => mapMovie(m, 'movie'))
    });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || 'Failed to load movies' });
  }
});

router.get('/series', async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page || '1', 10));
    const genre = req.query.genre || '';
    const path = genre
      ? `/discover/tv?with_genres=${encodeURIComponent(genre)}&sort_by=popularity.desc&page=${page}`
      : `/tv/popular?page=${page}`;
    const data = await tmdb(path);
    res.json({
      source: 'tmdb',
      page: data.page,
      totalPages: Math.min(data.total_pages || 1, 20),
      results: (data.results || []).filter((m) => m.poster_path).map((m) => mapMovie(m, 'tv'))
    });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || 'Failed to load series' });
  }
});

router.get('/search', async (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    if (q.length < 2) return res.json({ results: [] });
    const data = await tmdb(`/search/multi?query=${encodeURIComponent(q)}&page=1`);
    const results = (data.results || [])
      .filter((r) => (r.media_type === 'movie' || r.media_type === 'tv') && r.poster_path)
      .slice(0, 16)
      .map((r) => mapMovie(r, r.media_type));
    res.json({ results });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || 'Search failed' });
  }
});

router.get('/title/:type/:id', async (req, res) => {
  try {
    const type = req.params.type === 'tv' ? 'tv' : 'movie';
    const id = req.params.id;
    const [data, videos] = await Promise.all([
      tmdb(`/${type}/${id}`),
      tmdb(`/${type}/${id}/videos`)
    ]);
    const trailer =
      (videos.results || []).find((v) => v.site === 'YouTube' && v.type === 'Trailer') ||
      (videos.results || []).find((v) => v.site === 'YouTube');

    res.json({
      source: 'tmdb',
      id: data.id,
      title: data.title || data.name,
      overview: data.overview || '',
      poster: data.poster_path ? `https://image.tmdb.org/t/p/w500${data.poster_path}` : null,
      backdrop: data.backdrop_path ? `https://image.tmdb.org/t/p/w1280${data.backdrop_path}` : null,
      year: (data.release_date || data.first_air_date || '').slice(0, 4) || null,
      runtime: data.runtime || (data.episode_run_time && data.episode_run_time[0]) || null,
      rating: data.vote_average ? Number(data.vote_average).toFixed(1) : null,
      genres: (data.genres || []).map((g) => g.name),
      type,
      trailer: trailer ? `https://www.youtube.com/watch?v=${trailer.key}` : null,
      // Placeholders for UG MOV stream/download when endpoints are known
      streamUrl: null,
      downloadUrl: null
    });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || 'Title not found' });
  }
});

/** Plans (static product config) */
router.get('/plans', (req, res) => {
  res.json({
    trialDays: 1,
    currency: 'UGX',
    plans: [
      { id: '1d', label: '1 Day Pass', days: 1, price: 990 },
      { id: '3d', label: '3 Day Pass', days: 3, price: 1700 },
      { id: '7d', label: '7 Day Pass', days: 7, price: 4500 },
      { id: '14d', label: '14 Day Pass', days: 14, price: 9000 },
      { id: '30d', label: 'Monthly', days: 30, price: 11500, featured: true },
      { id: '3m', label: '3 Months', days: 90, price: 23000 },
      { id: '6m', label: '6 Months', days: 180, price: 55000 },
      { id: '1y', label: 'Yearly', days: 365, price: 99000, best: true }
    ]
  });
});

/**
 * UG MOV probe — tries known path candidates for a category.
 * GET /api/ugmov/probe/:category  (movies|series|live|adult|nonTranslated)
 */
router.get('/ugmov/probe/:category', async (req, res) => {
  const cat = req.params.category;
  const paths = CANDIDATES[cat];
  if (!paths) {
    return res.status(400).json({ error: 'Unknown category', allowed: Object.keys(CANDIDATES) });
  }
  const result = await tryPaths(paths);
  res.status(result.ok ? 200 : 404).json(result);
});

/**
 * Generic UG MOV proxy — only path under /api/ugmov/proxy/*
 * Example: /api/ugmov/proxy/api/v1/movies
 * Keeps the API key on the server.
 */
router.all('/ugmov/proxy/*', async (req, res) => {
  const subPath = '/' + (req.params[0] || '');
  try {
    const result = await ugmov(subPath, {
      method: req.method,
      body: ['POST', 'PUT', 'PATCH'].includes(req.method) ? req.body : undefined,
      deviceId: req.headers['x-device-id'] || 'hypercinema-web'
    });
    if (typeof result.data === 'string') {
      res.status(result.status).type(result.headers.contentType || 'text/plain').send(result.data);
    } else {
      res.status(result.status).json(result.data);
    }
  } catch (e) {
    res.status(502).json({ error: e.message || 'UG MOV proxy failed' });
  }
});

/**
 * Category endpoints preferred by the product.
 * Today: TMDB for movies/series; UG MOV probe for live/adult/non-translated.
 * When UG MOV returns data, prefer it.
 */
async function categoryHandler(ugmovKey, tmdbFallback) {
  return async (req, res) => {
    try {
      if (CANDIDATES[ugmovKey]) {
        const ug = await tryPaths(CANDIDATES[ugmovKey]);
        if (ug.ok) {
          return res.json({ source: 'ugmov', path: ug.path, data: ug.data });
        }
      }
      if (typeof tmdbFallback === 'function') {
        return tmdbFallback(req, res);
      }
      res.status(503).json({
        error: 'UG MOV endpoints not confirmed yet',
        hint: 'Update services/ugmov.js CANDIDATES with official paths, or call /api/ugmov/proxy/<path>'
      });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  };
}

router.get('/live', categoryHandler('live'));
router.get('/adult', categoryHandler('adult'));
router.get('/non-translated', categoryHandler('nonTranslated'));

module.exports = router;
