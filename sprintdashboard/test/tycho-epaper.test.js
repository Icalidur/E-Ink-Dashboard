import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  sortByCreated, formatMyPrs, formatReviewRequests, formatClaudeUsage, shortRepo, AWAY_TEXT, MAX_FEED_LINES, REPO_LABELS,
} from '../tycho-epaper.js';
import { isAtDesk } from '../feeds.js';

const pr = (over = {}) => ({
  repo: 'Example-Org/example-common',
  key: 'Example-Org/example-common#1',
  title: 'Title',
  author: 'alexdemo',
  approveStatus: 'APPROVED',
  createdAt: '2026-03-01T10:00:00Z',
  ...over,
});
const none = new Set();

test('sortByCreated puts the oldest PR first and leaves the input alone', () => {
  const input = [pr({ key: 'b', createdAt: '2026-03-01T00:00:00Z' }), pr({ key: 'a', createdAt: '2026-01-02T00:00:00Z' })];
  assert.deepEqual(sortByCreated(input).map((p) => p.key), ['a', 'b']);
  assert.deepEqual(input.map((p) => p.key), ['b', 'a']);
});

test('formatMyPrs writes repo|status|title with the short repo name', () => {
  assert.equal(formatMyPrs([pr()], none), 'common|Approved|Title');
});

test('formatMyPrs labels merged PRs', () => {
  assert.equal(formatMyPrs([pr({ approveStatus: 'MERGED' })], none), 'common|Merged|Title');
});

test('ignored PRs are left out of both feeds', () => {
  const ignored = new Set(['Example-Org/example-common#1']);
  assert.equal(formatMyPrs([pr()], ignored), '');
  assert.equal(formatReviewRequests([pr()], ignored), '');
});

test('an empty list gives an empty feed', () => {
  assert.equal(formatMyPrs([], none), '');
  assert.equal(formatReviewRequests([], none), '');
});

test('long titles are cut at 60 characters with an ellipsis', () => {
  const [, , title] = formatMyPrs([pr({ title: 'x'.repeat(70) })], none).split('|');
  assert.equal(title.length, 60);
  assert.ok(title.endsWith('…'));
});

test('a feed never has more than 100 lines', () => {
  const many = Array.from({ length: 150 }, (_, i) => pr({ key: `k${i}` }));
  assert.equal(MAX_FEED_LINES, 100);
  assert.equal(formatMyPrs(many, none).split('\n').length, 100);
  assert.equal(formatReviewRequests(many, none).split('\n').length, 100);
});

test('formatReviewRequests writes repo|author|title', () => {
  assert.equal(formatReviewRequests([pr({ repo: 'Example-Org/example-portal' })], none), 'portal|alexdemo|Title');
});

test('long author names are cut at 10 characters', () => {
  const [, author] = formatReviewRequests([pr({ author: 'averyveryverylongname' })], none).split('|');
  assert.equal(author.length, 10);
  assert.ok(author.endsWith('…'));
});

test('both feeds list the oldest PR first', () => {
  const prs = [pr({ key: 'n', title: 'new', createdAt: '2026-05-01T00:00:00Z' }), pr({ key: 'o', title: 'old', createdAt: '2025-12-01T00:00:00Z' })];
  assert.equal(formatMyPrs(prs, none).split('\n')[0], 'common|Approved|old');
  assert.equal(formatReviewRequests(prs, none).split('\n')[0], 'common|alexdemo|old');
});

const usage = (over = {}) => ({
  status: 'ok',
  sessionPct: 6,
  sessionResetsAt: '2026-12-14T18:29:59.956567+00:00',
  weeklyPct: 3,
  weeklyResetsAt: '2026-12-19T04:59:59.956587+00:00',
  ...over,
});

test('formatClaudeUsage writes the session, weekly and reset time in Amsterdam time', () => {
  assert.equal(formatClaudeUsage(usage()), 'Session: 6% - Weekly: 3% - Reset @ 19:29');
});

test('the reset time follows summer time', () => {
  assert.equal(formatClaudeUsage(usage({ sessionResetsAt: '2026-07-01T10:00:00Z' })), 'Session: 6% - Weekly: 3% - Reset @ 12:00');
});

test('percentages are rounded to whole numbers', () => {
  assert.equal(formatClaudeUsage(usage({ sessionPct: 6.6, weeklyPct: 3.2 })), 'Session: 7% - Weekly: 3% - Reset @ 19:29');
});

test('unusable usage data gives "Claude usage: unavailable"', () => {
  for (const bad of [null, usage({ status: 'error' }), usage({ sessionPct: undefined }), usage({ weeklyPct: null }), usage({ sessionResetsAt: 'not a date' })]) {
    assert.equal(formatClaudeUsage(bad), 'Claude usage: unavailable');
  }
});

test('a repo with its own label shows that label', () => {
  for (const [repo, label] of Object.entries(REPO_LABELS)) {
    assert.equal(shortRepo(`Example-Org/${repo}`), label);
    assert.equal(formatReviewRequests([pr({ repo: `Example-Org/${repo}` })], none), `${label}|alexdemo|Title`);
  }
});

test('other repos still show the text after the last "-"', () => {
  assert.equal(shortRepo('Example-Org/example-services-search'), 'search');
  assert.equal(shortRepo('Example-Org/example-combined-workspace'), 'workspace');
});

test('the author column shows the first name from the GitHub profile', () => {
  const line = formatReviewRequests([pr({ author: 'maria-example-dev', authorName: 'Maria Example' })], none);
  assert.equal(line, 'common|Maria|Title');
});

test('without a profile name the author column falls back to the login', () => {
  assert.equal(formatReviewRequests([pr({ author: 'maria-example-dev', authorName: '' })], none), 'common|maria-exa…|Title');
  assert.equal(formatReviewRequests([pr({ author: 'octocat', authorName: null })], none), 'common|octocat|Title');
  assert.equal(formatReviewRequests([pr({ author: 'alexdemo' })], none), 'common|alexdemo|Title');
});

test('a first name of 10 characters is shown whole', () => {
  assert.equal(formatReviewRequests([pr({ authorName: 'Christiaan Example' })], none), 'common|Christiaan|Title');
});

test('extra spaces in the profile name are ignored and long first names are cut', () => {
  assert.equal(formatReviewRequests([pr({ authorName: '  Maria   Example ' })], none), 'common|Maria|Title');
  const [, author] = formatReviewRequests([pr({ authorName: 'Maximiliaanjohannes Example' })], none).split('|');
  assert.equal(author.length, 10);
  assert.ok(author.endsWith('…'));
});

const NOW = new Date('2026-12-14T15:00:00Z');
const presence = (atDesk, minutesAgo) => ({ atDesk, checkedAt: new Date(NOW - minutesAgo * 60000).toISOString() });

test('isAtDesk follows a fresh presence check', () => {
  assert.equal(isAtDesk(presence(true, 1), NOW), true);
  assert.equal(isAtDesk(presence(false, 1), NOW), false);
  assert.equal(isAtDesk(presence(false, 9), NOW), false);
});

test('a stale, missing or broken presence check counts as at the desk', () => {
  assert.equal(isAtDesk(presence(false, 11), NOW), true);
  assert.equal(isAtDesk(null, NOW), true);
  assert.equal(isAtDesk({ atDesk: false }, NOW), true);
  assert.equal(isAtDesk({ atDesk: false, checkedAt: 'not a date' }, NOW), true);
});

test('the away text replaces the Claude usage line', () => {
  assert.equal(AWAY_TEXT, '404 - Tycho not found');
});
