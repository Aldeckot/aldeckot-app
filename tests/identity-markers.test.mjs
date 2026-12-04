import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { prepare } = require('../flux-search.js');

test('marcadores repetidos não criam vínculos nem alerta de TAG duplicada', () => {
  for (const marker of ['-', '#', '##', '*']) {
    const rows = [
      { id: `${marker}-inventory`, module: 'inventory', tag: marker, serial: marker },
      { id: `${marker}-flux`, module: 'flux', tag: marker, serial: marker }
    ];
    const result = prepare(rows, marker);
    assert.equal(result.length, 2, marker);
    assert.ok(result.every(row => !row.duplicateTag), marker);
  }
});

test('identificador real com caracteres especiais continua identificável', () => {
  const rows = [
    { id: 'a', module: 'inventory', tag: '#ABC', serial: 'SER*1' },
    { id: 'b', module: 'inventory', tag: '#ABC', serial: 'SER*2' }
  ];
  const result = prepare(rows, '#ABC');
  assert.equal(result.length, 2);
  assert.ok(result.every(row => row.duplicateTag));
});
