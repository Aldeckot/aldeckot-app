import test from 'node:test';
import assert from 'node:assert/strict';
import holidays from '../brazil-holidays.js';

test('o calendário inclui os feriados nacionais e distingue pontos facultativos', () => {
  assert.equal(holidays.on('2026-04-03')?.name, 'Paixão de Cristo');
  assert.equal(holidays.on('2026-09-07')?.name, 'Independência do Brasil');
  assert.equal(holidays.on('2026-11-20')?.type, 'Feriado nacional');
  assert.equal(holidays.on('2026-12-25')?.name, 'Natal');
  assert.equal(holidays.on('2026-06-04'), null); // Corpus Christi: ponto facultativo federal.
  assert.equal(holidays.on('2026-02-17'), null); // Carnaval: ponto facultativo.
});

test('a Sexta-feira da Paixão acompanha a Páscoa em anos distintos', () => {
  assert.equal(holidays.on('2024-03-29')?.name, 'Paixão de Cristo');
  assert.equal(holidays.on('2028-04-14')?.name, 'Paixão de Cristo');
  assert.equal(holidays.on('2023-11-20'), null);
  assert.strictEqual(holidays.forYear(2026), holidays.forYear(2026));
});
