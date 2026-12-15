# Two PR Tables Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The e-paper screen shows "My PRs" and "Review requests" tables from two feeds, in English, with the last successful fetch time bottom right.

**Architecture:** The sprintdashboard gets a tested `epaper.js` that formats two sorted feeds. The firmware fetches both, records the fetch time after the clock wait, and splits the rows between the tables in the display lambda. The local preview learns two feeds and C++ lambdas so it can draw and test the new firmware lambda.

**Tech Stack:** Node 20 ESM + Express (sprintdashboard), `node:test`, ESPHome 2026.3 YAML/C++, the existing `preview/`, PowerShell 7 (`deploy.ps1`).

**Spec:** `docs/superpowers/specs/2026-12-14-two-pr-tables-design.md`

## Global Constraints

- Feeds: `/epaper/my-prs.txt` (`shortRepo|status|title`) and `/epaper/review-requests.txt` (`shortRepo|author|title`); `\n`-separated; empty body = empty table; max 100 lines each; errors HTTP 502 `Error: <message>`.
- Both lists oldest `createdAt` first. Review query: `is:pr is:open archived:false review-requested:<EPAPER_PR_AUTHOR>`.
- Truncation: repo 20, author 13, title 60 chars, with `…`.
- `/epaper.txt` stays byte-for-byte as today.
- Screen text: "My PRs", "Review requests", column headers "Repo" / "Status" / "Author" / "PR title", "None", "+N more", "WiFi: not connected", "Feed request failed", "Loading…".
- Footer time: `HH:MM` if the last successful fetch was today (local), else `dd-mm HH:MM`; empty before the first success.
- Firmware lambda helper parameters by value; only C++ the preview supports.
- Never print or commit `.env`; the repo is never pushed.

## Review Focus

- One feed fails, the other works → the failing table shows its error line, the other table draws normally, the footer time does not change.
- Both tables longer than the budget → each shows its share and "+N more" with the right N; the screen never draws past the footer.
- A PR in `data/ignored.json` → absent from both feeds.
- First fetch right after boot, clock not yet valid → the footer still gets a real time once the clock is valid (refresh waits up to 10 s).
- Review list empty, My PRs long → My PRs gets every row but the "None" row.

---

### Task 1: Server feeds

**Files:**
- Create: `sprintdashboard/epaper.js`, `sprintdashboard/test/epaper.test.js`
- Modify: `sprintdashboard/server.js` (query `createdAt`, `fetchReviewRequests`, two endpoints), `sprintdashboard/package.json` (`"test": "node --test"`), `sprintdashboard/Dockerfile` (copy `epaper.js`), `sprintdashboard/.dockerignore` (exclude `test`)

**Interfaces:**
- Produces: `sortByCreated(prs) -> prs`; `formatMyPrs(prs, ignoredKeys: Set) -> string`; `formatReviewRequests(prs, ignoredKeys: Set) -> string`; `MAX_FEED_LINES = 100`. PR objects are `mapPr()` output plus `createdAt` (ISO string).

- [ ] Step 1: tests: `sortByCreated` puts `2026-01-02` before `2026-03-01` without mutating input; `formatMyPrs` gives `common|Approved|Title` for repo `Example-Org/example-common`, status `APPROVED`; a merged PR gives `Merged`; ignored key is skipped; empty list gives `''`; a 70-char title ends in `…` at 60 chars; 150 PRs give 100 lines. `formatReviewRequests` gives `portal|alexdemo|Title`; author `averyveryverylongname` becomes 13 chars ending in `…`; both sort oldest first.
- [ ] Step 2: `npm test` in `sprintdashboard/` → fails (module missing).
- [ ] Step 3: implement `epaper.js`; move `shortRepo`, `truncate`, `EPAPER_STATUS` there and import them in `server.js` (the `/epaper.txt` handler keeps its output). Add `createdAt` to the query and `mapPr`. Add `fetchReviewRequests(login)` and the two endpoints using `EPAPER_PR_AUTHOR` (strip a leading `@` only for `@me`, which GitHub accepts as is).
- [ ] Step 4: `npm test` → pass; `node --check server.js`.
- [ ] Step 5: run locally with your own `gh auth token` on port 3033; `curl` both feeds and `/epaper.txt`. Expected: my-prs lines match `gh search prs --author <login> --state open`, review-requests lists the open requests, `/epaper.txt` unchanged in format. Stop the server. Commit.

### Task 2: Preview — two feeds and C++ lambdas

**Files:**
- Modify: `preview/public/translate.js`, `preview/server.js`, `preview/public/app.js`, `preview/public/index.html`, `preview/docker-compose.yml`, `preview/README.md`
- Create: `preview/samples/my-prs.txt`, `preview/samples/review-requests.txt` (remove `samples/feed.txt`)
- Test: `preview/test/translate.test.js`, `preview/test/server.test.js`

**Interfaces:**
- Produces: translator turns `auto name = [&](T a, T b) -> R { … };` into `const name = (a, b) => { … };`, int-typed params are int names. Server: `GET /api/feed?feed=my-prs|review-requests&source=sample|local|spark` → `{ text, error }`, failure text `Feed request failed`; config `feeds: { 'my-prs': { sample, local, spark }, 'review-requests': {...} }`; SSE `change` data `{"file":"feed"}` for either sample. Page ids: `my_prs_text`, `review_prs_text`, `last_success_str` plus fonts, `room_temperature`, `room_humidity`.

- [ ] Step 1: tests: a lambda `auto row = [&](int x, std::string t) { it.print(x, 0, id(f), t.c_str()); };\nrow(7 / 2, "a");` prints `[3, 0, 'a']`; a lambda with a `const std::string &t` param still throws TranslateError (reference); server: `feed=review-requests&source=sample` returns that sample file; unknown feed → 400; unreachable source → `Feed request failed`.
- [ ] Step 2: `npm test` → those fail.
- [ ] Step 3: implement; env vars `FEED_<NAME>_LOCAL_URL` / `FEED_<NAME>_SPARK_URL` (`MY_PRS`, `REVIEW_REQUESTS`) with defaults `http://localhost:3033/epaper/<feed>.txt` and `http://spark.example:3033/epaper/<feed>.txt`; compose sets the `host.docker.internal` locals. Page: one source selector, two raw feed panels, "Last successful fetch" input (default `HH:MM` now).
- [ ] Step 4: `npm test` → pass (old real-lambda tests still pass: firmware unchanged yet). Commit.

### Task 3: Firmware

**Files:**
- Modify: `esphome/epaperoffice.yaml`
- Test: `preview/test/firmware.test.js` (new; replaces the real-lambda tests in `translate.test.js`)

**Interfaces:**
- Consumes: Task 2 ids. Produces: globals `my_prs_text`, `review_prs_text`, `last_success_str` (std::string), `last_success_epoch` (int), `fetch_ok` (bool); script `fetch_feeds`; substitutions `my_prs_url`, `review_requests_url`.

- [ ] Step 1: tests run the real lambda with a recording `it`: title `My PRs` at (12,12) bold font and climate `21.0°C   46%` TOP_RIGHT at x=788 on the same y; header `Repo`/`Status`/`PR title`; first my-prs row at y=74; `Review requests` title below the last my-prs row; its header has `Author`; empty review feed draws `None`; footer `last_success_str` printed BOTTOM_RIGHT at x=788 near y=472; `WiFi: not connected` only when disconnected; 30 + 30 lines → both tables show `+N more` with N = 30 − shown + 1… exactly: shown rows + hidden = 30 per table, and no print has y > 472; 2 + 40 lines → My PRs shows 2 rows, reviews get the rest with `+N more`; a feed text `HTTP 502` draws as a message row.
- [ ] Step 2: `npm test` → fail.
- [ ] Step 3: implement the YAML: rename `fetch_orders_from_ha_file` → `fetch_feeds` (all three callers); two `http_request.get` actions; `refresh_epaper_display` converts `fetch_ok` to `last_success_epoch` after its clock wait, then builds `last_success_str` with `ESPTime::from_epoch_local`; remove `last_orders_update_str` and `orders_text`; display lambda per spec with one `draw_table` helper.
- [ ] Step 4: `npm test` → pass; preview in browser with sample feeds and live spark is readable; `deploy.ps1 firmware -Check` (Task 4) compiles. Commit.

### Task 4: Deploy script and skill

**Files:**
- Modify: `deploy/deploy.ps1`, `.claude/skills/epaper-display-update/SKILL.md`

- [ ] Step 1: `$FeedFiles` gains `epaper.js`; after a feed deploy show `/epaper/my-prs.txt`, `/epaper/review-requests.txt` and `/epaper.txt`; new `firmware -Check`: copy to a temp file on spark, `esphome config` + `compile`, delete the temp file, never replace or flash. Dry runs show the expected diffs.
- [ ] Step 2: skill: two feeds, layout, footer time rule, rollout order (feed → firmware → later remove `/epaper.txt`), `-Check`. Commit.

### Task 5: Claude usage line (addendum)

**Files:** `sprintdashboard/epaper.js`, `sprintdashboard/server.js`, `sprintdashboard/test/epaper.test.js`, `esphome/epaperoffice.yaml`, `preview/server.js`, `preview/public/app.js`, `preview/public/index.html`, `preview/docker-compose.yml`, `preview/samples/claude-usage.txt`, `preview/test/firmware.test.js`, `deploy/deploy.ps1`, skill.

**Interfaces:** `formatClaudeUsage(usage: object|null) -> string`; endpoint `/epaper/claude-usage.txt`; firmware global `claude_usage_text`, substitution `claude_usage_url`; preview feed name `claude-usage`, page id `claude_usage_text`.

- [ ] Tests: the sample object gives `Session: 6% - Weekly: 3% - Reset @ 19:29`; a July reset `2026-07-01T10:00:00Z` gives `12:00`; `status: "error"`, `null`, a missing field and an invalid date give `Claude usage: unavailable`; 6.6 rounds to 7. Firmware: usage text at (12,472) BOTTOM_LEFT when Wi-Fi is up; the Wi-Fi warning instead when down.
- [ ] Implement, run both suites, check the preview with the local dashboard, `deploy.ps1 firmware -Check`, commit.
