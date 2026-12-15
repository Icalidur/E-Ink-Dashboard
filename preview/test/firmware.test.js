// Runs the real display lambda from esphome/tycho-epaper.yaml and checks the
// layout: "My PRs" + climate, two tables, row split, footer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadDisplayConfig } from '../lib/config.js';
import { compileLambda } from '../public/translate.js';
import { formatPrintf } from '../public/printf.js';

const lambda = compileLambda(
  loadDisplayConfig(readFileSync(new URL('../../esphome/tycho-epaper.yaml', import.meta.url), 'utf8')).lambda,
);

function draw({ mine = '', reviews = '', connected = true, fetched = '14:15', usage = 'Session: 6% - Weekly: 3% - Reset @ 19:29' } = {}) {
  const calls = [];
  const it = new Proxy({}, { get: (_, name) => (...args) => calls.push({ name, args }) });
  const ids = {
    myFont: 'myFont',
    smallFont: 'smallFont',
    smallBoldFont: 'smallBoldFont',
    my_prs_text: mine,
    review_prs_text: reviews,
    last_success_str: fetched,
    claude_usage_text: usage,
    room_temperature: { state: 21.04 },
    room_humidity: { state: 45.6 },
  };
  lambda({
    it,
    id: (name) => {
      if (!Object.hasOwn(ids, name)) throw new Error(`Unknown id(${name})`);
      return ids[name];
    },
    wifi: { is_connected: () => connected },
    COLOR_ON: 'on',
    COLOR_OFF: 'off',
    TextAlign: new Proxy({}, { get: (_, name) => name }),
    fmt: formatPrintf,
  });
  return calls.filter((c) => c.name === 'print').map((c) => ({
    x: c.args[0], y: c.args[1], font: c.args[2], align: c.args.length > 4 ? c.args[3] : null, text: c.args.at(-1),
  }));
}

const at = (prints, text) => prints.find((p) => p.text === text);
const rows = (n, col2 = 'Approved') => Array.from({ length: n }, (_, i) => `repo${i}|${col2}|Title ${i}`).join('\n');

test('top line: "My PRs" in the title font, climate right-aligned on the same line', () => {
  const p = draw({ mine: rows(1) });
  assert.deepEqual(at(p, 'My PRs'), { x: 12, y: 12, font: 'myFont', align: null, text: 'My PRs' });
  assert.deepEqual(at(p, '21.0°C   46%'), { x: 788, y: 12, font: 'myFont', align: 'TOP_RIGHT', text: '21.0°C   46%' });
});

test('My PRs has Repo / Status / PR title headers and rows from y=74', () => {
  const p = draw({ mine: 'common|Approved|Title' });
  assert.deepEqual([at(p, 'Repo'), at(p, 'Status'), at(p, 'PR title')].map((h) => [h.x, h.y]), [[12, 48], [132, 48], [252, 48]]);
  assert.deepEqual([at(p, 'common'), at(p, 'Approved'), at(p, 'Title')].map((c) => [c.x, c.y]), [[12, 74], [132, 74], [252, 74]]);
});

test('Review requests follows an empty line after the last My PRs row, with an Author column', () => {
  const p = draw({ mine: rows(2), reviews: 'portal|alexdemo|Please review' });
  // last My PRs row at y=94, ends at 114; one empty 20 px line plus the 8 px gap
  assert.deepEqual(at(p, 'Review requests'), { x: 12, y: 142, font: 'myFont', align: null, text: 'Review requests' });
  assert.deepEqual([at(p, 'Author').x, at(p, 'Author').y], [132, 172]);
  assert.deepEqual([at(p, 'alexdemo').x, at(p, 'alexdemo').y], [132, 198]);
});

test('an empty table shows None', () => {
  const p = draw({ mine: rows(1), reviews: '' });
  assert.equal(at(p, 'None').x, 12);
  assert.ok(at(p, 'None').y > at(p, 'Review requests').y);
});

test('the footer shows the fetch time bottom right and Wi-Fi only when down', () => {
  const up = draw({ mine: rows(1) });
  assert.deepEqual(at(up, '14:15'), { x: 788, y: 472, font: 'smallBoldFont', align: 'BOTTOM_RIGHT', text: '14:15' });
  assert.equal(at(up, 'WiFi: not connected'), undefined);
  const down = draw({ mine: rows(1), connected: false });
  assert.deepEqual(at(down, 'WiFi: not connected'), { x: 12, y: 472, font: 'smallFont', align: 'BOTTOM_LEFT', text: 'WiFi: not connected' });
});

test('two long tables split the rows and end with +N more, above the footer', () => {
  const p = draw({ mine: rows(30), reviews: rows(30, 'someone') });
  // 14 rows: each table gets 7 (6 PRs + "+24 more")
  assert.equal(p.filter((x) => x.text === '+24 more').length, 2);
  for (const row of p.filter((x) => x.y !== 472)) assert.ok(row.y + 20 <= 452, `row "${row.text}" at y=${row.y} runs into the footer`);
});

test('a short My PRs list leaves its rows to Review requests', () => {
  const p = draw({ mine: rows(2), reviews: rows(40, 'someone') });
  assert.ok(at(p, 'Title 1'), 'both My PRs rows shown');
  // 14 - 2 = 12 rows for reviews: 11 PRs + "+29 more"
  assert.ok(at(p, '+29 more'));
  assert.equal(p.filter((x) => /^\+\d+ more$/.test(x.text)).length, 1);
});

test('a feed error is drawn as a message row in its table', () => {
  const p = draw({ mine: 'HTTP 502', reviews: rows(1) });
  assert.deepEqual([at(p, 'HTTP 502').x, at(p, 'HTTP 502').y], [12, 74]);
});

test('Windows line endings are stripped and each row moves down 20 px', () => {
  const p = draw({ mine: 'a|b|c\r\nd|e|f\r\n', reviews: '' });
  assert.deepEqual([at(p, 'c').x, at(p, 'c').y], [252, 74]);
  assert.deepEqual([at(p, 'f').x, at(p, 'f').y], [252, 94]);
});

test('the footer shows the Claude usage bottom left while Wi-Fi is up', () => {
  const p = draw({ mine: rows(1) });
  const line = 'Session: 6% - Weekly: 3% - Reset @ 19:29';
  assert.deepEqual(at(p, line), { x: 12, y: 472, font: 'smallFont', align: 'BOTTOM_LEFT', text: line });
});

test('the Wi-Fi warning replaces the Claude usage when Wi-Fi is down', () => {
  const p = draw({ mine: rows(1), connected: false });
  assert.equal(at(p, 'Session: 6% - Weekly: 3% - Reset @ 19:29'), undefined);
  assert.ok(at(p, 'WiFi: not connected'));
});
