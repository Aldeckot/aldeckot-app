import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const pdf = require('../inventory-pdf.js');
const items = [
  { equipment: 'Pinpad', model: 'PPC 930', brand: 'Gertec', serial: 'A-1', tag: 'TAG-1', status: 'Ativo', location: 'PDV 01', notes: 'Observação curta' },
  { equipment: 'Maquininha', model: 'Smart POS', brand: 'Stone', serial: 'B-2', tag: 'TAG-2', status: 'Reserva', location: 'Estoque', notes: 'Uma observação média que precisa aparecer integralmente no documento.' },
  { equipment: ' pinpad ', model: 'PPC 930', brand: 'Gertec', serial: 'C-3', tag: 'TAG-3', status: 'Ativo', location: 'PDV 02', notes: 'Observação extensa '.repeat(30) }
];

test('tipos vêm dos registros, sem duplicidade, e seleção individual, múltipla e completa', () => {
  const types = pdf.equipmentTypes(items);
  assert.deepEqual(types.map(type => [type.name, type.count]), [['Maquininha', 1], ['Pinpad', 2]]);
  assert.equal(pdf.selectedItems(items, [types[1].id]).length, 2);
  assert.equal(pdf.selectedItems(items, types.map(type => type.id)).length, 3);
  assert.equal(pdf.selectedItems(items, []).length, 0);
});

test('carrega os registros além da página visível', async () => {
  const source = Array.from({ length: 235 }, (_, index) => ({ id: `item-${index}`, equipment: index % 2 ? 'Pinpad' : 'Maquininha' }));
  const pages = [];
  const loaded = await pdf.loadAllItems(async (page, size) => {
    pages.push(page);
    return { items: source.slice((page - 1) * size, page * size), total: source.length };
  });
  assert.deepEqual(pages, [1, 2, 3]);
  assert.equal(loaded.length, 235);
  assert.equal(pdf.selectedItems(loaded, ['pinpad']).length, 117);
});

test('documento limita-se às oito colunas e preserva observações longas', () => {
  const html = pdf.documentHtml('Máquinas de Cartão', items, '04/12/2026', 'https://example.com/logo.png', 'V2.2.12');
  assert.match(html, /<div class="print-brand"><img[^>]+><div><strong>Aldeckot<\/strong><small>SISTEMA DE GESTÃO V2\.2\.12<\/small>/);
  assert.match(html, /<h1>INVENTÁRIO<\/h1>/);
  assert.match(html, /@page\{size:A4 portrait;margin:6mm\}/);
  assert.equal((html.match(/<th>/g) || []).length, 8);
  assert.deepEqual([...html.matchAll(/<th>(.*?)<\/th>/g)].map(match => match[1]),
    ['Equipamento', 'Modelo', 'Marca', 'Número de Série', 'TAG', 'Status', 'Local', 'Observação']);
  for (const label of ['Situação', 'Limpeza', 'Última alteração']) assert.ok(!html.includes(`<th>${label}</th>`));
  assert.equal((html.match(/<tr><td>/g) || []).length, 3);
  assert.ok(html.includes('Observação extensa '.repeat(30).trim()));
  assert.ok(!html.includes('text-overflow:ellipsis'));
  assert.ok(!html.includes('<script>'));
  assert.match(html, /thead\{display:table-header-group\}/);
});
