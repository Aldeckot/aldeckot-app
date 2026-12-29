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
  assert.deepEqual(calls, ['save_inventory_edit_unified']);
});

test('edição combinada entrega campos, motivo, limpeza e verificação na mesma RPC', async () => {
  const calls = [];
  const client = {
    rpc: async (name, args) => {
      calls.push({ name, args });
      return { data: { item: { id: 'item-id' }, alreadyApplied: false }, error: null };
    },
    from: () => { throw new Error('A ordenação opcional não está disponível neste teste'); }
  };
  const window = {
    ALDECKOT_SUPABASE_CONFIG: { url: 'https://example.supabase.co', publishableKey: 'test-key' },
    supabase: { createClient: () => client }
  };
  runInNewContext(source, { window, console: { warn() {} }, Map, Date, URLSearchParams, setTimeout, clearTimeout });
  const saved = await window.AldeckotSupabase.inventory.saveItem('table-id', {
    equipment: 'Pin Pad', model: 'PPC 930', brand: 'Gertec', serial: '123', tag: 'PP004',
    sector: 'CPD', location: 'Sala CPD', status: 'Reserva', situation: 'Verificando',
    notes: 'Conferir equipamento', priority: 'Alta', cleaning: 'Preventiva',
    pendingCleaning: { type: 'Preventiva', performedOn: '2026-12-28', observations: 'Limpo' },
    verificationReason: 'Conferência técnica', expectedUpdatedAt: '2026-12-10T12:00:00Z',
    saveRequestId: 'request-id'
  }, 'item-id', 'Campos atualizados', {
    previousLocation: 'PDV 01', reason: 'Remanejamento para o CPD'
  });
  assert.equal(saved.id, 'item-id');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'save_inventory_edit_unified');
  assert.equal(calls[0].args.p_values.location, 'Sala CPD');
  assert.equal(calls[0].args.p_values.sector, 'CPD');
  assert.equal(calls[0].args.p_values.status, 'Reserva');
  assert.equal(calls[0].args.p_values.situation, 'Verificando');
  assert.equal(calls[0].args.p_movement_reason, 'Remanejamento para o CPD');
  assert.equal(calls[0].args.p_verification_reason, 'Conferência técnica');
  assert.equal(calls[0].args.p_cleaning.observations, 'Limpo');
  assert.equal(calls[0].args.p_request_id, 'request-id');
});
