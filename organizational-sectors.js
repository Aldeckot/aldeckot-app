(() => {
  const names = [
    'Frente de Loja', 'Doca', 'Escritório', 'Informática', 'Monitoramento',
    'Tesouraria', 'Padaria', 'Açougue', 'Refeitório'
  ];
  const normalize = value => String(value ?? '').normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR').replace(/\s+/g, ' ').trim();
  const optionsFor = current => {
    const value = String(current ?? '').trim();
    return ['', ...(value && !names.some(name => normalize(name) === normalize(value)) ? [value] : []), ...names];
  };
  let refreshPromise;
  const refresh = async () => {
    if (refreshPromise) return refreshPromise;
    refreshPromise = (async () => {
      const active = await window.AldeckotSupabase?.sectors?.activeNames?.();
      if (Array.isArray(active)) names.splice(0, names.length, ...active);
      return names;
    })();
    try { return await refreshPromise; }
    finally { refreshPromise = null; }
  };
  window.AldeckotSectors = Object.freeze({ names, normalize, optionsFor, refresh });
  document.addEventListener('DOMContentLoaded', () => { void refresh().catch(() => {}); }, { once: true });
})();
