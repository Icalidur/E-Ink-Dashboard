// Runs the real display lambda from esphome/tycho-epaper.yaml and checks the
// layout: "My PRs" + climate, two tables, row split, next meeting, footer, and
// the meetings screen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadDisplayConfig } from '../lib/config.js';
import { compileLambda } from '../public/translate.js';
import { formatPrintf } from '../public/printf.js';

const lambda = compileLambda(
  loadDisplayConfig(readFileSync(new URL('../../esphome/tycho-epaper.yaml', import.meta.url), 'utf8')).lambda,
);

function draw({ mine = '', reviews = '', connected = true, fetched = '14:15', usage = 'Session: 6% - Weekly: 3% - Reset @ 19:29',
  next = '', meetings = '', showMeetings = false } = {}) {
  const calls = [];
  const it = new Proxy({}, { get: (_, name) => (...args) => calls.push({ name, args }) });
  const ids = {
    myFont: 'myFont',
    smallFont: 'smallFont',
    smallBoldFont: 'smallBoldFont',
    iconFont: 'iconFont',
    next_meeting_text: next,
    meetings_text: meetings,
    show_meetings: showMeetings,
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
  // 13 rows: My PRs gets 7 (6 PRs + "+24 more"), Review requests 6
  assert.ok(at(p, '+24 more'));
  assert.ok(at(p, '+25 more'));
  for (const row of p.filter((x) => x.y !== 472)) assert.ok(row.y + 20 <= 424, `row "${row.text}" at y=${row.y} runs into the next meeting`);
});

test('a short My PRs list leaves its rows to Review requests', () => {
  const p = draw({ mine: rows(2), reviews: rows(40, 'someone') });
  assert.ok(at(p, 'Title 1'), 'both My PRs rows shown');
  // 13 - 2 = 11 rows for reviews: 10 PRs + "+30 more"
  assert.ok(at(p, '+30 more'));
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

const ICON = '\u{F02CE}'; // headset

test('the next meeting is above the Claude usage, with +x above the fetch time', () => {
  const p = draw({ mine: rows(1), next: '+2|13:00 - 14:00|online|Sprint review | part 2' });
  assert.deepEqual(at(p, '13:00 - 14:00'), { x: 12, y: 429, font: 'smallBoldFont', align: null, text: '13:00 - 14:00' });
  assert.deepEqual(at(p, ICON), { x: 132, y: 439, font: 'iconFont', align: 'CENTER_LEFT', text: ICON });
  assert.deepEqual(at(p, 'Sprint review | part 2'), { x: 160, y: 429, font: 'smallFont', align: null, text: 'Sprint review | part 2' });
  assert.deepEqual(at(p, '+2'), { x: 788, y: 429, font: 'smallBoldFont', align: 'TOP_RIGHT', text: '+2' });
});

test('the last meeting of the day has no number, and a meeting that is not online no icon', () => {
  const p = draw({ mine: rows(1), next: '|13:00 - 14:00||Private' });
  assert.ok(at(p, 'Private'));
  assert.equal(at(p, ICON), undefined);
  assert.deepEqual(p.filter((x) => x.y === 429).map((x) => x.text), ['13:00 - 14:00', 'Private']);
});

test('a time with a date moves the icon and the name to the right', () => {
  const p = draw({ mine: rows(1), next: '+1|09:00 - 09:15 Wed 16 Dec|online|Daily standup' });
  assert.deepEqual(p.filter((x) => x.y === 429 || x.y === 439).map((x) => [x.x, x.text]),
    [[12, '09:00 - 09:15 Wed 16 Dec'], [224, ICON], [252, 'Daily standup'], [788, '+1']]);
});

test('a message instead of a next meeting is printed across the row; nothing when away', () => {
  const p = draw({ mine: rows(1), next: 'No upcoming meetings' });
  assert.deepEqual([at(p, 'No upcoming meetings').x, at(p, 'No upcoming meetings').y], [12, 429]);
  assert.deepEqual(draw({ mine: rows(1), next: '' }).filter((x) => x.y === 429), []);
});

const TWO_DAYS = [
  '# Today - Tue 15 Dec', 'All day||Release day', '09:00 - 09:15|online|Daily standup',
  '# Tomorrow - Wed 16 Dec', '13:00 - 15:00||Planning',
].join('\n');

test('the meetings screen shows both days instead of the PRs and the next meeting', () => {
  const p = draw({ mine: rows(3), reviews: rows(3), next: '+2|13:00 - 14:00||Next one', meetings: TWO_DAYS, showMeetings: true });
  assert.deepEqual(at(p, 'Today - Tue 15 Dec'), { x: 12, y: 12, font: 'myFont', align: null, text: 'Today - Tue 15 Dec' });
  assert.deepEqual([at(p, 'All day'), at(p, 'Release day')].map((c) => [c.x, c.y]), [[12, 48], [160, 48]]);
  assert.deepEqual([at(p, '09:00 - 09:15'), at(p, ICON), at(p, 'Daily standup')].map((c) => [c.x, c.y]), [[12, 68], [132, 78], [160, 68]]);
  // last row ends at y=88, then the gap of 28
  assert.deepEqual([at(p, 'Tomorrow - Wed 16 Dec').y, at(p, 'Planning').y], [116, 152]);
  assert.equal(p.filter((x) => x.text === ICON).length, 1);
  for (const gone of ['My PRs', 'Review requests', 'Title 0', 'Next one', '+2']) assert.equal(at(p, gone), undefined, gone);
});

test('climate, Claude usage and fetch time are on the meetings screen too', () => {
  const footer = (p) => p.filter((x) => x.y === 472 || x.align === 'TOP_RIGHT');
  const p = footer(draw({ meetings: TWO_DAYS, showMeetings: true }));
  assert.equal(p.length, 3);
  assert.deepEqual(p, footer(draw({})));
  assert.ok(at(draw({ meetings: TWO_DAYS, showMeetings: true, connected: false }), 'WiFi: not connected'));
});

test('a day without meetings shows None', () => {
  const p = draw({ meetings: '# Today - Tue 15 Dec\n# Tomorrow - Wed 16 Dec', showMeetings: true });
  assert.deepEqual(p.filter((x) => x.text === 'None').map((x) => x.y), [48, 132]);
});

test('without days, the meetings screen shows the message, or None when away', () => {
  for (const [meetings, shown] of [['No update since 14:05', 'No update since 14:05'], ['HTTP 502', 'HTTP 502'], ['', 'None']]) {
    const p = draw({ meetings, showMeetings: true });
    assert.equal(at(p, 'Meetings').y, 12);
    assert.equal(at(p, shown).y, 48);
    assert.equal(p.filter((x) => x.align === null).length, 2);
  }
});

test('two busy days stay above the footer and say how many are left out', () => {
  const day = (title) => [title, ...Array.from({ length: 20 }, (_, i) => `09:00 - 09:15|online|${title} ${i}`)].join('\n');
  const p = draw({ meetings: `${day('# Today')}\n${day('# Tomorrow')}`, showMeetings: true });
  // 17 rows: today 9 (8 + "+12 more"), tomorrow 8 (7 + "+13 more")
  assert.ok(at(p, '+12 more'));
  assert.ok(at(p, '+13 more'));
  for (const row of p.filter((x) => x.y !== 472 && x.font !== 'iconFont')) assert.ok(row.y + 20 <= 452, `${row.text} at y=${row.y}`);
});
