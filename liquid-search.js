(() => {
  'use strict';
  const targets = [
    '[data-inv-global-search]', '[data-inv-module-search]', '[data-inv-search]',
    '[data-management-query]', '[data-sp-search]', '[data-nfe-query]', '#settingsSearch'
  ].join(',');
  const roots = '.module-home-search,.module-table-search,.inventory-search-wrap,.management-search,.sp-search-wrap,.nfe-global-search,.settings-search';
  const openState = new Map();
  const controllers = new WeakMap();
  const glyph = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8"></circle><path d="m16 16 5 5"></path></svg>';

  function createController(root, input, button, key, home = false, callbacks = {}) {
    const setOpen = (open, focus = false) => {
      root.classList.toggle('is-open', open);
      button.setAttribute('aria-expanded', String(open));
      button.setAttribute('aria-label', home
        ? (open ? 'Buscar equipamentos' : 'Abrir busca global')
        : (open ? 'Fechar busca' : 'Abrir busca'));
      input.tabIndex = open ? 0 : -1;
      input.setAttribute('aria-hidden', String(!open));
      if (home) input.closest('label')?.setAttribute('aria-hidden', String(!open));
      if (key) openState.set(key, open);
      if (focus) input.focus({ preventScroll: true });
      if (!open) {
        if (document.activeElement === input) input.blur();
        callbacks.onClose?.();
      }
    };
    const controller = { root, input, button, setOpen, home, callbacks };
    controllers.set(root, controller);
    setOpen(Boolean(key && openState.get(key)) || document.activeElement === input);
    return controller;
  }

  function enhance(input) {
    let root = input.closest(roots);
    if (!root || root.classList.contains('aldeckot-liquid-search')) return;
    const wasFocused = document.activeElement === input;
    // A label vira contêiner: evita colocar um botão interativo dentro de outra label.
    if (root.tagName === 'LABEL') {
      const replacement = document.createElement('div');
      for (const attribute of root.attributes) replacement.setAttribute(attribute.name, attribute.value);
      while (root.firstChild) replacement.appendChild(root.firstChild);
      root.replaceWith(replacement);
      root = replacement;
      if (wasFocused) input.focus({ preventScroll: true });
    }
    root.classList.add('aldeckot-liquid-search');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'aldeckot-liquid-toggle';
    button.innerHTML = glyph;
    root.appendChild(button);
    const key = Array.from(input.attributes).find(attribute => attribute.name.startsWith('data-') && /search|query/.test(attribute.name))?.name || input.id || root.classList[0];
    const controller = createController(root, input, button, key);
    if (wasFocused) controller.setOpen(true, true);
  }

  function scan() { document.querySelectorAll(targets).forEach(enhance); }
  let scanQueued = false;
  const observer = new MutationObserver(() => {
    if (scanQueued) return;
    scanQueued = true;
    queueMicrotask(() => { scanQueued = false; scan(); });
  });

  function mountHome(callbacks = {}) {
    const root = document.querySelector('[data-central-search]');
    const input = root?.querySelector('[data-central-search-input]');
    const button = root?.querySelector('[data-central-search-submit]');
    if (!root || !input || !button) return null;
    return createController(root, input, button, null, true, callbacks);
  }

  document.addEventListener('click', event => {
    const button = event.target.closest('.aldeckot-liquid-toggle,[data-central-search-submit]');
    if (button) {
      const controller = controllers.get(button.closest('.aldeckot-liquid-search,[data-central-search]'));
      if (!controller) return;
      event.preventDefault();
      if (controller.home && controller.root.classList.contains('is-open')) {
        controller.callbacks.onSubmit?.();
        controller.input.focus({ preventScroll: true });
      } else controller.setOpen(!controller.root.classList.contains('is-open'), true);
      return;
    }
    document.querySelectorAll('.aldeckot-liquid-search.is-open,[data-central-search].is-open').forEach(root => {
      if (!root.contains(event.target)) controllers.get(root)?.setOpen(false);
    });
  });
  document.addEventListener('focusin', event => {
    const root = event.target.closest?.('.aldeckot-liquid-search,[data-central-search]');
    const controller = root && controllers.get(root);
    if (controller && event.target === controller.input) controller.setOpen(true);
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    const root = document.activeElement?.closest?.('.aldeckot-liquid-search,[data-central-search]');
    const controller = root && controllers.get(root);
    if (!controller || !root.classList.contains('is-open')) return;
    event.preventDefault();
    controller.setOpen(false);
    controller.button.focus({ preventScroll: true });
  });
  window.AldeckotLiquidSearch = { mountHome, scan };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', scan, { once: true });
  else scan();
  observer.observe(document.documentElement, { childList: true, subtree: true });
})();
