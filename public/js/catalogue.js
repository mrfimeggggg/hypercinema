// HYPERCINEMA — Movies / Series catalogue via /api

const pageType = document.body.dataset.page; // 'movies' | 'series'
let currentPage = 1;
let loading = false;
let hasMore = true;
let activeGenre = '';

const GENRES_MOVIE = [
  { id: '', label: 'All' },
  { id: '28', label: 'Action' },
  { id: '35', label: 'Comedy' },
  { id: '18', label: 'Drama' },
  { id: '27', label: 'Horror' },
  { id: '878', label: 'Sci-Fi' },
  { id: '53', label: 'Thriller' },
  { id: '16', label: 'Animation' },
  { id: '10749', label: 'Romance' }
];

const GENRES_TV = [
  { id: '', label: 'All' },
  { id: '10759', label: 'Action' },
  { id: '35', label: 'Comedy' },
  { id: '18', label: 'Drama' },
  { id: '80', label: 'Crime' },
  { id: '10765', label: 'Sci-Fi & Fantasy' },
  { id: '9648', label: 'Mystery' },
  { id: '16', label: 'Animation' }
];

function renderFilters() {
  const wrap = document.getElementById('filters');
  if (!wrap) return;
  const list = pageType === 'series' ? GENRES_TV : GENRES_MOVIE;
  wrap.innerHTML = list
    .map(
      (g) =>
        `<button type="button" class="filter-chip${g.id === activeGenre ? ' active' : ''}" data-genre="${g.id}">${g.label}</button>`
    )
    .join('');
  wrap.querySelectorAll('.filter-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeGenre = btn.dataset.genre;
      wrap.querySelectorAll('.filter-chip').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      loadCatalogue(true);
    });
  });
}

async function loadCatalogue(reset = false) {
  if (loading) return;
  const grid = document.getElementById('catalogue-grid');
  const status = document.getElementById('catalogue-status');
  const moreBtn = document.getElementById('load-more');

  loading = true;
  if (moreBtn) {
    moreBtn.disabled = true;
    moreBtn.textContent = 'Loading…';
  }
  if (reset) {
    currentPage = 1;
    hasMore = true;
    if (grid) grid.innerHTML = skeletonCards(12);
  }

  try {
    const endpoint = pageType === 'series' ? 'series' : 'movies';
    const qs = new URLSearchParams({ page: String(currentPage) });
    if (activeGenre) qs.set('genre', activeGenre);
    const data = await api(`/${endpoint}?${qs}`);
    const results = data.results || [];

    if (reset) grid.innerHTML = '';
    const frag = document.createElement('div');
    frag.innerHTML = results.map(createMovieCard).join('');
    while (frag.firstChild) grid.appendChild(frag.firstChild);
    bindCardClicks(grid);

    hasMore = currentPage < (data.totalPages || 1);
    if (status) status.classList.add('hidden');
    if (!results.length && currentPage === 1 && status) {
      status.textContent = 'Nothing found for this filter.';
      status.classList.remove('hidden', 'error');
    }
  } catch (err) {
    if (status) {
      status.textContent = err.message;
      status.classList.add('error');
      status.classList.remove('hidden');
    }
    hasMore = false;
  } finally {
    loading = false;
    if (moreBtn) {
      moreBtn.disabled = false;
      moreBtn.textContent = 'Load more';
      moreBtn.classList.toggle('hidden', !hasMore);
    }
  }
}

document.addEventListener('DOMContentLoaded', () => {
  renderFilters();
  loadCatalogue(true);
  document.getElementById('load-more')?.addEventListener('click', () => {
    currentPage++;
    loadCatalogue(false);
  });
});
