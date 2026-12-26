import { expect, test } from '@playwright/test';

test('editor recupera uma parte removida pela máscara sem alterar o original', async ({ page }) => {
  await page.setContent('<!doctype html><html><body></body></html>');
  await page.evaluate(() => {
    window.Worker = class {
      postMessage({ id }) {
        const mask = new Uint8ClampedArray(320 * 320);
        mask.fill(255);
        for (let y = 140; y < 180; y++) for (let x = 140; x < 180; x++) mask[y * 320 + x] = 0;
        setTimeout(() => this.onmessage({ data: { id, mask } }), 0);
      }
      terminate() {}
    };
  });
  await page.addScriptTag({ path: 'image-workbench.js' });
  await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 200; canvas.height = 100;
    const context = canvas.getContext('2d');
    context.fillStyle = '#ed3333'; context.fillRect(0, 0, 200, 100);
    canvas.toBlob(blob => {
      window.__editorResult = window.AldeckotImageWorkbench.open({
        file: new File([blob], 'equipamento.png', { type: 'image/png' })
      });
    }, 'image/png');
  });
  const dialog = page.getByRole('dialog', { name: 'Editor de imagem' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Remover fundo com IA' }).click();
  await expect(dialog.locator('.ai-image-status')).toContainText('Fundo removido');
  const alpha = () => page.locator('.ai-image-after canvas').evaluate(canvas =>
    canvas.getContext('2d').getImageData(250, 250, 1, 1).data[3]);
  expect(await alpha()).toBe(0);
  await dialog.getByRole('button', { name: 'Recuperar partes' }).click();
  const preview = page.locator('.ai-image-after canvas');
  const box = await preview.boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(alpha).toBe(255);
  await dialog.getByRole('button', { name: 'Apagar resíduos' }).click();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(alpha).toBe(0);
  await dialog.getByRole('button', { name: 'Recuperar partes' }).click();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(alpha).toBe(255);
  await dialog.getByRole('button', { name: 'Salvar imagem' }).click();
  const result = await page.evaluate(async () => {
    const saved = await window.__editorResult;
    return { type: saved.file.type, original: saved.originalFile.name };
  });
  expect(result).toEqual({ type: 'image/webp', original: 'equipamento.png' });
});
