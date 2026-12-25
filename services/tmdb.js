const fetch = require('node-fetch');

const BASE = 'https://api.themoviedb.org/3';
const KEY = () => process.env.TMDB_API_KEY || '';

async function tmdb(path) {
  const sep = path.includes('?') ? '&' : '?';
  const url = `${BASE}${path}${sep}api_key=${KEY()}`;
  const res = await fetch(url);
  if (!res.ok) {
    const err = new Error(`TMDB ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

function mapMovie(m, mediaType = 'movie') {
  return {
    id: m.id,
    title: m.title || m.name,
    overview: m.overview || '',
    poster: m.poster_path ? `https://image.tmdb.org/t/p/w500${m.poster_path}` : null,
    backdrop: m.backdrop_path ? `https://image.tmdb.org/t/p/w1280${m.backdrop_path}` : null,
    year: (m.release_date || m.first_air_date || '').slice(0, 4) || null,
    rating: m.vote_average ? Number(m.vote_average).toFixed(1) : null,
    type: mediaType,
    source: 'tmdb'
  };
}

module.exports = { tmdb, mapMovie };
