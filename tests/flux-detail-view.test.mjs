import { createRequire } from 'node:module';
import test from 'node:test';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { render } = require('../equipment-detail-view.js');

test('retorno vinculado sem acesso ao envio não é apresentado como recebimento direto', () => {
  const receipt = { id: 'return-1', returnOf: 'send-1', movement: 'Recebimento',
    equipment: 'Pin Pad', status: 'Recebido', receivedDate: '2026-12-08' };
  const html = render(receipt, { module: 'flux', fluxCycle: { send: null, receipt } });
  assert.match(html, /envio original está vinculado, mas indisponível nesta consulta/i);
  assert.doesNotMatch(html, /Recebimento direto, sem envio anterior vinculado/);
  assert.match(html, /Recebimento do equipamento/);
});

test('recebimento confirmado mostra motivo, transportadora e condição sem perder os dados da movimentação', () => {
  const receipt = { id: 'receipt-1', movement: 'Recebimento', equipment: 'Monitor',
    status: 'Recebido', receivedAt: '2026-12-12T10:00:00Z',
    senderCompany: 'Filial', destinationCompany: 'Matriz',
    receiverResponsible: 'Ricardo', receiptCarrier: 'Transporte interno',
    receiptReason: 'Retorno para uso', receiptCondition: 'Sem avarias',
    situation: 'Transferência', tableName: 'DEZEMBRO 2026' };
  const html = render(receipt, { module: 'flux' });
  for (const value of ['Transporte interno', 'Retorno para uso', 'Sem avarias', 'Filial', 'Matriz'])
    assert.match(html, new RegExp(value));
  assert.match(html, /Condição do equipamento/);
});
