import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import test from 'node:test';

const source = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../supabase-client.js'), 'utf8');

test('movimentação de periférico em PDV não grava parcialmente quando falta a operação transacional', async () => {
  const calls = [];
  const client = {
    rpc: async name => {
      calls.push(name);
      return { data: null, error: { code: 'PGRST202', message: 'Function not found' } };
    },
    from: table => { calls.push(`write:${table}`); throw new Error('Gravação fora da transação'); }
  };
  const window = {
    ALDECKOT_SUPABASE_CONFIG: { url: 'https://example.supabase.co', publishableKey: 'test-key' },
    supabase: { createClient: () => client }
  };
  runInNewContext(source, { window, console, Map, Date, URLSearchParams, setTimeout, clearTimeout });
  await assert.rejects(window.AldeckotSupabase.inventory.saveItem('table-id', {
    equipment: 'Pin Pad', model: 'PPC 930', brand: 'Gertec', serial: '123', tag: 'PP004',
    sector: 'Loja', location: 'PDV 05', status: 'Ativo', situation: 'Normal', notes: '', priority: 'Estável'
  }, 'item-id', 'Mudança de PDV', {
    expectedUpdatedAt: '2026-12-10T12:00:00Z', previousLocation: 'PDV 01',
    previousTag: 'PP004', reason: 'Troca de terminal', operationId: 'operation-id'
  }), /Nenhuma alteração foi salva/);
  assert.deepEqual(calls, ['inventory_save_pdv_peripheral']);
});
