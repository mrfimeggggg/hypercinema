// HYPERCINEMA — Live TV (mockup: filters + neon channel cards)

let allChannels = [];
let activeFilter = 'all';

function normalizeCategory(cat) {
  const c = String(cat || '').toLowerCase();
  if (/foot|fifa|soccer|sport|madrid|bein/.test(c)) return 'football';
  if (/wrest|wwe|fight/.test(c)) return 'wrestling';
  if (/news|cnn|bbc|nile/.test(c)) return 'news';
  return 'other';
}

function channelCard(ch) {
  const title = escapeHtml(ch.title || 'Channel');
  const cat = escapeHtml(ch.category || 'Live');
  const poster = ch.poster || CONFIG.PLACEHOLDER;
  const id = encodeURIComponent(ch.id);
  const stream = encodeURIComponent(ch.streamUrl || '');
  const glow = normalizeCategory(ch.category);

  return `
    <article class="live-card live-glow-${glow}" data-id="${id}" data-type="channel" data-stream="${stream}" data-cat="${glow}" tabindex="0" role="button" aria-label="Watch ${title}">
      <button type="button" class="live-fav" aria-label="Save" data-fav="${id}">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.6l-1-1a5.5 5.5 0 0 0-7.8 7.8l1 1L12 21l7.8-7.6 1-1a5.5 5.5 0 0 0 0-7.8z"/></svg>
      </button>
      <div class="live-logo">
        <img src="${poster}" alt="" loading="lazy" decoding="async" onerror="this.src='${CONFIG.PLACEHOLDER}'">
      </div>
      <h3 class="live-name">${title}</h3>
      <p class="live-region">${cat}</p>
      <div class="live-now"><span class="live-now-dot"></span> LIVE NOW</div>
      <button type="button" class="live-watch-btn">
        <svg viewBox="0 0 24 24" width="14" height="14"><path fill="currentColor" d="M8 5v14l11-7z"/></svg>
        WATCH LIVE
      </button>
    </article>
  `;
}

function paintChannels() {
  const grid = document.getElementById('channel-grid');
  if (!grid) return;
  const items =
    activeFilter === 'all'
      ? allChannels
      : allChannels.filter((c) => normalizeCategory(c.category) === activeFilter);
  if (!items.length) {
    grid.innerHTML = '<p class="status" style="grid-column:1/-1">No channels in this category.</p>';
    return;
  }
  grid.innerHTML = items.map(channelCard).join('');
  bindChannelEvents(grid);
}

function bindChannelEvents(grid) {
  grid.querySelectorAll('.live-card').forEach((card) => {
    const play = () => {
      const id = decodeURIComponent(card.dataset.id);
      openDetail(id, 'channel');
    };
    card.addEventListener('click', (e) => {
      if (e.target.closest('[data-fav]')) return;
      play();
    });
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        play();
      }
    });
  });

  grid.querySelectorAll('[data-fav]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = decodeURIComponent(btn.dataset.fav);
      const saved = JSON.parse(localStorage.getItem('hypercinema_saved') || '[]');
      if (!saved.includes(id)) {
        saved.push(id);
        localStorage.setItem('hypercinema_saved', JSON.stringify(saved));
        btn.classList.add('saved');
      } else {
        localStorage.setItem('hypercinema_saved', JSON.stringify(saved.filter((x) => x !== id)));
        btn.classList.remove('saved');
      }
    });
    const id = decodeURIComponent(btn.dataset.fav);
    const saved = JSON.parse(localStorage.getItem('hypercinema_saved') || '[]');
    if (saved.includes(id)) btn.classList.add('saved');
  });
}

function initLiveFilters() {
  const bar = document.getElementById('live-filters');
  if (!bar) return;
  bar.querySelectorAll('.genre-chip, .filter-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeFilter = btn.dataset.filter || 'all';
      bar.querySelectorAll('.genre-chip, .filter-chip').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      paintChannels();
    });
  });
}

async function loadLive() {
  const status = document.getElementById('catalogue-status');
  const grid = document.getElementById('channel-grid');
  if (!grid) return;

  try {
    const data = await api('/live');
    allChannels = (data.results || []).filter((c) => c.enabled !== false);
    if (!allChannels.length) {
      if (status) {
        status.textContent = 'No live channels right now.';
        status.classList.add('error');
      }
      return;
    }
    if (status) status.classList.add('hidden');
    paintChannels();
  } catch (e) {
    if (status) {
      status.textContent = e.message;
      status.classList.add('error');
    }
  }
}

document.addEventListener('DOMContentLoaded', () => {
  initLiveFilters();
  loadLive();
});
