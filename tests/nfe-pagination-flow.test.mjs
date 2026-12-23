import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
const overview = createRequire(import.meta.url)('../nfe-overview.js');

test('navegação fiscal mantém todos os registros entre páginas e corrige página vazia', async () => {
  let total = 31;
  const loads = [];
  const handlers = {};
  const page = action => ({ dataset: { nfePage: action }, addEventListener: (_, fn) => { handlers[action] = fn; } });
  const root = { innerHTML: '',
    querySelector: selector => selector === '[data-nfe-page-size]' ? { addEventListener: (_, fn) => { handlers.size = fn; } } : null,
    querySelectorAll: selector => selector === '[data-nfe-page]' ? ['first', 'prev', 'next', 'last'].map(page) : []
  };
  const api = {
    load: async options => {
      loads.push({ page: options.page, size: options.pageSize });
      const start = (options.page - 1) * options.pageSize;
      return { count: total, items: Array.from({ length: Math.max(0, Math.min(options.pageSize, total - start)) }, (_, i) => ({
        id: String(start + i), nfeNumber: String(start + i), pdv: 'PDV de teste', reason: 'Erro no cartão', occurredAt: '2026-12-01T10:00:00Z'
      })) };
    },
    dashboard: async () => ({ total, reasons: { 'Erro no cartão': total } }),
    recurringPdvAlerts: async () => []
  };
  const window = { location: { search: '' }, localStorage: { getItem: () => null, setItem() {} },
    AldeckotAuth: { session: true, isAdmin: false }, AldeckotNfeOverview: overview,
    AldeckotSupabase: { nfe: api, init: async () => {} }, AldeckotModulePanels: { actions: () => '' },
    addEventListener() {}, setTimeout, clearTimeout };
  vm.runInNewContext(readFileSync(new URL('../nfe.js', import.meta.url), 'utf8'), {
    window, document: { getElementById: id => id === 'app' ? root : {}, addEventListener() {} }, URLSearchParams, Intl, Date, console
  });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  await settle();
  assert.equal((root.innerHTML.match(/class="nfe-row"/g) || []).length, 25);
  handlers.next(); await settle();
  assert.deepEqual(loads.at(-1), { page: 2, size: 25 });
  assert.equal((root.innerHTML.match(/class="nfe-row"/g) || []).length, 6);
  assert.match(root.innerHTML, /Página 2 de 2/);
  total = 5;
  handlers.last(); await settle();
  assert.deepEqual(loads.at(-1), { page: 1, size: 25 });
  assert.equal((root.innerHTML.match(/class="nfe-row"/g) || []).length, 5);
  total = 31;
  handlers.size({ target: { value: '50' } }); await settle();
  assert.deepEqual(loads.at(-1), { page: 1, size: 50 });
  assert.equal((root.innerHTML.match(/class="nfe-row"/g) || []).length, 31);
});
