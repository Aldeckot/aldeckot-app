import { test } from 'node:test';
import assert from 'node:assert/strict';
import report from '../flux-report.js';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const controls = (() => {
  global.window = { AldeckotModuleTableControls: null };
  require('../module-table-controls.js');
  const result = global.window.AldeckotModuleTableControls;
  delete global.window;
  return result;
})();

test('período da tabela mensal usa o ano e o mês selecionados', () => {
  assert.equal(controls.periodIso({ name: 'Dezembro / 2026' }), '2026-12');
  assert.equal(controls.periodIso({ name: 'JANEIRO 2027' }), '2027-01');
  assert.equal(controls.periodIso({ name: 'Tabela livre' }), null);
});

test('envios históricos permanecem no mês de envio após retorno e deduplicam por registro', () => {
  const records = [
    { id: 'send-b', movement: 'Envio', equipment: 'Monitor', sendDate: '2026-12-25', reason: 'Manutenção', notes: 'Tela com riscos', status: 'Recebido' },
    { id: 'send-a', movement: 'Envio', equipment: 'Monitor', sendDate: '2026-12-03', reason: 'Troca', notes: 'Fonte avariada' },
    { id: 'send-a', movement: 'Envio', equipment: 'Monitor', sendDate: '2026-12-03', reason: 'Troca' },
    { id: 'send-c', movement: 'Envio', equipment: 'Monitor', sendDate: '2027-01-03', reason: 'Transferência' },
    { id: 'receipt', movement: 'Recebimento', equipment: 'Monitor', receivedDate: '2026-12-26' }
  ];
  const rows = report.movements(records, 'Envio', '2026-12');
  assert.deepEqual(rows.map(row => row.id), ['send-a', 'send-b']);
  assert.equal(rows[1].notes, 'Tela com riscos');
});

test('recebimentos usam data e motivo próprios, mesmo após envio em outro mês', () => {
  const records = [
    { id: 'return-1', movement: 'Recebimento', equipment: 'Nobreak', sendDate: '2026-11-20', receivedDate: '2026-12-10', returnOf: 'send-1', reason: 'Manutenção', returnReason: 'Conserto finalizado', notes: 'Teste de carga aprovado' },
    { id: 'receipt-2', movement: 'Recebimento', equipment: 'Nobreak', receivedDate: '2026-12-11', reason: 'Aquisição', notes: 'Recebido lacrado' },
    { id: 'return-2', movement: 'Recebimento', equipment: 'Nobreak', receivedDate: '2027-01-11', returnOf: 'send-2', reason: 'Troca', returnReason: '' }
  ];
  const rows = report.movements(records, 'Recebimento', '2026-12');
  assert.deepEqual(rows.map(row => row.reason), ['Conserto finalizado', 'Aquisição']);
  assert.deepEqual(rows.map(row => row.id), ['return-1', 'receipt-2']);
  assert.equal(report.movements(records, 'Recebimento', '2027-01')[0].reason, '');
});

test('PDF A4 mantém oito colunas, observações extensas e cabeçalho repetido', () => {
  const rows = report.movements([{ id: '1', movement: 'Envio', equipment: 'Impressora', brand: 'APC', model: 'X1', serial: '123', sector: 'TI', sendDate: '2026-12-01', reason: 'Transferência', notes: 'Observação extensa <sem cortes> ' + 'detalhes '.repeat(80) }], 'Envio', '2026-12');
  const html = report.documentHtml('Envio', '2026-12', rows, '05/12/2026 10:00', 'https://example.test/logo.png', 'V2.2.17');
  assert.match(html, /@page\{size:A4 portrait/);
  assert.match(html, /thead\{display:table-header-group\}/);
  assert.deepEqual([...html.matchAll(/<th>(.*?)<\/th>/g)].map(match => match[1]), [
    'Equipamento', 'Marca', 'Modelo', 'Número de série', 'Setor', 'Data do envio', 'Motivo do envio', 'Observação'
  ]);
  assert.match(html, /Observação extensa &lt;sem cortes&gt;/);
  assert.match(html, /detalhes detalhes detalhes/);
  assert.doesNotMatch(html, /<th>(TAG|Status|Situação)<\/th>/);
  assert.match(html, /ALDECKOT_Flux_Envios_2026-12/);
  assert.equal((html.match(/<tbody><tr>/g) || []).length, 1);
});

test('consulta os registros por data do evento com paginação sem usar status', () => {
  const source = readFileSync(new URL('../supabase-client.js', import.meta.url), 'utf8');
  const method = source.slice(source.indexOf('async reportMovements('), source.indexOf('async createTable(values)', source.indexOf('async reportMovements(')));
  assert.match(method, /dateColumn = movement === 'Envio' \? 'send_date' : 'received_date'/);
  assert.match(method, /\.range\(from, from \+ 499\)/);
  assert.doesNotMatch(method, /\.eq\('status'/);
});
