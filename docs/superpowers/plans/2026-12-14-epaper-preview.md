# E-paper Screen Preview Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A local web page (Docker, port 8080) that draws the e-paper screen from the `display:` lambda in `esphome/epaperoffice.yaml`, and redraws when that file is saved.

**Architecture:** A dependency-light Node server reads the YAML from a read-only mount, extracts the lambda and font definitions, proxies the feed, and pushes change events over SSE. The browser translates the C++ subset to JavaScript and runs it against a canvas-backed `it` object, then thresholds to black and white.

**Tech Stack:** Node 20 (ESM, `node:http`, `node:test`), `yaml` 2.x, `@fontsource/inter`, plain HTML/JS/canvas, Docker Compose.

**Spec:** `docs/superpowers/specs/2026-12-14-epaper-preview-design.md`

## Global Constraints

- Screen 800x480, black and white only. `COLOR_ON` = black, `COLOR_OFF` = white.
- Fonts: `gfonts://Inter@<weight>` at `size:` pixels; text `y` is the top, baseline = y + font ascent.
- Page at `http://localhost:8080`; started with `docker compose up --build` from `preview/`.
- `esphome/` mounted read-only at `/config`; never write to it, never contact the device.
- File changes detected by polling (500 ms), not fs events.
- Unknown C++ constructs or unknown `id()` names must raise an error shown on the page.
- Feed sources: `sample` (`preview/sample-feed.txt`), `local` (`http://host.docker.internal:3033/epaper.txt`), `spark` (`http://spark.example:3033/epaper.txt`); URLs overridable by env `FEED_LOCAL_URL`, `FEED_SPARK_URL`.

## Review Focus

- Lambda uses C++ the translator doesn't handle (e.g. `std::vector`) → clear error naming the line, no picture.
- YAML with `!secret`, `!lambda`, `${substitution}` → still parses.
- Feed source unreachable (no VPN, local server off) → page shows the error, keeps drawing with the error text as feed.
- Code-like text inside string literals (`".size()"`, `"a // b"`, `"%%"`) is not rewritten.
- YAML saved half-edited (invalid) → readable parse error on the page, last good picture stays.

---

### Task 1: Config extraction and printf

**Files:**
- Create: `preview/package.json`, `preview/lib/config.js`, `preview/public/printf.js`
- Test: `preview/test/config.test.js`, `preview/test/printf.test.js`

**Interfaces:**
- Produces: `loadDisplayConfig(yamlText: string) -> { lambda: string, fonts: Record<id, {family: string, weight: number, size: number}>, model: string }`; throws `Error` with the YAML error message on invalid YAML or when no display lambda exists.
- Produces: `formatPrintf(fmt: string, args: any[]) -> string` supporting `%d %i %u %f %.Nf %s %c %x %%` with width and `0` padding.

- [ ] Step 1: tests: `loadDisplayConfig` on the real `esphome/epaperoffice.yaml` returns a lambda containing `it.fill(COLOR_OFF)` and fonts `myFont {Inter,700,22}`, `smallFont {Inter,400,16}`; a YAML with `!secret x` and `!lambda` parses; invalid YAML throws. `formatPrintf("%.1f°C",[21.04])==="21.0°C"`, `formatPrintf("   %.0f%%",[45.6])==="   46%"`, `formatPrintf("%03d|%s",[7,"a"])==="007|a"`.
- [ ] Step 2: run `node --test` → fail.
- [ ] Step 3: implement with `yaml`'s `parse(text, { customTags })` mapping any `!tag` scalar to its string.
- [ ] Step 4: run `node --test` → pass. Commit.

### Task 2: C++ subset translator

**Files:**
- Create: `preview/public/translate.js`
- Test: `preview/test/translate.test.js`

**Interfaces:**
- Produces: `translateLambda(cpp: string) -> string` (JS function body); `compileLambda(cpp: string) -> (env: {it, id, wifi, COLOR_ON, COLOR_OFF, TextAlign, fmt}) => void`. Throws `TranslateError` with `.line` for unsupported constructs.

- [ ] Step 1: tests: running the compiled real lambda against a recording fake `it` with feed `"common|Approved|Title"` records a `print` at (12,74) with `"common"`, (132,74) `"Approved"`, (240,74) `"Title"`; a message line without `|` prints at x=12; `line.pop_back()` strips `\r`; string literals with `.size()`/`//`/`%%` are untouched; `std::vector<int> v;` throws `TranslateError` naming line 1; unknown `id(foo)` throws at run time with `foo` in the message.
- [ ] Step 2: run → fail.
- [ ] Step 3: implement: tokenise into string/char literals and code; rewrite code only (declarations with C types → `let`/`const`, `T name[N];` → array, `char buf[N]` → `""`, `snprintf(b, sizeof(b), ...)` → `b = fmt(...)`, `.c_str()` removed, `.size()`/`.length()` → `.length`, `.empty()` → `(.length===0)`, `.find(` → `.indexOf(`, `std::string::npos` → `-1`, `.back()` → `.at(-1)`, `x.pop_back();` → `x = x.slice(0,-1);`, `std::string(`/`std::to_string(` → `String(`, `isnan(` → `isNaN(`, `TextAlign::` → `TextAlign.`, `wifi::global_wifi_component->` → `wifi.`, `->` → `.`); reject leftover `::`, `<…>` templates, `#`, pointer `*`/`&` declarations.
- [ ] Step 4: run → pass. Commit.

### Task 3: Drawing engine

**Files:**
- Create: `preview/public/render.js`
- Test: `preview/test/render.test.js`

**Interfaces:**
- Produces: `createDisplay(ctx, fonts) -> it` with `fill(color)`, `print(x, y, font, [color], [align], text)`, `printf(x, y, font, [color], [align], fmt, ...args)`, `line(x1,y1,x2,y2,[color])`, `rectangle`, `filled_rectangle`, `circle`, `filled_circle`; `TextAlign` with TOP/CENTER/BASELINE/BOTTOM × LEFT/CENTER_HORIZONTAL/RIGHT; `threshold(ctx, w, h)` making every pixel pure black or white.
- [ ] Step 1: tests with a fake ctx (`measureText` returns width = 10 × chars, ascent 15): `print(788,12,f,TextAlign.TOP_RIGHT,"abc")` calls `fillText("abc", 758, 27)`; `print(12,48,f,"Repo")` → `fillText("Repo",12,63)`; `threshold` turns gray 100 into black and 200 into white.
- [ ] Step 2: run → fail. Step 3: implement. Step 4: run → pass. Commit.

### Task 4: Server, page and Docker

**Files:**
- Create: `preview/server.js`, `preview/public/index.html`, `preview/public/app.js`, `preview/public/style.css`, `preview/sample-feed.txt`, `preview/Dockerfile`, `preview/docker-compose.yml`, `preview/.dockerignore`, `preview/README.md`
- Test: `preview/test/server.test.js`

**Interfaces:**
- Consumes: Tasks 1–3.
- Produces: `GET /api/display` → `{ lambda, fonts, model, mtime }` or 500 `{ error }`; `GET /api/feed?source=sample|local|spark` → text, or 502 text `Fout: <message>`; `GET /api/events` SSE `change` on YAML/sample change; `/fonts/*` from `@fontsource/inter/files`; static `public/`.
- [ ] Step 1: tests: start server on a free port with a temp config dir; `/api/display` returns the lambda; `/api/feed?source=sample` returns the sample text; `source=spark` with an unreachable URL returns 502 starting `Fout:`; invalid YAML returns 500 with an error message.
- [ ] Step 2: run → fail. Step 3: implement server; page loads fonts via `FontFace`, compiles the lambda, renders into an 800×480 canvas, thresholds, shows errors and the raw feed, re-renders on SSE and input changes, keeps the last good picture on error. Step 4: run → pass.
- [ ] Step 5: `docker compose up --build -d` in `preview/`, open `http://localhost:8080`: the screen shows the header, table and spark feed rows; saving a change to the YAML redraws within ~1 s. Commit.
