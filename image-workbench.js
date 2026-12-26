/* Editor reutilizado pelos módulos; o arquivo só é entregue ao fluxo de gravação após Salvar. */
((root, factory) => {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.AldeckotImageWorkbench = api;
})(typeof window !== 'undefined' ? window : null, root => {
  const MAX_BYTES = 5242880;
  const MAX_PIXELS = 32000000;
  const allowed = new Set(['image/png', 'image/jpeg', 'image/webp']);
  let worker;
  let nextId = 0;
  const pending = new Map();

  function processor() {
    if (!worker) {
      worker = new Worker('image-workbench-worker.js?v=2.2.77');
      worker.onmessage = ({ data }) => {
        const request = pending.get(data.id);
        if (!request) return;
        pending.delete(data.id);
        if (data.error) request.reject(new Error(data.error));
        else request.resolve(data.mask);
      };
      worker.onerror = event => {
        for (const request of pending.values()) request.reject(new Error('O processador de IA ficou indisponível.'));
        pending.clear(); worker?.terminate(); worker = null;
        event.preventDefault();
      };
    }
    return worker;
  }

  const maskFor = pixels => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    processor().postMessage({ id, pixels }, [pixels.buffer]);
  });

  function alphaBounds(canvas) {
    const { width, height } = canvas;
    const data = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, width, height).data;
    let left = width, top = height, right = -1, bottom = -1;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] < 24) continue;
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
    return right < left ? { x: 0, y: 0, width, height }
      : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
  }

  function drawFramed(target, source, options = {}) {
    const ctx = target.getContext('2d');
    const size = target.width;
    ctx.clearRect(0, 0, target.width, target.height);
    const bounds = options.bounds || alphaBounds(source);
    const quarter = Math.abs(options.rotation || 0) % 180 === 90;
    const width = quarter ? bounds.height : bounds.width;
    const height = quarter ? bounds.width : bounds.height;
    const margin = Math.max(0.02, Math.min(0.3, Number(options.margin ?? 0.12)));
    const scale = Math.min((size * (1 - margin * 2)) / width,
      (size * (1 - margin * 2)) / height) * Math.max(0.5, Math.min(2, Number(options.zoom || 1)));
    ctx.save();
    ctx.translate(size / 2 + Number(options.x || 0) * size / 250,
      size / 2 + Number(options.y || 0) * size / 250);
    ctx.rotate((Number(options.rotation || 0) * Math.PI) / 180);
    ctx.drawImage(source, bounds.x, bounds.y, bounds.width, bounds.height,
      -bounds.width * scale / 2, -bounds.height * scale / 2,
      bounds.width * scale, bounds.height * scale);
    ctx.restore();
  }

  function samplePlacement(width, height, size = 320) {
    const scale = Math.min(size / width, size / height);
    const drawnWidth = Math.max(1, Math.round(width * scale));
    const drawnHeight = Math.max(1, Math.round(height * scale));
    return { x: Math.floor((size - drawnWidth) / 2), y: Math.floor((size - drawnHeight) / 2), width: drawnWidth, height: drawnHeight };
  }

  function framedPoint(target, source, options, clientX, clientY, rect) {
    const bounds = options.bounds || alphaBounds(source);
    const quarter = Math.abs(options.rotation || 0) % 180 === 90;
    const margin = Math.max(0.02, Math.min(0.3, Number(options.margin ?? 0.12)));
    const size = target.width;
    const scale = Math.min(size * (1 - margin * 2) / (quarter ? bounds.height : bounds.width),
      size * (1 - margin * 2) / (quarter ? bounds.width : bounds.height)) * Math.max(0.5, Math.min(2, Number(options.zoom || 1)));
    const dx = (clientX - rect.left) * size / rect.width - size / 2 - Number(options.x || 0) * size / 250;
    const dy = (clientY - rect.top) * target.height / rect.height - target.height / 2 - Number(options.y || 0) * size / 250;
    const angle = Number(options.rotation || 0) * Math.PI / 180;
    return { x: bounds.x + bounds.width / 2 + (dx * Math.cos(angle) + dy * Math.sin(angle)) / scale,
      y: bounds.y + bounds.height / 2 + (-dx * Math.sin(angle) + dy * Math.cos(angle)) / scale,
      scale };
  }

  async function backgroundRemoved(source) {
    const sample = document.createElement('canvas');
    sample.width = sample.height = 320;
    const sampleContext = sample.getContext('2d', { willReadFrequently: true });
    sampleContext.fillStyle = '#fff';
    sampleContext.fillRect(0, 0, 320, 320);
    const placement = samplePlacement(source.width, source.height);
    sampleContext.drawImage(source, placement.x, placement.y, placement.width, placement.height);
    const pixels = sampleContext.getImageData(0, 0, 320, 320).data;
    const mask = await maskFor(pixels);
    const maskCanvas = document.createElement('canvas');
    maskCanvas.width = maskCanvas.height = 320;
    const maskContext = maskCanvas.getContext('2d');
    const imageData = maskContext.createImageData(320, 320);
    for (let i = 0; i < mask.length; i++) {
      const offset = i * 4;
      imageData.data[offset] = imageData.data[offset + 1] = imageData.data[offset + 2] = 255;
      imageData.data[offset + 3] = mask[i];
    }
    maskContext.putImageData(imageData, 0, 0);
    const result = document.createElement('canvas');
    result.width = source.width; result.height = source.height;
    const context = result.getContext('2d');
    context.drawImage(source, 0, 0);
    context.globalCompositeOperation = 'destination-in';
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(maskCanvas, placement.x, placement.y, placement.width, placement.height,
      0, 0, result.width, result.height);
    context.globalCompositeOperation = 'source-over';
    return result;
  }

  const blobOf = (canvas, quality = 0.9) => new Promise(resolve => canvas.toBlob(resolve, 'image/webp', quality));

  async function open({ file = null, currentUrl = '', name = 'equipamento' } = {}) {
    if (!root || (!file && !currentUrl)) throw new Error('Selecione uma imagem para editar.');
    let sourceFile = file;
    if (!sourceFile) {
      const response = await fetch(currentUrl, { credentials: 'omit' });
      if (!response.ok) throw new Error('Não foi possível abrir a imagem atual.');
      const blob = await response.blob();
      sourceFile = new File([blob], `${name}.webp`, { type: blob.type });
    }
    if (!allowed.has(sourceFile.type) || !sourceFile.size || sourceFile.size > MAX_BYTES)
      throw new Error('Escolha uma imagem PNG, JPG ou WebP de até 5 MB.');
    let bitmap;
    try { bitmap = await createImageBitmap(sourceFile); }
    catch { throw new Error('Não foi possível ler a imagem selecionada.'); }
    if (!bitmap.width || !bitmap.height || bitmap.width * bitmap.height > MAX_PIXELS) {
      bitmap.close?.();
      throw new Error('A imagem tem dimensões inválidas ou excessivas.');
    }
    const original = document.createElement('canvas');
    const ratio = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    original.width = Math.max(1, Math.round(bitmap.width * ratio));
    original.height = Math.max(1, Math.round(bitmap.height * ratio));
    original.getContext('2d').drawImage(bitmap, 0, 0, original.width, original.height);
    bitmap.close?.();

    return new Promise(resolve => {
      let current = original;
      let bounds = alphaBounds(original);
      let rotation = 0, zoom = 1, x = 0, y = 0, margin = 0.12;
      let busy = false, compare = false, frame = 0, closed = false;
      let repairMode = null, brushSize = 4;
      const layer = document.createElement('div');
      layer.className = 'ai-image-layer';
      layer.innerHTML = `<section class="ai-image-dialog" role="dialog" aria-modal="true" aria-label="Editor de imagem">
        <header><div><b>Editor de imagem</b><span>Enquadramento e fundo transparente</span></div><button type="button" data-ai-close aria-label="Fechar editor">×</button></header>
        <div class="ai-image-stage"><div class="ai-image-before" hidden><small>Original</small><canvas width="500" height="500"></canvas></div><div class="ai-image-after"><small>Resultado</small><canvas width="500" height="500" aria-label="Arraste para posicionar o equipamento"></canvas></div></div>
        <div class="ai-image-controls"><button type="button" data-ai-action="remove">Remover fundo com IA</button><button type="button" data-ai-action="restore-parts" aria-pressed="false">Recuperar partes</button><button type="button" data-ai-action="erase-parts" aria-pressed="false">Apagar resíduos</button><button type="button" data-ai-action="frame">Ajustar enquadramento</button><button type="button" data-ai-action="compare">Comparar resultado</button><button type="button" data-ai-action="reset">Restaurar original</button></div>
        <label class="ai-image-brush">Tamanho do pincel <input data-ai-brush type="range" min="1" max="12" value="4"><output>4%</output></label>
        <div class="ai-image-sliders"><label>Zoom <input data-ai-zoom type="range" min="50" max="200" value="100"><output>100%</output></label><label>Margens <input data-ai-margin type="range" min="4" max="25" value="12"><output>12%</output></label><label>Horizontal <input data-ai-x type="range" min="-100" max="100" value="0"><output>0</output></label><label>Vertical <input data-ai-y type="range" min="-100" max="100" value="0"><output>0</output></label><button type="button" data-ai-action="rotate">Girar 90°</button></div>
        <p class="ai-image-status" role="status" aria-live="polite">A remoção do fundo é opcional. Arraste a prévia ou use os controles para ajustar.</p>
        <footer><button type="button" data-ai-close>Cancelar</button><button type="button" data-ai-save>Salvar imagem</button></footer>
      </section>`;
      document.body.append(layer);
      const resultCanvas = layer.querySelector('.ai-image-after canvas');
      const beforeCanvas = layer.querySelector('.ai-image-before canvas');
      const status = layer.querySelector('.ai-image-status');
      const brush = layer.querySelector('[data-ai-brush]');
      brush.addEventListener('input', () => { brushSize = Number(brush.value); brush.nextElementSibling.textContent = `${brushSize}%`; });
      const setRepairMode = mode => {
        repairMode = repairMode === mode ? null : mode;
        layer.querySelectorAll('[data-ai-action="restore-parts"], [data-ai-action="erase-parts"]').forEach(button =>
          button.setAttribute('aria-pressed', String(button.dataset.aiAction === repairMode)));
        resultCanvas.classList.toggle('is-repairing', !!repairMode);
        if (repairMode) {
          if (current === original) {
            current = document.createElement('canvas');
            current.width = original.width; current.height = original.height;
            current.getContext('2d').drawImage(original, 0, 0);
          }
          bounds = alphaBounds(original);
          setStatus(repairMode === 'restore-parts'
            ? 'Passe o pincel nas partes apagadas para recuperá-las da imagem original.'
            : 'Passe o pincel nos resíduos do fundo para apagá-los.');
        }
      };
      const refresh = () => {
        if (closed) return;
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
          drawFramed(resultCanvas, current, { bounds, rotation, zoom, x, y, margin });
          if (compare) drawFramed(beforeCanvas, original, { bounds: { x: 0, y: 0, width: original.width, height: original.height } });
        });
      };
      const setStatus = (message, error = false) => {
        status.textContent = message;
        status.classList.toggle('error', error);
      };
      const close = value => {
        if (closed) return;
        closed = true;
        cancelAnimationFrame(frame);
        document.removeEventListener('keydown', onKey);
        layer.remove();
        resolve(value);
      };
      const onKey = event => {
        if (event.key !== 'Escape') return;
        event.stopPropagation(); event.preventDefault();
        if (!busy) close(null);
      };
      document.addEventListener('keydown', onKey);
      layer.querySelectorAll('[data-ai-close]').forEach(button => button.addEventListener('click', () => { if (!busy) close(null); }));
      layer.addEventListener('click', event => { if (event.target === layer && !busy) close(null); });
      layer.querySelectorAll('.ai-image-sliders input').forEach(input => input.addEventListener('input', () => {
        const value = Number(input.value);
        input.nextElementSibling.textContent = `${value}${input.hasAttribute('data-ai-zoom') || input.hasAttribute('data-ai-margin') ? '%' : ''}`;
        if (input.dataset.aiZoom !== undefined) zoom = value / 100;
        if (input.dataset.aiMargin !== undefined) margin = value / 100;
        if (input.dataset.aiX !== undefined) x = value;
        if (input.dataset.aiY !== undefined) y = value;
        refresh();
      }));
      let drag = null;
      const stamp = (point, previous = point) => {
        const ctx = current.getContext('2d');
        const radius = Math.max(2, Math.max(original.width, original.height) * brushSize / 200);
        const distance = Math.hypot(point.x - previous.x, point.y - previous.y);
        const steps = Math.max(1, Math.ceil(distance / Math.max(1, radius / 2)));
        for (let index = 0; index <= steps; index++) {
          const px = previous.x + (point.x - previous.x) * index / steps;
          const py = previous.y + (point.y - previous.y) * index / steps;
          ctx.save();
          ctx.beginPath(); ctx.arc(px, py, radius, 0, Math.PI * 2);
          if (repairMode === 'restore-parts') {
            ctx.clip(); ctx.drawImage(original, 0, 0);
          } else {
            ctx.globalCompositeOperation = 'destination-out'; ctx.fill();
          }
          ctx.restore();
        }
      };
      const sourcePoint = event => framedPoint(resultCanvas, current,
        { bounds, rotation, zoom, x, y, margin }, event.clientX, event.clientY, resultCanvas.getBoundingClientRect());
      resultCanvas.addEventListener('pointerdown', event => {
        if (repairMode) {
          const point = sourcePoint(event);
          stamp(point); drag = { point, repair: true };
          refresh();
        } else drag = { px: event.clientX, py: event.clientY, x, y };
        resultCanvas.setPointerCapture(event.pointerId);
      });
      resultCanvas.addEventListener('pointermove', event => {
        if (!drag) return;
        if (drag.repair) {
          const point = sourcePoint(event);
          stamp(point, drag.point); drag.point = point;
          refresh(); return;
        }
        x = Math.max(-100, Math.min(100, drag.x + (event.clientX - drag.px) * 250 / resultCanvas.clientWidth));
        y = Math.max(-100, Math.min(100, drag.y + (event.clientY - drag.py) * 250 / resultCanvas.clientHeight));
        layer.querySelector('[data-ai-x]').value = String(Math.round(x));
        layer.querySelector('[data-ai-y]').value = String(Math.round(y));
        layer.querySelector('[data-ai-x]').nextElementSibling.textContent = String(Math.round(x));
        layer.querySelector('[data-ai-y]').nextElementSibling.textContent = String(Math.round(y));
        refresh();
      });
      resultCanvas.addEventListener('pointerup', () => { drag = null; });
      resultCanvas.addEventListener('pointercancel', () => { drag = null; });
      layer.querySelector('.ai-image-controls').addEventListener('click', async event => {
        const action = event.target.closest('[data-ai-action]')?.dataset.aiAction;
        if (!action || busy) return;
        if (action === 'restore-parts' || action === 'erase-parts') {
          setRepairMode(action);
        } else if (action === 'compare') {
          compare = !compare;
          layer.querySelector('.ai-image-before').hidden = !compare;
          event.target.setAttribute('aria-pressed', String(compare));
        } else if (action === 'reset') {
          repairMode = null;
          layer.querySelectorAll('[data-ai-action="restore-parts"], [data-ai-action="erase-parts"]').forEach(button => button.setAttribute('aria-pressed', 'false'));
          resultCanvas.classList.remove('is-repairing');
          current = original; bounds = alphaBounds(original);
          rotation = 0; zoom = 1; x = y = 0; margin = 0.12;
          for (const [key, value] of Object.entries({ zoom: 100, margin: 12, x: 0, y: 0 })) {
            const input = layer.querySelector(`[data-ai-${key}]`);
            input.value = String(value); input.nextElementSibling.textContent = `${value}${key === 'zoom' || key === 'margin' ? '%' : ''}`;
          }
          setStatus('Imagem original restaurada na prévia.');
        } else if (action === 'frame') {
          bounds = alphaBounds(repairMode ? original : current); zoom = 1; x = y = 0;
          layer.querySelector('[data-ai-zoom]').value = '100';
          layer.querySelector('[data-ai-zoom]').nextElementSibling.textContent = '100%';
          for (const key of ['x', 'y']) {
            layer.querySelector(`[data-ai-${key}]`).value = '0';
            layer.querySelector(`[data-ai-${key}]`).nextElementSibling.textContent = '0';
          }
          setStatus('Objeto centralizado dentro das margens.');
        } else if (action === 'rotate') rotation = (rotation + 90) % 360;
        else if (action === 'remove') {
          if (repairMode) setRepairMode(repairMode);
          busy = true; layer.setAttribute('aria-busy', 'true');
          setStatus('Carregando o modelo e removendo o fundo. A imagem original está preservada…');
          try {
            current = await backgroundRemoved(original);
            bounds = alphaBounds(current);
            setStatus('Fundo removido. Confira as bordas e use Recuperar partes se algo sumiu.');
          } catch (error) {
            setStatus(`${error.message} Os ajustes manuais continuam disponíveis.`, true);
          } finally { busy = false; layer.removeAttribute('aria-busy'); }
        }
        refresh();
      });
      layer.querySelector('[data-ai-save]').addEventListener('click', async () => {
        if (busy) return;
        busy = true; layer.setAttribute('aria-busy', 'true');
        try {
          const output = document.createElement('canvas');
          output.width = output.height = 1000;
          drawFramed(output, current, { bounds, rotation, zoom, x, y, margin });
          let blob = await blobOf(output);
          if (!blob || blob.size > MAX_BYTES) {
            output.width = output.height = 800;
            drawFramed(output, current, { bounds, rotation, zoom, x, y, margin });
            blob = await blobOf(output, 0.78);
          }
          if (!blob || blob.size > MAX_BYTES) throw new Error('O resultado excede 5 MB. Reduza o enquadramento.');
          const cleanName = String(name).replace(/[^a-z0-9_-]+/gi, '-').slice(0, 60) || 'equipamento';
          close({ file: new File([blob], `${cleanName}-editado.webp`, { type: 'image/webp' }),
            originalFile: file || null });
        } catch (error) { setStatus(error.message, true); }
        finally { busy = false; layer.removeAttribute('aria-busy'); }
      });
      refresh();
      layer.querySelector('[data-ai-action="remove"]').focus();
    });
  }

  return { open, alphaBounds, drawFramed, samplePlacement, framedPoint };
});
