/* Apresentação dos indicadores existentes; não consulta nem altera registros. */
(() => {
  const knownReasons = ['Erro no SASII', 'Erro no Pin Pad', 'Travamento do PC', 'Erro no cartão'];
  const colors = ['#ff5871', '#ffc64b', '#a879ff', '#21bdff'];
  const extraColors = ['#29d8ab', '#f3995f', '#86a9ec', '#ed83cb', '#a8cf65'];
  const amount = value => Math.max(0, Number.isFinite(Number(value)) ? Number(value) : 0);
  const label = value => value === 'Erro no SASII' ? 'Erro no S@SI' : value;
  function summarize(dashboard = {}) {
    const reasons = dashboard.reasons || {};
    const names = [...new Set([...knownReasons, ...Object.keys(reasons).sort()])];
    const total = amount(dashboard.total);
    const rows = names.map((name, index) => ({
      name, label: label(name), count: amount(reasons[name]),
      color: colors[index] || extraColors[(index - colors.length) % extraColors.length],
      percent: total ? amount(reasons[name]) / total * 100 : 0
    }));
    const peak = Math.max(0, ...rows.map(row => row.count));
    return { total, today: amount(dashboard.today), month: amount(dashboard.month), rows,
      dominant: peak ? rows.filter(row => row.count === peak).map(row => row.label).join(' / ') : 'Sem ocorrências',
      dominantCount: peak };
  }
  function condition({ loading = false, error = '', updatedAt = '', alerts = [] } = {}) {
    if (loading) return { tone: 'neutral', title: 'Consultando dados', detail: 'Atualizando os registros e as reincidências.' };
    if (error) return { tone: 'attention', title: 'Atualização indisponível', detail: 'Não foi possível verificar os dados nesta consulta.' };
    if (updatedAt && alerts.length) return { tone: 'attention', title: 'Revisão necessária', detail: `${alerts.length} PDV${alerts.length === 1 ? '' : 's'} atingiu${alerts.length === 1 ? '' : 'ram'} o limite semanal de ocorrências.` };
    return { tone: 'neutral', title: 'Status não confirmado', detail: 'Sem dados suficientes para confirmar a condição operacional.' };
  }
  const presentation = { summarize, condition, label };
  if (typeof module !== 'undefined' && module.exports) module.exports = presentation;
  if (typeof window !== 'undefined') window.AldeckotNfeOverview = presentation;
})();
