import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const sql = readFileSync(new URL('../supabase/132_inventory_default_sectors.sql', import.meta.url), 'utf8');
const sectors = ['Frente de Loja', 'Doca', 'Escritório', 'Informática',
  'Monitoramento', 'Tesouraria', 'Padaria', 'Açougue', 'Refeitório'];

test('a migração provisiona os nove setores sem reclassificar equipamentos', () => {
  for (const sector of sectors) assert.match(sql, new RegExp(`'${sector}'`));
  assert.match(sql, /where t\.id = p_table_id and t\.module = 'inventory'/i);
  assert.match(sql, /on conflict \(table_id, name_key\) do nothing/i);
  assert.match(sql, /after insert on public\.module_tables/i);
  assert.match(sql, /where t\.module = 'inventory'/i);
  assert.doesNotMatch(sql, /\bupdate\s+public\.inventory_items\b/i);
});
