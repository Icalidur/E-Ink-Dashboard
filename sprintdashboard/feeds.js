// What all displays share: serving a display's feeds, the at-desk check, and
// tables that say when their data is old.
//
// A display is { name, feeds }. Each feed is a function that gets what's
// listed in createFeeds() below and returns the text to send.
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { readSource, noUpdateSince } from './sources.js';

export function createFeeds({ name, feeds }, { dataRoot, now }) {
  if (Object.hasOwn(feeds, 'all')) throw new Error(`${name}: a feed can't be called "all"`);
  const dataDir = path.join(dataRoot, name);
  fs.mkdirSync(dataDir, { recursive: true });

  function readJson(file) {
    try {
      return JSON.parse(fs.readFileSync(path.join(dataDir, `${file}.json`), 'utf8'));
    } catch {
      return null;
    }
  }

  const tools = {
    // Is someone at the desk? presence.json is written by <name>-presence.sh
    // (cron on the spark host). A display without that check is never "away".
    atDesk: () => isAtDesk(readJson('presence'), now()),
    // Keys to leave out of the tables, from ignored.json: a list, edited by
    // hand on spark.
    hidden: () => {
      const keys = readJson('ignored');
      return new Set(Array.isArray(keys) ? keys : []);
    },
    // A data file: { state, data, fetchedAt }, see sources.js.
    read: (source, options) => readSource(dataDir, source, now(), options),
    // "No update since 14:05"
    noUpdateSince: (fetchedAt) => noUpdateSince(fetchedAt, now()),
    now,
  };

  const router = express.Router();
  for (const [feed, render] of Object.entries(feeds)) {
    // Always 200: a display prints a line without "|" across the table, but
    // shows only the number of any other status.
    router.get(`/${feed}.txt`, (_req, res) => {
      const text = render(tools);
      res.type('text/plain; charset=utf-8').send(text);
    });
  }
  // Everything in one answer, so a display needs only one call: each feed
  // under a line "== <feed>". The feeds on their own are for the preview and
  // for checking by hand.
  router.get('/all.txt', (_req, res) => {
    const parts = Object.entries(feeds).map(([feed, render]) => {
      let text;
      try {
        text = render(tools);
      } catch (err) {
        console.error(`${name}/${feed}: ${err.stack}`);
        text = 'HTTP 500'; // what the display shows for a failing feed
      }
      return `== ${feed}\n${text}`;
    });
    res.type('text/plain; charset=utf-8').send(parts.join('\n'));
  });
  return router;
}

// A feed for a table. toLines(data, hidden, now) gets the data of
// <source>.json, the hidden keys and the time. Away gives an empty table, old data says since when,
// and a missing file or data that toLines can't use gives "No data yet".
export function table(source, toLines) {
  return ({ atDesk, read, hidden, noUpdateSince: since, now }) => {
    if (!atDesk()) return '';
    const { state, data, fetchedAt } = read(source);
    if (state === 'missing') return NO_DATA;
    let lines;
    try {
      lines = toLines(data, hidden(), now());
    } catch (err) {
      console.error(`${source}.json can't be shown: ${err.message}`);
      return NO_DATA;
    }
    return state === 'old' ? since(fetchedAt) : lines;
  };
}
const NO_DATA = 'No data yet';

// Presence at the desk, from data/<name>/presence.json (written every 2
// minutes). A missing, broken or stale check (older than 10 minutes) counts
// as at the desk, so a failing check never hides the screen.
const PRESENCE_MAX_AGE_MS = 10 * 60 * 1000;

export function isAtDesk(presence, now = new Date()) {
  if (!presence || presence.atDesk !== false) return true;
  const checked = new Date(presence.checkedAt);
  if (Number.isNaN(checked.getTime())) return true;
  return now - checked > PRESENCE_MAX_AGE_MS;
}
