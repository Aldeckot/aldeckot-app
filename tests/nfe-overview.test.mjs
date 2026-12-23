import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { summarize, condition } = createRequire(import.meta.url)('../nfe-overview.js');

test('resumo fiscal usa toda a distribuição, incluindo motivos adicionais', () => {
  const input = { total: 40, today: 3, month: 12, reasons: { 'Erro no SASII': 10, 'Erro no cartão': 25, 'Falha de rede': 5 } };
  const summary = summarize(input);
  assert.equal(summary.total, 40);
  assert.equal(summary.today, 3);
  assert.equal(summary.month, 12);
  assert.equal(summary.rows.reduce((sum, row) => sum + row.percent, 0), 100);
  assert.equal(summary.rows.find(row => row.name === 'Falha de rede').percent, 12.5);
  assert.equal(summary.rows.filter(row => row.name === 'Erro no SASII').length, 1);
  assert.equal(summary.rows.find(row => row.name === 'Erro no SASII').label, 'Erro no S@SI');
  assert.equal(summary.dominant, 'Erro no cartão');
  assert.equal(input.reasons['Erro no SASII'], 10);
});

test('resumo vazio não inventa um motivo mais recorrente nem porcentagens inválidas', () => {
  const result = summarize();
  assert.equal(result.dominant, 'Sem ocorrências');
  assert.ok(result.rows.every(row => row.count === 0 && row.percent === 0));
  const tied = summarize({ total: 4, reasons: { 'Erro no cartão': 2, 'Erro no Pin Pad': 2 } });
  assert.equal(tied.dominant, 'Erro no Pin Pad / Erro no cartão');
});

test('cores dos motivos não mudam quando as quantidades ou ordem da resposta mudam', () => {
  const first = summarize({ total: 3, reasons: { Rede: 2, Impressão: 1 } });
  const second = summarize({ total: 8, reasons: { Impressão: 5, Rede: 3 } });
  assert.deepEqual(first.rows.map(({ name, color }) => ({ name, color })), second.rows.map(({ name, color }) => ({ name, color })));
});

test('consulta bem-sucedida sem reincidência não é evidência de operação normal', () => {
  assert.equal(condition({ updatedAt: '2026-12-23T13:00:00Z', alerts: [] }).tone, 'neutral');
  assert.equal(condition({ updatedAt: '2026-12-23T13:00:00Z', alerts: [] }).title, 'Status não confirmado');
  assert.equal(condition({ loading: true }).title, 'Consultando dados');
  assert.equal(condition({ error: 'offline', alerts: [{}] }).title, 'Atualização indisponível');
  assert.equal(condition({ updatedAt: '2026-12-23T13:00:00Z', alerts: [{}] }).title, 'Revisão necessária');
});
