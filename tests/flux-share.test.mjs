import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { model } = require('../flux-share.js');

test('envio pendente não mostra data prevista como recebimento confirmado', () => {
  const result = model({ equipment: 'Pin Pad', movement: 'Envio', sendDate: '2026-12-07', receivedDate: '2026-12-08', status: 'Pendente', notes: 'Falha no cartão' }, { tableName: 'Dezembro 2026', exportedAt: new Date('2026-12-11T14:00:00Z') });
  assert.equal(result.received, 'Aguardando confirmação');
  assert.equal(result.sent, '07/12/2026');
  assert.equal(result.notes, 'Falha no cartão');
  assert.equal(result.category, 'Dezembro 2026');
});

test('entrada física confirmada mantém remetente e destinatário na direção original', () => {
  const result = model({ equipment: 'Leitor', movement: 'Recebimento', receivedAt: '2026-12-08T13:00:00Z', senderCompany: 'Filial', destinationCompany: 'Matriz', status: 'Recebido', serial: 'S-12' }, { exportedAt: new Date('2026-12-11T14:00:00Z') });
  assert.equal(result.received, '08/12/2026');
  assert.equal(result.sender, 'Filial');
  assert.equal(result.destination, 'Matriz');
  assert.equal(result.tag, 'Não informado');
  assert.match(result.fileName, /^ALDECKOT_Flux_Leitor_S-12_2026-12-08$/);
});
