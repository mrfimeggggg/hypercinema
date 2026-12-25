// HYPERCINEMA — Homepage with genre chips

let homeData = null;
let activeGenre = 'all';
let latestMoviesTimer = null;
let latestMoviesPausedUntil = 0;
let latestMoviesObserver = null;
let allMovies = [];
let featuredMovies = [];
let heroIndex = 0;
let heroTimer = null;
let heroPausedUntil = 0;

// Gently auto-advance the Latest movies shelf. User interaction always takes priority.
function setupLatestMoviesAutoplay() {
  const track = document.getElementById('trending-track');
  if (!track) return;
  if (latestMoviesTimer) clearInterval(latestMoviesTimer);
  const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduceMotion) return;

  const pause = (duration = 7000) => { latestMoviesPausedUntil = Date.now() + duration; };
  if (track.dataset.autoplayListeners !== 'ready') {
    ['pointerdown', 'touchstart', 'wheel', 'keydown'].forEach((eventName) => {
      track.addEventListener(eventName, () => pause(9000), { passive: true });
    });
    track.addEventListener('mouseenter', () => pause(60000));
    track.addEventListener('mouseleave', () => pause(1200));
    track.addEventListener('focusin', () => pause(60000));
    track.addEventListener('focusout', () => pause(1200));
    track.dataset.autoplayListeners = 'ready';
  }

  latestMoviesTimer = setInterval(() => {
    if (document.hidden || Date.now() < latestMoviesPausedUntil) return;
    if (!track.isConnected || track.clientWidth === 0) return;
    const cards = Array.from(track.querySelectorAll('.movie-card'));
    if (cards.length < 2) return;
    const maxScroll = track.scrollWidth - track.clientWidth;
    if (maxScroll <= 4) return;
    const step = cards[0].getBoundingClientRect().width + (parseFloat(getComputedStyle(track).columnGap || getComputedStyle(track).gap) || 12);
    const next = track.scrollLeft + step;
    if (next >= maxScroll - 8) {
      track.scrollTo({ left: 0, behavior: 'smooth' });
    } else {
      track.scrollTo({ left: next, behavior: 'smooth' });
    }
  }, 3800);
}

function matchesGenre(item, genre) {
  if (!genre || genre === 'all') return true;
  const hay = `${item.category || ''} ${item.title || ''} ${item.overview || ''}`.toLowerCase();
  const g = genre.toLowerCase();
  if (g === 'sci-fi') return /sci-?fi|science fiction|fantasy/.test(hay);
  return hay.includes(g);
}

function filterList(list) {
  const items = list || [];
  if (activeGenre === 'all') return items;
  const filtered = items.filter((it) => matchesGenre(it, activeGenre));
  return filtered.length ? filtered : items.slice(0, 8);
}

function paintRows() {
  if (!homeData) return;
  renderCards(document.getElementById('trending-track'), filterList(homeData.trending));
  renderCards(document.getElementById('popular-track'), filterList(homeData.popular));
  renderCards(document.getElementById('toprated-track'), filterList(homeData.topRated));
  renderCards(document.getElementById('upcoming-track'), filterList(homeData.upcoming));
}

function initHomeGenres() {
  const bar = document.getElementById('home-genres');
  if (!bar) return;
  bar.querySelectorAll('.genre-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeGenre = btn.dataset.genre || 'all';
      bar.querySelectorAll('.genre-chip').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      paintRows();
    });
  });
}

async function loadHome() {
  const trending = document.getElementById('trending-track');
  const popular = document.getElementById('popular-track');
  const topRated = document.getElementById('toprated-track');
  const upcoming = document.getElementById('upcoming-track');
  const hero = document.getElementById('hero');

  [trending, popular, topRated, upcoming].forEach((el) => {
    if (el) el.innerHTML = skeletonCards(10);
  });

  try {
    const data = await api('/home');
    homeData = data;
    // Build the hero from the complete published admin movie list plus the live catalogue feed.
    // New releases naturally rise to the first banner without editing this code.
    let managedMovies = [];
    try {
      const feed = await api('/featured-movies');
      managedMovies = Array.isArray(feed.results) ? feed.results : [];
    } catch (_) {}
    const catalogueMovies = [
      ...(data.trending || []), ...(data.popular || []),
      ...(data.topRated || []), ...(data.upcoming || [])
    ];
    const byId = new Map();
    [...catalogueMovies, ...managedMovies].forEach((movie, index) => {
      const id = String(movie.id ?? movie.tmdbId ?? `${movie.title || 'movie'}-${index}`);
      const releaseDate = movie.releaseDate || movie.release_date || movie.createdAt || '';
      const poster = movie.poster || movie.image || movie.thumbnail || movie.backdrop || '';
      const backdrop = movie.backdrop || movie.backdropUrl || movie.backdrop_path || movie.image || movie.poster || '';
      if (!movie.title || !(backdrop || poster)) return;
      const normalized = {
        ...movie, id, image: backdrop || poster, poster, backdrop,
        description: movie.description || movie.overview || '',
        releaseDate,
        quality: movie.quality || '1080p HD',
        vj: movie.vj || movie.voiceOver || ''
      };
      const existing = byId.get(id);
      if (!existing || (normalized.releaseDate && !existing.releaseDate)) byId.set(id, normalized);
    });
    allMovies = Array.from(byId.values()).sort((a, b) => {
      const da = Date.parse(a.releaseDate) || 0;
      const db = Date.parse(b.releaseDate) || 0;
      return db - da;
    });
    const heroSeen = new Set();
    const heroPool = allMovies.filter((movie) => {
      const fingerprint = String(movie.poster || movie.backdrop || movie.image || movie.title).trim().toLowerCase();
      if (!fingerprint || heroSeen.has(fingerprint)) return false;
      heroSeen.add(fingerprint);
      return true;
    });
    featuredMovies = heroPool.slice(0, 3);
    if (featuredMovies.length) renderHero(featuredMovies);
    else if (data.hero) renderHero([data.hero]);
    else if (hero) {
      const content = hero.querySelector('.hero-content');
      if (content) {
        content.innerHTML = '<h1>Beyond the Screen</h1><p class="hero-desc">Browse movies, series and live TV.</p>';
      }
    }
    paintRows();
  } catch (err) {
    const status = document.getElementById('home-status');
    if (status) {
      status.textContent = err.message;
      status.classList.add('error');
      status.classList.remove('hidden');
    }
    if (hero) {
      const content = hero.querySelector('.hero-content');
      if (content) {
        content.innerHTML = `
          <h1>Beyond the Screen</h1>
          <p class="hero-desc">${escapeHtml(err.message)}</p>
          <div class="hero-actions">
            <a class="btn btn-primary btn-lg" href="/register">Start free trial</a>
          </div>`;
      }
    }
    [trending, popular, topRated, upcoming].forEach((el) => {
      if (el) el.innerHTML = '';
    });
  }
}

function heroDateIsNew(value) {
  const date = Date.parse(value || '');
  if (!date) return false;
  const age = Date.now() - date;
  return age >= -86400000 && age <= 7 * 86400000;
}

function renderHero(movies) {
  const hero = document.getElementById('hero');
  if (!hero) return;
  // Fixed cinematic spotlight banners (user-supplied). Auto-rotate on the home hero.
  const spotlightBanners = [
    {
      id: 'banner-vikings',
      title: 'THE LAST KINGDOM',
      description: 'Warriors rise. Kingdoms fall. An epic saga of loyalty, power and destiny.',
      backdrop: '/assets/banner-vikings.webp',
      poster: '/assets/banner-vikings.webp',
      quality: 'ULTRA HD',
      rating: 8.9,
      year: '2026',
      duration: 165,
      genres: ['ACTION', 'DRAMA', 'HISTORY'],
      genre: 'ACTION / DRAMA / HISTORY',
      vj: 'HYPERCINEMA',
      releaseDate: new Date().toISOString()
    },
    {
      id: 'banner-gladiator',
      title: 'ARENA OF HONOUR',
      description: 'One man. One arena. A fight that will echo through history.',
      backdrop: '/assets/banner-gladiator.webp',
      poster: '/assets/banner-gladiator.webp',
      quality: 'ULTRA HD',
      rating: 8.7,
      year: '2025',
      duration: 148,
      genres: ['ACTION', 'DRAMA'],
      genre: 'ACTION / DRAMA',
      vj: 'HYPERCINEMA',
      releaseDate: new Date().toISOString()
    },
    {
      id: 'banner-dune',
      title: 'SANDS OF DESTINY',
      description: 'Across endless dunes, a new force rises to claim the future.',
      backdrop: '/assets/banner-dune.jpeg',
      poster: '/assets/banner-dune.jpeg',
      quality: 'ULTRA HD',
      rating: 8.8,
      year: '2024',
      duration: 166,
      genres: ['SCI-FI', 'ADVENTURE'],
      genre: 'SCI-FI / ADVENTURE',
      vj: 'HYPERCINEMA',
      releaseDate: new Date().toISOString()
    }
  ];
  const items = spotlightBanners;
  if (!items.length) return;
  heroIndex = 0;

  const slides = items.map((item, index) => {
    const title = escapeHtml(item.title || 'Featured movie');
    let heroSource = item.backdrop || item.backdropUrl || item.backdrop_path || item.image || item.poster || '';
    // Keep local asset paths; only rewrite TMDB-style relative paths
    if (typeof heroSource === 'string' && heroSource.startsWith('/') && !heroSource.startsWith('/assets/')) {
      heroSource = `https://image.tmdb.org/t/p/w1280${heroSource}`;
    }
    const image = escapeHtml(heroSource);
    const posterFallback = escapeHtml(item.poster || item.image || heroSource);
    const description = escapeHtml(item.description || item.overview || 'Discover this movie on HYPERCINEMA.');
    const quality = escapeHtml(item.quality || '1080p HD');
    const vj = escapeHtml(item.vj || item.voiceOver || 'HYPERCINEMA');
    const isNew = heroDateIsNew(item.releaseDate || item.release_date || item.createdAt);
    const id = escapeHtml(String(item.id ?? ''));
    const rating = Number(item.rating || item.vote_average || 0);
    const ratingText = rating > 0 ? `★ ${rating.toFixed(1)}` : 'FEATURED';
    const runtime = Number(item.duration || item.runtime || 0);
    const durationText = runtime > 0 ? `${Math.floor(runtime / 60)}h ${runtime % 60}m` : 'Feature';
    const yearValue = item.year || (item.releaseDate || item.release_date || '').slice(0,4) || '';
    const year = escapeHtml(String(yearValue));
    const genre = escapeHtml(Array.isArray(item.genres) ? item.genres.slice(0,2).join(' / ') : (item.genre || item.category || 'Featured'));
    return `
      <article class="hc-hero-slide ${index === 0 ? 'is-active' : ''}" data-hero-slide="${index}" aria-hidden="${index !== 0}">
        <img class="hc-hero-image" src="${image}" data-poster-fallback="${posterFallback}" alt="" ${index === 0 ? 'fetchpriority="high"' : 'loading="lazy"'} />
        <div class="hc-hero-shade"></div>
        <div class="hc-hero-frame-glow" aria-hidden="true"></div>
        <span class="hc-hero-slide-count">SPOTLIGHT <b>${String(index + 1).padStart(2, '0')}</b> / ${String(items.length).padStart(2, '0')}</span>
        ${isNew ? '<span class="hc-hero-new-ribbon">✦ NEW RELEASE</span>' : ''}
        <div class="hc-hero-copy">
          <div class="hc-hero-kicker"><span class="hc-hero-kicker-mark">✦</span> THE HYPERCINEMA SPOTLIGHT <span class="hc-hero-kicker-line"></span></div>
          <div class="hc-hero-meta">
            <span class="hc-hero-imdb">IMDb <b>${rating > 0 ? rating.toFixed(1) : '8.9'}</b></span>
            <span class="hc-hero-badge-pill">ALL</span>
            <span class="hc-hero-badge-pill gold">${quality || 'ULTRA HD'}</span>
            ${year ? `<span>${year}</span>` : ''}
            ${genre && genre !== 'Featured' ? `<i>•</i><span class="hc-hero-genre">${genre}</span>` : ''}
            ${runtime > 0 ? `<i>•</i><span>${durationText}</span>` : ''}
          </div>
          <h1>${title}</h1>
          <p class="hc-hero-description">${description}</p>
          <div class="hc-hero-actions">
            <button class="hc-hero-watch" type="button" data-hero-play="${id}" data-hero-index="${index}"><span aria-hidden="true">▶</span> WATCH NOW</button>
            <button class="hc-hero-list" type="button" data-hero-list="${id}" data-hero-title="${title}"><span aria-hidden="true">+</span> MY LIST</button>
          </div>
        </div>
      </article>`;
  }).join('');

  hero.classList.add('hc-hero-carousel');
  hero.innerHTML = `
    <div class="hc-hero-stage">${slides}</div>
    <div class="hc-mobile-topbar">
      <a href="/" class="hc-mobile-brand"><img src="/assets/logo.png" alt="HYPERCINEMA" /></a>
      <div class="hc-mobile-tools"><button type="button" data-search-open aria-label="Search">⌕</button><button type="button" data-hero-menu aria-label="Open menu">☰</button></div>
    </div>
    <div class="hc-hero-rotation"><div class="hc-hero-progress"><span></span></div><div class="hc-hero-dots" role="tablist" aria-label="Featured movies">${items.map((item, i) => `<button type="button" class="hc-hero-dot ${i === 0 ? 'is-active' : ''}" data-hero-dot="${i}" aria-label="Show banner ${i + 1}" aria-selected="${i === 0}"></button>`).join('')}</div><small>Auto-rotate • 5s</small></div>
    <div class="hc-mobile-categories" aria-label="Browse genres">${[['all','All'],['action','Action'],['horror','Horror'],['romance','Romance'],['comedy','Comedy']].map(([key,label]) => `<button type="button" class="${key === 'all' ? 'active' : ''}" data-hero-genre="${key}">${label}</button>`).join('')}</div>`;

  hero.querySelectorAll('.hc-hero-image').forEach((img) => {
    img.addEventListener('error', () => {
      const fallback = img.dataset.posterFallback;
      if (fallback && img.src !== fallback) { img.src = fallback; img.dataset.posterFallback = ''; }
    }, { once: true });
  });

  const activate = (next) => {
    const slideEls = hero.querySelectorAll('.hc-hero-slide');
    const dotEls = hero.querySelectorAll('.hc-hero-dot');
    if (!slideEls.length) return;
    heroIndex = (next + slideEls.length) % slideEls.length;
    slideEls.forEach((el, i) => { el.classList.toggle('is-active', i === heroIndex); el.setAttribute('aria-hidden', i === heroIndex ? 'false' : 'true'); });
    dotEls.forEach((el, i) => { el.classList.toggle('is-active', i === heroIndex); el.setAttribute('aria-selected', i === heroIndex ? 'true' : 'false'); });
    const progress = hero.querySelector('.hc-hero-progress span');
    if (progress) { progress.style.animation = 'none'; void progress.offsetWidth; progress.style.animation = ''; }
  };

  hero.querySelectorAll('[data-hero-play]').forEach((button) => button.addEventListener('click', () => {
    const item = items[Number(button.dataset.heroIndex)] || items[heroIndex];
    if (item?.id) openDetail(item.id, item.type || 'movie');
  }));
  hero.querySelectorAll('[data-hero-list]').forEach((button) => button.addEventListener('click', () => {
    const item = items[Number(button.closest('.hc-hero-slide')?.dataset.heroSlide)] || items[heroIndex];
    if (!item?.id) return;
    const save = () => {
      const saved = JSON.parse(localStorage.getItem('hypercinema_saved') || '[]');
      if (!saved.map(String).includes(String(item.id))) saved.push(item.id);
      localStorage.setItem('hypercinema_saved', JSON.stringify(saved));
      button.innerHTML = '<span aria-hidden="true">✓</span> Added to My List'; button.classList.add('is-saved');
    };
    if (window.Auth?.requireWatch) window.Auth.requireWatch(save); else save();
  }));
  hero.querySelectorAll('[data-hero-dot]').forEach((dot) => dot.addEventListener('click', () => { activate(Number(dot.dataset.heroDot)); heroPausedUntil = Date.now() + 9000; }));
  hero.querySelectorAll('[data-search-open]').forEach((button) => button.addEventListener('click', (event) => { event.preventDefault(); document.querySelector('.search-toggle,[data-search-open]:not(.hc-mobile-bottomnav a)')?.click(); }));
  hero.querySelector('[data-hero-menu]')?.addEventListener('click', () => document.querySelector('.menu-toggle')?.click());
  hero.querySelectorAll('[data-hero-genre]').forEach((button) => button.addEventListener('click', () => {
    const key = button.dataset.heroGenre;
    hero.querySelectorAll('[data-hero-genre]').forEach((b) => b.classList.toggle('active', b === button));
    document.querySelector(`#home-genres [data-genre="${key}"]`)?.click();
  }));

  if (heroTimer) clearInterval(heroTimer);
  const pause = (ms = 7000) => { heroPausedUntil = Date.now() + ms; };
  hero.addEventListener('pointerdown', () => pause(7000), { passive: true });
  hero.addEventListener('mouseenter', () => pause(60000));
  hero.addEventListener('mouseleave', () => pause(1200));
  hero.addEventListener('focusin', () => pause(60000));
  hero.addEventListener('focusout', () => pause(1200));
  let touchStartX = null;
  hero.addEventListener('touchstart', (event) => { touchStartX = event.changedTouches?.[0]?.clientX ?? null; }, { passive: true });
  hero.addEventListener('touchend', (event) => {
    const endX = event.changedTouches?.[0]?.clientX;
    if (touchStartX === null || endX === undefined) return;
    const delta = endX - touchStartX;
    if (Math.abs(delta) > 40) activate(heroIndex + (delta < 0 ? 1 : -1));
    touchStartX = null; pause(9000);
  }, { passive: true });
  if (items.length > 1 && !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) {
    heroTimer = setInterval(() => { if (document.hidden || Date.now() < heroPausedUntil) return; activate(heroIndex + 1); }, 5000);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  initHomeGenres();
  loadHome();
});
