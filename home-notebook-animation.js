(() => {
  const mount = document.querySelector('.home-notebook-animation');
  if (!mount) return;

  fetch('assets/home-notebook-waves.svg?v=2.2.38')
    .then(response => response.ok ? response.text() : null)
    .then(markup => {
      if (!markup || !mount.isConnected) return;
      const parsed = new DOMParser().parseFromString(markup, 'image/svg+xml');
      const svg = parsed.documentElement;
      if (svg.localName !== 'svg' || svg.namespaceURI !== 'http://www.w3.org/2000/svg') return;
      svg.setAttribute('aria-hidden', 'true');
      svg.setAttribute('focusable', 'false');
      mount.replaceChildren(document.importNode(svg, true));
    })
    .catch(() => {});
})();
