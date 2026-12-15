# Meetings on the office e-paper screen: design

Date: 2026-12-15. Status: approved by Tycho.

## Intent

See the next meeting without opening a calendar, and look up all meetings of
today and tomorrow with one button press. The tray app already pushes
`data/tycho/meetings.json` (`{ fetchedAt, data: { meetings: [{ start, end, name,
online, allDay }] } }`).

## Goals

- **Next meeting row** on the main screen, above the Claude usage: time,
  headset icon when online, name. Shown until 10 minutes after the start, then
  the next one, of today or tomorrow.
- **`+x`** at the right end of that row, above the fetch time: the other
  meetings still to come on the same day as the one shown. Nothing when there
  are none. Of two meetings with one start time, one is shown and one counted.
- A next meeting that is tomorrow has the short date after its time:
  `09:00 - 09:15 Wed 16 Dec`.
- All-day items are not in the row and not in `+x`.
- Nothing left today or tomorrow: `No upcoming meetings`.
- **Meetings screen**: `Today - Tue 15 Dec` and `Tomorrow - Wed 16 Dec`, one
  above the other. Per line the time, the icon when online, and the name.
  All-day items first. Finished meetings stay listed. A table that doesn't fit
  ends with `+N more`.
- Temperature, humidity, Claude usage and fetch time are on both screens.
- The previous and next buttons both switch to the other screen, without
  fetching. The choice stays until the next press; the main screen after a
  restart. The refresh button does what it did.
- Previous and next don't beep: the other screen is the feedback. The refresh
  button does, because a refresh may not change anything you can see.

## Non-goals

- Going back to the main screen by itself.
- Changing what the tray app pushes.

## Rules for missing data

- Away from the desk: no meetings (an empty row, `None` on the meetings screen).
- `fetchedAt` older than 10 minutes: `No update since 14:05`. No or a broken
  file: `No data yet`. In the row these start with `Meetings: `.

## Approaches

1. **Spark works it out, the display draws (picked).** Two text feeds. Later
   changes to the rules need no firmware update, and they can be tested here.
2. The display gets the raw list and works it out. It would switch at the exact
   minute, but every change needs a flash, and date logic in C++ can't run in
   the preview.

## Builder's calls

- The PR tables share 13 rows instead of 14, to make room for the row.
- The icon is a glyph from the Material Design Icons font, so drawing it is
  printing text.
- A meeting that runs past midnight shows `From 22:00` on its first day,
  `Until 01:00` on its last and `All day` in between.
- A meeting without a name shows `(no title)`.
- Buttons: previous GPIO5, next GPIO4 (Seeed's docs). Check on the device.
