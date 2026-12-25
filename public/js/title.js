// HYPERCINEMA — full-page title detail (mockup-style)

let titleData = null;

function parseRoute() {
  // /title/movie/sha-123 or ?type=&id=
  const path = location.pathname.replace(/\.html$/, '');
  const m = path.match(/\/title\/([^/]+)\/(.+)$/);
  if (m) return { type: decodeURIComponent(m[1]), id: decodeURIComponent(m[2]) };
  const q = new URLSearchParams(location.search);
  if (q.get('id')) return { type: q.get('type') || 'movie', id: q.get('id') };
  return null;
}

function renderDetail(data) {
  titleData = data;
  const root = document.getElementById('title-root');
  const poster = data.backdrop || data.poster || CONFIG.PLACEHOLDER;
  const title = escapeHtml(data.title || 'Untitled');
  const overview = escapeHtml(data.overview || '');
  const rating = data.rating ? escapeHtml(String(data.rating)) : '';
  const duration = data.duration ? escapeHtml(String(data.duration)) : '';
  const size = data.size ? escapeHtml(String(data.size)) : '';
  const vj = data.vj ? escapeHtml(String(data.vj)) : '';
  const cat = data.category ? escapeHtml(String(data.category)) : '';
  const isLive = data.type === 'channel';

  document.title = `${data.title || 'Title'} — HYPERCINEMA`;

  root.innerHTML = `
    <div class="title-hero">
      <img class="title-hero-img" src="${escapeHtml(poster)}" alt="" onerror="this.src='${CONFIG.PLACEHOLDER}'">
      <div class="title-hero-fade"></div>
      ${isLive || data.type === 'movie' ? `<div class="title-trending-badge"><span>🔥</span> ${isLive ? 'LIVE NOW' : 'TRENDING NOW'}</div>` : ''}
    </div>

    <div class="title-content">
      <h1 class="title-name">${title}</h1>
      <div class="title-stats">
        ${rating ? `<span class="title-stat"><span class="star">★</span> ${rating}</span>` : ''}
        ${duration ? `<span class="title-stat">⏱ ${duration}</span>` : ''}
        ${rating && !String(data.rating).includes('p') ? '' : rating && String(data.rating).match(/p|HD/i) ? `<span class="title-quality">${rating}</span>` : ''}
        ${data.rating && String(data.rating).match(/p|HD/i) ? '' : (data.quality ? `<span class="title-quality">${escapeHtml(String(data.quality))}</span>` : '<span class="title-quality">1080p HD</span>')}
      </div>
      <div class="title-submeta">
        ${vj ? `<span>${vj}</span>` : ''}
        ${cat ? `<span class="title-cat">📁 ${cat}</span>` : ''}
      </div>
      ${size || cat ? `<p class="title-tags">${[cat && !vj ? cat : '', size].filter(Boolean).map(escapeHtml).join(' · ')}</p>` : ''}
      <p class="title-overview">${overview || (isLive ? 'Live channel stream.' : '')}</p>

      <div id="player-wrap" class="title-player hidden">
        <video id="detail-player" controls playsinline webkit-playsinline crossorigin="anonymous"></video>
        <p class="player-tip">Connecting…</p>
      </div>

      <div class="title-actions">
        ${data.streamUrl ? `<button type="button" class="btn btn-primary btn-lg title-play" id="btn-play">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
          PLAY NOW
        </button>` : ''}
        ${data.downloadUrl ? `<button type="button" class="btn btn-gold btn-lg title-dl" id="btn-download">
          ↓ Download MP4${size ? ` (${size})` : ''}
        </button>` : ''}
        <div class="title-secondary-actions">
          <button type="button" class="btn btn-ghost title-secondary" id="btn-list">
            <span aria-hidden="true">＋</span> Add to My List
          </button>
          <button type="button" class="btn btn-ghost title-secondary" id="btn-share-2">
            <span aria-hidden="true">↗</span> Share
          </button>
        </div>
      </div>
    </div>
  `;

  const playBtn = document.getElementById('btn-play');
  if (playBtn && data.streamUrl) {
    playBtn.addEventListener('click', () => Auth.requireWatch(startPlayback));
  }
  const dlBtn = document.getElementById('btn-download');
  if (dlBtn && data.downloadUrl) {
    dlBtn.addEventListener('click', () => {
      Auth.requireWatch(() => {
        if (typeof startDownload === 'function') startDownload(data, dlBtn, root);
        else window.open(data.downloadUrl, '_blank', 'noopener');
      });
    });
  }
  document.getElementById('btn-list')?.addEventListener('click', () => {
    Auth.requireWatch(() => {
      const saved = JSON.parse(localStorage.getItem('hypercinema_saved') || '[]');
      if (!saved.includes(data.id)) {
        saved.push(data.id);
        localStorage.setItem('hypercinema_saved', JSON.stringify(saved));
        document.getElementById('btn-list').textContent = '✓ On My List';
      }
    });
  });
  const share = () => {
    const url = location.href;
    if (navigator.share) navigator.share({ title: data.title, url }).catch(() => {});
    else {
      navigator.clipboard?.writeText(url);
      alert('Link copied');
    }
  };
  document.getElementById('btn-share')?.addEventListener('click', share);
  document.getElementById('btn-share-2')?.addEventListener('click', share);
}

function startPlayback() {
  const wrap = document.getElementById('player-wrap');
  const video = document.getElementById('detail-player');
  const tip = wrap?.querySelector('.player-tip');
  const playBtn = document.getElementById('btn-play');
  if (!titleData?.streamUrl || !video) return;
  wrap.classList.remove('hidden');
  if (tip) tip.textContent = titleData.type === 'channel' ? 'Connecting to live stream…' : 'Loading…';
  if (typeof playStream === 'function') {
    playStream(video, titleData.streamUrl, { type: titleData.type, id: titleData.id });
  } else {
    video.src = titleData.streamUrl;
    video.play().catch(() => {});
  }
  if (playBtn) {
    playBtn.disabled = true;
    playBtn.innerHTML = 'Playing';
  }
  video.addEventListener('playing', () => { if (tip) tip.textContent = ''; }, { once: true });
  wrap.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

async function loadTitle() {
  const route = parseRoute();
  const root = document.getElementById('title-root');
  if (!route) {
    root.innerHTML = '<p class="status error" style="padding:2rem">Title not found.</p>';
    return;
  }
  try {
    const data = await api(`/title/${route.type}/${encodeURIComponent(route.id)}`);
    renderDetail(data);
  } catch (err) {
    root.innerHTML = `<p class="status error" style="padding:2rem">${escapeHtml(err.message)}</p>
      <p style="text-align:center"><a class="btn btn-ghost" href="/">Back home</a></p>`;
  }
}

document.getElementById('btn-back')?.addEventListener('click', () => {
  if (history.length > 1) history.back();
  else location.href = '/';
});

document.addEventListener('DOMContentLoaded', () => {
  loadTitle();
});

window.addEventListener('beforeunload', () => {
  if (typeof destroyPlayer === 'function') destroyPlayer();
  const video = document.getElementById('detail-player');
  if (video) {
    video.pause();
    video.removeAttribute('src');
    video.load();
  }
});
