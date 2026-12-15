import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDisplay, TextAlign, COLOR_ON, COLOR_OFF, threshold } from '../public/render.js';

// A canvas 2D context stand-in: text is 10 px per character, ascent 15,
// descent 4. Records fillText and fillRect calls.
function fakeCtx() {
  const calls = [];
  return {
    calls,
    font: '',
    fillStyle: '',
    measureText: (t) => ({ width: 10 * t.length, fontBoundingBoxAscent: 15, fontBoundingBoxDescent: 4 }),
    fillText(text, x, y) { calls.push({ op: 'fillText', text, x, y, fillStyle: this.fillStyle, font: this.font }); },
    fillRect(x, y, w, h) { calls.push({ op: 'fillRect', x, y, w, h, fillStyle: this.fillStyle }); },
  };
}

const f16 = { family: 'Inter', weight: 400, size: 16 };

test('print with TOP_RIGHT puts the right edge at x and the top at y', () => {
  const ctx = fakeCtx();
  createDisplay(ctx).print(788, 12, f16, TextAlign.TOP_RIGHT, 'abc');
  assert.deepEqual(ctx.calls.map((c) => [c.text, c.x, c.y]), [['abc', 758, 27]]);
});

test('print without align draws top-left in black with the font set', () => {
  const ctx = fakeCtx();
  createDisplay(ctx).print(12, 48, f16, 'Repo');
  assert.deepEqual(ctx.calls.map((c) => [c.text, c.x, c.y, c.fillStyle, c.font]),
    [['Repo', 12, 63, '#000', '400 16px "Inter"']]);
});

test('print honours an explicit color and CENTER alignment', () => {
  const ctx = fakeCtx();
  createDisplay(ctx).print(100, 100, f16, COLOR_OFF, TextAlign.CENTER, 'ab');
  // width 20 → x 90; height 19, centred → baseline 100 - 9.5 + 15
  assert.deepEqual(ctx.calls.map((c) => [c.x, c.y, c.fillStyle]), [[90, 105.5, '#fff']]);
});

test('printf formats its arguments', () => {
  const ctx = fakeCtx();
  createDisplay(ctx).printf(0, 0, f16, '%.1f°C', 21.04);
  assert.equal(ctx.calls[0].text, '21.0°C');
});

test('a horizontal line is one pixel per x, inclusive of both ends', () => {
  const ctx = fakeCtx();
  createDisplay(ctx).line(2, 5, 4, 5);
  assert.deepEqual(ctx.calls.map((c) => [c.x, c.y, c.w, c.h]), [[2, 5, 1, 1], [3, 5, 1, 1], [4, 5, 1, 1]]);
});

test('fill covers the whole 800x480 screen', () => {
  const ctx = fakeCtx();
  createDisplay(ctx).fill(COLOR_OFF);
  assert.deepEqual(ctx.calls, [{ op: 'fillRect', x: 0, y: 0, w: 800, h: 480, fillStyle: '#fff' }]);
});

test('threshold turns dark gray black, light gray white and transparent white', () => {
  const data = new Uint8ClampedArray([100, 100, 100, 255, 200, 200, 200, 255, 0, 0, 0, 0]);
  let put;
  const ctx = { getImageData: () => ({ data }), putImageData: (img) => { put = img; } };
  threshold(ctx, 3, 1);
  assert.deepEqual([...put.data], [0, 0, 0, 255, 255, 255, 255, 255, 255, 255, 255, 255]);
});

test('fractional coordinates are truncated like C++ ints, so lines end', () => {
  const ctx = fakeCtx();
  createDisplay(ctx).line(400.5, 40, 402, 40.9);
  assert.deepEqual(ctx.calls.map((c) => [c.x, c.y]), [[400, 40], [401, 40], [402, 40]]);
});

test('fractional rectangle sizes are truncated', () => {
  const ctx = fakeCtx();
  createDisplay(ctx).filled_rectangle(1.9, 2.2, 3.7, 4.1);
  assert.deepEqual(ctx.calls.map((c) => [c.x, c.y, c.w, c.h]), [[1, 2, 3, 4]]);
});

test('threshold keeps thin anti-aliased strokes: light gray 170 becomes black', () => {
  const data = new Uint8ClampedArray([170, 170, 170, 255]);
  let put;
  threshold({ getImageData: () => ({ data }), putImageData: (img) => { put = img; } }, 1, 1);
  assert.deepEqual([...put.data], [0, 0, 0, 255]);
});
