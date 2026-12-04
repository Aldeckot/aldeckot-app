(() => {
  const text = value => String(value ?? '').trim();
  const key = value => text(value).toLocaleLowerCase('pt-BR');
  const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);

  function equipmentTypes(items) {
    const found = new Map();
    for (const item of items) {
      const name = text(item.equipment);
      const id = key(name);
      if (!found.has(id)) found.set(id, { id, name: name || 'Sem tipo informado', count: 0 });
      found.get(id).count += 1;
    }
    return [...found.values()].sort((left, right) => left.name.localeCompare(right.name, 'pt-BR'));
  }

  function selectedItems(items, selectedTypes) {
    const selected = new Set(selectedTypes);
    return items.filter(item => selected.has(key(item.equipment)));
  }

  async function loadAllItems(fetchPage) {
    const items = new Map();
    const pageSize = 100;
    for (let page = 1; ; page += 1) {
      const result = await fetchPage(page, pageSize);
      const batch = result.items || [];
      for (const item of batch) items.set(item.id, item);
      if (!batch.length || page * pageSize >= Number(result.total || 0)) break;
    }
    return [...items.values()];
  }

  function documentHtml(tableName, items, exportedAt, brandUrl, version = '') {
    const brand = `<div class="print-brand">${brandUrl ? `<img src="${escape(brandUrl)}" alt="">` : ''}<div><strong>Aldeckot</strong><small>SISTEMA DE GESTÃO${version ? ` ${escape(version)}` : ''}</small></div></div>`;
    const columns = [
      ['Equipamento', 'equipment'], ['Modelo', 'model'], ['Marca', 'brand'],
      ['Número de Série', 'serial'], ['TAG', 'tag'], ['Status', 'status'],
      ['Local', 'location'], ['Observação', 'notes']
    ];
    const rows = items.map(item => `<tr>${columns.map(([, field]) => `<td>${escape(text(item[field]) || '—')}</td>`).join('')}</tr>`).join('');
    return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>ALDECKOT — Inventário — ${escape(tableName)}</title><style>
      @page{size:A4 portrait;margin:6mm}
      *{box-sizing:border-box}
      html,body{margin:0;padding:0;color:#142238;font-family:Arial,Helvetica,sans-serif}
      body{font-size:7.4pt;print-color-adjust:exact;-webkit-print-color-adjust:exact}
      header{border-bottom:1.5px solid #1679bc;padding:0 0 2mm;margin:0 0 3mm}
      .print-brand{display:flex;align-items:center;gap:1.2mm;min-height:10mm;margin:0 0 1mm}
      .print-brand img{display:block;width:14mm;height:9mm;object-fit:contain;object-position:left center}
      .print-brand strong{display:block;font-size:15pt;line-height:1;color:#376fd3;letter-spacing:-.4px}
      .print-brand small{display:block;margin-top:.8mm;color:#536a88;font-size:6.2pt;letter-spacing:.25px}
      h1{font-size:11pt;margin:0;color:#10213d}
      header p{font-size:7.5pt;color:#526477;margin:1mm 0 0}
      table{width:198mm;max-width:100%;border-collapse:collapse;table-layout:fixed}
      col:nth-child(1){width:11%}col:nth-child(2){width:11%}col:nth-child(3){width:8%}col:nth-child(4){width:13%}
      col:nth-child(5){width:9%}col:nth-child(6){width:8%}col:nth-child(7){width:10%}col:nth-child(8){width:30%}
      thead{display:table-header-group}tr{break-inside:avoid;page-break-inside:avoid}
      th,td{text-align:left;vertical-align:top;padding:1.4mm .65mm;overflow-wrap:anywhere;word-break:normal;white-space:normal;line-height:1.2}
      th{background:#132d4b;color:#fff;font-size:6.8pt;font-weight:700}
      td{border-bottom:1px solid #d6e1eb}tbody tr:nth-child(even){background:#f0f6fa}
      @media screen{body{width:210mm;min-height:297mm;padding:6mm;background:#fff}}
    </style></head><body><header>${brand}<h1>INVENTÁRIO</h1><p>Tabela: <strong>${escape(tableName)}</strong> · ${items.length} ${items.length === 1 ? 'equipamento' : 'equipamentos'} · Exportado em ${escape(exportedAt)}</p></header><table><colgroup>${columns.map(() => '<col>').join('')}</colgroup><thead><tr>${columns.map(([label]) => `<th>${label}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></body></html>`;
  }

  const api = { equipmentTypes, selectedItems, loadAllItems, documentHtml };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.AldeckotInventoryPdf = api;
})();
