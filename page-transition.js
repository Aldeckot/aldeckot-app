(() => {
  const HOME_URL = 'index.html';
  const TRANSITION_KEY = 'aldeckot-home-transition';
  const DURATION = 430;
  const HOME_RENDER_MAX_WAIT = 1400;
  const APP_ROUTE_FILES = new Set(['index.html', 'inventory.html', 'management.html', 'control.html', 'flux.html', 'nfe.html', 'supplies.html', 'settings.html']);
  const homeTasks = new Set();
  let isNavigating = false;
  let homeDomReady = document.readyState !== 'loading';
  let homeRevealQueued = false;
  let homeRevealed = false;
  let homeDataReady = null;
  let moduleRevealQueued = false;
  let moduleRevealed = false;
  let moduleLoadingToken = null;
  const moduleWaitStartedAt = Date.now();
  let homeWaitTimer = 0;
  let homeWaitExpired = false;
  let navigationTimer = 0;

  // A primeira renderização dos painéis também precisa terminar no retorno.
  // Antes, esse caminho dispensava todas as tarefas e revelava placeholders.
  let wallpaperReady;

  function waitForHomeWallpaper() {
    if (!wallpaperReady) wallpaperReady = new Promise(resolve => {
      const style = getComputedStyle(document.body);
      const light = document.body.classList.contains('theme-light') || document.querySelector('.theme-switch')?.checked;
      const raw = style.getPropertyValue(light ? '--aldeckot-wallpaper-light' : '--aldeckot-wallpaper-dark');
      const path = raw.match(/url\(["']?([^"')]+)["']?\)/)?.[1];
      if (!path) { resolve(); return; }
      const picture = new Image();
      picture.onload = () => { if (picture.decode) picture.decode().catch(() => {}).finally(resolve); else resolve(); };
      picture.onerror = resolve;
      picture.src = new URL(path, document.baseURI).href;
    });
    return wallpaperReady;
  }

  const nextFrame = () => new Promise(resolve => window.requestAnimationFrame(resolve));
  const isHome = () => document.body?.classList.contains('home-page');
  const isModule = () => Boolean(document.body?.matches('[data-inventory-page], [data-management-page], .supplies-open, .settings-page'));

  function storeHomeEntrance() {
    try { sessionStorage.setItem(TRANSITION_KEY, '1'); }
    catch { /* A transição de saída continua mesmo sem armazenamento temporário. */ }
  }

  function consumeHomeEntrance() {
    try {
      if (sessionStorage.getItem(TRANSITION_KEY) !== '1') return false;
      sessionStorage.removeItem(TRANSITION_KEY);
      return true;
    } catch { return false; }
  }

  function cleanHomeRouteMarker() {
    const locationUrl = new URL(window.location.href);
    if (locationUrl.searchParams.get('aldeckotTransition') !== 'home') return;
    locationUrl.searchParams.delete('aldeckotTransition');
    window.history.replaceState(window.history.state, '', `${locationUrl.pathname}${locationUrl.search}${locationUrl.hash}`);
  }

  async function revealHomeWhenStable() {
    if (!isHome() || homeRevealed || homeRevealQueued || !homeDomReady) return;
    if (homeTasks.size && !homeWaitExpired) {
      if (!homeWaitTimer) homeWaitTimer = window.setTimeout(() => {
        homeWaitTimer = 0;
        homeWaitExpired = true;
        revealHomeWhenStable();
      }, HOME_RENDER_MAX_WAIT);
      return;
    }
    window.clearTimeout(homeWaitTimer);
    homeWaitTimer = 0;
    homeRevealQueued = true;
    try {
      await Promise.race([
        Promise.all([(document.fonts?.ready || Promise.resolve()).catch(() => {}), waitForHomeWallpaper()]),
        new Promise(resolve => window.setTimeout(resolve, 1400))
      ]);
      await nextFrame();
      await nextFrame();
      if (!isHome() || homeRevealed || (homeTasks.size && !homeWaitExpired)) return;
      homeRevealed = true;
      const root = document.documentElement;
      root.classList.remove('aldeckot-home-booting', 'aldeckot-home-transition-pending');
      root.classList.add('aldeckot-home-revealing');
      document.body.classList.add('aldeckot-home-entering');
      window.setTimeout(() => {
        root.classList.remove('aldeckot-home-revealing');
        document.body.classList.remove('aldeckot-home-entering');
      }, 620);
    } finally {
      homeRevealQueued = false;
      if (!homeRevealed && homeTasks.size) revealHomeWhenStable();
    }
  }

  function ensureHomeDataReady() {
    if (!homeDataReady) {
      homeDataReady = Promise.resolve().then(() => {
        const api = window.AldeckotSupabase;
        return typeof api?.init === 'function' ? api.init() : null;
      });
    }
    return homeDataReady;
  }

  async function revealModuleWhenStable() {
    if (!isModule() || moduleRevealed || moduleRevealQueued) return;
    moduleRevealQueued = true;
    try {
      await Promise.race([
        (document.fonts?.ready || Promise.resolve()).catch(() => {}),
        new Promise(resolve => window.setTimeout(resolve, 300))
      ]);
      await nextFrame();
      await nextFrame();
      if (!isModule() || moduleRevealed) return;
      moduleRevealed = true;
      const root = document.documentElement;
      root.classList.remove('aldeckot-module-booting');
      root.classList.add('aldeckot-module-revealing');
      if (moduleLoadingToken) window.AldeckotLoading?.hide?.(moduleLoadingToken);
      moduleLoadingToken = null;
      window.setTimeout(() => root.classList.remove('aldeckot-module-revealing'), 600);
    } finally {
      moduleRevealQueued = false;
    }
  }

  function holdHomeRender(name = 'pending') {
    if (!isHome()) return () => {};
    const token = `${name}:${Date.now()}:${Math.random().toString(36).slice(2)}`;
    homeTasks.add(token);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      homeTasks.delete(token);
      revealHomeWhenStable();
    };
  }

  function prepareHomeEntrance() {
    if (!isHome()) return;
    consumeHomeEntrance();
    cleanHomeRouteMarker();
    void waitForHomeWallpaper();
    revealHomeWhenStable();
  }

  function addRouteCurtain() {
    const curtain = document.createElement('div');
    curtain.className = 'aldeckot-route-curtain';
    curtain.setAttribute('aria-hidden', 'true');
    document.body.appendChild(curtain);
  }

  function restoreCachedPage() {
    window.clearTimeout(navigationTimer);
    window.clearTimeout(homeWaitTimer);
    homeWaitTimer = 0;
    isNavigating = false;
    moduleLoadingToken = null;
    document.body?.classList.remove('aldeckot-page-leaving', 'aldeckot-home-entering');
    document.querySelectorAll('.aldeckot-route-curtain').forEach(curtain => curtain.remove());
    const root = document.documentElement;
    root.classList.remove('aldeckot-home-revealing', 'aldeckot-module-revealing');
    if (isHome()) {
      homeRevealed = true;
      root.classList.remove('aldeckot-home-booting', 'aldeckot-home-transition-pending');
    }
    if (isModule()) {
      moduleRevealed = true;
      root.classList.remove('aldeckot-module-booting');
    }
    window.AldeckotLoading?.reset?.();
  }

  function navigate(destination) {
    if (isNavigating) return;
    const target = destination instanceof URL ? destination : new URL(destination, window.location.href);
    if (target.href === window.location.href) return;
    isNavigating = true;
    if (/\/index\.html$/i.test(target.pathname)) {
      storeHomeEntrance();
      target.searchParams.set('aldeckotTransition', 'home');
    }
    document.body.classList.add('aldeckot-page-leaving');
    addRouteCurtain();
    const delay = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ? 0 : DURATION;
    navigationTimer = window.setTimeout(() => { window.location.href = target.href; }, delay);
  }

  function goHome() { navigate(HOME_URL); }

  function isAppLink(anchor) {
    if (!anchor || anchor.target === '_blank' || anchor.hasAttribute('download')) return false;
    const href = anchor.getAttribute('href');
    if (!href) return false;
    try {
      const target = new URL(href, window.location.href);
      return target.origin === window.location.origin && APP_ROUTE_FILES.has(target.pathname.split('/').pop().toLowerCase());
    } catch { return false; }
  }

  document.addEventListener('click', event => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const appLink = event.target.closest('a[href]');
    if (!isAppLink(appLink)) return;
    event.preventDefault();
    navigate(appLink.href);
  }, true);

  window.AldeckotRoute = { goHome, navigate };
  window.AldeckotHomeStage = { hold: holdHomeRender, ready: ensureHomeDataReady };
  window.AldeckotModuleStage = { reveal: revealModuleWhenStable };

  window.addEventListener('pageshow', event => {
    if (event.persisted) restoreCachedPage();
  });

  function revealModuleFallback() {
    if (!isModule() || moduleRevealed) return;
    const pending = document.querySelector('.inventory-empty-state .aldeckot-inline-loading, .management-loading, .nfe-loading, .supplies-loading');
    if (pending && Date.now() - moduleWaitStartedAt < 8000) {
      if (!moduleLoadingToken) moduleLoadingToken = window.AldeckotLoading?.show?.('Preparando módulo…');
      window.setTimeout(revealModuleFallback, 400);
      return;
    }
    revealModuleWhenStable();
  }

  if (isModule()) {
    // Aguarda a estrutura final. Se a conexão demorar, mantém o indicador na tela.
    window.setTimeout(revealModuleFallback, 400);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      homeDomReady = true;
      prepareHomeEntrance();
    }, { once: true });
  } else prepareHomeEntrance();
})();
