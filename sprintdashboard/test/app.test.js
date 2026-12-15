import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp, DISPLAYS } from '../app.js';
import { table } from '../feeds.js';

const NOW = new Date('2026-12-15T13:05:00Z'); // 14:05 in Amsterdam
const FRESH = '2026-12-15T13:04:00Z';
const OLD = '2026-12-15T12:00:00Z';
let dir; let server; let origin; let base;

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'app-'));
  server = createApp({ dataRoot: dir, now: () => NOW }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  base = `${origin}/tycho`;
});
afterEach(async () => {
  await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
  fs.rmSync(dir, { recursive: true });
});

const put = (name, value) => fs.writeFileSync(
  path.join(dir, 'tycho', `${name}.json`), typeof value === 'string' ? value : JSON.stringify(value));
const pr = (number, over = {}) => ({
  repo: 'Org/example-common', key: `Org/example-common#${number}`, title: `Café ${number}`,
  createdAt: `2026-12-0${number}T10:00:00Z`, author: 'alexdemo', authorName: 'Alex Demo', approveStatus: 'APPROVED', ...over,
});
const prs = (name, fetchedAt, list = [pr(2), pr(1)]) => put(name, { fetchedAt, data: { prs: list } });
const usage = (fetchedAt, over = {}) => put('claude-usage', {
  status: 'ok', sessionPct: 6, weeklyPct: 3, sessionResetsAt: '2026-12-15T18:29:00Z', fetchedAt, ...over,
});
const away = () => put('presence', { atDesk: false, checkedAt: FRESH });
const text = async (p) => { const r = await fetch(base + p); return [r.status, await r.text()]; };

test('fresh PR files give the same feeds as before', async () => {
  prs('my-prs', FRESH);
  prs('review-requests', FRESH, [pr(1)]);
  assert.deepEqual(await text('/epaper/my-prs.txt'), [200, 'common|Approved|Café 1\ncommon|Approved|Café 2']);
  assert.deepEqual(await text('/epaper/review-requests.txt'), [200, 'common|Alex|Café 1']);
});

test('an empty list gives an empty feed, so the display shows None', async () => {
  prs('my-prs', FRESH, []);
  assert.deepEqual(await text('/epaper/my-prs.txt'), [200, '']);
});

test('old PR files say since when, instead of the table', async () => {
  prs('my-prs', OLD);
  prs('review-requests', '2026-12-14T12:00:00Z');
  assert.deepEqual(await text('/epaper/my-prs.txt'), [200, 'No update since 13:00']);
  assert.deepEqual(await text('/epaper/review-requests.txt'), [200, 'No update since 14-12 13:00']);
});

test('missing and broken PR files say so', async () => {
  put('review-requests', '{"source":');
  assert.deepEqual(await text('/epaper/my-prs.txt'), [200, 'No data yet']);
  assert.deepEqual(await text('/epaper/review-requests.txt'), [200, 'No data yet']);
  put('my-prs', { fetchedAt: FRESH, data: { prs: 'oops' } });
  assert.deepEqual(await text('/epaper/my-prs.txt'), [200, 'No data yet']);
});

test('the usage line: fresh, old, not ok, missing', async () => {
  usage(FRESH);
  assert.deepEqual(await text('/epaper/claude-usage.txt'), [200, 'Session: 6% - Weekly: 3% - Reset @ 19:29']);
  usage(OLD);
  assert.deepEqual(await text('/epaper/claude-usage.txt'), [200, 'Claude usage: no update since 13:00']);
  usage(FRESH, { status: 'backoff' });
  assert.deepEqual(await text('/epaper/claude-usage.txt'), [200, 'Claude usage: unavailable']);
  fs.rmSync(path.join(dir, 'tycho', 'claude-usage.json'));
  assert.deepEqual(await text('/epaper/claude-usage.txt'), [200, 'Claude usage: unavailable']);
});

test('away comes first, also with old data', async () => {
  away();
  prs('my-prs', OLD);
  usage(OLD);
  assert.deepEqual(await text('/epaper/my-prs.txt'), [200, '']);
  assert.deepEqual(await text('/epaper/review-requests.txt'), [200, '']);
  assert.deepEqual(await text('/epaper/claude-usage.txt'), [200, '404 - Tycho not found']);
});

test('the meeting feeds: fresh, old, missing, broken, away', async () => {
  const meetings = (fetchedAt, list) => put('meetings', { fetchedAt, data: { meetings: list } });
  const both = async () => [await text('/epaper/next-meeting.txt'), await text('/epaper/meetings.txt')];
  const review = { start: '2026-12-15T15:00:00+01:00', end: '2026-12-15T16:00:00+01:00', name: 'Sprint review', online: true, allDay: false };
  assert.deepEqual(await both(), [[200, 'Meetings: no data yet'], [200, 'No data yet']]);
  meetings(FRESH, [review]);
  assert.deepEqual(await both(), [
    [200, '|15:00 - 16:00|online|Sprint review'],
    [200, '# Today - Tue 15 Dec\n15:00 - 16:00|online|Sprint review\n# Tomorrow - Wed 16 Dec'],
  ]);
  meetings(FRESH, []);
  assert.deepEqual((await both())[0], [200, 'No upcoming meetings']);
  meetings(OLD, [review]);
  assert.deepEqual(await both(), [[200, 'Meetings: no update since 13:00'], [200, 'No update since 13:00']]);
  meetings(FRESH, [{ ...review, start: 'soon' }]);
  assert.deepEqual(await both(), [[200, 'Meetings: no data yet'], [200, 'No data yet']]);
  meetings(FRESH, [review]);
  away();
  assert.deepEqual(await both(), [[200, ''], [200, '']]);
});

test('all.txt has every feed in one answer, each under its name', async () => {
  prs('my-prs', FRESH);
  usage(FRESH);
  put('meetings', { fetchedAt: FRESH, data: { meetings: [] } });
  assert.deepEqual(await text('/epaper/all.txt'), [200, [
    '== claude-usage', 'Session: 6% - Weekly: 3% - Reset @ 19:29',
    '== next-meeting', 'No upcoming meetings',
    '== meetings', '# Today - Tue 15 Dec', '# Tomorrow - Wed 16 Dec',
    '== my-prs', 'common|Approved|Café 1', 'common|Approved|Café 2',
    '== review-requests', 'No data yet',
  ].join('\n')]);
  away();
  assert.deepEqual(await text('/epaper/all.txt'),
    [200, '== claude-usage\n404 - Tycho not found\n== next-meeting\n\n== meetings\n\n== my-prs\n\n== review-requests\n']);
});

test('the firmware reads all.txt, and exactly the feeds that are in it', () => {
  const yaml = fs.readFileSync(new URL('../../esphome/tycho-epaper.yaml', import.meta.url), 'utf8');
  assert.match(yaml, /\/tycho\/epaper\/all\.txt"/);
  assert.equal(yaml.match(/http_request\.get:/g).length, 1);
  const read = [...yaml.matchAll(/section\("([\w-]+)"\)/g)].map((m) => m[1]);
  assert.deepEqual(read.sort(), Object.keys(DISPLAYS[0].feeds).sort());
});

test('hidden PRs are left out; a change to ignored.json works without a restart', async () => {
  prs('my-prs', FRESH);
  put('ignored', ['Org/example-common#1']);
  assert.deepEqual(await text('/epaper/my-prs.txt'), [200, 'common|Approved|Café 2']);
  put('ignored', []);
  assert.deepEqual(await text('/epaper/my-prs.txt'), [200, 'common|Approved|Café 1\ncommon|Approved|Café 2']);
  put('ignored', '["typo"');
  assert.deepEqual(await text('/epaper/my-prs.txt'), [200, 'common|Approved|Café 1\ncommon|Approved|Café 2']);
});

test('there is nothing but the feeds', async () => {
  for (const p of ['/', '/epaper/my-prs.txt', '/tycho', '/tycho/', '/tycho/api/prs', '/tycho/api/release-prs', '/tycho/api/ignored']) {
    assert.equal((await fetch(origin + p)).status, 404, p);
  }
  assert.equal((await fetch(`${base}/api/ignore`, { method: 'POST' })).status, 404);
});

test('files outside data/tycho/ are not read', async () => {
  fs.writeFileSync(path.join(dir, 'my-prs.json'), JSON.stringify({ fetchedAt: FRESH, data: { prs: [pr(1)] } }));
  assert.deepEqual(await text('/epaper/my-prs.txt'), [200, 'No data yet']);
});

// A second display, to prove that one display is one file plus a line in DISPLAYS.
const maria = {
  name: 'maria',
  feeds: {
    tickets: table('tickets', (data, hidden) => data.items.filter((i) => !hidden.has(i)).join('\n')),
    broken: () => { throw new Error('oops'); },
  },
};

test('displays have their own addresses, data, presence and hidden items', async () => {
  const two = createApp({ dataRoot: dir, now: () => NOW, displays: [...DISPLAYS, maria] }).listen(0, '127.0.0.1');
  await new Promise((resolve) => two.once('listening', resolve));
  const at = `http://127.0.0.1:${two.address().port}`;
  const get = async (p) => { const r = await fetch(at + p); return [r.status, await r.text()]; };
  const putMaria = (name, v) => fs.writeFileSync(path.join(dir, 'maria', `${name}.json`), JSON.stringify(v));
  try {
    prs('my-prs', FRESH, [pr(1)]);
    putMaria('tickets', { fetchedAt: FRESH, data: { items: ['A-1', 'A-2'] } });
    assert.deepEqual(await get('/maria/epaper/tickets.txt'), [200, 'A-1\nA-2']);

    put('ignored', ['A-1', 'Org/example-common#1']);
    assert.deepEqual(await get('/maria/epaper/tickets.txt'), [200, 'A-1\nA-2']);
    putMaria('ignored', ['A-2']);
    assert.deepEqual(await get('/maria/epaper/tickets.txt'), [200, 'A-1']);

    away(); // Tycho is away, Maria is not
    assert.deepEqual(await get('/tycho/epaper/my-prs.txt'), [200, '']);
    assert.deepEqual(await get('/maria/epaper/tickets.txt'), [200, 'A-1']);

    putMaria('tickets', { fetchedAt: OLD, data: { items: [] } });
    assert.deepEqual(await get('/maria/epaper/tickets.txt'), [200, 'No update since 13:00']);
    putMaria('tickets', { fetchedAt: FRESH, data: { other: 1 } });
    assert.deepEqual(await get('/maria/epaper/tickets.txt'), [200, 'No data yet']);

    assert.equal((await get('/maria/epaper/my-prs.txt'))[0], 404);
    assert.equal((await get('/tycho/epaper/tickets.txt'))[0], 404);
    assert.equal((await get('/maria/epaper/broken.txt'))[0], 500);
    // In all.txt, one broken feed leaves the others as they are.
    assert.deepEqual(await get('/maria/epaper/all.txt'), [200, '== tickets\nNo data yet\n== broken\nHTTP 500']);
    fs.rmSync(path.join(dir, 'tycho', 'presence.json'));
    fs.rmSync(path.join(dir, 'tycho', 'ignored.json'));
    assert.deepEqual(await get('/tycho/epaper/my-prs.txt'), [200, 'common|Approved|Café 1']);
  } finally {
    await new Promise((resolve) => { two.close(resolve); two.closeAllConnections(); });
  }
});

test('two displays with one name, or a name that is no folder, are refused', () => {
  const named = (name) => ({ ...maria, name });
  assert.throws(() => createApp({ dataRoot: dir, displays: [maria, named('maria')] }), /maria/);
  for (const name of ['', '../x', 'A b', undefined]) {
    assert.throws(() => createApp({ dataRoot: dir, displays: [named(name)] }), /name/);
  }
});

test('a feed can not be called all', () => {
  assert.throws(() => createApp({ dataRoot: dir, displays: [{ name: 'maria', feeds: { all: () => '' } }] }), /all/);
});

test('every display file in the folder is in DISPLAYS', async () => {
  const files = fs.readdirSync(new URL('..', import.meta.url)).filter((f) => f.endsWith('-epaper.js'));
  assert.deepEqual(files.map((f) => f.replace('-epaper.js', '')).sort(), DISPLAYS.map((d) => d.name).sort());
});
