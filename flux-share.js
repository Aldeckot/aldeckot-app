/* Ficha individual do Flux. A prévia, o PNG e o PDF usam o mesmo canvas. */
((root, factory) => {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.AldeckotFluxShare = api;
})(typeof window !== 'undefined' ? window : null, () => {
  const value = input => String(input ?? '').trim();
  const known = input => value(input) || 'Não informado';
  const date = input => {
    const text = value(input);
    if (!text) return '';
    const match = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
    return match ? `${match[3]}/${match[2]}/${match[1]}` : text;
  };
  const dateTime = input => {
    if (!input) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(input))) return date(input);
    const instant = new Date(input);
    return Number.isNaN(instant.getTime()) ? date(input) : instant.toLocaleString('pt-BR', {
      timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit'
    });
  };
  const safeFile = input => value(input).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 55) || 'Sem_identificador';
  function model(item, options = {}) {
    const inbound = item.movement === 'Recebimento';
    const reason = inbound && item.returnOf ? item.returnReason || item.situation : item.situation || item.reason;
    const receipt = item.receivedAt || (inbound ? item.receivedDate : '');
    const exportDate = options.exportedAt || new Date();
    const movementDate = inbound ? receipt : item.sendDate;
    return {
      equipment: known(item.equipment), brand: known(item.brand), model: known(item.model),
      tag: known(item.tag), serial: known(item.serial), category: known(options.tableName),
      type: known(item.equipment), sender: known(item.senderCompany), destination: known(item.destinationCompany),
      sector: known(item.sector || item.senderSector), location: known(item.location || item.destinationLocation),
      movement: known(item.movement), reason: known(reason), shipping: value(item.shippingType),
      sent: date(item.sendDate) || 'Não informado', received: receipt ? date(receipt) : 'Aguardando confirmação',
      senderResponsible: value(item.senderResponsible), receiverResponsible: value(item.receiverResponsible),
      status: known(item.status), updated: dateTime(item.updatedAt || item.date || item.createdAt) || 'Não informado',
      notes: value(item.notes) || 'Sem observações registradas.',
      exported: dateTime(exportDate), user: value(options.user),
      fileName: `ALDECKOT_Flux_${safeFile(item.equipment)}_${safeFile(item.tag || item.serial || item.id)}_${String(movementDate || exportDate.toISOString()).slice(0, 10)}`,
      reasonColor: options.reasonColors?.[reason] || '#258fe9',
      statusColor: ({ Pendente: '#ffd12c', Recebido: '#26cfab', Entregue: '#15be71', 'Em Trânsito': '#ad77ff' })[item.status] || '#3fd7f5'
    };
  }
  const loadImage = async url => {
    if (!url) return null;
    try {
      const response = await fetch(url, { mode: 'cors' });
      if (!response.ok) throw new Error('Imagem indisponível');
      const objectUrl = URL.createObjectURL(await response.blob());
      try {
        const image = new Image();
        image.src = objectUrl;
        await image.decode();
        return image;
      } finally { URL.revokeObjectURL(objectUrl); }
    } catch { return null; }
  };
  function draw(canvas, data, equipmentImage, brandImage) {
    const W = 1536, baseH = 1086, scale = 3508 / W;
    const scratch = document.createElement('canvas').getContext('2d');
    scratch.font = '25px Arial';
    const noteLines = lines(scratch, data.notes, 1420, 25);
    const H = Math.max(baseH, 957 + Math.max(1, noteLines.length) * 34 + 75);
    canvas.width = 3508; canvas.height = Math.ceil(H * scale);
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.scale(scale, scale);
    const fill = (x, y, w, h, color) => { ctx.fillStyle = color; ctx.fillRect(x, y, w, h); };
    const rounded = (x, y, w, h, radius, color, border) => {
      ctx.beginPath(); ctx.roundRect(x, y, w, h, radius); ctx.fillStyle = color; ctx.fill();
      if (border) { ctx.strokeStyle = border; ctx.lineWidth = 2; ctx.stroke(); }
    };
    const txt = (text, x, y, size = 24, color = '#fff', bold = false, maxWidth) => {
      ctx.font = `${bold ? '700' : '400'} ${size}px Arial, sans-serif`; ctx.fillStyle = color;
      ctx.fillText(value(text), x, y, maxWidth);
    };
    const pair = (label, content, x, y, max = 320) => {
      txt(label, x, y, 21, '#c7e1f6');
      txt(content, x, y + 31, 27, '#f6fbff', true, max);
    };
    const panel = (x, y, w, h, title, symbol) => {
      const gradient = ctx.createLinearGradient(x, y, x + w, y + h);
      gradient.addColorStop(0, '#05233c'); gradient.addColorStop(1, '#03162c');
      rounded(x, y, w, h, 22, gradient, '#37ccf2');
      txt(symbol, x + 32, y + 42, 37, '#26e8ff', true);
      txt(title, x + 96, y + 43, 30, '#fff', true);
    };
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#001a34'); bg.addColorStop(.6, '#001126'); bg.addColorStop(1, '#063a72');
    fill(0, 0, W, H, bg); rounded(2, 2, W - 4, H - 4, 22, '#00162a', '#26b7f3');
    const glow = ctx.createRadialGradient(1270, 300, 10, 1270, 300, 600);
    glow.addColorStop(0, '#0a4c8c'); glow.addColorStop(1, '#00162a00'); fill(0, 0, W, H, glow);
    if (brandImage) ctx.drawImage(brandImage, 31, 22, 76, 60);
    txt('Aldeckot', 116, 63, 49, '#f6fbff', true); fill(378, 20, 2, 53, '#36dce9');
    txt('Detalhes da Movimentação', 427, 61, 37, '#f6fbff', true);
    rounded(1130, 22, 375, 49, 10, '#061c35', '#328cdb');
    txt('Flux  |  Exportação de Movimentação', 1150, 54, 21, '#f2faff');
    fill(0, 92, W, 2, '#2181ba');
    panel(28, 114, 1480, 235, '', '');
    if (equipmentImage) {
      const ratio = Math.min(315 / equipmentImage.width, 215 / equipmentImage.height);
      const iw = equipmentImage.width * ratio, ih = equipmentImage.height * ratio;
      ctx.drawImage(equipmentImage, 190 - iw / 2, 230 - ih / 2, iw, ih);
    } else {
      rounded(68, 139, 270, 181, 18, '#0d3455', '#2c84ba');
      txt('◇', 170, 260, 82, '#39d6f7', true);
    }
    fill(380, 130, 2, 202, '#43c7e8');
    txt(data.equipment, 412, 198, 57, '#fff', true, 1030);
    txt(`${data.brand} — ${data.model}`, 415, 242, 30, '#dcecff', true, 950);
    txt(`TAG: ${data.tag}`, 415, 299, 27, '#39e3f0', true, 420);
    txt(`Nº de série: ${data.serial}`, 800, 299, 27, '#dcecff', true, 680);
    panel(28, 369, 730, 205, 'Identificação', '▱');
    panel(778, 369, 730, 205, 'Origem e destino', '⌖');
    pair('Marca', data.brand, 70, 451); pair('Modelo', data.model, 419, 451);
    pair('Categoria', data.category, 70, 520); pair('Tipo de equipamento', data.type, 419, 520);
    pair('Empresa remetente', data.sender, 817, 451); pair('Empresa destinatária', data.destination, 1165, 451);
    pair('Setor', data.sector, 817, 520); pair('Local', data.location, 1165, 520);
    panel(28, 590, 730, 235, 'Movimentação', '↻');
    panel(778, 590, 730, 235, 'Status Operacional', '⌁');
    pair('Tipo', data.movement, 70, 676); txt('Motivo', 419, 676, 21, '#c7e1f6');
    rounded(412, 684, Math.min(310, Math.max(135, data.reason.length * 15 + 35)), 38, 10, data.reasonColor + '38', data.reasonColor);
    txt(data.reason, 426, 712, 24, '#fff', true, 285);
    pair('Enviado em', data.sent, 70, 753); pair('Recebido em', data.received, 419, 753);
    txt('Estado atual', 817, 675, 22, '#c7e1f6');
    rounded(811, 687, Math.max(175, data.status.length * 19 + 35), 47, 13, data.statusColor + '30', data.statusColor);
    txt(data.status, 829, 720, 30, data.statusColor, true);
    pair('Última atualização', data.updated, 1165, 676, 290);
    const extras = [data.shipping && `Transporte: ${data.shipping}`, data.senderResponsible && `Enviado por: ${data.senderResponsible}`, data.receiverResponsible && `Recebido por: ${data.receiverResponsible}`].filter(Boolean);
    extras.forEach((entry, index) => txt(entry, 818, 761 + index * 20, 16, '#b6d7eb', false, 650));
    const noteHeight = Math.max(125, 73 + noteLines.length * 34);
    panel(28, 841, 1480, noteHeight, 'Observações', '▤');
    noteLines.forEach((line, index) => txt(line, 74, 923 + index * 34, 25, '#f3f9ff'));
    const footerY = 857 + noteHeight + 22;
    fill(0, footerY, W, 2, '#2181ba');
    txt(`Exportado em: ${data.exported}`, 34, footerY + 56, 20, '#e7f7ff');
    if (data.user) txt(`Usuário: ${data.user}`, 420, footerY + 56, 20, '#e7f7ff', false, 360);
    txt('ALDECKOT — Sistema de Gestão de Equipamentos', 1050, footerY + 56, 18, '#f4faff', true, 465);
    return { noteStart: 841 * scale, footerStart: footerY * scale };
  }
  function lines(ctx, content, width, size) {
    ctx.font = `${size}px Arial`;
    const result = [];
    for (const paragraph of String(content).split(/\r?\n/)) {
      let current = '';
      for (const word of paragraph.split(/\s+/)) {
        const next = current ? `${current} ${word}` : word;
        if (ctx.measureText(next).width > width && current) { result.push(current); current = word; }
        else current = next;
      }
      result.push(current);
    }
    return result;
  }
  const blob = canvas => new Promise((resolve, reject) => canvas.toBlob(file => file ? resolve(file) : reject(new Error('Não foi possível gerar o PNG.')), 'image/png'));
  const download = (file, name) => {
    const url = URL.createObjectURL(file), link = document.createElement('a');
    link.href = url; link.download = name; document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  };
  function pdf(canvas, layout) {
    const pagePixels = Math.ceil(canvas.width * 210 / 297) + 2;
    const segments = [];
    let start = 0;
    while (start < canvas.height) {
      let end = Math.min(canvas.height, start + pagePixels);
      if (!start && canvas.height > pagePixels) end = Math.min(Math.round(layout.noteStart), pagePixels);
      else if (end < canvas.height) {
        const scale = 3508 / 1536, firstBaseline = 923 * scale, pitch = 34 * scale;
        const completeLine = Math.floor((end - firstBaseline - 15) / pitch);
        end = Math.floor(firstBaseline + completeLine * pitch + 15);
      }
      const part = window.document.createElement('canvas');
      part.width = canvas.width; part.height = end - start;
      part.getContext('2d').drawImage(canvas, 0, start, canvas.width, end - start, 0, 0, canvas.width, end - start);
      const binary = atob(part.toDataURL('image/jpeg', .94).split(',')[1]);
      const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
      segments.push({ bytes, height: part.height });
      start = end;
    }
    const encoder = new TextEncoder(), chunks = [], offsets = [0];
    let length = 0;
    const append = part => { const bytes = typeof part === 'string' ? encoder.encode(part) : part; chunks.push(bytes); length += bytes.length; };
    const object = (id, content) => { offsets[id] = length; append(`${id} 0 obj\n`); append(content); append('\nendobj\n'); };
    append('%PDF-1.4\n');
    object(1, '<< /Type /Catalog /Pages 2 0 R >>');
    object(2, `<< /Type /Pages /Count ${segments.length} /Kids [${segments.map((_, index) => `${3 + index * 3} 0 R`).join(' ')}] >>`);
    segments.forEach(({ bytes, height }, index) => {
      const pageId = 3 + index * 3, contentId = pageId + 1, imageId = pageId + 2;
      const scaledHeight = Math.min(595.28, height * 841.89 / canvas.width).toFixed(3);
      const y = (595.28 - Number(scaledHeight)).toFixed(3);
      const commands = `q 841.89 0 0 ${scaledHeight} 0 ${y} cm /Im0 Do Q`;
      object(pageId, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 841.89 595.28] /Resources << /XObject << /Im0 ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>`);
      object(contentId, `<< /Length ${encoder.encode(commands).length} >>\nstream\n${commands}\nendstream`);
      offsets[imageId] = length;
      append(`${imageId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${bytes.length} >>\nstream\n`);
      append(bytes); append('\nendstream\nendobj\n');
    });
    const xref = length, count = 3 + segments.length * 3;
    append(`xref\n0 ${count}\n0000000000 65535 f \n`);
    for (let id = 1; id < count; id += 1) append(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
    append(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
    return new Blob(chunks, { type: 'application/pdf' });
  }
  async function open(item, options = {}) {
    const data = model(item, options);
    const preview = document.createElement('div');
    preview.className = 'inv-modal flux-share-modal';
    preview.innerHTML = '<div class="flux-share-dialog" role="dialog" aria-modal="true" aria-label="Compartilhar movimentação"><header><h2>Compartilhar movimentação</h2><button type="button" class="flux-share-close" aria-label="Fechar">×</button></header><div class="flux-share-preview"><p>Preparando a ficha…</p></div><footer><button type="button" data-share-png disabled>Exportar PNG</button><button type="button" data-share-pdf disabled>Exportar PDF</button><button type="button" data-share-native disabled>Compartilhar</button></footer></div>';
    document.body.append(preview);
    const close = () => preview.remove();
    preview.querySelector('.flux-share-close').addEventListener('click', close);
    preview.addEventListener('click', event => { if (event.target === preview) close(); });
    const buttons = [...preview.querySelectorAll('footer button')];
    try {
      await document.fonts.ready;
      const [photo, brand] = await Promise.all([loadImage(options.photoUrl), loadImage('assets/aldeckot-symbol.png')]);
      if (!preview.isConnected) return;
      const canvas = document.createElement('canvas');
      const layout = draw(canvas, data, photo, brand);
      preview.querySelector('.flux-share-preview').replaceChildren(canvas);
      buttons.forEach(button => { button.disabled = false; });
      const run = async task => {
        if (preview.dataset.busy) return;
        preview.dataset.busy = '1'; buttons.forEach(button => { button.disabled = true; });
        try { await task(); }
        catch (error) { window.AldeckotMessage?.show(error.message || 'Não foi possível gerar a ficha.'); }
        finally { delete preview.dataset.busy; buttons.forEach(button => { button.disabled = false; }); }
      };
      preview.querySelector('[data-share-png]').onclick = () => run(async () => download(await blob(canvas), `${data.fileName}.png`));
      preview.querySelector('[data-share-pdf]').onclick = () => run(async () => download(pdf(canvas, layout), `${data.fileName}.pdf`));
      preview.querySelector('[data-share-native]').onclick = () => run(async () => {
        const file = new File([await blob(canvas)], `${data.fileName}.png`, { type: 'image/png' });
        if (navigator.canShare?.({ files: [file] }) && navigator.share) await navigator.share({ files: [file], title: 'Movimentação Flux' });
        else { download(file, file.name); window.AldeckotMessage?.show('Compartilhamento direto indisponível. O PNG foi baixado para envio manual.'); }
      });
    } catch (error) {
      preview.querySelector('.flux-share-preview').textContent = error.message || 'Não foi possível preparar a ficha.';
    }
  }
  return { model, draw, open, pdf };
});
