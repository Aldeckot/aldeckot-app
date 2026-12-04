import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { periodYears, periodsForYear } = createRequire(import.meta.url)('../module-table-controls.js');

test('Flux apresenta apenas os meses do ano escolhido, em ordem decrescente', () => {
  const tables = [
    { id: 'oct-2026', name: 'Outubro / 2026' },
    { id: 'jan-2027', name: 'Janeiro / 2027' },
    { id: 'nov-2026', name: 'Novembro / 2026' },
    { id: 'other', name: 'Arquivo' }
  ];

  assert.deepEqual(periodYears(tables), [2027, 2026]);
  assert.deepEqual(periodsForYear(tables, 2026).map(table => table.id), ['nov-2026', 'oct-2026']);
  assert.deepEqual(periodsForYear(tables, 2027).map(table => table.id), ['jan-2027']);
  assert.deepEqual(periodsForYear(tables, 2028), []);
});
