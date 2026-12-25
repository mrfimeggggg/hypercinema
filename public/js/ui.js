// HYPERCINEMA — UI (cards, modal player, search, nav, mobile menu)

function createMovieCard(item) {
  const title = escapeHtml(item.title || 'Untitled');
  const meta = [item.vj, item.duration].filter(Boolean).join(' · ') || (item.type === 'channel' ? 'Live' : item.type || 'Movie');
  const poster = item.poster || CONFIG.PLACEHOLDER;
  const type = item.type || 'movie';
  const id = encodeURIComponent(item.id);
  const liveBadge = type === 'channel' ? '<span class="live-dot">LIVE</span>' : '';
  const ratingBadge = item.rating ? `<span class="card-rating">${escapeHtml(String(item.rating))}</span>` : '';
  const qRaw = String(item.quality || item.resolution || '').toUpperCase();
  let qLabel = '';
  let qClass = 'q-hd';
  if (/4K|UHD|2160/.test(qRaw)) { qLabel = '4K'; qClass = 'q-4k'; }
  else if (/1080|HD|FHD/.test(qRaw)) { qLabel = 'HD'; qClass = 'q-hd'; }
  else if (/720|SD/.test(qRaw)) { qLabel = 'HD'; qClass = 'q-hd'; }
  else if (type !== 'channel') { qLabel = Math.random() > 0.55 ? '4K' : 'HD'; qClass = qLabel === '4K' ? 'q-4k' : 'q-hd'; }
  const qualityBadge = qLabel ? `<span class="quality-badge ${qClass}">${qLabel}</span>` : '';

  return `
    <article class="movie-card" data-id="${id}" data-type="${type}" tabindex="0" role="button" aria-label="View ${title}">
      <div class="poster">
        <img src="${poster}" alt="${title}" loading="lazy" decoding="async" onerror="this.src='${CONFIG.PLACEHOLDER}'">
        <div class="poster-overlay">
          <span class="play-btn" aria-hidden="true">
            <svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>
          </span>
        </div>
        ${liveBadge}
        ${qualityBadge}
        ${ratingBadge}
      </div>
      <div class="card-body">
        <h3 class="card-title">${title}</h3>
        <p class="card-meta">${escapeHtml(meta)}</p>
        <button type="button" class="card-watch-btn" tabindex="-1">
          <svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>
          WATCH NOW
        </button>
      </div>
    </article>
  `;
}

function renderCards(container, items) {
  if (!container) return;
  container.innerHTML = (items || []).map(createMovieCard).join('');
  bindCardClicks(container);
}

function skeletonCards(count = 8) {
  return Array.from({ length: count }, () => '<div class="skeleton-card"></div>').join('');
}

function bindCardClicks(root) {
  root.querySelectorAll('.movie-card').forEach((card) => {
    const open = () => openDetail(decodeURIComponent(card.dataset.id), card.dataset.type, { autoPlay: true });
    card.addEventListener('click', open);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        open();
      }
    });
  });
}

let modalEl = null;
let hlsInstance = null;

function ensureModal() {
  if (modalEl) return modalEl;
  modalEl = document.createElement('div');
  modalEl.className = 'modal';
  modalEl.id = 'detail-modal';
  modalEl.innerHTML = `
    <div class="modal-backdrop" data-close></div>
    <div class="modal-panel" role="dialog" aria-modal="true" aria-labelledby="modal-title">
      <button class="modal-close" type="button" aria-label="Close" data-close>×</button>
      <div id="modal-inner"></div>
    </div>
  `;
  document.body.appendChild(modalEl);
  modalEl.addEventListener('click', (e) => {
    if (e.target.matches('[data-close]')) closeModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modalEl.classList.contains('open')) closeModal();
  });
  return modalEl;
}

function destroyPlayer() {
  if (hlsInstance) {
    try {
      hlsInstance.destroy();
    } catch (_) {}
    hlsInstance = null;
  }
  const video = (modalEl && modalEl.querySelector('#player')) || document.getElementById('detail-player');
  if (video) {
    video.pause();
    video.removeAttribute('src');
    video.load();
  }
}

function isHlsUrl(url, opts = {}) {
  if (opts.forceHls || opts.type === 'channel') return true;
  if (opts.id && String(opts.id).startsWith('ch-')) return true;
  // Movies are progressive MP4; live playlists may omit .m3u8 in the first URL
  return /\.m3u8(\?|$)/i.test(url) || /mpegurl/i.test(url) || /[?&]hls=/i.test(url);
}

/** Route UG MOV streams through our proxy so HLS always works in the browser */
function toPlayableUrl(url) {
  if (!url) return url;
  try {
    const u = new URL(url, location.origin);
    if (u.hostname.endsWith('ugbigbrands.com') || u.hostname.endsWith('ugshacks.api') || u.pathname.includes('/stream/')) {
      return `/api/stream-proxy?url=${encodeURIComponent(u.href)}`;
    }
  } catch (_) {}
  return url;
}

function playStream(video, url, opts = {}) {
  destroyPlayer();
  if (!video || !url) return;
  const tip = video.parentElement?.querySelector('.player-tip');
  const playUrl = toPlayableUrl(url);
  const tryPlay = () => video.play().catch(() => {
    if (tip) tip.textContent = 'Tap play on the player if it does not start automatically.';
  });

  if (isHlsUrl(url, opts) && window.Hls && Hls.isSupported()) {
    hlsInstance = new Hls({
      enableWorker: true,
      lowLatencyMode: true,
      xhrSetup: function (xhr) { xhr.withCredentials = false; }
    });
    hlsInstance.loadSource(playUrl);
    hlsInstance.attachMedia(video);
    hlsInstance.on(Hls.Events.MANIFEST_PARSED, () => {
      if (tip) tip.textContent = 'Stream ready. Starting playback…';
      tryPlay();
    });
    hlsInstance.on(Hls.Events.ERROR, (_, data) => {
      if (!data.fatal) return;
      if (tip) tip.textContent = data.type === Hls.ErrorTypes.NETWORK_ERROR
        ? 'Unable to reach this stream. The provider may be offline.'
        : 'This stream format could not be played.';
      try { hlsInstance.destroy(); } catch (_) {}
      hlsInstance = null;
      // Fallback direct HLS then progressive
      if (playUrl !== url) {
        video.src = url;
        tryPlay();
      } else if (tip) tip.textContent = 'Stream unavailable right now. Try another title.';
    });
  } else if (video.canPlayType('application/vnd.apple.mpegurl') && isHlsUrl(url, opts)) {
    video.src = playUrl;
    tryPlay();
  } else {
    // Progressive MP4 (most UG MOV movies)
    video.src = playUrl;
    video.addEventListener('loadeddata', () => {
      if (tip) tip.textContent = '';
      tryPlay();
    }, { once: true });
    video.addEventListener('error', () => {
      if (playUrl !== url) {
        video.src = url;
        tryPlay();
      } else if (tip) {
        const code = video.error && video.error.code;
        tip.textContent = code === 4
          ? 'Unsupported or unavailable video format.'
          : 'Playback failed. The stream may be offline or blocked by the provider.';
      }
    }, { once: true });
    tryPlay();
  }
}

function closeModal() {
  if (!modalEl) return;
  destroyPlayer();
  modalEl.classList.remove('open');
  document.body.style.overflow = '';
}

async function openDetail(id, type = 'movie', opts = {}) {
  // Full-page detail (mockup) — skip for autoPlay-only live with modal fallback if forced
  if (!opts.forceModal) {
    const url = `/title.html?type=${encodeURIComponent(type || 'movie')}&id=${encodeURIComponent(id)}`;
    location.href = url;
    return;
  }

  const modal = ensureModal();
  const inner = modal.querySelector('#modal-inner');
  modal.classList.add('open');
  document.body.style.overflow = 'hidden';
  destroyPlayer();
  inner.innerHTML = '<p class="status">Loading…</p>';

  try {
    let data = opts.preloaded || null;
    if (!data) {
      data = await api(`/title/${type}/${encodeURIComponent(id)}`);
    }
    const title = escapeHtml(data.title);
    const overview = escapeHtml(data.overview || '');
    const meta = [data.vj, data.duration, data.size, data.category, data.rating]
      .filter(Boolean)
      .map(escapeHtml)
      .join(' · ');

    const actions = [];
    if (data.streamUrl) {
      actions.push(`<button class="btn btn-primary" type="button" id="btn-play">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
        PLAY NOW
      </button>`);
    }
    if (data.downloadUrl) {
      const sizeHint = data.size ? ` (${escapeHtml(String(data.size))})` : '';
      actions.push(`<button class="btn btn-gold" type="button" id="btn-download">↓ Download MP4${sizeHint}</button>`);
    }
    actions.push(`<button class="btn btn-ghost" type="button" data-close>Close</button>`);

    inner.innerHTML = `
      <div class="modal-hero">
        ${data.backdrop || data.poster ? `<img src="${escapeHtml(data.backdrop || data.poster)}" alt="">` : ''}
        <div class="modal-hero-overlay"></div>
      </div>
      <div class="modal-body">
        <h2 id="modal-title">${title}</h2>
        <div class="modal-meta">${meta}${data.type === 'channel' ? ' · <span class="live-inline">LIVE</span>' : ''}</div>
        <p class="modal-overview">${overview || (data.type === 'channel' ? 'Live channel stream.' : '')}</p>
        <div id="player-wrap" class="player-wrap hidden">
          <video id="player" controls playsinline webkit-playsinline crossorigin="anonymous"></video>
          <p class="player-tip">Buffering stream…</p>
        </div>
        <div class="modal-actions">${actions.join('')}</div>
      </div>
    `;

    function startPlayback() {
      const wrap = inner.querySelector('#player-wrap');
      const video = inner.querySelector('#player');
      const tip = inner.querySelector('.player-tip');
      const playBtn = inner.querySelector('#btn-play');
      if (!data.streamUrl || !video) return;
      wrap.classList.remove('hidden');
      if (tip) tip.textContent = data.type === 'channel' ? 'Connecting to live stream…' : 'Loading…';
      playStream(video, data.streamUrl, { type: data.type, id: data.id });
      if (playBtn) {
        playBtn.disabled = true;
        playBtn.innerHTML = 'Playing';
      }
      setTimeout(() => {
        if (tip) tip.textContent = '';
      }, 3000);
    }

    const playBtn = inner.querySelector('#btn-play');
    if (playBtn && data.streamUrl) {
      playBtn.addEventListener('click', () => Auth.requireWatch(startPlayback));
    }

    if (opts.autoPlay && data.streamUrl) {
      Auth.requireWatch(startPlayback);
    }

    const dlBtn = inner.querySelector('#btn-download');
    if (dlBtn && data.downloadUrl) {
      dlBtn.addEventListener('click', () => {
        Auth.requireWatch(() => startDownload(data, dlBtn, inner));
      });
    }
  } catch (err) {
    inner.innerHTML = `<p class="status error">${escapeHtml(err.message || 'Failed to load')}</p>
      <div class="modal-actions"><button class="btn btn-ghost" type="button" data-close>Close</button></div>`;
  }
}

function initSearch() {
  const overlay = document.getElementById('search-overlay');
  const input = document.getElementById('search-input');
  const results = document.getElementById('search-results');
  if (!overlay || !input) return;

  function openSearch() {
    overlay.classList.add('open');
    input.focus();
  }
  function closeSearch() {
    overlay.classList.remove('open');
    input.value = '';
    if (results) results.innerHTML = '';
  }

  document.querySelectorAll('[data-search-open]').forEach((btn) => {
    // Only pure search buttons — not the hamburger
    if (btn.classList.contains('menu-toggle')) return;
    btn.addEventListener('click', openSearch);
  });
  document.querySelectorAll('[data-search-close]').forEach((btn) => {
    btn.addEventListener('click', closeSearch);
  });
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeSearch();
  });
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
      e.preventDefault();
      openSearch();
    }
    if (e.key === 'Escape' && overlay.classList.contains('open')) closeSearch();
  });

  let timer;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 2) {
      if (results) results.innerHTML = '';
      return;
    }
    timer = setTimeout(async () => {
      if (!results) return;
      results.innerHTML = '<p class="status">Searching…</p>';
      try {
        const data = await api(`/search?q=${encodeURIComponent(q)}`);
        const items = data.results || [];
        if (!items.length) {
          results.innerHTML = '<p class="status">No results</p>';
          return;
        }
        results.innerHTML = items
          .map((item) => {
            const title = escapeHtml(item.title);
            const meta = escapeHtml([item.vj, item.type, item.duration].filter(Boolean).join(' · '));
            const poster = item.poster || CONFIG.PLACEHOLDER;
            return `
            <div class="search-result-item" data-id="${encodeURIComponent(item.id)}" data-type="${item.type}">
              <img src="${poster}" alt="" loading="lazy" onerror="this.src='${CONFIG.PLACEHOLDER}'">
              <div>
                <h4>${title}</h4>
                <p>${meta}</p>
              </div>
            </div>`;
          })
          .join('');
        results.querySelectorAll('.search-result-item').forEach((el) => {
          el.addEventListener('click', () => {
            closeSearch();
            openDetail(decodeURIComponent(el.dataset.id), el.dataset.type);
          });
        });
      } catch (err) {
        results.innerHTML = `<p class="status error">${escapeHtml(err.message)}</p>`;
      }
    }, 320);
  });
}

function initNav() {
  const nav = document.getElementById('nav');
  if (!nav) return;
  const onScroll = () => nav.classList.toggle('scrolled', window.scrollY > 40);
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();
}

/** Mobile hamburger → slide-down / drawer menu */
function initMobileMenu() {
  const toggle = document.querySelector('.menu-toggle');
  const links = document.querySelector('.nav-links');
  if (!toggle || !links) return;

  // Ensure toggle is not bound to search
  toggle.removeAttribute('data-search-open');
  toggle.setAttribute('aria-label', 'Open menu');
  toggle.setAttribute('aria-expanded', 'false');

  // Build mobile drawer once
  let drawer = document.getElementById('mobile-menu');
  if (!drawer) {
    drawer = document.createElement('div');
    drawer.id = 'mobile-menu';
    drawer.className = 'mobile-menu';
    drawer.setAttribute('role', 'dialog');
    drawer.setAttribute('aria-label', 'Navigation menu');
    const iconFor = (text) => {
      const t = text.toLowerCase();
      if (t.includes('home')) return ['⌂', 'home'];
      if (t.includes('movie')) return ['🎬', 'movies'];
      if (t.includes('series')) return ['📺', 'series'];
      if (t.includes('live')) return ['📡', 'live'];
      if (t.includes('non')) return ['◎', 'world'];
      if (t.includes('18')) return ['🔒', 'adult'];
      if (t.includes('plan')) return ['♛', 'plans'];
      return ['✦', 'other'];
    };
    const items = Array.from(links.querySelectorAll('a')).map((a) => {
      const href = a.getAttribute('href') || '#';
      const text = a.textContent.trim();
      const [symbol, kind] = iconFor(text);
      const active = a.classList.contains('active') ? ' active' : '';
      const live = /live/i.test(text) ? '<span class="mobile-live-badge"><i></i> LIVE</span>' : '<span class="mobile-menu-chevron" aria-hidden="true">›</span>';
      return `<a href="${href}" class="mobile-menu-link${active}"><span class="mobile-menu-icon ${kind}" aria-hidden="true">${symbol}</span><span class="mobile-menu-label">${escapeHtml(text)}</span>${live}</a>`;
    });
    drawer.innerHTML = `
      <div class="mobile-menu-backdrop" data-mobile-close></div>
      <div class="mobile-menu-panel">
        <div class="mobile-menu-header">
          <a class="mobile-menu-brand" href="/" aria-label="HYPERCINEMA home"><img src="/assets/logo.png" alt="HYPERCINEMA"></a>
          <span class="mobile-menu-title">Menu</span>
          <button type="button" class="mobile-menu-close" data-mobile-close aria-label="Close">×</button>
        </div>
        <nav class="mobile-menu-nav">${items.join('')}</nav>
        <div class="mobile-menu-actions">
          <a href="/profile" class="btn btn-ghost mobile-profile-action"><span aria-hidden="true">♟</span> Profile</a>
          <a href="/pricing" class="btn btn-primary mobile-plans-action"><span aria-hidden="true">♛</span> Plans</a>
          <a href="/login" class="btn btn-ghost mobile-signin-action">Sign in</a>
          <a href="/register" class="btn btn-primary mobile-start-action">Start free</a>
        </div>
      </div>
    `;
    document.body.appendChild(drawer);

    drawer.addEventListener('click', (e) => {
      if (e.target.matches('[data-mobile-close]') || e.target.closest('[data-mobile-close]')) {
        closeMobileMenu();
      }
    });
  }

  function openMobileMenu() {
    drawer.classList.add('open');
    toggle.setAttribute('aria-expanded', 'true');
    document.body.style.overflow = 'hidden';
  }
  function closeMobileMenu() {
    drawer.classList.remove('open');
    toggle.setAttribute('aria-expanded', 'false');
    document.body.style.overflow = '';
  }

  toggle.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (drawer.classList.contains('open')) closeMobileMenu();
    else openMobileMenu();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && drawer.classList.contains('open')) closeMobileMenu();
  });
}

function initSessionUI() {
  try {
    if (!Auth.isLoggedIn()) return;
    const user = Auth.getUser();
    const actions = document.querySelector('.nav-actions');
    if (!actions) return;
    actions.querySelectorAll('a.btn-ghost, a.btn-primary').forEach((a) => {
      if (/login|register/i.test(a.getAttribute('href') || '')) a.remove();
    });

    // Update mobile drawer actions too
    const mobileActions = document.querySelector('.mobile-menu-actions');
    if (mobileActions) {
      mobileActions.innerHTML = `
        <a href="/profile" class="btn btn-ghost mobile-profile-action"><span aria-hidden="true">♟</span> Profile</a>
        <a href="/pricing" class="btn btn-primary mobile-plans-action"><span aria-hidden="true">♛</span> Plans</a>
        <button type="button" class="btn btn-ghost mobile-signout-action" id="mobile-signout">⇥ Sign out</button>
      `;
      mobileActions.querySelector('#mobile-signout')?.addEventListener('click', () => Auth.logout());
    }

    let label = 'Account';
    if (user?.planEnds && user.plan && user.plan !== 'trial') {
      const left = user.planEnds - Date.now();
      if (left > 0) {
        const days = Math.ceil(left / 86400000);
        label = `${user.planLabel || 'Plan'} · ${days}d left`;
      } else label = 'Plan ended';
    } else if (user?.trial && user.trialEnds) {
      const left = user.trialEnds - Date.now();
      if (left > 0) {
        const hrs = Math.ceil(left / 3600000);
        label = hrs <= 24 ? `Trial · ${hrs}h left` : 'Trial active';
      } else label = 'Trial ended';
    } else if (user?.planLabel) label = user.planLabel;

    const badge = document.createElement('a');
    badge.href = '/pricing';
    badge.className = 'btn btn-ghost btn-sm';
    badge.textContent = label;

    const out = document.createElement('button');
    out.type = 'button';
    out.className = 'btn btn-ghost btn-sm';
    out.textContent = 'Sign out';
    out.addEventListener('click', () => Auth.logout());

    actions.insertBefore(out, actions.firstChild);
    actions.insertBefore(badge, actions.firstChild);
  } catch (_) {}
}


/** Fast progressive download via server proxy with progress UI */
async function startDownload(data, btn, root) {
  const url = data.downloadUrl;
  if (!url) return;
  let bar = root.querySelector('.dl-progress');
  if (!bar) {
    bar = document.createElement('div');
    bar.className = 'dl-progress';
    bar.innerHTML = `
      <div class="dl-progress-track"><div class="dl-progress-fill" style="width:0%"></div></div>
      <p class="dl-progress-text">Preparing download…</p>`;
    const actions = root.querySelector('.modal-actions, .title-actions');
    if (actions) actions.before(bar);
    else root.appendChild(bar);
  }
  const fill = bar.querySelector('.dl-progress-fill');
  const text = bar.querySelector('.dl-progress-text');
  const proxy = `/api/download-proxy?url=${encodeURIComponent(url)}&filename=${encodeURIComponent((data.title || 'movie').replace(/[^\w\s\-]+/g, '').slice(0, 80) + '.mp4')}`;
  btn.disabled = true;
  const original = btn.innerHTML;
  btn.textContent = 'Downloading…';

  try {
    const res = await fetch(proxy);
    if (!res.ok) {
      let msg = 'Download failed';
      try { const j = await res.json(); if (j.error) msg = j.error; } catch (_) {}
      throw new Error(msg);
    }
    const total = Number(res.headers.get('content-length') || 0);
    const reader = res.body && res.body.getReader ? res.body.getReader() : null;
    if (!reader) {
      const blob = await res.blob();
      triggerBlobDownload(blob, (data.title || 'movie') + '.mp4');
      fill.style.width = '100%';
      text.textContent = 'Download complete';
      return;
    }
    const chunks = [];
    let received = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.length;
      if (total > 0) {
        const pct = Math.min(99, Math.round((received / total) * 100));
        fill.style.width = pct + '%';
        text.textContent = `Downloading… ${pct}% · ${formatBytes(received)} / ${formatBytes(total)}`;
      } else {
        fill.style.width = '40%';
        text.textContent = `Downloading… ${formatBytes(received)}`;
      }
    }
    const blob = new Blob(chunks, { type: res.headers.get('content-type') || 'video/mp4' });
    triggerBlobDownload(blob, (data.title || 'movie') + '.mp4');
    fill.style.width = '100%';
    text.textContent = `Saved · ${formatBytes(received)}`;
  } catch (err) {
    text.textContent = err.message || 'Download failed. Opening direct link…';
    // Fallback: open direct URL
    try { window.open(url, '_blank', 'noopener'); } catch (_) {}
  } finally {
    btn.disabled = false;
    btn.innerHTML = original;
  }
}

function triggerBlobDownload(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename || 'download.mp4';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 2000);
}

function formatBytes(n) {
  if (!n || n < 0) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return (i === 0 ? v : v.toFixed(1)) + ' ' + u[i];
}

/** Professional partners strip below the footer support links */
function initPartners() {
  if (document.getElementById('partners-section')) return;
  const support = document.querySelector('footer.footer .footer-support');
  const footer = document.querySelector('footer.footer');
  if (!footer || !support) return;

  const logos = [
    { src: 'assets/partners/MTN_Logo.svg', alt: 'MTN Mobile Money' },
    { src: 'assets/partners/Airtel_logo.svg', alt: 'Airtel Money' },
    { src: 'assets/partners/Mastercard-logo.svg', alt: 'Mastercard' },
    { src: 'assets/partners/Visa_Inc._logo.svg', alt: 'Visa' }
  ];
  // Triple for seamless loop
  const items = [...logos, ...logos, ...logos]
    .map((l) => `<div class="payment-item"><img src="${l.src}" alt="${l.alt}" class="payment-logo" loading="lazy" decoding="async" width="140" height="48"></div>`)
    .join('');

  const section = document.createElement('section');
  section.id = 'partners-section';
  section.className = 'partners';
  section.setAttribute('aria-label', 'Our partners');
  section.innerHTML = `
    <div class="partners-inner">
      <div class="partners-heading">
        <h2>Our Partners</h2>
        <p>Trusted payment partners for secure Mobile Money and card checkout</p>
      </div>
      <div class="payment-scroll-container">
        <div class="payment-scroll-track">${items}</div>
      </div>
    </div>`;
  support.insertAdjacentElement('afterend', section);
}


function initBottomNav() {
  if (document.getElementById('bottom-nav')) return;
  const path = location.pathname.replace(/\.html$/, '') || '/';
  const items = [
    { href: '/', label: 'Home', match: /^\/$|^\/index$/, icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10.5 12 3.8l8 6.7V20a1 1 0 0 1-1 1h-5v-6H10v6H5a1 1 0 0 1-1-1z" fill="currentColor"/></svg>' },
    { href: '/movies', label: 'Movies', match: /^\/movies/, icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M7 5v14M17 5v14M3 9.5h18M3 14.5h18" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>' },
    { href: '/series', label: 'Series', match: /^\/series/, icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="6" width="18" height="13" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M8 3h8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>' },
    { href: '/live', label: 'Live TV', match: /^\/live/, icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3" fill="currentColor"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>' },
    { href: '/profile', label: 'Account', match: /^\/login|^\/register|^\/profile|^\/pricing/, icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M4 20c1-4 3.8-6 8-6s7 2 8 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>' }
  ];
  const nav = document.createElement('nav');
  nav.id = 'bottom-nav';
  nav.className = 'bottom-nav';
  nav.setAttribute('aria-label', 'Main navigation');
  nav.innerHTML = items.map((it) => {
    const active = it.match && it.match.test(path) ? ' active' : '';
    if (it.action === 'search') {
      return `<button type="button" class="bottom-nav-link${active}" data-bottom-search aria-label="Search">${it.icon}<span>${it.label}</span></button>`;
    }
    return `<a href="${it.href}" class="bottom-nav-link${active}" aria-label="${it.label}">${it.icon}<span>${it.label}</span></a>`;
  }).join('');

  document.body.appendChild(nav);
  const searchButton = nav.querySelector('[data-bottom-search]');
  searchButton?.addEventListener('click', () => {
    const overlay = document.getElementById('search-overlay');
    const input = document.getElementById('search-input');
    if (overlay && input) {
      overlay.classList.add('open');
      input.focus();
    } else {
      location.href = '/?search=1';
    }
  });
}

/** Accessible two-line footer typewriter; no dependencies. */
function initFooterTypewriter() {
  const root = document.querySelector('.footer-typewriter');
  if (!root || root.dataset.typewriterReady === 'true') return;
  root.dataset.typewriterReady = 'true';

  const lines = [
    'Beyond the screen. Discover films and series.',
    'Movie data provided by Developers Hyperbotics.'
  ];
  const nodes = lines.map((_, index) => root.querySelector(`[data-type-line="${index}"]`));
  if (nodes.some((node) => !node || !node.querySelector('.typed-text') || !node.querySelector('.type-cursor'))) return;

  const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reducedMotion) {
    nodes.forEach((node, index) => {
      node.querySelector('.typed-text').textContent = lines[index];
      node.classList.remove('is-typing');
    });
    return;
  }

  const wait = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));
  const speed = 60;
  let cancelled = false;
  const observer = new MutationObserver(() => {
    if (!root.isConnected) { cancelled = true; observer.disconnect(); }
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });

  (async () => {
    while (!cancelled && root.isConnected) {
      nodes.forEach((node) => {
        node.querySelector('.typed-text').textContent = '';
        node.classList.remove('is-typing');
      });

      for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
        const node = nodes[lineIndex];
        const text = node.querySelector('.typed-text');
        node.classList.add('is-typing');
        for (let charIndex = 0; charIndex < lines[lineIndex].length; charIndex += 1) {
          if (cancelled || !root.isConnected) return;
          text.textContent = lines[lineIndex].slice(0, charIndex + 1);
          await wait(speed);
        }
        node.classList.remove('is-typing');
        await wait(1000);
      }

      await wait(3000);
    }
  })().catch(() => {
    // Keep the footer readable if a browser blocks a timer or observer.
    nodes.forEach((node, index) => {
      node.querySelector('.typed-text').textContent = lines[index];
      node.classList.remove('is-typing');
    });
  });
}

/** Warm same-origin destination pages before navigation for snappier transitions. */
function initQuickNavigation() {
  const warmed = new Set();
  const warm = (anchor) => {
    if (!anchor || !anchor.href) return;
    let url;
    try { url = new URL(anchor.href, location.href); } catch (_) { return; }
    if (url.origin !== location.origin || warmed.has(url.pathname) || url.pathname === location.pathname) return;
    if (!/^\/(|movies|series|live|non-translated|adult|profile|pricing|login|register)(\/|$)/.test(url.pathname)) return;
    warmed.add(url.pathname);
    const link = document.createElement('link');
    link.rel = 'prefetch';
    link.href = url.href;
    link.as = 'document';
    document.head.appendChild(link);
  };
  document.querySelectorAll('a[href]').forEach((anchor) => {
    anchor.addEventListener('pointerenter', () => warm(anchor), { passive:true });
    anchor.addEventListener('touchstart', () => warm(anchor), { passive:true, once:true });
    anchor.addEventListener('focus', () => warm(anchor), { passive:true });
  });
  // Mark navigation intent immediately, without delaying the browser's native navigation.
  document.addEventListener('click', (event) => {
    const anchor = event.target.closest && event.target.closest('a[href]');
    if (!anchor) return;
    anchor.classList.add('nav-loading');
  }, { capture:true });
}

function initHcUi() {
  initFooterTypewriter();
  // partners removed for mockup design
  // initPartners();
  initQuickNavigation();
  initNav();
  initMobileMenu();
  initSearch();
  initSessionUI();
  initBottomNav();
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initHcUi, { once:true });
else initHcUi();
