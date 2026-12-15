// The meeting feeds, from meetings.json:
//   { meetings: [{ start, end, name, online, allDay }] }
// All days and times are office time.
//
// A meeting is one line, time|online|name, where online is "online" or empty.
// The name comes last, because it may have a "|" in it.
import { table } from './feeds.js';
import { office } from './sources.js';

const SHOWN_AFTER_START_MS = 10 * 60 * 1000;
const MAX_NAME = 60;
const MAX_NAME_WITH_DATE = 48; // in the row, when the time has a date after it
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// The meetings screen: "# Today - Tue 15 Dec", its meetings, and the same for
// tomorrow. All-day items come first.
export function formatMeetings(meetings, now) {
  const all = parse(meetings);
  const today = office(now).date;
  return [['Today', today], ['Tomorrow', nextDay(today)]].flatMap(([label, day]) => [
    `# ${label} - ${dayTitle(day)}`,
    ...all
      .filter((m) => m.firstDay <= day && m.lastDay >= day)
      .map((m) => ({ ...m, time: timeOn(m, day) }))
      .sort((a, b) => (b.time === ALL_DAY) - (a.time === ALL_DAY))
      .map(line),
  ]).join('\n');
}

export const NO_UPCOMING = 'No upcoming meetings';

// The next meeting of today or tomorrow, until 10 minutes after its start:
//   +x|time|online|name
// x is how many other meetings still come that day; without any, it's empty.
// A meeting of tomorrow has its date after the time. All-day items don't count.
export function formatNextMeeting(meetings, now) {
  const tomorrow = nextDay(office(now).date);
  const coming = parse(meetings).filter(
    (m) => !m.allDay && m.firstDay <= tomorrow && now - m.start < SHOWN_AFTER_START_MS);
  if (coming.length === 0) return NO_UPCOMING;
  const [next, ...others] = coming;
  const more = others.filter((m) => m.firstDay === next.firstDay).length;
  let time = timeOn(next, next.firstDay);
  let { name } = next;
  if (next.firstDay === tomorrow) {
    time += ` ${dayTitle(tomorrow)}`;
    name = cut(name, MAX_NAME_WITH_DATE);
  }
  return `${more ? `+${more}` : ''}|${line({ ...next, time, name })}`;
}

// The feeds. In the row on the main screen, a message has to say what it's about.
export const meetingsFeed = table('meetings', ({ meetings }, _hidden, now) => formatMeetings(meetings, now));
const nextMeeting = table('meetings', ({ meetings }, _hidden, now) => formatNextMeeting(meetings, now));
export const nextMeetingFeed = (tools) => nextMeeting(tools).replace(/^No (?=update|data)/, 'Meetings: no ');

// Sorted by start. An unusable date throws, which gives "No data yet".
function parse(meetings) {
  return meetings.map(({ start, end, name, online, allDay }) => {
    const from = new Date(start);
    const to = new Date(end);
    return {
      start: from,
      allDay: allDay === true,
      online: online === true,
      name: cleanName(name),
      firstDay: office(from).date,
      // An end at 00:00 belongs to the day before.
      lastDay: office(new Date(Math.max(from.getTime(), to.getTime() - 1))).date,
      from: office(from).time,
      to: office(to).time,
    };
  }).sort((a, b) => a.start - b.start);
}

const ALL_DAY = 'All day';

function timeOn(m, day) {
  const startsToday = m.firstDay === day;
  const endsToday = m.lastDay === day;
  if (m.allDay || (!startsToday && !endsToday)) return ALL_DAY;
  if (!endsToday) return `From ${m.from}`;
  return startsToday ? `${m.from} - ${m.to}` : `Until ${m.to}`;
}

const line = (m) => `${m.time}|${m.online ? 'online' : ''}|${m.name}`;

function cleanName(name) {
  const text = String(name ?? '').replace(/\s+/g, ' ').trim();
  return cut(text || '(no title)', MAX_NAME);
}

const cut = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

// Days are "2026-12-15". As UTC dates they have no clock changes.
function nextDay(day) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

function dayTitle(day) {
  const d = new Date(`${day}T00:00:00Z`);
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}
