// Local preview server for the office e-paper screen.
// Serves the page, the display lambda from the ESPHome YAML, the PR feeds
// (as the device would see them) and change events when files are saved.
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { existsSync, watchFile, unwatchFile } from 'node:fs';
import { join, resolve, sep, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadDisplayConfig } from './lib/config.js';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const DEVICE_BUFFER_BYTES = 16384; // max_response_buffer_size in the firmware
const FEED_TIMEOUT_MS = 5000;
const FEED_FAILED = 'Feed request failed'; // what the firmware shows when a fetch fails
export const FEED_NAMES = ['my-prs', 'review-requests', 'claude-usage', 'next-meeting', 'meetings'];

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};

export function createPreviewServer({
  configDir,
  configFile = 'tycho-epaper.yaml',
  feeds, // { 'my-prs': { sample, local, spark }, 'review-requests': {...} }
  publicDir = join(HERE, 'public'),
  fontsDirs = [
    join(HERE, 'node_modules', '@fontsource', 'inter', 'files'),
    join(HERE, 'node_modules', '@mdi', 'font', 'fonts'),
  ],
  pollMs = 500,
}) {
  const yamlPath = join(configDir, configFile);
  const clients = new Set();

  const broadcast = (file) => {
    for (const res of clients) res.write(`event: change\ndata: ${JSON.stringify({ file })}\n\n`);
  };
  // Polling, not fs events: those don't cross Docker Desktop bind mounts.
  const watched = [[yamlPath, 'display'], ...Object.values(feeds).map((f) => [f.sample, 'feed'])];
  for (const [path, file] of watched) {
    watchFile(path, { interval: pollMs }, (curr, prev) => {
      if (curr.mtimeMs !== prev.mtimeMs || curr.size !== prev.size) broadcast(file);
    });
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname === '/api/display') return await sendDisplay(res, yamlPath);
      if (url.pathname === '/api/feed') {
        const feed = feeds[url.searchParams.get('feed')];
        if (!feed || !Object.hasOwn(feeds, url.searchParams.get('feed'))) {
          return sendJson(res, 400, { error: `Unknown feed: ${url.searchParams.get('feed')}` });
        }
        return await sendFeed(res, url.searchParams.get('source'), feed);
      }
      if (url.pathname === '/api/events') return openEvents(req, res, clients);
      if (url.pathname.startsWith('/fonts/')) return await sendFont(res, fontsDirs, url.pathname.slice('/fonts/'.length));
      return await sendStatic(res, publicDir, url.pathname);
    } catch (err) {
      sendJson(res, 500, { error: err.message });
    }
  });

  const close = server.close.bind(server);
  server.close = (cb) => {
    for (const [path] of watched) unwatchFile(path);
    for (const res of clients) res.end();
    clients.clear();
    return close(cb);
  };
  return server;
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function sendDisplay(res, yamlPath) {
  let text;
  let mtime;
  try {
    [text, { mtimeMs: mtime }] = await Promise.all([readFile(yamlPath, 'utf8'), stat(yamlPath)]);
  } catch (err) {
    return sendJson(res, 500, { error: `Cannot read ${yamlPath}: ${err.message}` });
  }
  try {
    sendJson(res, 200, { ...loadDisplayConfig(text), mtime });
  } catch (err) {
    sendJson(res, 500, { error: err.message });
  }
}

// Returns { text, error }: text is exactly what the firmware would put in
// my_prs_text, meetings_text and so on for this response, so the preview shows
// what the panel shows.
async function sendFeed(res, source, feed) {
  if (source === 'sample') {
    try {
      return sendJson(res, 200, { text: truncate(await readFile(feed.sample)), error: null, source });
    } catch (err) {
      return sendJson(res, 200, { text: FEED_FAILED, error: `Cannot read sample feed: ${err.message}`, source });
    }
  }
  const url = source === 'local' || source === 'spark' ? feed[source] : undefined;
  if (url === null) {
    const error = 'SPARK_ADDRESS is not set. Copy .env.example to .env in the root of the repo and fill it in.';
    return sendJson(res, 200, { text: FEED_FAILED, error, source });
  }
  if (!url) return sendJson(res, 400, { error: `Unknown feed source: ${source}` });
  try {
    const upstream = await fetch(url, { signal: AbortSignal.timeout(FEED_TIMEOUT_MS) });
    const body = Buffer.from(await upstream.arrayBuffer());
    if (upstream.status !== 200) {
      return sendJson(res, 200, { text: `HTTP ${upstream.status}`, error: `${url} answered HTTP ${upstream.status}`, source, url });
    }
    sendJson(res, 200, { text: truncate(body), error: null, source, url });
  } catch (err) {
    const reason = err.cause?.message ?? err.message;
    sendJson(res, 200, { text: FEED_FAILED, error: `${url}: ${reason}`, source, url });
  }
}

function truncate(buf) {
  return buf.subarray(0, DEVICE_BUFFER_BYTES).toString('utf8');
}

function openEvents(req, res, clients) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
  res.write(': connected\n\n');
  clients.add(res);
  const keepAlive = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => {
    clearInterval(keepAlive);
    clients.delete(res);
  });
}

async function sendFont(res, fontsDirs, name) {
  if (!/^[\w.-]+\.woff2?$/.test(name)) return notFound(res);
  const dir = fontsDirs.find((d) => existsSync(join(d, name)));
  return dir ? sendFile(res, join(dir, name)) : notFound(res);
}

async function sendStatic(res, publicDir, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return notFound(res);
  }
  const root = resolve(publicDir);
  const file = resolve(root, '.' + (decoded === '/' ? '/index.html' : decoded));
  if (!file.startsWith(root + sep)) return notFound(res);
  return sendFile(res, file);
}

async function sendFile(res, file) {
  const type = TYPES[extname(file)];
  if (!type) return notFound(res);
  let body;
  try {
    body = await readFile(file);
  } catch {
    return notFound(res);
  }
  res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(body);
}

function notFound(res) {
  res.writeHead(404, { 'content-type': 'text/plain' });
  res.end('Not found');
}

// Where the feeds of one display come from. env: SPARK_ADDRESS (from .env in
// the root of the repo), DISPLAY_NAME, LOCAL_DASHBOARD and SAMPLES_DIR.
export function feedSources(env) {
  const display = env.DISPLAY_NAME || 'tycho';
  const local = env.LOCAL_DASHBOARD || 'http://localhost:3033';
  return Object.fromEntries(FEED_NAMES.map((name) => [name, {
    sample: join(env.SAMPLES_DIR || join(HERE, 'samples'), `${name}.txt`),
    local: `${local}/${display}/epaper/${name}.txt`,
    spark: env.SPARK_ADDRESS ? `http://${env.SPARK_ADDRESS}:3033/${display}/epaper/${name}.txt` : null,
  }]));
}

// Started directly (node server.js / Docker): read settings from the
// environment. Docker Compose passes .env itself.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.loadEnvFile(join(HERE, '..', '.env'));
  } catch {
    // no .env: only the live source doesn't work
  }
  const port = Number(process.env.PORT ?? 8080);
  const server = createPreviewServer({
    configDir: process.env.CONFIG_DIR ?? join(HERE, '..', 'esphome'),
    configFile: process.env.CONFIG_FILE || 'tycho-epaper.yaml',
    feeds: feedSources(process.env),
  });
  server.listen(port, () => console.log(`E-paper preview running at http://localhost:${port}`));
  const stop = () => server.close(() => process.exit(0));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
