import test from 'node:test';
import assert from 'node:assert/strict';
import board from '../control-board.js';

test('a Home do Controle TI separa status e situação operacional da limpeza', () => {
  const rows = board.distributions([
    { status: 'Em manutenção', operationalStatus: 'Em manutenção', operationalSituation: 'Aguardando peça', situation: 'Preventiva' },
    { status: 'Manutenção concluída', operationalStatus: 'Concluído', operationalSituation: 'Verificação concluída', situation: 'Completa' },
    { status: 'Em uso', operationalStatus: 'Em uso', operationalSituation: '', situation: 'Regular' }
  ]);
  const counts = values => Object.fromEntries(values.map(({ label, count }) => [label, count]));
  assert.equal(counts(rows.status)['Em manutenção'], 1);
  assert.equal(counts(rows.status)['Concluído'], 1);
  assert.equal(counts(rows.situation)['Aguardando peça'], 1);
  assert.equal(counts(rows.situation)['Verificação concluída'], 1);
  assert.equal(counts(rows.situation)['Sem situação definida'], 1);
  assert.equal(rows.situation.some(row => ['Preventiva', 'Completa', 'Regular'].includes(row.label)), false);
  assert.equal(rows.status.reduce((total, row) => total + row.count, 0), 3);
  assert.equal(rows.situation.reduce((total, row) => total + row.count, 0), 3);
});
