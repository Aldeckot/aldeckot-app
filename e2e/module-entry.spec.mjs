import { expect, test } from '@playwright/test';

const sdk = `(() => {
  const user = { id: '00000000-0000-4000-8000-000000000001' };
  const profile = { id: user.id, full_name: 'Usuário de Teste', role: 'admin', status: 'active', module_permissions: {} };
  const fluxMonths = [
    { id: 'flux-sep', name: 'SETEMBRO 2026', flux_items: [
      { id: 'envio-set', equipment: 'Monitor', tag: 'MON-01', movement: 'Envio', status: 'Pendente', reason: 'Transferência', send_date: '2026-09-14' }
    ] },
    { id: 'flux-oct', name: 'OUTUBRO 2026', flux_items: [
      { id: 'envio-out', equipment: 'Impressora', tag: 'IMP-02', movement: 'Envio', status: 'Pendente', reason: 'Manutenção', send_date: '2026-10-14' }
    ] }
  ];
  const fluxCycleMonths = [
    { id: 'flux-oct', name: 'OUTUBRO 2026', flux_items: [
      { id: 'cycle-send', equipment: 'Pin Pad', tag: 'PP004', movement: 'Envio', status: 'Entregue',
        source_module: 'control', source_record_id: 'control-linked',
        reason: 'Manutenção', send_date: '2026-10-14', sender_company: 'Matriz',
        destination_company: 'Filial Ajuda', notes: 'Falha no teclado' }
    ] },
    { id: 'flux-dec', name: 'DEZEMBRO 2026', flux_items: [
      { id: 'cycle-receipt', return_of: 'cycle-send', equipment: 'Pin Pad', tag: 'PP004',
        movement: 'Recebimento', status: 'Recebido', reason: 'Manutenção', received_date: '2026-12-08',
        sender_company: 'Filial Ajuda', destination_company: 'Matriz', receiver_responsible: 'Ricardo',
        notes: 'Teste concluído' }
    ] }
  ];
  const fluxReturnMonths = [{ id: 'flux-oct', name: 'OUTUBRO 2026', flux_items: [
    { id: 'returnable-send', equipment: 'Pin Pad', tag: 'PP004', serial: '720001',
      movement: 'Envio', status: 'Entregue', situation: 'Manutenção',
      send_date: '2026-10-14', delivered_at: '2026-10-15T12:00:00Z',
      sender_company: 'Matriz', destination_company: 'Filial Ajuda' }
  ] }];
  const fluxReceiptMonths = [{ id: 'flux-oct', name: 'OUTUBRO 2026', flux_items: [
    { id: 'pending-receipt', equipment: 'Monitor', tag: 'MON001', serial: '123456',
      movement: 'Recebimento', status: 'Pendente', reason: 'Transferência',
      send_date: '2026-10-14', sender_company: 'Filial Ajuda', destination_company: 'Matriz' }
  ] }];
  const controlRows = [{ id: 'control-month', name: 'DEZEMBRO 2026', control_items: [
    { id: 'control-1', equipment: 'Pin Pad', model: 'PPC 930', tag: 'PP001', status: 'Em manutenção',
      cleaning_type: 'Preventiva', operational_status: 'Em manutenção',
      operational_situation: 'Aguardando peça', control_item_logs: [] }
  ] }];
  const inventoryItem = { id: '10000000-0000-4000-8000-000000000001', equipment: 'Impressora Térmica',
    model: 'MP-4200', brand: 'Bematech', tag: 'IMPR001', status: 'Ativo', situation: 'Normal',
    cleaning_type: 'Preventiva', inventory_item_logs: [], updated_at: '2026-12-10T12:00:00Z' };
  const inventoryRows = [{ id: 'inv-printers', name: 'IMPRESSORAS', inventory_items: [inventoryItem] }];
  const query = table => {
    const backupFailure = window.__moduleBackupFailure && /^(inventory|control|flux)_backups?$|^(inventory|control|flux)_backup_settings$/.test(table);
    const envelope = data => ({ data: backupFailure ? null : data,
      error: backupFailure ? { code: '503', message: 'Backup indisponível no ensaio' } : null, count: 0 });
    let chain;
    chain = new Proxy({}, {
      get(_target, property) {
        if (property === 'then') return (resolve, reject) => Promise.resolve(envelope(
          table === 'profiles' ? profile : table === 'control_items' && window.__testInventoryCase
            ? [{ id: 'control-linked' }]
            : table === 'control_cases' && window.__testInventoryCase
            ? [{ id: 'case-linked', control_item_id: 'control-linked', source_module: 'inventory',
              source_id: inventoryItem.id, equipment: 'Impressora Térmica', tag: 'IMPR001',
              ticket_state: 'Em diagnóstico', opened_at: '2026-12-10T12:00:00Z' }]
            : table === 'control_cases' && window.__testControlRows
            ? [{ id: 'case-control-home', control_item_id: 'control-1', source_module: 'control',
              source_id: 'control-1', equipment: 'Pin Pad', tag: 'PP001',
              ticket_state: 'Em diagnóstico', opened_at: '2026-12-10T12:00:00Z' }]
            : table === 'control_cases' && window.__testTechnicalCase
            ? [{ id: 'case-linked', control_item_id: 'control-linked', source_module: 'control', source_id: 'control-linked',
              equipment: 'Pin Pad', tag: 'PP004', ticket_state: 'Em diagnóstico', opened_at: '2026-10-14T12:00:00Z' }]
            : table === 'module_tables' && window.__testInventoryCleaning
              && window.location.pathname.endsWith('/inventory.html') ? inventoryRows
            : table === 'inventory_items' && window.__testInventoryCleaning ? [inventoryItem]
            : table === 'equipment_events' && window.__testInventoryCleaning && window.__cleaningWrite
              ? [{ id: 'cleaning-event', source_module: 'inventory', source_id: inventoryItem.id,
                action: 'Limpeza registrada: Regular.', created_at: '2026-12-11T12:00:00Z',
                metadata: { cleaning: 'Regular', performedOn: '2026-12-11',
                  observations: window.__cleaningWrite.observations } }]
            : table === 'module_tables' && window.__testFluxReceipt ? fluxReceiptMonths
            : table === 'module_tables' && window.__testFluxReturn ? fluxReturnMonths
            : table === 'module_tables' && window.__testFluxCycle ? fluxCycleMonths
            : table === 'module_tables' && window.__testFluxMonths ? fluxMonths
            : table === 'module_tables' && window.__testInventoryCase ? [{ id: 'control-month', name: 'DEZEMBRO 2026',
              control_items: [{ id: 'control-linked', equipment: 'Impressora Térmica', tag: 'IMPR001',
                status: 'Em manutenção', inventory_item_id: inventoryItem.id, control_item_logs: [] }] }]
            : table === 'module_tables' && window.__testControlRows ? controlRows : []
        )).then(resolve, reject);
        if (property === 'single' || property === 'maybeSingle') return () => Promise.resolve(envelope(table === 'profiles' ? profile : null));
        return () => chain;
      }
    });
    return chain;
  };
  window.supabase = { createClient: () => ({
    auth: {
      getSession: async () => ({ data: { session: { user, access_token: 'test-only' } }, error: null }),
      getUser: async () => ({ data: { user }, error: null })
    },
    from: query,
    rpc: async (name, args) => ({
      data: name === 'active_equipment_case_situations' ? []
        : name === 'control_year_snapshot'
        ? { year: args.p_year, years: [new Date().getFullYear(), 2026],
          caseIds: window.__testControlRows ? ['case-control-home'] : [],
          controlItemIds: window.__testControlRows ? ['control-1'] : [],
          metrics: {}, queue: [], activity: [], interventions: [], overdueTasks: [] }
        : name === 'get_control_case_detail' && window.__testInventoryCase
        ? { case: { id: 'case-linked', control_item_id: 'control-linked', equipment: 'Impressora Térmica',
          ticket_state: 'Em diagnóstico' }, item: { equipment: 'Impressora Térmica' },
          tasks: [], interventions: [], components: [], movements: [], history: [] }
        : name === 'get_control_case_detail' && window.__testTechnicalCase
        ? { case: { id: 'case-linked', equipment: 'Pin Pad', tag: 'PP004', ticket_state: 'Em diagnóstico' },
          item: { equipment: 'Pin Pad' }, tasks: [], interventions: [], components: [], movements: [], history: [] }
        : name === 'get_control_case_detail' && window.__testControlRows
        ? { case: { id: 'case-control-home', control_item_id: 'control-1',
          equipment: 'Pin Pad', tag: 'PP001', ticket_state: 'Em diagnóstico' },
          item: { equipment: 'Pin Pad' }, tasks: [], interventions: [], components: [], movements: [], history: [] }
        : name === 'control_source_equipment_state' && window.__testInventoryCase ? []
        : name === 'control_case_duration_summary' && (window.__testTechnicalCase || window.__testInventoryCase) ? []
        : name === 'control_case_recurrence' && window.__testTechnicalCase ? { available: false }
        : name === 'inventory_global_page' && window.__testInventoryCleaning
          ? { items: [{ id: inventoryItem.id }], total: 1, page: 1, pageSize: 25 }
        : name === 'inventory_cleaning_summary' && window.__testInventoryCleaning
          ? { currentType: window.__cleaningWrite?.type || 'Preventiva',
            lastPerformedAt: window.__cleaningWrite ? '2026-12-11T12:00:00Z' : '2026-11-11T12:00:00Z',
            dueOn: window.__cleaningWrite ? '2027-01-11' : '2026-12-11' }
        : name === 'record_inventory_cleaning_with_observation' && window.__testInventoryCleaning
          ? (window.__cleaningWrite = { type: args.p_type, observations: args.p_observations }, 'cleaning-event')
        : name === 'inventory_global_overview'
        ? { recent: [], total: 0, statuses: [], situations: [] }
        : { items: [], total: 0 },
      error: name === 'flux_confirm_receipt_details' && window.__testFluxReceipt
        ? (window.__receiptConfirmation = args, { code: 'PGRST202', message: 'Function not found in test database' })
        : null
    }),
    channel: () => ({ on() { return this; }, subscribe() { return this; } }),
    removeChannel: async () => {},
    storage: { from: () => ({ createSignedUrl: async () => ({ data: null, error: null }) }) }
  }) };
})();`;

test.beforeEach(async ({ page }) => {
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.hostname === '127.0.0.1' && url.pathname === '/supabase-config.js') {
      return route.fulfill({
        contentType: 'application/javascript',
        body: "window.ALDECKOT_SUPABASE_CONFIG = { url: 'https://example.supabase.co', publishableKey: 'test-public-key' };"
      });
    }
    if (url.hostname === 'cdn.jsdelivr.net' && url.pathname.startsWith('/npm/@supabase/supabase-js@2')) {
      return route.fulfill({ contentType: 'application/javascript', body: sdk });
    }
    if (url.hostname === '127.0.0.1' && url.pathname.startsWith('/api/')) {
      return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' });
    }
    if (url.hostname === '127.0.0.1') return route.continue();
    return route.abort();
  });
});

for (const module of ['inventory', 'control', 'flux']) {
  test(`${module} usa a busca líquida sem alterar filtros nem deslocar a navegação`, async ({ page }) => {
    await page.setViewportSize({ width: 1495, height: 830 });
    await page.goto(`/${module}.html`);
    const search = page.locator('.module-home-navigation .aldeckot-liquid-search');
    const button = search.locator('.aldeckot-liquid-toggle');
    const input = search.locator('input');
    await expect(button).toBeVisible();
    await expect(page.locator('.module-home-navigation [data-inv-module-search], .module-home-navigation [data-inv-global-search]')).toHaveCount(1);
    const heading = await page.locator('.module-home-heading').boundingBox();
    const field = await search.boundingBox();
    const selectors = await page.locator('.module-home-navigation-fields').boundingBox();
    expect(field.x - (heading.x + heading.width)).toBeGreaterThanOrEqual(0);
    expect(field.x - (heading.x + heading.width)).toBeLessThan(45);
    expect(field.x + field.width).toBeLessThanOrEqual(selectors.x + 1);
    await expect(search).not.toHaveClass(/is-open/);
    await expect(input).toHaveAttribute('tabindex', '-1');
    const before = await page.locator('.module-home-navigation').boundingBox();
    await button.click();
    await expect(input).toBeFocused();
    const afterOpen = await page.locator('.module-home-navigation').boundingBox();
    expect(Math.abs(afterOpen.y - before.y)).toBeLessThan(1);
    await input.fill('PP001');
    await expect(input).toHaveValue('PP001');
    await page.locator('.inventory-header').click({ position: { x: 5, y: 5 } });
    await expect(search).not.toHaveClass(/is-open/);
    await button.click();
    await expect(input).toBeFocused();
    await input.press('Escape');
    await expect(search).not.toHaveClass(/is-open/);
    await expect(button).toBeFocused();
    await page.setViewportSize({ width: 390, height: 844 });
    await button.click();
    const edge = await search.evaluate(element => ({
      field: element.querySelector('input').getBoundingClientRect().right,
      button: element.querySelector('button').getBoundingClientRect().right,
      viewport: innerWidth
    }));
    expect(edge.field).toBeLessThanOrEqual(edge.viewport + 1);
    expect(edge.button).toBeLessThanOrEqual(edge.viewport + 1);
  });
  test(`${module} deixa o estado inicial de conexão`, async ({ page }) => {
    await page.goto(`/${module}.html`);
    await expect(page.locator('html')).toHaveClass(/auth-ready/);
    await expect(page.locator('#app.inventory-shell')).toBeVisible();
    await expect(page.locator('.inventory-empty-state')).toHaveCount(0);
    await expect(page.locator('.inventory-global-workspace')).toBeVisible();
    await expect(page.locator('.module-home-navigation')).toBeVisible();
  });

  test(`${module} mantém a tela disponível quando o serviço de backup falha`, async ({ page }) => {
    await page.addInitScript(() => { window.__moduleBackupFailure = true; });
    await page.goto(`/${module}.html`);
    await expect(page.locator('.inventory-global-workspace')).toBeVisible({ timeout: 3500 });
    await page.getByRole('button', { name: 'Backup', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Backup em rede indisponível' })).toBeVisible();
    await expect(page.getByRole('switch').first()).toBeDisabled();
  });
}

for (const [module, selector] of [
  ['supplies', '.sp-search-wrap.aldeckot-liquid-search'],
  ['nfe', '.nfe-global-search.aldeckot-liquid-search'],
  ['settings', '.settings-search.aldeckot-liquid-search']
]) {
  test(`${module} apresenta busca reutilizável com foco e recolhimento`, async ({ page }) => {
    await page.setViewportSize({ width: 1495, height: 830 });
    await page.goto(`/${module}.html`);
    const search = page.locator(selector);
    const button = search.locator('.aldeckot-liquid-toggle');
    const input = search.locator('input');
    await expect(button).toBeVisible();
    if (module === 'nfe') {
      const title = await page.locator('.nfe-table-title').boundingBox();
      const field = await search.boundingBox();
      expect(field.x - title.x).toBeGreaterThan(150);
      expect(field.x - title.x).toBeLessThan(250);
      expect(field.width).toBeLessThanOrEqual(307);
    }
    await button.click();
    await expect(input).toBeFocused();
    await input.fill('teste');
    await expect(input).toHaveValue('teste');
    await input.press('Escape');
    await expect(search).not.toHaveClass(/is-open/);
    await page.setViewportSize({ width: 390, height: 844 });
    await button.click();
    const edge = await search.evaluate(element => ({
      field: element.querySelector('input').getBoundingClientRect().right,
      button: element.querySelector('button').getBoundingClientRect().right,
      viewport: innerWidth
    }));
    expect(edge.field).toBeLessThanOrEqual(edge.viewport + 1);
    expect(edge.button).toBeLessThanOrEqual(edge.viewport + 1);
  });
}

test('Home do Controle TI abre Nova OS para criar uma tabela', async ({ page }) => {
  await page.goto('/control.html');
  const action = page.getByRole('button', { name: 'Nova OS' });
  await expect(action).toBeVisible();
  await action.click();
  const dialog = page.locator('.table-form-dialog');
  await expect(dialog.getByRole('heading', { name: 'Nova Tabela' })).toBeVisible();
  await expect(dialog.getByRole('textbox', { name: 'Nome da Tabela' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Criar' })).toBeVisible();
});

test('Home do Controle TI separa situação operacional da limpeza', async ({ page }) => {
  await page.setViewportSize({ width: 1495, height: 836 });
  await page.addInitScript(() => { window.__testControlRows = true; });
  await page.goto('/control.html');
  const sidebar = page.locator('.module-home-sidebar');
  await expect(sidebar.getByRole('heading', { name: 'Distribuição por Status' })).toBeVisible();
  await expect(sidebar.getByRole('heading', { name: 'Distribuição por Situação' })).toBeVisible();
  await expect(sidebar.getByText('Aguardando peça')).toBeVisible();
  await expect(sidebar.getByText('Preventiva')).toHaveCount(0);
  const table = page.locator('.inventory-module-data-control .inventory-data');
  await expect(table).toBeVisible();
  await expect(table.locator('tbody tr')).toHaveCount(1);
  await table.locator('tbody tr').click();
  await expect(page.locator('.control-classification-card')).toBeVisible();
  await expect(page.locator('.control-case-action-card')).toBeVisible();
  await page.locator('.control-classification-card').scrollIntoViewIfNeeded();
  await expect(page.locator('.control-classification-card')).toBeInViewport();
  await page.locator('.control-case-action-card').scrollIntoViewIfNeeded();
  await expect(page.locator('.control-case-action-card')).toBeInViewport();
  await page.locator('.control-case-action-card').getByRole('button', { name: 'Acompanhar chamado' }).click();
  await expect(page.locator('.control-case-detail').getByRole('button', { name: 'Diagnóstico' })).toBeVisible();
});

test('Flux troca de mês com os filtros ativos e a casa retorna à Home', async ({ page }) => {
  await page.addInitScript(() => { window.__testFluxMonths = true; });
  await page.goto('/flux.html?table=flux-oct');
  const months = page.getByRole('combobox', { name: 'Mês e ano' });
  await expect(months).toHaveValue('flux-oct');
  await expect(page.getByRole('button', { name: 'Abrir histórico de Impressora' })).toBeVisible();
  const reason = page.getByRole('combobox', { name: 'Filtrar por motivo' });
  await reason.selectOption('Transferência');
  await page.getByRole('button', { name: 'Mês anterior disponível' }).click();
  await expect(months).toHaveValue('flux-sep');
  await expect(reason).toHaveValue('Transferência');
  await expect(page.getByRole('button', { name: 'Abrir histórico de Monitor' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Abrir histórico de Impressora' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Início do Flux' }).click();
  await expect(page.locator('.module-home-navigation')).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Abrir mês' })).toHaveValue('');
  await page.getByRole('combobox', { name: 'Abrir mês' }).selectOption('flux-oct');
  await expect(months).toHaveValue('flux-oct');
});

test('Home do Flux mostra cartões recentes e abre o mês selecionado', async ({ page }) => {
  await page.addInitScript(() => { window.__testFluxMonths = true; });
  await page.goto('/flux.html');
  await expect(page.locator('.module-home-navigation')).toBeVisible();
  await expect(page.locator('.flux-home-list .flux-card')).toHaveCount(2);
  await expect(page.getByRole('combobox', { name: 'Abrir mês' })).toHaveValue('');
  await page.getByRole('combobox', { name: 'Abrir mês' }).selectOption('flux-oct');
  await expect(page.getByRole('combobox', { name: 'Mês e ano' })).toHaveValue('flux-oct');
});

test('Flux abre a ficha unificada e navega pelo histórico sem perder o equipamento', async ({ page }) => {
  await page.addInitScript(() => { window.__testFluxMonths = true; });
  await page.goto('/flux.html?table=flux-oct');
  await page.getByRole('button', { name: 'Abrir histórico de Impressora' }).click();
  const modal = page.locator('.eqd-modal');
  await expect(modal.getByText('Detalhes da Movimentação')).toBeVisible();
  await expect(modal.locator('.eqd-hero-copy h2')).toHaveText('Impressora');
  await modal.getByRole('button', { name: 'Abrir histórico completo do equipamento' }).click();
  await expect(modal.getByRole('heading', { name: 'Histórico do equipamento' })).toBeVisible();
  await modal.getByRole('button', { name: 'Voltar aos detalhes' }).click();
  await expect(modal.locator('.eqd-hero-copy h2')).toHaveText('Impressora');
  await expect(modal.getByText('Aguardando retorno.')).toBeVisible();
  await expect(modal.getByRole('button', { name: 'Detalhes técnicos' })).toHaveCount(0);
});

test('Flux mostra envio e recebimento vinculados em meses distintos', async ({ page }) => {
  await page.setViewportSize({ width: 1495, height: 836 });
  await page.addInitScript(() => { window.__testFluxCycle = true; });
  await page.goto('/flux.html?table=flux-oct');
  const card = page.locator('.flux-card').first();
  await expect(card.locator('.flux-card-direction.send')).toHaveCount(1);
  await expect(card.locator('.flux-card-direction:not(.send)')).toHaveCount(1);
  await expect(card.locator('.flux-card-status')).toHaveClass(/entregue/);
  await expect(card.locator('.flux-card-status')).toHaveCSS('color', 'rgb(74, 234, 156)');
  await page.getByRole('button', { name: 'Abrir histórico de Pin Pad' }).click();
  let modal = page.locator('.eqd-modal');
  const sendCard = modal.locator('.eqd-card', { has: page.getByRole('heading', { name: 'Envio do equipamento' }) });
  const receiptCard = modal.locator('.eqd-card', { has: page.getByRole('heading', { name: 'Recebimento do equipamento' }) });
  await expect(sendCard.getByText('Falha no teclado')).toBeVisible();
  await expect(receiptCard.getByText('Teste concluído')).toBeVisible();
  await modal.getByRole('button', { name: /Acessar registro de recebimento/ }).click();
  modal = page.locator('.eqd-modal');
  await expect(page.getByRole('combobox', { name: 'Mês e ano' })).toHaveValue('flux-dec');
  await expect(page.locator('.flux-card').first().locator('.flux-card-status')).toHaveClass(/recebido/);
  await expect(page.locator('.flux-card').first().locator('.flux-card-status')).toHaveCSS('color', 'rgb(66, 223, 180)');
  await expect(modal.locator('.eqd-card', { has: page.getByRole('heading', { name: 'Envio do equipamento' }) }).getByText('Falha no teclado')).toBeVisible();
  await modal.getByRole('button', { name: /Acessar registro de envio/ }).click();
  await expect(page.getByRole('combobox', { name: 'Mês e ano' })).toHaveValue('flux-oct');
});

test('Flux abre o chamado técnico vinculado sem criar outro', async ({ page }) => {
  await page.addInitScript(() => { window.__testFluxCycle = true; window.__testTechnicalCase = true; });
  await page.goto('/flux.html?table=flux-oct');
  await page.getByRole('button', { name: 'Abrir histórico de Pin Pad' }).click();
  await page.getByRole('button', { name: 'Detalhes técnicos' }).click();
  const detail = page.locator('.control-case-dialog');
  await expect(detail.getByText('Chamado case-linked')).toBeVisible();
  await expect(detail.getByRole('button', { name: 'Diagnóstico' })).toBeVisible();
});

test('Flux inicia retorno dentro dos detalhes do envio entregue', async ({ page }) => {
  await page.setViewportSize({ width: 1495, height: 836 });
  await page.addInitScript(() => { window.__testFluxReturn = true; });
  await page.goto('/flux.html?table=flux-oct');
  await expect(page.locator('.flux-card-entry > .flux-register-return')).toHaveCount(0);
  await page.getByRole('button', { name: 'Abrir histórico de Pin Pad' }).click();
  await expect(page.locator('.flux-return-section').getByRole('button', { name: 'Registrar retorno' })).toBeInViewport();
  await page.locator('.flux-return-section').getByRole('button', { name: 'Registrar retorno' }).click();
  const form = page.locator('[data-flux-return-form]');
  await expect(form.locator('[name="sourceTableId"]')).toHaveValue('flux-oct');
  await expect(form.locator('[name="sendId"]')).toHaveValue('returnable-send');
  await expect(form.locator('[name="originCompany"]')).toHaveValue('Filial Ajuda');
  await expect(form.locator('[name="destinationCompany"]')).toHaveValue('Matriz');
});

test('Flux confirma envio pelo assistente de entrega com registro escolhido', async ({ page }) => {
  await page.addInitScript(() => { window.__testFluxMonths = true; });
  await page.goto('/flux.html?table=flux-oct');
  await page.getByRole('button', { name: 'Abrir histórico de Impressora' }).click();
  const detail = page.locator('.eqd-modal');
  await expect(detail.getByRole('button', { name: 'Marcar em trânsito' })).toBeVisible();
  await detail.getByRole('button', { name: 'Confirmar entrega' }).click();
  const form = page.locator('[data-flux-delivery-form]');
  await expect(form.locator('[name="itemId"]')).toHaveValue('envio-out');
  await expect(form.locator('[name="carrier"]')).toBeVisible();
  await expect(form.locator('[name="notes"]')).toBeVisible();
});

test('Flux mantém a etapa em trânsito separada da entrega', async ({ page }) => {
  await page.addInitScript(() => { window.__testFluxMonths = true; });
  await page.goto('/flux.html?table=flux-oct');
  await page.getByRole('button', { name: 'Abrir histórico de Impressora' }).click();
  await page.locator('.eqd-modal').getByRole('button', { name: 'Marcar em trânsito' }).click();
  const status = page.locator('[data-flux-operation-form] [name="nextStatus"]');
  await expect(status.locator('option[value="Em Trânsito"]')).toHaveCount(1);
  await expect(status.locator('option[value="Entregue"]')).toHaveCount(0);
});

test('Flux exige e envia os detalhes do recebimento em uma confirmação', async ({ page }) => {
  await page.addInitScript(() => { window.__testFluxReceipt = true; });
  await page.goto('/flux.html?table=flux-oct');
  await page.getByRole('button', { name: 'Abrir histórico de Monitor' }).click();
  await page.locator('.eqd-modal').getByRole('button', { name: 'Confirmar recebimento' }).click();
  const form = page.locator('[data-flux-operation-form]');
  await form.locator('[name="nextStatus"]').selectOption('Recebido');
  await form.locator('[name="occurredAt"]').fill('2026-10-16T10:00');
  await form.locator('[name="responsible"]').fill('Ricardo');
  await form.locator('[name="carrier"]').fill('Transporte interno');
  await form.locator('[name="receiptCondition"]').fill('Sem avarias');
  await form.locator('[name="receiptReason"]').fill('Retorno ao escritório');
  await form.getByRole('button', { name: 'Confirmar movimentação' }).click();
  await expect.poll(() => page.evaluate(() => window.__receiptConfirmation?.p_condition)).toBe('Sem avarias');
  const payload = await page.evaluate(() => window.__receiptConfirmation);
  expect(payload.p_carrier).toBe('Transporte interno');
  expect(payload.p_reason).toBe('Retorno ao escritório');
  await expect(page.getByText(/aguarda a migração 147/)).toBeVisible();
});

test('Inventário registra limpeza com observação em quadro próprio', async ({ page }) => {
  await page.addInitScript(() => { window.__testInventoryCleaning = true; });
  await page.goto('/inventory.html?table=inv-printers');
  await page.locator('tr[data-inv-item]').click();
  let modal = page.locator('.eqd-modal');
  await expect(modal.getByRole('heading', { name: 'Controle de Limpeza' })).toBeVisible();
  await modal.getByRole('button', { name: 'Registrar nova limpeza' }).click();
  const form = page.locator('[data-inv-cleaning-form]');
  await form.locator('[name="type"]').selectOption('Regular');
  await form.locator('[name="observations"]').fill('Borracha e superfície higienizadas');
  await form.getByRole('button', { name: 'Registrar limpeza' }).click();
  await expect.poll(() => page.evaluate(() => window.__cleaningWrite?.observations))
    .toBe('Borracha e superfície higienizadas');
  modal = page.locator('.eqd-modal');
  await expect(modal.locator('[data-eqd-cleaning-history]')).toContainText('Borracha e superfície higienizadas');
});

test('Inventário abre o chamado vinculado no Controle TI', async ({ page }) => {
  await page.addInitScript(() => { window.__testInventoryCleaning = true; window.__testInventoryCase = true; });
  await page.goto('/inventory.html?table=inv-printers');
  await page.locator('tr[data-inv-item]').click();
  const modal = page.locator('.eqd-modal');
  await modal.getByRole('button', { name: /Consultar registros e pendências no Controle TI/ }).click();
  const link = modal.getByRole('link', { name: 'Abrir no Controle TI' });
  await expect(link).toHaveAttribute('href', 'control.html?item=control-linked&case=case-linked');
  await link.click();
  await expect(page).toHaveURL(/control\.html(?:\?|$)/);
  await expect(page.locator('.control-case-dialog')).toContainText('Chamado case-linked');
});

test('Inventário identifica campos alterados durante edição conjunta', async ({ page }) => {
  await page.addInitScript(() => { window.__testInventoryCleaning = true; });
  await page.goto('/inventory.html?table=inv-printers');
  await page.locator('tr[data-inv-item]').click();
  await page.locator('.eqd-modal').getByRole('button', { name: 'Ações' }).click();
  await page.locator('[data-inv-edit-item]').click();
  const form = page.locator('.eqd-editor-overlay [data-inv-item-form]');
  await form.locator('[name="model"]').fill('MP-4200 TH');
  await expect(form.locator('.eqd-editor-change-summary')).toHaveText('1 campo alterado ainda sem salvar');
  await expect(form.locator('[name="model"]').locator('xpath=ancestor::label')).toHaveClass(/eqd-field-changed/);
  await form.locator('[name="status"]').selectOption('Reserva');
  await expect(form.locator('.eqd-editor-change-summary')).toHaveText('2 campos alterados ainda sem salvar');
  await form.locator('[name="model"]').fill('MP-4200');
  await expect(form.locator('.eqd-editor-change-summary')).toHaveText('1 campo alterado ainda sem salvar');
  await form.locator('[data-inv-cleaning-type]').selectOption('Regular');
  await expect(form.locator('.eqd-editor-change-summary')).toHaveText('2 campos alterados ainda sem salvar');
  await form.getByRole('button', { name: 'Cancelar' }).click();
  await expect(page.getByText('Há alterações não salvas. Descartar as alterações?')).toBeVisible();
});
