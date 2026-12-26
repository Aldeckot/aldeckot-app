import assert from 'node:assert/strict';
import test from 'node:test';
import workbench from '../image-workbench.js';

const alphaCanvas = (width, height, opaque) => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (const [x, y] of opaque) data[(y * width + x) * 4 + 3] = 255;
  return { width, height, getContext: () => ({ getImageData: () => ({ data }) }) };
};

test('enquadramento encontra objetos horizontais, verticais e quadrados em fundo transparente', () => {
  const shapes = [
    [12, 8, [2, 2, 9, 5]],
    [8, 12, [2, 1, 5, 10]],
    [10, 10, [2, 2, 7, 7]]
  ];
  for (const [width, height, [left, top, right, bottom]] of shapes) {
    const points = [];
    for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) points.push([x, y]);
    assert.deepEqual(workbench.alphaBounds(alphaCanvas(width, height, points)), {
      x: left, y: top, width: right - left + 1, height: bottom - top + 1
    });
  }
});

test('imagem sem pixels opacos mantém o quadro inteiro e não produz recorte inválido', () => {
  assert.deepEqual(workbench.alphaBounds(alphaCanvas(9, 13, [])), { x: 0, y: 0, width: 9, height: 13 });
});

test('resultado centralizado preserva proporção e margens em ambas as orientações', () => {
  for (const [width, height] of [[1200, 500], [500, 1200], [800, 800]]) {
    let rect;
    const context = {
      clearRect() {}, save() {}, restore() {}, translate() {}, rotate() {},
      drawImage: (_source, _sx, _sy, _sw, _sh, x, y, w, h) => { rect = { x, y, w, h }; }
    };
    const target = { width: 1000, height: 1000, getContext: () => context };
    workbench.drawFramed(target, { width, height }, { bounds: { x: 0, y: 0, width, height }, margin: 0.12 });
    assert.ok(rect.w <= 760.01 && rect.h <= 760.01);
    assert.ok(Math.abs(rect.w / rect.h - width / height) < 0.00001);
    assert.equal(rect.x, -rect.w / 2);
    assert.equal(rect.y, -rect.h / 2);
  }
});

test('amostra da IA preserva a proporção de imagens horizontais e verticais', () => {
  assert.deepEqual(workbench.samplePlacement(1600, 800), { x: 0, y: 80, width: 320, height: 160 });
  assert.deepEqual(workbench.samplePlacement(800, 1600), { x: 80, y: 0, width: 160, height: 320 });
  assert.deepEqual(workbench.samplePlacement(500, 500), { x: 0, y: 0, width: 320, height: 320 });
});

test('pincel localiza o mesmo ponto da imagem após enquadramento e rotação', () => {
  const target = { width: 500, height: 500 };
  const source = { width: 1000, height: 500 };
  const bounds = { x: 0, y: 0, width: 1000, height: 500 };
  const rect = { left: 20, top: 30, width: 500, height: 500 };
  const center = workbench.framedPoint(target, source, { bounds, margin: 0.12 }, 270, 280, rect);
  assert.equal(center.x, 500);
  assert.equal(center.y, 250);
  const rotated = workbench.framedPoint(target, source, { bounds, margin: 0.12, rotation: 90 }, 270, 180, rect);
  assert.ok(rotated.x < 500);
  assert.ok(Math.abs(rotated.y - 250) < 0.001);
});
