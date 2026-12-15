// Tycho's e-paper display: which feeds it has, and what they look like. One PR
// per line, fields split by '|'. The device draws its own titles and column
// headers.
import { table } from './feeds.js';
import { meetingsFeed, nextMeetingFeed } from './meetings.js';

export default {
  name: 'tycho',
  feeds: {
    // The long lists last: if all.txt ever gets too long for the device, only
    // the end of a table is lost.
    'claude-usage': usageLine, // one line for the footer
    'next-meeting': nextMeetingFeed, // one line above the footer: +x|time|online|name
    meetings: meetingsFeed, // the second screen: "# Today - …", then time|online|name
    'my-prs': table('my-prs', ({ prs }, hidden) => formatMyPrs(prs, hidden)), // repo|status|title
    'review-requests': table('review-requests', ({ prs }, hidden) => formatReviewRequests(prs, hidden)), // repo|author|title
  },
};

// Shown in the footer when nobody is at the desk.
export const AWAY_TEXT = '404 - Tycho not found';

// Not "ok" → "unavailable"; ok but old → since when.
function usageLine({ atDesk, read, noUpdateSince }) {
  if (!atDesk()) return AWAY_TEXT;
  const { state, data, fetchedAt } = read('claude-usage', { flat: true });
  const line = formatClaudeUsage(data);
  if (state !== 'old' || line === USAGE_UNAVAILABLE) return line;
  return `Claude usage: ${noUpdateSince(fetchedAt).replace('No', 'no')}`;
}

export const MAX_FEED_LINES = 100; // stays under the device's 32 KB buffer for all.txt

// Short, fixed-width-ish status labels that fit the e-paper column.
export const EPAPER_STATUS = {
  APPROVED: 'Approved',
  CHANGES_REQUESTED: 'Changes req.',
  REVIEW_REQUIRED: 'Review req.',
  NO_REVIEW: 'No review',
  MERGED: 'Merged',
};

// Repos whose label isn't the text after the last "-". Keyed by repo name
// (without the owner).
export const REPO_LABELS = {
  'migration-docstream-prostream': 'migration',
};

// Repo column shows only the text after the last "-" character, unless the
// repo has its own label above.
export function shortRepo(nameWithOwner) {
  const name = nameWithOwner.slice(nameWithOwner.lastIndexOf('/') + 1);
  if (Object.hasOwn(REPO_LABELS, name)) return REPO_LABELS[name];
  const idx = nameWithOwner.lastIndexOf('-');
  return idx === -1 ? nameWithOwner : nameWithOwner.slice(idx + 1);
}

export function truncate(str, max) {
  return str.length > max ? str.slice(0, max - 1) + '…' : str;
}

export function sortByCreated(prs) {
  return [...prs].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
}

function feed(prs, ignoredKeys, middle) {
  return sortByCreated(prs)
    .filter((pr) => !ignoredKeys.has(pr.key))
    .slice(0, MAX_FEED_LINES)
    .map((pr) => `${truncate(shortRepo(pr.repo), 20)}|${middle(pr)}|${truncate(pr.title, 60)}`)
    .join('\n');
}

// My PRs: repo|status|title
export function formatMyPrs(prs, ignoredKeys) {
  return feed(prs, ignoredKeys, (pr) => EPAPER_STATUS[pr.approveStatus] || pr.approveStatus);
}

// First word of a GitHub profile name ("Alex Demo" -> "Alex"), or '' when
// the profile has no name.
function firstName(name) {
  return String(name ?? '').trim().split(/\s+/)[0];
}

// The author column is 120 px wide. 10 characters fit with a gap before the
// title, also with wide letters: "mohammed-…" is 110 px, and with 13 it was 147.
const MAX_AUTHOR = 10;

// Review requests: repo|author|title. The author is the first name from the
// GitHub profile, or the login when the profile has no name (and for apps).
export function formatReviewRequests(prs, ignoredKeys) {
  return feed(prs, ignoredKeys, (pr) => truncate(firstName(pr.authorName) || pr.author, MAX_AUTHOR));
}

// Claude usage line for the footer, from claude-usage.json:
//   Session: 6% - Weekly: 3% - Reset @ 19:29
// The reset time is shown in office time; the container runs in UTC.
export const USAGE_UNAVAILABLE = 'Claude usage: unavailable';
const OFFICE_TIME = new Intl.DateTimeFormat('nl-NL', {
  timeZone: 'Europe/Amsterdam',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export function formatClaudeUsage(usage) {
  if (!usage || usage.status !== 'ok') return USAGE_UNAVAILABLE;
  const { sessionPct, weeklyPct, sessionResetsAt } = usage;
  if (typeof sessionPct !== 'number' || typeof weeklyPct !== 'number') return USAGE_UNAVAILABLE;
  const reset = new Date(sessionResetsAt);
  if (!sessionResetsAt || Number.isNaN(reset.getTime())) return USAGE_UNAVAILABLE;
  return `Session: ${Math.round(sessionPct)}% - Weekly: ${Math.round(weeklyPct)}% - Reset @ ${OFFICE_TIME.format(reset)}`;
}
