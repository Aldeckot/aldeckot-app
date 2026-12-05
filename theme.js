(() => {
  const KEY = 'aldeckot-theme-preference';
  // O menu nativo de <select> é pintado pelo navegador/OS. Declarar o esquema
  // e as cores das opções evita o popup claro com texto herdado quase branco.
  const nativeSelectStyle = document.createElement('style');
  nativeSelectStyle.id = 'aldeckot-native-select-theme';
  nativeSelectStyle.textContent = `
    html:not([data-theme="light"]) { color-scheme: dark; }
    html:not([data-theme="light"]) select { color-scheme: dark; }
    html:not([data-theme="light"]) select option,
    html:not([data-theme="light"]) select optgroup { background-color: #0a2037; color: #eef8ff; }
    html:not([data-theme="light"]) select option:checked { background-color: #174e77; color: #fff; }
    html[data-theme="light"] { color-scheme: light; }
    html[data-theme="light"] select { color-scheme: light; }
    html[data-theme="light"] select option,
    html[data-theme="light"] select optgroup { background-color: #fff; color: #10243a; }
    html[data-theme="light"] select option:checked { background-color: #c5e6ff; color: #10243a; }
    select option:disabled { opacity: .6; }
    select:focus-visible { outline: 2px solid #45c9ff; outline-offset: 2px; }
  `;
  document.head.append(nativeSelectStyle);

  function apply(theme) {
    const light = theme === 'light';
    document.documentElement.dataset.theme = light ? 'light' : 'dark';
    document.body.classList.toggle('theme-light', light);
    const switcher = document.getElementById('themeSwitch');
    if (switcher) switcher.checked = light;
  }

  let preference = 'dark';
  try { preference = localStorage.getItem(KEY) || 'dark'; } catch { /* armazenamento indisponível */ }
  apply(preference);

  const switcher = document.getElementById('themeSwitch');
  if (switcher) {
    switcher.addEventListener('change', () => {
      const theme = switcher.checked ? 'light' : 'dark';
      try { localStorage.setItem(KEY, theme); } catch { /* armazenamento indisponível */ }
      apply(theme);
    });
  }

  window.addEventListener('storage', event => {
    if (event.key === KEY) apply(event.newValue || 'dark');
  });
})();
