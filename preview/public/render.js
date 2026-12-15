// The `it` object an ESPHome display lambda draws on, backed by a canvas 2D
// context. Coordinates and alignment follow ESPHome's display component.
import { formatPrintf } from './printf.js';

export const WIDTH = 800;
export const HEIGHT = 480;

export const COLOR_ON = Object.freeze({ css: '#000' }); // ink (black)
export const COLOR_OFF = Object.freeze({ css: '#fff' }); // paper (white)

// ESPHome TextAlign bit values: vertical in the low bits, horizontal above.
const V = { TOP: 0x00, CENTER: 0x01, BASELINE: 0x02, BOTTOM: 0x04 };
const H = { LEFT: 0x00, CENTER: 0x08, RIGHT: 0x10 };
const align = (v, h) => Object.freeze({ bits: v | h });
export const TextAlign = Object.freeze({
  TOP: align(V.TOP, H.LEFT),
  CENTER_VERTICAL: align(V.CENTER, H.LEFT),
  BASELINE: align(V.BASELINE, H.LEFT),
  BOTTOM: align(V.BOTTOM, H.LEFT),
  LEFT: align(V.TOP, H.LEFT),
  CENTER_HORIZONTAL: align(V.TOP, H.CENTER),
  RIGHT: align(V.TOP, H.RIGHT),
  TOP_LEFT: align(V.TOP, H.LEFT),
  TOP_CENTER: align(V.TOP, H.CENTER),
  TOP_RIGHT: align(V.TOP, H.RIGHT),
  CENTER_LEFT: align(V.CENTER, H.LEFT),
  CENTER: align(V.CENTER, H.CENTER),
  CENTER_RIGHT: align(V.CENTER, H.RIGHT),
  BASELINE_LEFT: align(V.BASELINE, H.LEFT),
  BASELINE_CENTER: align(V.BASELINE, H.CENTER),
  BASELINE_RIGHT: align(V.BASELINE, H.RIGHT),
  BOTTOM_LEFT: align(V.BOTTOM, H.LEFT),
  BOTTOM_CENTER: align(V.BOTTOM, H.CENTER),
  BOTTOM_RIGHT: align(V.BOTTOM, H.RIGHT),
});

const isColor = (v) => v === COLOR_ON || v === COLOR_OFF;
const isAlign = (v) => v && typeof v === 'object' && 'bits' in v;

// Splits ESPHome's optional (color, align) arguments that come before the text.
function takeColorAlign(args) {
  let color = COLOR_ON;
  let al = TextAlign.TOP_LEFT;
  let i = 0;
  if (isColor(args[i])) color = args[i++];
  if (isAlign(args[i])) al = args[i++];
  return { color, align: al, rest: args.slice(i) };
}

export function createDisplay(ctx, { width = WIDTH, height = HEIGHT } = {}) {
  const pixel = (x, y, color = COLOR_ON) => {
    ctx.fillStyle = color.css;
    ctx.fillRect(x, y, 1, 1);
  };

  const drawText = (x, y, font, color, al, text) => {
    ctx.font = `${font.weight} ${font.size}px "${font.family}"`;
    ctx.fillStyle = color.css;
    const m = ctx.measureText(text);
    const ascent = m.fontBoundingBoxAscent;
    const descent = m.fontBoundingBoxDescent;
    const v = al.bits & 0x07;
    const h = al.bits & 0x18;
    let baseline = y + ascent; // TOP
    if (v === V.CENTER) baseline = y - (ascent + descent) / 2 + ascent;
    else if (v === V.BASELINE) baseline = y;
    else if (v === V.BOTTOM) baseline = y - descent;
    let left = x;
    if (h === H.CENTER) left = x - m.width / 2;
    else if (h === H.RIGHT) left = x - m.width;
    ctx.fillText(text, left, baseline);
  };

  const it = {
    get_width: () => width,
    get_height: () => height,
    fill: (color = COLOR_ON) => {
      ctx.fillStyle = color.css;
      ctx.fillRect(0, 0, width, height);
    },
    clear: () => it.fill(COLOR_OFF),
    draw_pixel_at: (x, y, color) => pixel(x, y, color),
    print: (x, y, font, ...args) => {
      const { color, align: al, rest } = takeColorAlign(args);
      drawText(x, y, font, color, al, String(rest[0] ?? ''));
    },
    printf: (x, y, font, ...args) => {
      const { color, align: al, rest } = takeColorAlign(args);
      drawText(x, y, font, color, al, formatPrintf(rest[0], rest.slice(1)));
    },
    // Bresenham, both ends included, like ESPHome.
    line: (x1, y1, x2, y2, color = COLOR_ON) => {
      const dx = Math.abs(x2 - x1);
      const dy = -Math.abs(y2 - y1);
      const sx = x1 < x2 ? 1 : -1;
      const sy = y1 < y2 ? 1 : -1;
      let err = dx + dy;
      for (;;) {
        pixel(x1, y1, color);
        if (x1 === x2 && y1 === y2) break;
        const e2 = 2 * err;
        if (e2 >= dy) { err += dy; x1 += sx; }
        if (e2 <= dx) { err += dx; y1 += sy; }
      }
    },
    horizontal_line: (x, y, w, color = COLOR_ON) => it.line(x, y, x + w - 1, y, color),
    vertical_line: (x, y, h, color = COLOR_ON) => it.line(x, y, x, y + h - 1, color),
    rectangle: (x, y, w, h, color = COLOR_ON) => {
      it.horizontal_line(x, y, w, color);
      it.horizontal_line(x, y + h - 1, w, color);
      it.vertical_line(x, y, h, color);
      it.vertical_line(x + w - 1, y, h, color);
    },
    filled_rectangle: (x, y, w, h, color = COLOR_ON) => {
      ctx.fillStyle = color.css;
      ctx.fillRect(x, y, w, h);
    },
    circle: (cx, cy, r, color = COLOR_ON) => {
      let x = r;
      let y = 0;
      let err = 1 - r;
      while (x >= y) {
        for (const [px, py] of [[x, y], [y, x], [-y, x], [-x, y], [-x, -y], [-y, -x], [y, -x], [x, -y]]) {
          pixel(cx + px, cy + py, color);
        }
        y++;
        if (err < 0) err += 2 * y + 1;
        else { x--; err += 2 * (y - x) + 1; }
      }
    },
    filled_circle: (cx, cy, r, color = COLOR_ON) => {
      for (let dy = -r; dy <= r; dy++) {
        const dx = Math.floor(Math.sqrt(r * r - dy * dy));
        ctx.fillStyle = color.css;
        ctx.fillRect(cx - dx, cy + dy, 2 * dx + 1, 1);
      }
    },
  };
  // ESPHome's drawing calls take int coordinates and sizes: C++ truncates any
  // fractional value on the way in. Do the same, so (13 + 788) / 2 lands on
  // pixel 400 and Bresenham loops always end.
  const toInt = (v) => (typeof v === 'number' ? Math.trunc(v) : v);
  const intArgs = {};
  for (const [name, fn] of Object.entries(it)) {
    intArgs[name] = (...args) => fn(...args.map(toInt));
  }
  return intArgs;
}

// Makes every pixel pure black or white, like the 1-bit panel. Transparent
// pixels count as paper (white). The cutoff is above mid-gray: ESPHome draws
// text in crisp 1-bit glyphs, so a thin anti-aliased stroke that covers only
// part of a pixel must still become ink.
const INK_CUTOFF = 192;
export function threshold(ctx, width = WIDTH, height = HEIGHT) {
  const img = ctx.getImageData(0, 0, width, height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3] / 255;
    const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    const v = lum * a + 255 * (1 - a) < INK_CUTOFF ? 0 : 255;
    d[i] = d[i + 1] = d[i + 2] = v;
    d[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}
