import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatMeetings, formatNextMeeting } from '../meetings.js';

// 15 December 2026 is a Tuesday; the office is at +01:00 in winter.
const at = (time, day = 15) => new Date(`2026-12-${day}T${time}:00+01:00`);
const m = (day, from, to, name, over = {}) => ({
  start: `2026-12-${day}T${from}:00+01:00`, end: `2026-12-${day}T${to}:00+01:00`, name, online: false, allDay: false, ...over,
});
const allDay = (from, to, name) => ({
  start: `2026-12-${from}T00:00:00+01:00`, end: `2026-12-${to}T00:00:00+01:00`, name, online: false, allDay: true,
});
const online = { online: true };
const WEEK = [
  allDay(15, 16, 'Release day'),
  m(15, '09:00', '09:15', 'Daily standup', online),
  m(15, '13:00', '14:00', 'Private'),
  m(16, '09:00', '09:15', 'Daily standup', online),
  m(16, '13:00', '15:00', 'Sprint review', online),
];

test('the next meeting, with how many come after it that day', () => {
  assert.equal(formatNextMeeting(WEEK, at('08:00')), '+1|09:00 - 09:15|online|Daily standup');
});

test('a meeting stays until 10 minutes after its start', () => {
  assert.equal(formatNextMeeting(WEEK, at('09:09')), '+1|09:00 - 09:15|online|Daily standup');
  assert.equal(formatNextMeeting(WEEK, at('09:10')), '|13:00 - 14:00||Private');
});

test('after the last meeting of today it is the first of tomorrow, with its date and the number of tomorrow', () => {
  assert.equal(formatNextMeeting(WEEK, at('13:10')), '+1|09:00 - 09:15 Wed 16 Dec|online|Daily standup');
});

test('next to a date, a long name is cut shorter', () => {
  const long = [m(16, '09:00', '10:00', 'x'.repeat(80))];
  assert.equal(formatNextMeeting(long, at('08:00')), `|09:00 - 10:00 Wed 16 Dec||${'x'.repeat(47)}…`);
  assert.match(formatMeetings(long, at('08:00')), /\|x{59}…$/);
});

test('nothing left, or only all-day items: no upcoming meetings', () => {
  assert.equal(formatNextMeeting([], at('08:00')), 'No upcoming meetings');
  assert.equal(formatNextMeeting(WEEK, at('13:10', 16)), 'No upcoming meetings');
  assert.equal(formatNextMeeting([allDay(16, 17, 'Release day')], at('08:00')), 'No upcoming meetings');
});

test('of two meetings with one start time, one is shown and one counted', () => {
  const both = [m(15, '11:00', '11:30', 'Team lunch talk', online), m(15, '11:00', '13:00', 'Workshop')];
  assert.equal(formatNextMeeting(both, at('11:05')), '+1|11:00 - 11:30|online|Team lunch talk');
});

test('the order in the file does not matter', () => {
  assert.equal(formatNextMeeting([...WEEK].reverse(), at('08:00')), '+1|09:00 - 09:15|online|Daily standup');
});

test('meetings after tomorrow are not shown or counted', () => {
  const later = [m(17, '09:00', '10:00', 'Later')];
  assert.equal(formatNextMeeting(later, at('08:00')), 'No upcoming meetings');
  assert.doesNotMatch(formatMeetings(later, at('08:00')), /Later/);
});

test('a meeting just before midnight stays in the row after midnight', () => {
  const late = [{ ...m(15, '23:55', '23:59', 'Release'), end: '2026-12-16T00:30:00+01:00' }];
  assert.equal(formatNextMeeting(late, at('00:02', 16)), '|From 23:55||Release');
});

test('both days, all-day items first, finished meetings included', () => {
  assert.equal(formatMeetings(WEEK, at('18:00')), [
    '# Today - Tue 15 Dec',
    'All day||Release day',
    '09:00 - 09:15|online|Daily standup',
    '13:00 - 14:00||Private',
    '# Tomorrow - Wed 16 Dec',
    '09:00 - 09:15|online|Daily standup',
    '13:00 - 15:00|online|Sprint review',
  ].join('\n'));
});

test('days without meetings have only their title', () => {
  assert.equal(formatMeetings([], at('08:00')), '# Today - Tue 15 Dec\n# Tomorrow - Wed 16 Dec');
});

test('today is the day in the office, not in UTC', () => {
  assert.match(formatMeetings([], at('00:30')), /^# Today - Tue 15 Dec\n/);
});

test('tomorrow is the next calendar day, also when the clock changes', () => {
  assert.equal(formatMeetings([], new Date('2026-10-24T23:30:00+02:00')), '# Today - Sat 24 Oct\n# Tomorrow - Sun 25 Oct');
  assert.equal(formatMeetings([], new Date('2026-10-25T00:30:00+02:00')), '# Today - Sun 25 Oct\n# Tomorrow - Mon 26 Oct');
  assert.equal(formatMeetings([], new Date('2026-12-31T12:00:00+01:00')), '# Today - Thu 31 Dec\n# Tomorrow - Fri 1 Jan');
});

test('an all-day item of several days is listed on each of its days', () => {
  assert.equal(formatMeetings([allDay(10, 16, 'Conference')], at('08:00')),
    '# Today - Tue 15 Dec\nAll day||Conference\n# Tomorrow - Wed 16 Dec');
});

test('a meeting past midnight says from and until', () => {
  const night = [{ ...m(15, '22:00', '23:00', 'Migration'), end: '2026-12-16T01:00:00+01:00' }];
  assert.equal(formatMeetings(night, at('08:00')),
    '# Today - Tue 15 Dec\nFrom 22:00||Migration\n# Tomorrow - Wed 16 Dec\nUntil 01:00||Migration');
  const toMidnight = [{ ...m(15, '22:00', '23:00', 'Migration'), end: '2026-12-16T00:00:00+01:00' }];
  assert.equal(formatMeetings(toMidnight, at('08:00')),
    '# Today - Tue 15 Dec\n22:00 - 00:00||Migration\n# Tomorrow - Wed 16 Dec');
});

test('names: one line, a "|" stays, long ones are cut, empty ones say so', () => {
  const name = (n) => formatNextMeeting([m(15, '09:00', '10:00', n)], at('08:00')).split('|').slice(3).join('|');
  assert.equal(name(' Plan\r\nA  | B '), 'Plan A | B');
  assert.equal(name('x'.repeat(80)).length, 60);
  assert.equal(name(''), '(no title)');
  assert.equal(name(null), '(no title)');
});
