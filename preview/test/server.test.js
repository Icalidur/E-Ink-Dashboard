import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPreviewServer, feedSources } from '../server.js';

const YAML = [
  'font:',
  '  - file: "gfonts://Inter@400"',
  '    id: smallFont',
  '    size: 16',
  'display:',
  '  - platform: waveshare_epaper',
  '    model: 7.50inv2',
  '    lambda: |-',
  '      it.fill(COLOR_OFF);',
].join('\n');

let dir, server, base, upstream, upstreamUrl;

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'epaper-preview-'));
  mkdirSync(join(dir, 'config'));
  writeFileSync(join(dir, 'config', 'tycho-epaper.yaml'), YAML);
  writeFileSync(join(dir, 'my-prs.txt'), 'common|Approved|Sample PR');
  writeFileSync(join(dir, 'review-requests.txt'), 'portal|alexdemo|Please review');

  // A feed server that answers 503, like a sprintdashboard in trouble.
  upstream = http.createServer((req, res) => { res.writeHead(503); res.end('down'); });
  await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
  upstreamUrl = `http://127.0.0.1:${upstream.address().port}/epaper.txt`;

  server = createPreviewServer({
    configDir: join(dir, 'config'),
    feeds: {
      'my-prs': { sample: join(dir, 'my-prs.txt'), local: upstreamUrl, spark: 'http://127.0.0.1:1/epaper/my-prs.txt' },
      'review-requests': { sample: join(dir, 'review-requests.txt'), local: upstreamUrl, spark: 'http://127.0.0.1:1/x.txt' },
    },
    pollMs: 50,
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((r) => server.close(r));
  await new Promise((r) => upstream.close(r));
});

test('/api/display returns the lambda and fonts', async () => {
  const res = await fetch(`${base}/api/display`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.lambda, 'it.fill(COLOR_OFF);');
  assert.deepEqual(body.fonts.smallFont, { family: 'Inter', weight: 400, size: 16 });
});

test('each feed returns its own sample file as the device text', async () => {
  const mine = await (await fetch(`${base}/api/feed?feed=my-prs&source=sample`)).json();
  assert.equal(mine.text, 'common|Approved|Sample PR');
  assert.equal(mine.error, null);
  const reviews = await (await fetch(`${base}/api/feed?feed=review-requests&source=sample`)).json();
  assert.equal(reviews.text, 'portal|alexdemo|Please review');
});

test('an unknown feed is a 400', async () => {
  assert.equal((await fetch(`${base}/api/feed?feed=nope&source=sample`)).status, 400);
});

test('a feed answering 503 gives the text the device would show', async () => {
  const body = await (await fetch(`${base}/api/feed?feed=my-prs&source=local`)).json();
  assert.equal(body.text, 'HTTP 503');
  assert.match(body.error, /503/);
});

test('an unreachable feed gives "Feed request failed" and the reason', async () => {
  const body = await (await fetch(`${base}/api/feed?feed=review-requests&source=spark`)).json();
  assert.equal(body.text, 'Feed request failed');
  assert.ok(body.error.length > 0);
});

test('an unknown feed source is a 400', async () => {
  assert.equal((await fetch(`${base}/api/feed?feed=my-prs&source=nope`)).status, 400);
});

test('paths outside public/ are not served', async () => {
  const res = await fetch(`${base}/..%2Fserver.js`);
  assert.equal(res.status, 404);
});

test('the page and its scripts are served', async () => {
  assert.equal((await fetch(`${base}/`)).status, 200);
  const js = await fetch(`${base}/translate.js`);
  assert.equal(js.status, 200);
  assert.match(js.headers.get('content-type'), /javascript/);
});

test('the bundled Inter font is served', async () => {
  const res = await fetch(`${base}/fonts/inter-latin-700-normal.woff2`);
  assert.equal(res.status, 200);
  await res.arrayBuffer();
});

test('the bundled icon font is served', async () => {
  const res = await fetch(`${base}/fonts/materialdesignicons-webfont.woff2`);
  assert.equal(res.status, 200);
  await res.arrayBuffer();
  assert.equal((await fetch(`${base}/fonts/nope.woff2`)).status, 404);
});

test('saving the YAML sends a change event', async () => {
  const controller = new AbortController();
  const res = await fetch(`${base}/api/events`, { signal: controller.signal });
  const reader = res.body.getReader();
  setTimeout(() => writeFileSync(join(dir, 'config', 'tycho-epaper.yaml'), YAML + '\n'), 150);
  let seen = '';
  while (!seen.includes('event: change')) {
    const { value, done } = await reader.read();
    if (done) break;
    seen += new TextDecoder().decode(value);
  }
  controller.abort();
  assert.match(seen, /event: change\ndata: {"file":"display"}/);
});

test('invalid YAML gives a 500 with the error message', async () => {
  writeFileSync(join(dir, 'config', 'tycho-epaper.yaml'), 'display:\n  - lambda: |-\n x\n   : [unclosed');
  const res = await fetch(`${base}/api/display`);
  assert.equal(res.status, 500);
  assert.match((await res.json()).error, /YAML/);
});

test('saving a sample feed sends a feed change event', async () => {
  const controller = new AbortController();
  const res = await fetch(`${base}/api/events`, { signal: controller.signal });
  const reader = res.body.getReader();
  setTimeout(() => writeFileSync(join(dir, 'review-requests.txt'), 'portal|alexdemo|Changed'), 150);
  let seen = '';
  while (!seen.includes('"file":"feed"')) {
    const { value, done } = await reader.read();
    if (done) break;
    seen += new TextDecoder().decode(value);
  }
  controller.abort();
  assert.match(seen, /event: change\ndata: {"file":"feed"}/);
});

test('feedSources takes the address of spark from the environment', () => {
  const feeds = feedSources({ SPARK_ADDRESS: 'spark.example' });
  assert.equal(feeds['my-prs'].spark, 'http://spark.example:3033/tycho/epaper/my-prs.txt');
  assert.equal(feeds['my-prs'].local, 'http://localhost:3033/tycho/epaper/my-prs.txt');
  assert.match(feeds['claude-usage'].sample, /samples.claude-usage\.txt$/);
});

test('feedSources can show another display, and find the dashboard from a container', () => {
  const feeds = feedSources({ SPARK_ADDRESS: 'spark.example', DISPLAY_NAME: 'maria', LOCAL_DASHBOARD: 'http://host.docker.internal:3033' });
  assert.equal(feeds['my-prs'].spark, 'http://spark.example:3033/maria/epaper/my-prs.txt');
  assert.equal(feeds['my-prs'].local, 'http://host.docker.internal:3033/maria/epaper/my-prs.txt');
});

test('without an address for spark the live source says what to fill in', async () => {
  const preview = createPreviewServer({ configDir: join(dir, 'config'), feeds: feedSources({}), pollMs: 50 });
  await new Promise((r) => preview.listen(0, '127.0.0.1', r));
  const res = await fetch(`http://127.0.0.1:${preview.address().port}/api/feed?feed=my-prs&source=spark`);
  const body = await res.json();
  await new Promise((r) => { preview.close(r); preview.closeAllConnections(); });
  assert.equal(res.status, 200);
  assert.equal(body.text, 'Feed request failed');
  assert.match(body.error, /SPARK_ADDRESS.*\.env/);
});
