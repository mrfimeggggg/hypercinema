// HYPERCINEMA install entry point.
// Chromium uses the native install prompt; iOS and unsupported browsers get short instructions.
(() => {
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }, { once: true });
  }

  const isStandalone = () =>
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true;

  const isIOS = () => {
    const agent = navigator.userAgent || '';
    return /iphone|ipad|ipod/i.test(agent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  };

  let installPrompt = null;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'hc-install-app';
  button.setAttribute('aria-label', 'Install HYPERCINEMA on this device');
  button.innerHTML = '<span aria-hidden="true">↓</span><span>Install app</span>';

  const mountButton = () => {
    if (!button.isConnected) document.body.appendChild(button);
    if (isStandalone()) {
      button.hidden = true;
      return;
    }
    // iOS has no beforeinstallprompt event, so expose its Add to Home Screen guidance.
    if (isIOS() || !('onbeforeinstallprompt' in window)) button.hidden = false;
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountButton, { once: true });
  } else {
    mountButton();
  }

  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    installPrompt = event;
    if (!isStandalone()) button.hidden = false;
  });

  window.addEventListener('appinstalled', () => {
    installPrompt = null;
    button.hidden = true;
  });

  button.addEventListener('click', async () => {
    if (installPrompt) {
      const promptEvent = installPrompt;
      installPrompt = null;
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      if (choice?.outcome === 'accepted') button.hidden = true;
      return;
    }

    if (isIOS()) {
      window.alert('To add HYPERCINEMA to your Home Screen, open this page in Safari, tap Share, then choose “Add to Home Screen”.');
    } else if (/android/i.test(navigator.userAgent || '')) {
      window.alert('Open your browser menu and choose “Install app” or “Add to Home screen” to add HYPERCINEMA.');
    } else {
      window.alert('Open your browser menu and choose “Install HYPERCINEMA” or “Create shortcut” if that option is available.');
    }
  });
})();
