/* Exportação do Flux: uma linha por registro de movimentação, sem consultar o estado atual do equipamento. */
((root, factory) => {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.AldeckotFluxReport = api;
})(typeof window !== 'undefined' ? window : null, () => {
  const text = value => String(value ?? '').trim();
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  const datePt = value => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))
    ? `${value.slice(8, 10)}/${value.slice(5, 7)}/${value.slice(0, 4)}` : text(value);

  function movements(records, movement, period) {
    if (!['Envio', 'Recebimento'].includes(movement) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) return [];
    const seen = new Set();
    return (records || []).filter(row => {
      const date = movement === 'Envio' ? row.sendDate : row.receivedDate;
      if (row.movement !== movement || String(date || '').slice(0, 7) !== period) return false;
      if (row.id && seen.has(row.id)) return false;
      if (row.id) seen.add(row.id);
      return true;
    }).map(row => ({
      id: row.id, equipment: row.equipment, brand: row.brand, model: row.model,
      serial: row.serial, shippingType: row.shippingType,
      date: movement === 'Envio' ? row.sendDate : row.receivedDate,
      reason: movement === 'Envio' ? row.reason : row.returnOf ? row.returnReason : row.reason,
      notes: row.notes,
      timestamp: movement === 'Recebimento' ? row.receivedAt : ''
    })).sort((a, b) => String(a.date).localeCompare(String(b.date))
      || String(a.timestamp || '').localeCompare(String(b.timestamp || ''))
      || String(a.id || '').localeCompare(String(b.id || '')));
  }

  function documentHtml(movement, period, rows, exportedAt, brandUrl, version = '') {
    const sending = movement === 'Envio';
    const kind = sending ? 'Envios' : 'Recebimentos';
    const columns = [['Equipamento', 'equipment'], ['Marca', 'brand'], ['Modelo', 'model'],
      ['Número de série', 'serial'], ['Tipo de envio', 'shippingType'],
      [sending ? 'Data do envio' : 'Data do recebimento', 'date'],
      [sending ? 'Motivo do envio' : 'Motivo do recebimento', 'reason'], ['Observação', 'notes']];
    const widths = [11, 8, 11, 14, 12, 10, 15, 19];
    const brand = `<div class="print-brand">${brandUrl ? `<img src="${escape(brandUrl)}" alt="">` : ''}<div><strong>Aldeckot</strong><small>SISTEMA DE GESTÃO${version ? ` ${escape(version)}` : ''}</small></div></div>`;
    const bodyRows = rows.map(row => `<tr>${columns.map(([, field]) =>
      `<td>${escape(text(field === 'date' ? datePt(row.date) : row[field]) || '—')}</td>`).join('')}</tr>`).join('');
    return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>ALDECKOT_Flux_${kind}_${escape(period)}</title><style>
      @page{size:A4 portrait;margin:6mm 6mm 11mm;@bottom-left{content:"ALDECKOT · FLUX";font:6pt Arial;color:#526477}@bottom-right{content:"Página " counter(page);font:6pt Arial;color:#526477}}
      *{box-sizing:border-box}
      html,body{margin:0;padding:0;color:#142238;font-family:Arial,Helvetica,sans-serif}
      body{font-size:7.1pt;print-color-adjust:exact;-webkit-print-color-adjust:exact}
      header{border-bottom:1.5px solid #1679bc;padding:0 0 2mm;margin:0 0 3mm}
      .print-brand{display:flex;align-items:center;gap:1.2mm;min-height:10mm;margin:0 0 1mm}
      .print-brand img{display:block;width:14mm;height:9mm;object-fit:contain;object-position:left center}
      .print-brand strong{display:block;font-size:15pt;line-height:1;color:#376fd3;letter-spacing:-.4px}
      .print-brand small{display:block;margin-top:.8mm;color:#536a88;font-size:6.2pt;letter-spacing:.25px}
      h1{font-size:11pt;margin:0;color:#10213d}
      header p{font-size:7.5pt;color:#526477;margin:1mm 0 0}
      table{width:198mm;max-width:100%;border-collapse:collapse;table-layout:fixed}
      ${widths.map((width, index) => `col:nth-child(${index + 1}){width:${width}%}`).join('')}
      thead{display:table-header-group}tr{break-inside:avoid;page-break-inside:avoid}
      th,td{text-align:left;vertical-align:top;padding:.85mm .45mm;overflow-wrap:break-word;word-break:normal;white-space:normal;line-height:1.15}
      th{background:#132d4b;color:#fff;font-size:6.5pt;font-weight:700}
      td{border-bottom:1px solid #d6e1eb}tbody tr:nth-child(even){background:#f0f6fa}
      @media screen{body{width:210mm;min-height:297mm;padding:6mm;background:#fff}}
    </style></head><body><header>${brand}<h1>FLUX</h1><p>Relatório: <strong>Movimentações de ${sending ? 'envio' : 'recebimento'}</strong> · Período: ${escape(period.slice(5))}/${escape(period.slice(0, 4))} · ${rows.length} ${rows.length === 1 ? 'movimentação' : 'movimentações'} · Exportado em ${escape(exportedAt)}</p></header><table><colgroup>${columns.map(() => '<col>').join('')}</colgroup><thead><tr>${columns.map(([label]) => `<th>${label}</th>`).join('')}</tr></thead><tbody>${bodyRows}</tbody></table></body></html>`;
  }

  return { movements, documentHtml };
});
