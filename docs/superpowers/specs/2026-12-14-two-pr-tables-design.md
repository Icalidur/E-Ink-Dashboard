# Two PR tables on the office e-paper screen: design

Date: 2026-12-14. Status: approved by Tycho.

## Intent

See at a glance what's waiting on Tycho: their own PRs and the PRs where their
review is requested, on the office e-paper screen. Free up the header: the
"Laatst geupdated" label goes, only the time of the last successful fetch
stays (bottom right). The screen switches to English.

## Goals

- Two tables, top to bottom:
  1. **My PRs**: Tycho's open PRs plus PRs merged today (as now), columns
     Repo | Status | PR title.
  2. **Review requests**: open PRs where Tycho's review is requested,
     directly or via a team (`review-requested:<login>`), columns
     Repo | Author | PR title.
- Both sorted by PR creation date, oldest first.
- Two separate feeds on the sprintdashboard: `/epaper/my-prs.txt` and
  `/epaper/review-requests.txt`.
- Top line: "My PRs" title left, temperature and humidity right, same line.
- Bottom right: time of the last successful fetch (both feeds OK),
  `HH:MM`, or `dd-mm HH:MM` when that fetch was not today.
- All screen text in English.

## Non-goals

- Keeping a PR listed after a comment-only or changes-requested review.
  GitHub drops the review request on any submitted review; that's accepted.
- Changing the web dashboard (`/api/prs`, `public/index.html`).
- Showing that a dead device is stale (a powered-off e-paper can't redraw).

## Anti-goals

- A screen that breaks between the feed deploy and the firmware flash: the
  old `/epaper.txt` stays unchanged until the new firmware runs.
- A table silently cut off: a truncated table ends with "+N more".
- Secrets in git history beyond what's already there, or a remote push.

## Constraints

- Panel 800x480, black/white. Rows are 20 px (Inter 400 16 px), titles
  Inter 700 22 px. Device buffer 16384 bytes per HTTP response.
- Firmware changes must be drawable by the local preview (`preview/`), which
  only understands a C++ subset; extend the preview where needed, with tests.
- Feed contract per line: `col1|col2|title`, UTF-8, `\n`; a line without `|`
  is a full-width message. Empty body = empty table.
- ESPHome 2026.3 on spark; deploys go through `deploy/deploy.ps1`.

## Approaches

1. **Firmware allocates rows (picked).** Two independent feeds; the firmware
   fetches both, counts lines and splits the rows between the tables.
   Needed because the user asked for two separate feeds: neither feed knows
   the other's length.
2. Server allocates rows in one combined feed with section markers. Rejected:
   the user asked for two feeds.
3. Date-if-not-today computed in the display lambda. Rejected: needs ESPHome
   time objects in the preview; computing the string in the refresh script
   before each redraw is simpler and the preview just receives a string.

## Design

### Server (`sprintdashboard/`)

- New module `epaper.js` (pure functions, unit-tested with `node:test`):
  - `sortByCreated(prs)`: oldest `createdAt` first.
  - `formatMyPrs(prs, ignored)`: lines `shortRepo|status|title`.
  - `formatReviewRequests(prs, ignored)`: lines `shortRepo|author|title`.
  - repo truncated to 20 chars, author to 13, title to 60 with `…`
    (same `shortRepo` and status labels as today).
  - empty list → empty string.
- GraphQL query gains `createdAt`. New `fetchReviewRequests(login)`:
  `is:pr is:open archived:false review-requested:<login>`.
- Endpoints `/epaper/my-prs.txt` and `/epaper/review-requests.txt`;
  errors → HTTP 502 `Error: <message>`. Login is `EPAPER_PR_AUTHOR`.
- `/epaper.txt` unchanged (transition), removed after the flash.

### Firmware (`esphome/epaperoffice.yaml`)

- Substitutions for both feed URLs.
- Globals: `my_prs_text`, `review_prs_text` (std::string),
  `last_success_epoch` (int, 0 = never), `last_success_str` (std::string).
- Script `fetch_feeds`: GET my-prs, then GET review-requests. Each success
  stores the body; a non-200 stores `HTTP <code>`; an error stores
  `Feed request failed`. When both succeed, `last_success_epoch = now`.
  Then `refresh_epaper_display`. Runs on the quarter hour, on boot and on
  the button, as `fetch_orders_from_ha_file` does today (renamed).
- `refresh_epaper_display` sets `last_success_str` from the epoch: `HH:MM`
  if same local day as now, else `dd-mm HH:MM`; empty if never.
- Display lambda:
  - y=12: "My PRs" (bold) left, `21.4°C   45%` right; column header row;
    rows of 20 px; a gap, "Review requests" (bold), column header, rows.
  - Row budget = what fits between the first row and the footer, minus
    the second table's title and header. Split: if both fit, all; else a
    list shorter than half keeps its length and the other gets the rest;
    else half each (first table gets the odd row). A cut-off table shows
    `budget - 1` rows and `+N more`. Empty table: one "None" row.
  - Footer y≈456: `WiFi: not connected` left (when down), fetch time right.
  - One helper C++ lambda draws a table (title, header labels, text, rows).

### Preview (`preview/`)

- Translator: C++ lambdas `auto f = [&](T a, T b) -> R { ... };` become
  `const f = (a, b) => { ... };` (int-typed params count as int names).
- Server: feeds `my-prs` and `review-requests`, each with sample, local and
  spark sources (`samples/my-prs.txt`, `samples/review-requests.txt`).
  `/api/feed?feed=<name>&source=<source>`.
- Page: provides `my_prs_text`, `review_prs_text`, `last_success_str`
  (input, default current `HH:MM`) plus the existing ids; one source
  selector drives both feeds.

### Deploy and docs

- `deploy.ps1 feed` shows both new feeds after the rebuild.
- The skill describes the two feeds, the layout and the transition.

## Settled after the builder check

- **Token visibility (checked):** a `review-requested:<login>` search with the
  token on spark returns the same PRs as Tycho's own `gh` login, team requests
  included.
- **Fetch time vs clock (my call):** `fetch_feeds` only sets a
  `fetch_ok` flag; `refresh_epaper_display` stores `last_success_epoch`
  after its existing wait for a valid clock, so a fetch right after boot
  still gets a real time.
- **16 KB buffer (my call):** the server caps each feed at 100 lines
  (well under 16 KB); beyond that the firmware's "+N more" undercounts,
  which is accepted.
- **Removing `/epaper.txt` (my call):** a follow-up after the flash,
  documented in the skill; not in this change.
- **Easy to miss:** `sprintdashboard/Dockerfile` must copy `epaper.js`, and
  `deploy.ps1` must deploy it; the preview's failure text becomes
  "Feed request failed" to match the firmware; the firmware table helper
  takes its parameters by value (the preview rejects references/pointers).

## Left to the builder

Exact pixel spacing between the tables, test names, the sample feed
contents, and how the preview page lays out two raw feed panels.

## Addendum: Claude usage line (approved 2026-12-14)

- Source: `/home/user/sprintdashboard/data/claude-usage.json` (pushed by
  another tool; `/data/claude-usage.json` in the container). One object with
  `status`, `sessionPct`, `weeklyPct`, `sessionResetsAt` (ISO, UTC).
- New feed `/epaper/claude-usage.txt`: one line
  `Session: <sessionPct>% - Weekly: <weeklyPct>% - Reset @ <HH:MM>`, the
  reset time in Europe/Amsterdam (the container runs in UTC). Percentages
  rounded to whole numbers. `Claude usage: unavailable` when the file is
  missing or unreadable, `status` isn't `"ok"`, or a field is missing.
- Firmware: third feed, printed bottom left on the footer line (y=472,
  BOTTOM_LEFT). When Wi-Fi is down the Wi-Fi warning takes that spot. A
  failing fetch shows its error text there. The footer time now needs all
  three feeds to succeed.
- Preview: third feed `claude-usage` with a sample; deploy shows and guards
  on it; the skill describes it.
