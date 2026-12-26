import { expect, test } from '@playwright/test';

const revealOperationsControls = page => page.locator('.home-operations-chart').click({ position: { x: 2, y: 2 } });

function fakeHomeClient() {
  const user = { id: '00000000-0000-4000-8000-000000000001' };
  window.AldeckotSupabase = {
    init: async () => ({ client: {} }),
    auth: { state: async () => ({ session: { user }, user, profile: {
      id: user.id, full_name: 'Teste Local', role: 'admin', status: 'active', module_permissions: {}
    }, isAdmin: true }) },
    realtime: { subscribe: async () => () => {} },
    agenda: { load: async () => [
      { id: 'agenda-1', title: 'Conferência programada', kind: 'event', date: '2026-10-23', time: '14:00', completed: false },
      { id: 'agenda-2', title: 'Inspeção do setor', kind: 'task', date: '2026-10-22', time: '09:00', completed: false },
      { id: 'agenda-3', title: 'Agendamento concluído', kind: 'event', date: '2026-10-25', time: '10:00', completed: true }
    ] },
    central: {
      search: async term => [
        { id: 'inv-1', module: 'inventory', table_id: 'inv-table', equipment: 'Monitor Dell', tag: 'REUSED', serial: 'SER-A' },
        { id: 'inv-2', module: 'inventory', table_id: 'inv-table', equipment: 'Monitor LG', tag: 'REUSED', serial: 'SER-B' }
      ].filter(row => term === 'REUSED' || row.serial === term)
    },
    notificationAcknowledgements: { list: async () => [] }
  };
}
function fakeHomeData() {
  const stamp = '2026-10-22T10:00:00-03:00';
  window.__homeReads = 0;
  window.__homeSource = {
    inventory: [
      { id: 'inv-1', tableId: 'inv-table', module: 'inventory', equipment: 'Monitor Dell', model: 'P2422', brand: 'Dell', tag: 'AJMON001', status: 'Ativo', createdAt: '2026-10-01', updatedAt: stamp },
      { id: 'inv-2', tableId: 'inv-table', module: 'inventory', equipment: 'Impressora térmica', tag: 'IMPR002', status: 'Manutenção', createdAt: '2026-09-01', updatedAt: stamp }
    ],
    management: [
      { id: 'position-1', computerId: 'pc-1', tableId: 'management-table', module: 'management', equipment: 'Caixa 01', terminal: 'PDV 01', tag: 'AJPCCX01', status: 'Ativo', createdAt: '2026-10-01', updatedAt: stamp },
      { id: 'position-2', computerId: 'pc-2', tableId: 'management-table', module: 'management', equipment: 'Caixa 15', terminal: 'RES 01', tag: 'AJPCCX15', status: 'Reserva', createdAt: '2026-09-01', updatedAt: stamp },
      { id: 'position-empty', module: 'management', equipment: '', terminal: 'PDV 02', status: 'Inativo' }
    ],
    control: [
      { id: 'ticket-1', module: 'control', tableId: 'control-table', inventoryItemId: 'inv-2', equipment: 'Impressora térmica', tag: 'IMPR002', status: 'Em manutenção', entryDate: '2026-10-01', updatedAt: stamp },
      { id: 'ticket-2', module: 'control', tableId: 'control-table', equipment: 'Scanner', followUpKind: 'verification', status: 'Aguardando avaliação', entryDate: '2026-10-21', updatedAt: stamp },
      { id: 'ticket-3', module: 'control', tableId: 'control-table', equipment: 'Monitor', status: 'Manutenção concluída', exitDate: '2026-10-15', updatedAt: stamp }
    ],
    flux: [{ id: 'flux-1', tableId: 'flux-table', module: 'flux', equipment: 'Switch de rede', tag: 'SW001', status: 'Em Trânsito', updatedAt: stamp },
      { id: 'flux-2', tableId: 'flux-table', module: 'flux', equipment: 'Leitor', status: 'Entregue', receivedDate: '2026-10-10', updatedAt: stamp }],
    nfe: [{ id: 'nfe-1', module: 'nfe', nfeNumber: '123', pdv: '01', reason: 'Erro no Pin Pad', occurredAt: stamp, updatedAt: stamp }],
    events: [],
    stock: [{ itemId: 'toner', variantId: 'v1', itemName: 'Toner', name: 'HP', stock: 0, minimum: 3 }],
    effects: [{ id: 'effect-1', eventId: 'event-1', module: 'management', status: 'applied', processedAt: stamp }],
    backups: [{ id: 'backup-1', module: 'inventory', source: 'automatic', label: 'Backup confirmado', createdAt: stamp }],
    health: {}, loadedAt: stamp
  };
  window.__calendarMonths = [];
  window.AldeckotHomeQueries = { calendarMonth: async month => {
    window.__calendarMonths.push(month);
    const s=window.__homeSource, inMonth=(rows,field)=>rows.filter(row=>(row[field]||'').slice(0,7)===month);
    return {
      maintenance:inMonth(s.control,'entryDate').filter(row=>row.followUpKind!=='verification'),
      technical:inMonth(s.control,'entryDate').filter(row=>row.followUpKind==='verification'),
      transfers:inMonth(s.flux,'receivedDate'),
      fiscal:month==='2026-07' ? [{id:'nfe-historic',module:'nfe',nfeNumber:'999',equipment:'NF-e 999',occurredAt:'2026-07-15T12:00:00-03:00'}] : inMonth(s.nfe,'occurredAt')
    };
  }, load: async () => {
    window.__homeReads++;
    if (window.__holdHomeLoad) await new Promise(resolve => { window.__releaseHomeLoad = resolve; });
    return JSON.parse(JSON.stringify(window.__homeSource));
  } };
}
test('calendário carrega registros de meses anteriores ao período dos indicadores',async ({page})=>{
  await page.goto('/index.html');
  await expect(page.locator('.home-operations-donut strong')).toHaveText('5');
  for(let i=0;i<3;i++) await page.getByRole('button',{name:'Mês anterior',exact:true}).click();
  await page.getByRole('button',{name:/^2026-07-15/}).click();
  await expect(page.getByRole('dialog', { name: 'Criar agendamento' })).toBeVisible();
  await page.getByRole('button', { name: 'Ver registros do dia' }).click();
  const fiscal=page.locator('[data-home-calendar-kind="fiscal"]');
  await expect(fiscal.locator('small')).toHaveText('1 registro(s)');
  await fiscal.click();
  await expect(page.getByRole('dialog')).toContainText('999');
  expect(await page.evaluate(()=>window.__calendarMonths)).toContain('2026-07');
});

test.use({ timezoneId: 'America/Sao_Paulo' });
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const OriginalDate = Date;
    const fixed = OriginalDate.parse('2026-10-22T15:00:00Z');
    window.Date = class extends OriginalDate {
      constructor(...args) { super(...(args.length ? args : [fixed])); }
      static now() { return fixed; }
    };
  });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.hostname === '127.0.0.1' && url.pathname === '/supabase-client.js')
      return route.fulfill({ contentType: 'application/javascript', body: '(' + fakeHomeClient.toString() + ')();' });
    if (url.hostname === '127.0.0.1' && url.pathname === '/home-data.js')
      return route.fulfill({ contentType: 'application/javascript', body: '(' + fakeHomeData.toString() + ')();' });
    if (url.hostname === '127.0.0.1' && url.pathname === '/supabase-config.js')
      return route.fulfill({ contentType: 'application/javascript', body: 'window.ALDECKOT_SUPABASE_CONFIG={};' });
    if (url.hostname === 'cdn.jsdelivr.net')
      return route.fulfill({ contentType: 'application/javascript', body: '' });
    if (url.hostname === '127.0.0.1' && url.pathname.startsWith('/api/'))
      return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' });
    if (url.hostname === '127.0.0.1') return route.continue();
    return route.abort();
  });
});
test('calendário seleciona data e abre os registros do dia sem quadro lateral', async ({ page }) => {
  await page.goto('/index.html');
  await expect(page.locator('.home-calendar .is-selected')).toHaveAttribute('data-date', '2026-10-22');
  await page.locator('.home-calendar [data-date="2026-10-23"]').click();
  await expect(page.locator('.home-calendar .is-selected')).toHaveAttribute('data-date', '2026-10-23');
  await expect(page.locator('.home-calendar-events')).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Criar agendamento' })).toBeVisible();
  await page.getByRole('button', { name: 'Ver registros do dia' }).click();
  await expect(page.locator('[data-home-calendar-kind="appointments"] small')).toHaveText('1 registro(s)');
  await page.getByRole('button', { name: 'Fechar' }).click();
  await page.locator('[data-agenda-today]').click();
  await expect(page.locator('.home-calendar .is-selected')).toHaveAttribute('data-date', '2026-10-22');
  await page.locator('[data-agenda-all]').click();
  await expect(page.getByRole('dialog', { name: 'Agenda completa' })).toContainText('Conferência programada');
});
test('retorno à Home só revela os painéis depois da primeira leitura', async ({ page }) => {
  await page.addInitScript(() => { window.__holdHomeLoad = true; });
  await page.goto('/index.html?aldeckotTransition=home');
  await expect.poll(() => page.evaluate(() => typeof window.__releaseHomeLoad)).toBe('function');
  await expect(page.locator('html')).toHaveClass(/aldeckot-home-booting/);
  await page.evaluate(() => window.__releaseHomeLoad());
  await expect(page.locator('html')).not.toHaveClass(/aldeckot-home-booting/);
  await expect(page.locator('.home-operations-donut strong')).toHaveText('5');
});

test('busca preserva ambiguidades de TAG e abre registro único por série com identificador persistente', async ({ page }) => {
  await page.goto('/index.html');
  const input = page.locator('[data-central-search-input]');
  const root = page.locator('[data-central-search]');
  const submit = page.locator('[data-central-search-submit]');
  await expect(root).not.toHaveClass(/is-open/);
  await expect(submit).toHaveAttribute('aria-expanded', 'false');
  await expect(input).toHaveAttribute('tabindex', '-1');
  await submit.click();
  await expect(root).toHaveClass(/is-open/);
  await expect(submit).toHaveAttribute('aria-expanded', 'true');
  await expect(input).toBeFocused();
  expect(await page.locator('.central-search-control').evaluate(element => getComputedStyle(element, '::before').content)).toBe('none');
  const shape = await page.evaluate(() => {
    const input = document.querySelector('[data-central-search-input]');
    const button = document.querySelector('[data-central-search-submit]');
    return { pill: getComputedStyle(input).borderRadius,
      button: button.getBoundingClientRect().width,
      height: button.getBoundingClientRect().height,
      radius: getComputedStyle(button).borderRadius };
  });
  expect(shape.pill).toBe('999px');
  expect(shape.button).toBe(shape.height);
  expect(shape.radius).toBe('50%');
  await page.keyboard.press('Control+k');
  await expect(input).toBeFocused();
  await input.fill('REUSED');
  await expect(page.locator('[data-central-result]')).toHaveCount(2);
  await expect(page.locator('[data-central-search-results]')).toContainText('SER-A');
  await expect(page.locator('[data-central-search-results]')).toContainText('SER-B');
  await input.fill('SER-B');
  await expect(page.locator('[data-central-result]')).toHaveCount(1);
  await page.evaluate(() => { window.__homeRoute = ''; window.AldeckotRoute.navigate = url => { window.__homeRoute = url; }; });
  await input.press('Enter');
  await expect.poll(() => page.evaluate(() => window.__homeRoute)).toContain('item=inv-2');
});
test('busca líquida recolhe por clique externo e Escape sem mover os cards ou fechar resultados', async ({ page }) => {
  await page.goto('/index.html');
  await expect(page.locator('html')).not.toHaveClass(/aldeckot-home-booting/);
  const root = page.locator('[data-central-search]');
  const input = page.locator('[data-central-search-input]');
  const submit = page.locator('[data-central-search-submit]');
  const cards = page.locator('[data-module-card]').first();
  const before = await cards.boundingBox();
  await submit.click();
  await expect(input).toBeFocused();
  const afterOpen = await cards.boundingBox();
  expect(Math.abs(afterOpen.y - before.y)).toBeLessThan(1);
  expect(Math.abs(afterOpen.x - before.x)).toBeLessThan(1);
  await input.fill('REUSED');
  await expect(page.locator('[data-central-result]')).toHaveCount(2);
  await page.locator('[data-central-result]').first().hover();
  await expect(root).toHaveClass(/is-open/);
  await expect(page.locator('[data-central-result]')).toHaveCount(2);
  await page.evaluate(() => { window.__homeRoute = ''; window.AldeckotRoute.navigate = url => { window.__homeRoute = url; }; });
  await page.locator('[data-central-result]').first().click();
  await expect.poll(() => page.evaluate(() => window.__homeRoute)).toContain('item=');
  await expect(root).toHaveClass(/is-open/);
  await page.locator('.home-calendar').click({ position: { x: 5, y: 5 } });
  await expect(root).not.toHaveClass(/is-open/);
  await expect(page.locator('[data-central-search-results]')).toBeHidden();
  await submit.click();
  await expect(input).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(root).not.toHaveClass(/is-open/);
  await expect(submit).toBeFocused();
  await page.keyboard.press('Control+k');
  await expect(root).toHaveClass(/is-open/);
  await expect(input).toBeFocused();
  await page.keyboard.press('Escape');
  await submit.click();
  await page.keyboard.press('Escape');
  await submit.click();
  await expect(root).toHaveClass(/is-open/);
  await expect(input).toBeFocused();
  await page.setViewportSize({ width: 390, height: 844 });
  const mobile = await page.evaluate(() => {
    const field = document.querySelector('[data-central-search-input]').getBoundingClientRect();
    const root = document.querySelector('[data-central-search]').getBoundingClientRect();
    return { fieldRight: field.right, rootRight: root.right, horizontalOverflow: document.documentElement.scrollWidth > innerWidth };
  });
  expect(mobile.fieldRight).toBeLessThanOrEqual(mobile.rootRight);
  expect(mobile.horizontalOverflow).toBe(false);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await submit.evaluate(button => parseFloat(getComputedStyle(button).transitionDuration))).toBeLessThan(.01);
});
test('atualizar reconsulta dados, preserva wallpaper e falha parcial não exibe zero inventado', async ({ page }) => {
  await page.goto('/index.html');
  await expect(page.locator('.home-operations-donut strong')).toHaveText('5');
  await page.evaluate(() => {
    window.__hero = document.querySelector('.home-hero');
    window.__homeSource.health.control = { unavailable: true, error: 'Falha controlada' };
    delete window.__homeSource.control;
  });
  await revealOperationsControls(page);
  await page.locator('[data-home-refresh]').click();
  await expect(page.locator('.home-operation-note').first()).toContainText('Cobertura parcial');
  expect(await page.evaluate(() => window.__hero === document.querySelector('.home-hero'))).toBe(true);
  expect(await page.evaluate(() => window.__homeReads)).toBe(2);
  await expect(page.locator('[data-home-recent-list]')).toContainText('Consulta incompleta');
});
test('prévias exibem três recentes e os três alertas mais graves, com acesso à lista completa', async ({ page }) => {
  await page.goto('/index.html');
  await page.evaluate(() => {
    window.__homeSource.inventory.push({ id: 'quality-a', module: 'inventory', equipment: 'Monitor A', tag: 'TAG-DUP', status: 'Ativo', createdAt: '2026-10-01', updatedAt: '2026-10-22T11:00:00-03:00' });
    window.__homeSource.inventory.push({ id: 'quality-b', module: 'inventory', equipment: 'Monitor B', tag: 'TAG-DUP', status: 'Ativo', createdAt: '2026-10-01', updatedAt: '2026-10-22T11:01:00-03:00' });
    for (let i = 2; i <= 5; i++) window.__homeSource.effects.push({ id: 'effect-' + i, eventId: 'event-' + i, module: 'inventory', status: 'applied', processedAt: '2026-10-22T10:0' + i + ':00-03:00' });
    for (let i = 1; i <= 7; i++) window.__homeSource.stock.push({ itemId: 'critical-' + i, variantId: 'v' + i, itemName: 'Componente crítico ' + i, name: 'Lote ' + i, stock: 0, minimum: 2 });
  });
  await revealOperationsControls(page);
  await page.locator('[data-home-refresh]').click();
  await expect(page.locator('[data-home-recent-list] .home-data-row')).toHaveCount(3);
  await expect(page.locator('.home-activities')).toHaveCount(0);
  await expect(page.locator('.home-recent-panel .home-small-button')).toHaveCount(0);
  await expect(page.locator('.home-monthly .home-small-button')).toHaveCount(0);
  await expect(page.locator('[data-home-alerts] .home-data-row')).toHaveCount(3);
  await expect(page.locator('[data-home-alerts] .home-alert-row.priority-3')).toHaveCount(3);
  await expect(page.locator('.home-quality-note')).toHaveCount(0);
  await page.locator('.home-alert-panel [data-home-set="alerts"]').click();
  await expect(page.getByRole('dialog', { name: 'Alertas críticos' })).toContainText('TAG em identidades distintas');
});

test('Central de Operações alterna modo e combina filtros no gráfico e no modal', async ({ page }) => {
  await page.goto('/index.html');
  await expect(page.locator('[data-home-operation-filter="mode"]')).toHaveValue('activity');
  await expect(page.locator('.home-operations-donut strong')).toHaveText('5');
  await revealOperationsControls(page);
  await page.locator('[data-home-operation-toggle]').click();
  await page.locator('[data-home-operation-filter="mode"]').selectOption('open');
  await expect(page.locator('.home-operations-donut strong')).toHaveText('3');
  await page.locator('[data-home-operation-filter="mode"]').selectOption('activity');
  await expect(page.locator('.home-operations-donut strong')).toHaveText('5');
  await page.locator('[data-home-operation-filter="module"]').selectOption('control');
  await expect(page.locator('.home-operations-donut strong')).toHaveText('1');
  await page.locator('[data-home-operation-filter="type"]').selectOption('maintenanceDone');
  await expect(page.locator('[data-home-set="operation:maintenanceDone"] b')).toHaveText('1');
  await page.locator('[data-home-set="operation:maintenanceDone"]').last().click();
  const dialog = page.getByRole('dialog', { name: 'Manutenções concluídas' });
  await expect(dialog.locator('.home-data-row')).toHaveCount(1);
  await expect(dialog).toContainText('Monitor');
  await page.keyboard.press('Escape');
  await page.locator('[data-home-operation-filter="period"]').selectOption('custom');
  await page.locator('[data-home-operation-filter="from"]').fill('2026-10-16');
  await page.locator('[data-home-operation-filter="to"]').fill('2026-10-22');
  await expect(page.locator('.home-operations-donut strong')).toHaveText('0');
  await page.locator('[data-home-operation-clear]').click();
  await expect(page.locator('.home-operations-donut strong')).toHaveText('5');
});

test('alerta abre as causas e o calendário oferece criação de tarefa e nota', async ({ page }) => {
  await page.goto('/index.html');
  await page.locator('[data-home-alerts] .home-data-row').first().click();
  const detail = page.getByRole('dialog');
  await expect(detail).toContainText('Motivo');
  await expect(detail).toContainText('última atualização técnica');
  await expect(detail.getByRole('button', { name: 'Abrir registro original' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.locator('.home-calendar [data-date="2026-10-26"]').click();
  const chooser = page.getByRole('dialog', { name: 'Criar agendamento' });
  await expect(chooser.getByRole('button', { name: /Nota/ })).toBeVisible();
  await chooser.getByRole('button', { name: /Tarefa/ }).click();
  await expect(page.getByRole('dialog', { name: 'Lembrete' })).toBeVisible();
  await expect(page.locator('.agenda-modal input[name="date"]')).toHaveValue('2026-10-26');
});

test('as cores da marca se deslocam de fato, preservando a tipografia', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/index.html');
  const brand = page.locator('.side .brand b');
  const before = await brand.evaluate(element => ({
    position: getComputedStyle(element).backgroundPositionX,
    fontSize: getComputedStyle(element).fontSize
  }));
  await expect(brand).toHaveCSS('animation-name', 'home-brand-chroma');
  await expect.poll(() => brand.evaluate(element => getComputedStyle(element).backgroundPositionX)).not.toBe(before.position);
  await expect(brand).toHaveCSS('font-size', before.fontSize);
});


test('notificações cabem no computador e no celular', async ({ page }) => {
  await page.setViewportSize({ width: 1556, height: 887 });
  await page.goto('/index.html');
  await expect(page.locator('.home-operations-donut strong')).toHaveText('5');
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('aldeckot:operational-alerts', { detail: {
    alerts: [{ id: 'layout-test', title: 'Alerta de teste', description: 'Confira o equipamento.', urgent: true }]
  } })));
  await page.locator('[data-home-notification-toggle]').click();
  const panel = page.locator('#homeNotificationsPanel');
  await expect(panel).toContainText('Alerta de teste');
  const desktop = await panel.boundingBox();
  expect(desktop.x + desktop.width).toBeLessThanOrEqual(1556);
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('[data-home-notification-toggle]').click();
  const mobile = await panel.boundingBox();
  expect(mobile.x).toBeGreaterThanOrEqual(0);
  expect(mobile.x + mobile.width).toBeLessThanOrEqual(390);
});

test('movimento reduzido desativa as animações decorativas', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/index.html');
  await expect(page.locator('.home-operations-donut strong')).toHaveText('5');
  const animationNames = await page.evaluate(() => [
    getComputedStyle(document.querySelector('.app'), '::before').animationName,
    getComputedStyle(document.querySelector('.home-operations-donut'), '::before').animationName,
    getComputedStyle(document.querySelector('.home-operations-donut'), '::after').animationName
  ]);
  expect(animationNames).toEqual(['none', 'none', 'none']);
});

for (const size of [{ width: 1920, height: 1080 }, { width: 1495, height: 830 }, { width: 1366, height: 768 },
  { width: 1311, height: 773 }, { width: 900, height: 900 }, { width: 390, height: 844 }]) {
  for (const theme of ['dark', 'light']) {
    test('composição ' + size.width + 'x' + size.height + ' ' + theme, async ({ page }) => {
      await page.setViewportSize(size);
      await page.addInitScript(value => localStorage.setItem('aldeckot-theme-preference', value), theme);
      await page.goto('/index.html');
      await expect(page.locator('.home-operations-donut strong')).toHaveText('5');
      const layout = await page.evaluate(() => ({
        width: document.documentElement.scrollWidth, viewport: innerWidth,
        height: document.documentElement.scrollHeight, screen: innerHeight,
        wallpaper: getComputedStyle(document.querySelector('.app'), '::before').backgroundImage,
        recentBackground: getComputedStyle(document.querySelector('.home-recent-panel')).backgroundImage,
        ringBottom: document.querySelector('.home-operations-donut').getBoundingClientRect().bottom
      }));
      expect(layout.width).toBeLessThanOrEqual(layout.viewport + 1);
      if (size.width >= 1366) expect(layout.height).toBeLessThanOrEqual(layout.screen + 1);
      expect(layout.wallpaper).toContain(theme === 'dark' ? 'home-wallpaper-dark-v7.png' : 'home-wallpaper-light-v6.png');
      expect(layout.recentBackground).toBe('none');
      if (size.width >= 1366) expect(layout.ringBottom).toBeLessThanOrEqual(size.height - 9);
      await expect(page.locator('[data-module-card]')).toHaveCount(6);
      await expect(page.locator('.home-calendar')).toBeVisible();
      await expect(page.locator('.home-operations-donut')).toBeVisible();
      await expect(page.locator('.home-global')).toHaveCount(0);
    });
  }
}
