# E-paper screen preview: design

Date: 2026-12-14. Status: approved (option 1).

## Intent

Try changes to the office e-paper screen and see how it looks within a second,
on this PC, without flashing the device. The real test stays the panel after an
OTA flash; the preview is for fast iteration before that.

## Goals

- Show the screen as `esphome/epaperoffice.yaml` would draw it, in a web page
  at `http://localhost:8080`, started with one `docker compose up`.
- Read the drawing code straight from the YAML (the `display:` lambda), so the
  preview can't drift from the firmware.
- Redraw automatically when the YAML or the sample feed is saved.
- Let the user pick the feed (sample file, local sprintdashboard, live spark)
  and set the device values (temperature, humidity, Wi-Fi, last-updated time).

## Non-goals

- Pixel-exact output. A glyph may land a pixel off compared with the panel.
- Deploying to spark or flashing the device.
- Running anything else in the YAML (scripts, sensors, schedule).

## Anti-goals

- A wrong picture without a warning. C++ the interpreter doesn't understand
  must show a clear error, never a silently different screen.
- Touching spark or the device.

## Approaches

1. **Interpreter (picked).** Translate the small C++ subset in the lambda to
   JavaScript and draw on an 800x480 canvas with the same Inter fonts, then
   threshold to black and white. Instant feedback; close but not pixel-exact.
2. Real ESPHome compiled for the host with an SDL display, streamed to a page.
   Exact, but minutes per change and a separate stubbed YAML to keep in sync.
3. Hand-copied layout. Rejected: drifts from the firmware unnoticed.

Picked 1 because fast iteration is the point and a pixel of difference doesn't
change any decision made before flashing.

## Design

- `preview/` folder: a small Node app in Docker (`node:20-bookworm-slim`),
  `docker compose up` from `preview/`, port 8080.
- The `esphome/` folder is mounted read-only. The server polls the YAML and
  `sample-feed.txt` (polling, because file-change events don't cross Docker
  Desktop bind mounts on Windows) and tells the page to redraw.
- Server endpoints: the page, the extracted lambda + font definitions, the
  feed (fetched server-side for local/spark sources), and a change stream.
- Translator (browser ES module, unit-tested in Node): string-literal-aware
  rewrites of the C++ subset used (types, `std::string` methods, `id()`,
  `snprintf`, `TextAlign::`, `->`, `::`), then `new Function`. Unknown
  constructs or ids raise an error shown on the page.
- Drawing engine: implements `it.fill`, `it.print` (with alignment),
  `it.printf`, `it.line`, `it.rectangle`, `it.filled_rectangle`,
  `it.circle`, `it.filled_circle`, `COLOR_ON` (black) / `COLOR_OFF` (white).
  Fonts are Inter 400/700 bundled from `@fontsource/inter`, sized in pixels
  like ESPHome, `y` is the top of the text (baseline = y + font ascent).
- Page: the screen at 1x or 2x (pixelated), feed source selector, inputs for
  temperature, humidity, Wi-Fi and last-updated text, the raw feed, and an
  error panel.

## Left to the builder

Exact translation rules beyond what this lambda needs, page styling, test
layout.
