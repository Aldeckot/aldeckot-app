import { expect, test } from '@playwright/test';

test('select nativo acompanha os temas escuro e claro', async ({ page }) => {
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1'
    ? route.continue() : route.abort());
  await page.goto('/theme.js');
  await page.setContent('<!doctype html><html><head></head><body></body></html>');
  await page.addScriptTag({ url: '/theme.js' });
  const read = () => page.evaluate(() => {
    let select = document.querySelector('[data-test-native-select]');
    if (!select) {
      select = document.createElement('select');
      select.dataset.testNativeSelect = '';
      select.innerHTML = '<option>Salão</option><option>Açougue</option>';
      document.body.append(select);
    }
    return {
      scheme: getComputedStyle(select).colorScheme,
      option: getComputedStyle(select.options[1]).backgroundColor,
      text: getComputedStyle(select.options[1]).color
    };
  });
  await expect.poll(read).toEqual({ scheme: 'dark', option: 'rgb(10, 32, 55)', text: 'rgb(238, 248, 255)' });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'light';
    document.body.classList.add('theme-light');
  });
  await expect.poll(read).toEqual({ scheme: 'light', option: 'rgb(255, 255, 255)', text: 'rgb(16, 36, 58)' });
});
