import { chromium } from 'playwright';
import { writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const output = join(process.env.TEMP || process.cwd(), 'aldeckot-flux-share-preview');
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true, executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' });
try {
  const page = await browser.newPage({ viewport: { width: 1536, height: 1086 }, deviceScaleFactor: 1, acceptDownloads: true });
  await page.goto('http://127.0.0.1:4173/flux-share.js', { waitUntil: 'domcontentloaded' });
  await page.setContent('<!doctype html><html lang="pt-BR"><body style="margin:0;background:#00162a"><canvas id="sheet" style="width:1536px"></canvas></body></html>');
  await page.addScriptTag({ path: 'flux-share.js' });
  const result = await page.evaluate(async () => {
    const item = { equipment: 'Pin Pad', brand: 'Gertec', model: 'PPC 930', tag: 'PP004', serial: '7200032110005094', movement: 'Envio', senderCompany: 'Filial Ajuda', destinationCompany: 'Matriz', sendDate: '2026-12-07', receivedDate: '2026-12-08', situation: 'Manutenção', status: 'Pendente', notes: 'ERRO CONTÍNUO: CARTÃO MAL INSERIDO, REMOVA O CARTÃO' };
    const model = window.AldeckotFluxShare.model(item, { tableName: 'DEZEMBRO 2026', exportedAt: new Date('2026-12-11T14:54:00Z'), reasonColors: { Manutenção: '#ed3558' } });
    const canvas = document.querySelector('canvas');
    const brand = new Image(); brand.src = 'http://127.0.0.1:4173/assets/aldeckot-symbol.png'; await brand.decode();
    const layout = window.AldeckotFluxShare.draw(canvas, model, null, brand);
    return { png: canvas.toDataURL('image/png').split(',')[1], width: canvas.width, height: canvas.height, layout };
  });
  await writeFile(join(output, 'ALDECKOT_Flux_exemplo.png'), Buffer.from(result.png, 'base64'));
  await page.screenshot({ path: join(output, 'previsualizacao.png') });
  console.log(`PNG ${result.width}×${result.height}: ${output}`);
  const pdf = await page.evaluate(async () => {
    const blob = window.AldeckotFluxShare.pdf(document.querySelector('canvas'), { noteStart: 1921 });
    return [...new Uint8Array(await blob.arrayBuffer())];
  });
  await writeFile(join(output, 'ALDECKOT_Flux_exemplo.pdf'), Buffer.from(pdf));
  console.log(`PDF: ${output}`);
  const longPdf = await page.evaluate(async () => {
    const data = window.AldeckotFluxShare.model({ equipment: 'Equipamento de teste', movement: 'Envio', sendDate: '2026-12-07', status: 'Pendente', notes: 'Observação extensa registrada na movimentação. '.repeat(110) }, { exportedAt: new Date('2026-12-11T14:54:00Z') });
    const canvas = document.createElement('canvas');
    const layout = window.AldeckotFluxShare.draw(canvas, data, null, null);
    return [...new Uint8Array(await window.AldeckotFluxShare.pdf(canvas, layout).arrayBuffer())];
  });
  await writeFile(join(output, 'ALDECKOT_Flux_observacao_extensa.pdf'), Buffer.from(longPdf));
  await page.addStyleTag({ content: '.inv-modal{position:fixed;inset:0}' });
  await page.addStyleTag({ path: 'flux-share.css' });
  await page.evaluate(() => window.AldeckotFluxShare.open({ equipment: 'Pin Pad', brand: 'Gertec', model: 'PPC 930', tag: 'PP004', movement: 'Envio', sendDate: '2026-12-07', status: 'Pendente', situation: 'Manutenção', notes: 'Registro de teste da pré-visualização.' }, { tableName: 'DEZEMBRO 2026', reasonColors: { Manutenção: '#ed3558' } }));
  await page.locator('.flux-share-preview canvas').waitFor();
  await page.screenshot({ path: join(output, 'modal.png') });
  for (const [selector, filename] of [['[data-share-png]', 'modal-exportado.png'], ['[data-share-pdf]', 'modal-exportado.pdf'], ['[data-share-native]', 'modal-compartilhar-fallback.png']]) {
    if (selector === '[data-share-native]') await page.evaluate(() => Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => false }));
    const pending = page.waitForEvent('download');
    await page.locator(selector).click();
    const download = await pending;
    await download.saveAs(join(output, filename));
  }
  console.log('Modal, PNG e PDF testados pelos botões da pré-visualização.');
} finally { await browser.close(); }
