/* HYPERCINEMA navigation and lightweight loading improvements. */
(() => {
  'use strict';
  const path = window.location.pathname.replace(/\/$/, '') || '/';
  const isHome = path === '/' || path === '/index.html';

  // Add a consistent back control on pages that do not already provide one.
  if (!isHome && !document.querySelector('#btn-back, .profile-back-link, [data-hc-back]')) {
    const back = document.createElement('a');
    back.href = '/';
    back.className = 'hc-global-back';
    back.setAttribute('aria-label', 'Go back to the previous page');
    back.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H5m7 7-7-7 7-7"/></svg><span>Back</span>';
    back.addEventListener('click', (event) => {
      let internal = false;
      try { internal = !!document.referrer && new URL(document.referrer).origin === location.origin && new URL(document.referrer).pathname !== location.pathname; } catch (_) {}
      if (internal && history.length > 1) { event.preventDefault(); history.back(); }
    });
    document.body.appendChild(back);
  }

  // Defer off-screen image work; keep the first visible image eager.
  const images = document.querySelectorAll('img');
  images.forEach((img, index) => {
    if (index > 0 && !img.hasAttribute('loading')) img.loading = 'lazy';
    if (!img.hasAttribute('decoding')) img.decoding = 'async';
  });
})();
