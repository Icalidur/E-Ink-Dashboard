import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readSource, noUpdateSince } from '../sources.js';

const NOW = new Date('2026-12-15T13:05:00Z'); // 14:05 in Amsterdam
let dir;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sources-')); });
afterEach(() => fs.rmSync(dir, { recursive: true }));
const write = (text) => fs.writeFileSync(path.join(dir, 'x.json'), text);
const envelope = (fetchedAt) => JSON.stringify({ fetchedAt, data: { a: 1 } });

test('data up to 10 minutes old is fresh', () => {
  write(envelope('2026-12-15T13:55:00+01:00'));
  const s = readSource(dir, 'x', NOW);
  assert.equal(s.state, 'fresh');
  assert.deepEqual(s.data, { a: 1 });
  assert.equal(s.fetchedAt.toISOString(), '2026-12-15T12:55:00.000Z');
});

test('data older than 10 minutes is old, and still there', () => {
  write(envelope('2026-12-15T12:54:59Z'));
  const s = readSource(dir, 'x', NOW);
  assert.equal(s.state, 'old');
  assert.deepEqual(s.data, { a: 1 });
});

test('a PC clock that runs ahead gives fresh data', () => {
  write(envelope('2026-12-15T15:00:00Z'));
  assert.equal(readSource(dir, 'x', NOW).state, 'fresh');
});

test('a missing, empty or broken file is missing', () => {
  assert.deepEqual(readSource(dir, 'x', NOW), { state: 'missing', data: null, fetchedAt: null });
  for (const text of ['', '{"fetch', 'null', '[]', '{}', envelope(null), envelope('soon'),
    JSON.stringify({ fetchedAt: NOW.toISOString() })]) {
    write(text);
    assert.equal(readSource(dir, 'x', NOW).state, 'missing', text);
  }
});

test('noUpdateSince shows Amsterdam time, with the date when it was another day', () => {
  assert.equal(noUpdateSince(new Date('2026-12-15T12:00:00Z'), NOW), 'No update since 13:00');
  assert.equal(noUpdateSince(new Date('2026-12-14T12:00:00Z'), NOW), 'No update since 14-12 13:00');
  // 23:30 UTC is already the next day in Amsterdam
  assert.equal(noUpdateSince(new Date('2026-12-14T23:30:00Z'), NOW), 'No update since 00:30');
});
