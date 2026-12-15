// Reads the data files that the ClaudeUsageScreen app on someone's PC pushes
// into data/<name>/. One file per source, replaced as a whole on every push:
//
//   { "fetchedAt": "<ISO time>", "data": { ... } }
import fs from 'node:fs';
import path from 'node:path';

export const MAX_AGE_MS = 10 * 60 * 1000;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Returns { state, data, fetchedAt }. state is:
//   fresh    the data is at most 10 minutes old
//   old      the PC stopped pushing (off, asleep, no network, switched off)
//   missing  no file, or it can't be used; data and fetchedAt are null
// flat: for claude-usage.json, which has its fields next to fetchedAt instead
// of under "data".
export function readSource(dir, name, now = new Date(), { flat = false } = {}) {
  const missing = { state: 'missing', data: null, fetchedAt: null };
  let file;
  try {
    file = JSON.parse(fs.readFileSync(path.join(dir, `${name}.json`), 'utf8'));
  } catch {
    return missing;
  }
  if (!isObject(file) || typeof file.fetchedAt !== 'string') return missing;
  const fetchedAt = new Date(file.fetchedAt);
  const data = flat ? file : file.data;
  if (Number.isNaN(fetchedAt.getTime()) || !isObject(data)) return missing;
  return { state: now - fetchedAt > MAX_AGE_MS ? 'old' : 'fresh', data, fetchedAt };
}

// Office time; the container runs in UTC.
const OFFICE = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Amsterdam',
  day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', year: 'numeric', hourCycle: 'h23',
});
export function office(date) {
  const p = Object.fromEntries(OFFICE.formatToParts(date).map(({ type, value }) => [type, value]));
  return { day: `${p.day}-${p.month}`, date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

// "No update since 14:05", or "No update since 14-12 14:05" when that was
// another day.
export function noUpdateSince(fetchedAt, now = new Date()) {
  const then = office(fetchedAt);
  return `No update since ${then.date === office(now).date ? '' : `${then.day} `}${then.time}`;
}
