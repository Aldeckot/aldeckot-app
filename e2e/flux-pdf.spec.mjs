import { expect, test } from '@playwright/test';

const sdk = `(() => {
  const user = { id: '00000000-0000-4000-8000-000000000001' };
  const profile = { id: user.id, full_name: 'Usuário de Teste', role: 'admin', status: 'active', module_permissions: {} };
  const rows = [
    { id: 'send-1', movement: 'Envio', equipment: 'Monitor', brand: 'A', model: 'M1', serial: '111', sector: 'TI', send_date: '2026-11-20', reason: 'Manutenção', notes: 'Enviado para conserto', status: 'Recebido' },
    { id: 'return-1', movement: 'Recebimento', equipment: 'Monitor', brand: 'A', model: 'M1', serial: '111', sector: 'TI', send_date: '2026-11-20', received_date: '2026-12-02', reason: 'Manutenção', return_of: 'send-1', return_reason: 'Conserto finalizado', notes: 'Teste aprovado', status: 'Recebido' },
    { id: 'send-2', movement: 'Envio', equipment: 'Monitor', brand: 'A', model: 'M1', serial: '111', sector: 'TI', shipping_type: 'Caminhão', send_date: '2026-12-05', reason: 'Troca', notes: 'Segundo ciclo', status: 'Pendente' },
    { id: 'receipt-2', movement: 'Recebimento', equipment: 'Teclado', brand: 'B', model: 'T2', serial: '222', sector: 'Loja', received_date: '2026-12-08', reason: 'Aquisição', notes: 'Lacrado', status: 'Recebido' }
  ];
  const tables = [
    { id: 'flux-dec', name: 'DEZEMBRO 2026', flux_items: rows.filter(row => row.id !== 'send-1') },
    { id: 'flux-nov', name: 'NOVEMBRO 2026', flux_items: [rows[0]] },
    { id: 'flux-jan', name: 'JANEIRO 2027', flux_items: [] }
  ];
  function query(table) {
    const filters = [];
    let range = [0, 999];
    const envelope = data => ({ data, error: null, count: Array.isArray(data) ? data.length : 0 });
    const availableRows = window.__testBulkRows ? rows.concat(Array.from({ length: 501 }, (_, index) => ({
      id: 'bulk-' + index, movement: 'Envio', equipment: 'Ciclo ' + index,
      send_date: '2026-12-06', reason: 'Transferência', notes: 'Registro adicional'
    }))) : rows;
    let chain;
    chain = new Proxy({}, { get(_target, property) {
      if (property === 'then') return resolve => Promise.resolve(envelope(
        table === 'profiles' ? profile : table === 'module_tables' ? tables : table === 'flux_items'
          ? availableRows.filter(row => filters.every(([name, op, value]) => op === 'eq' ? row[name] === value : op === 'gte' ? String(row[name] || '') >= value : String(row[name] || '') < value)).slice(range[0], range[1] + 1) : []
      )).then(resolve);
      if (property === 'single' || property === 'maybeSingle') return () => Promise.resolve(envelope(table === 'profiles' ? profile : null));
      if (property === 'eq' || property === 'gte' || property === 'lt') return (name, value) => { filters.push([name, property, value]); return chain; };
      if (property === 'range') return (start, end) => { range = [start, end]; return chain; };
      return () => chain;
    }});
    return chain;
  }
  window.supabase = { createClient: () => ({
    auth: { getSession: async () => ({ data: { session: { user, access_token: 'test-only' } }, error: null }), getUser: async () => ({ data: { user }, error: null }) },
    from: query,
    rpc: async name => ({ data: name === 'active_equipment_case_situations'
      ? [] : { items: [], total: 0 }, error: null }),
    channel: () => ({ on() { return this; }, subscribe() { return this; } }),
    removeChannel: async () => {},
    storage: { from: () => ({ createSignedUrl: async () => ({ data: null, error: null }) }) }
  }) };
})();`;

test.beforeEach(async ({ page }) => {
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.hostname === '127.0.0.1' && url.pathname === '/supabase-config.js') return route.fulfill({ contentType: 'application/javascript', body: "window.ALDECKOT_SUPABASE_CONFIG={url:'https://example.supabase.co',publishableKey:'test-public-key'}" });
    if (url.hostname === 'cdn.jsdelivr.net' && url.pathname.startsWith('/npm/@supabase/supabase-js@2')) return route.fulfill({ contentType: 'application/javascript', body: sdk });
    if (url.hostname === '127.0.0.1' && url.pathname.startsWith('/api/')) return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' });
    return url.hostname === '127.0.0.1' ? route.continue() : route.abort();
  });
});

test('modal exporta o mês do evento com observação e sem depender do estado atual', async ({ page }) => {
  await page.goto('/flux.html?table=flux-dec');
  await expect(page.getByRole('combobox', { name: 'Mês e ano' })).toHaveValue('flux-dec');
  await page.getByRole('button', { name: 'Exportar PDF' }).click();
  const dialog = page.getByRole('dialog', { name: 'Exportar PDF' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('Dezembro / 2026')).toBeVisible();
  await expect(dialog.locator('[data-flux-pdf-count="Envio"]')).toHaveText('1');
  await expect(dialog.locator('[data-flux-pdf-count="Recebimento"]')).toHaveText('2');
  await expect(dialog.getByRole('button', { name: 'Exportar PDF' })).toBeDisabled();
  await page.evaluate(() => { window.open = () => ({ closed: false, document: { open() {}, write(html) { window.__testPdfHtml = html; }, close() {}, images: [] }, focus() {}, print() {} }); });
  await dialog.getByRole('radio', { name: /Movimentações de recebimento/ }).check();
  await dialog.getByRole('button', { name: 'Exportar PDF' }).click();
  const html = await page.evaluate(() => window.__testPdfHtml);
  expect(html).toContain('ALDECKOT_Flux_Recebimentos_2026-12');
  expect(html).toContain('assets/aldeckot-symbol.png');
  expect(html).toContain('<h1>FLUX</h1>');
  expect(html).toContain('Conserto finalizado');
  expect(html).toContain('Teste aprovado');
  expect(html).toContain('Aquisição');
  expect(html).toContain('<th>Tipo de envio</th>');
  expect(html).not.toContain('<th>Setor</th>');
  expect(html).not.toContain('<td>Manutenção</td>');
  expect((html.match(/<tbody><tr>/g) || []).length).toBe(1);
  expect((html.match(/<tr><td>/g) || []).length).toBe(2);
  await page.getByRole('button', { name: 'Exportar PDF' }).click();
  const sendDialog = page.getByRole('dialog', { name: 'Exportar PDF' });
  await sendDialog.getByRole('radio', { name: /Movimentações de envio/ }).check();
  await sendDialog.getByRole('button', { name: 'Exportar PDF' }).click();
  const sendHtml = await page.evaluate(() => window.__testPdfHtml);
  expect(sendHtml).toContain('ALDECKOT_Flux_Envios_2026-12');
  expect(sendHtml).toContain('Segundo ciclo');
  expect(sendHtml).toContain('<td>Caminhão</td>');
  expect(sendHtml).not.toContain('Enviado para conserto');
  expect((sendHtml.match(/<tr><td>/g) || []).length).toBe(1);
});

test('mês sem eventos informa ausência e bloqueia o PDF', async ({ page }) => {
  await page.goto('/flux.html?table=flux-jan');
  await page.getByRole('button', { name: 'Exportar PDF' }).click();
  const dialog = page.getByRole('dialog', { name: 'Exportar PDF' });
  await dialog.getByRole('radio', { name: /Movimentações de envio/ }).check();
  await expect(dialog.getByText('Nenhuma movimentação desse tipo no período selecionado.')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Exportar PDF' })).toBeDisabled();
});

test('nova movimentação começa pendente e sem recebimento fictício', async ({ page }) => {
  await page.goto('/flux.html?table=flux-dec');
  await page.getByRole('button', { name: 'Nova Transferência' }).click();
  await page.getByRole('radio', { name: /Recebimento pendente/ }).check();
  await page.getByRole('button', { name: 'Continuar' }).click();
  const form = page.locator('.flux-dialog [data-inv-item-form]');
  await expect(form).toBeVisible();
  await expect(form.locator('[name="movement"]')).toHaveValue('Recebimento');
  await expect(form.locator('select[name="status"]')).toHaveValue('Pendente');
  await expect(form.locator('select[name="status"]')).toBeDisabled();
  await expect(form.locator('input[name="receiverResponsible"]')).toBeDisabled();
  await expect(form.locator('input[name="receiverResponsible"]')).toHaveValue('');
  await expect(form.locator('input[name="receivedDate"]')).toBeDisabled();
  await expect(form.locator('input[name="receivedDate"]')).toHaveValue('');
  await expect(form.locator('select[name="situation"] option')).toContainText([
    'Manutenção', 'Defeito', 'Verificando', 'Troca', 'Aquisição', 'Transferência', 'Substituição'
  ]);
});

test('detalhes pendentes oferecem confirmação logística junto à movimentação', async ({ page }) => {
  await page.goto('/flux.html?table=flux-dec');
  await page.locator('[data-inv-item="send-2"]').first().click();
  const card = page.locator('[data-eqd-screen="detail"] .flux-confirm-section');
  await expect(card).toBeVisible();
  await expect(card.locator('h3')).toHaveText('Confirmar movimentação');
  await expect(card.getByRole('button', { name: 'Confirmar entrega' })).toBeVisible();
  await card.getByRole('button', { name: 'Marcar em trânsito' }).click();
  const form = page.locator('[data-flux-operation-form]');
  await expect(form).toBeVisible();
  await expect(form.locator('[name="nextStatus"] option')).toContainText([
    'Selecione a próxima etapa', 'Em trânsito'
  ]);
  await expect(form.locator('[name="occurredAt"]')).toBeDisabled();
  await expect(form.locator('[name="nextStatus"] option[value="Entregue"]')).toHaveCount(0);
});

test('consulta todas as páginas da base e mantém cada movimentação', async ({ page }) => {
  await page.goto('/flux.html?table=flux-dec');
  const count = await page.evaluate(async () => {
    window.__testBulkRows = true;
    return (await window.AldeckotSupabase.flux.reportMovements('2026-12', 'Envio')).length;
  });
  expect(count).toBe(502);
});
