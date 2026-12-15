---
name: epaper-display-update
description: How to change what the office e-paper display (EpaperOffice1, the 7.5" ESP32-S3 reTerminal screen at the office) shows, and how to roll the change out. It covers the ClaudeUsageScreen tray app that gathers the data and pushes it to spark, the feeds on the sprintdashboard (spark, port 3033: /tycho/epaper/my-prs.txt, /tycho/epaper/review-requests.txt, /tycho/epaper/claude-usage.txt, /tycho/epaper/next-meeting.txt, /tycho/epaper/meetings.txt), the meetings it shows, whose PRs and review requests it lists, the Claude usage line, the columns and wording, and the ESPHome firmware (layout, fonts, refresh schedule, header, temperature). Use this whenever someone wants to change, fix, restyle or redeploy the epaper/e-paper/office display, make it show someone else's PRs, change the PR list on the office screen, edit tycho-epaper.yaml or the sprintdashboard, or asks why the display shows something wrong or stale, even if they only say "the screen in the office" or "the PR display".
---

# Updating the office e-paper display

This skill is about Tycho's display, the only one so far. The setup is ready for more: each display has a name, with its own data folder, addresses, `<name>-epaper.js`, `<name>-presence.sh` and firmware file. How to add one is in `README.md`, under "Adding a display".

The display shows two tables for one person (`epaperLogin` in the tray app's settings, Tycho): **My PRs** (open PRs plus PRs merged today) and **Review requests** (open PRs where their review is requested, directly or through a team). The top line has "My PRs" on the left and the office temperature and humidity on the right. The bottom line shows your Claude usage on the left (`Session: 6% - Weekly: 3% - Reset @ 19:29`) and the time of the last successful fetch on the right. Above it is the **next meeting**: time, a headset icon when it's online, the name, and `+x` for the other meetings still to come that day. The previous and next buttons switch to a second screen with all **meetings of today and tomorrow**, and back. All text is in English. Three separate pieces make that happen, and most changes touch only one of them:

```
ClaudeUsageScreen  (tray app on Tycho's PC, C#)
   │  every minute: gh (GitHub); every 2 minutes: Claude usage; later other sources
   │  pushes one JSON file per source over ssh, when its main switch is on
   ▼
$SPARK_DASHBOARD_DIR/data/tycho/*.json on spark
   ▼
sprintdashboard  (Node/Express, Docker container on spark, port 3033; no logins)
   │  GET /tycho/epaper/all.txt: one call with everything, each feed under "== <feed>"
   │      my-prs           → repo|status|title per line
   │      review-requests  → repo|author|title per line
   │      claude-usage     → one footer line
   │      next-meeting     → +x|time|online|name, one line
   │      meetings         → "# day", then time|online|name per line
   ▼
ESP32-S3 e-paper "epaperoffice1"  (ESPHome firmware, static IP $TYCHO_DISPLAY_IP)
   fetches all.txt every minute, on boot, and when its refresh button is pressed,
   then draws the main or the meetings screen on a Waveshare 7.5" v2 panel
```

> **History:** on 2026-12-14 the single Dutch table fed by `/epaper.txt` was replaced by the two tables, the usage line and the 5-minute refresh. `/epaper.txt` was removed the same day and now answers 404. Backups from that rollout are in `$SPARK_BACKUP_DIR` and `$SPARK_DASHBOARD_DIR/*.bak-20261214-*` on spark.

Decide first which piece the change belongs in:

| Change wanted | Where | Rollout |
|---|---|---|
| Whose PRs are shown | `github.epaperLogin` in `%APPDATA%\ClaudeUsageScreen\settings.json` on Tycho's PC | exit the tray app, edit, start it again |
| Which PRs (filters, merged-today, review requests, repos), or a new source | `Services/Gather/` in the ClaudeUsageScreen repo | build and install the app |
| Which meeting is next, the `+x`, meeting times and day titles | `meetings.js` in `sprintdashboard/` | rebuild container |
| Sort order, status labels, truncation, repo name shortening, "out of date" texts | `tycho-epaper.js` (formatting), `feeds.js` and `sources.js` in `sprintdashboard/` | rebuild container |
| Layout, column positions, fonts, titles, empty-table text, footer time, temperature offset, refresh schedule, row split between the tables | ESPHome `tycho-epaper.yaml` | compile + OTA flash the device |
| A new column or a new table | both: add or extend a feed, then parse/draw it in the firmware | container first, then firmware |

Prefer server-side changes when possible. They take seconds, can be tested with `curl`, and can't brick the device. The firmware only splits each line on `|` and prints the fields.

## Local values: `.env`

This repo is public, so addresses, paths, logins and names of the real setup are not in it. They're in `.env` in the root of the repo, which git ignores. **In this skill, `$NAME` means the value of `NAME` in `.env`.** Read `.env` before you follow a step that uses one. `.env.example` explains every name. If `.env` is missing, ask for it; don't guess the values.

To use the commands below as they are, load the values first:

```bash
set -a; . ./.env; set +a      # bash, in the root of the repo
```

```powershell
Get-Content .env | Where-Object { $_ -match '^\w+=' } | ForEach-Object { $n, $v = $_ -split '=', 2; Set-Variable $n $v.Trim('"') }
```

On spark itself the names aren't set: fill in the value.

`deploy.ps1` reads `.env` too. In the files it deploys (the firmware YAML, `presence.sh`, `tycho-presence.sh`) `{{NAME}}` is a placeholder: the script fills in the value in a temporary copy, and compares and deploys that copy. A missing value stops the deploy. **Never write a real value in a file that git tracks, and never put names, PR titles or repos from work in tests, samples or docs.** Use made-up ones.

## Access you need

- **The VPN** (`$VPN_NAME`) connected. Spark is `$SPARK_ADDRESS` over the VPN and `$SPARK_LAN_ADDRESS` on the office LAN.
- **SSH to spark** as user `$SPARK_USER`. Your public key must be in that user's `~/.ssh/authorized_keys`, so ask `$SPARK_ADMIN` to add it. On Windows PowerShell, call ssh by its full path, because the bare `ssh` sometimes resolves to the wrong binary:
  ```powershell
  C:\Windows\System32\OpenSSH\ssh.exe -i $SPARK_SSH_KEY "$SPARK_USER@$SPARK_ADDRESS"
  ```
- `sudo` on spark needs a password you probably don't have. You don't need it: everything below runs as `$SPARK_USER` or inside containers.

Spark itself has no git. The live files on spark are what runs. **Make a dated backup before editing** (`cp file file.bak-YYYYMMDD`) so you can roll back with one `cp`.

## Preferred workflow: the InkScreenDisplay repo

There are two repos, which only share the data files. This one, `InkScreenDisplay`, has the dashboard and the display. It's a public repo on Tycho's personal GitHub account, so commit with that identity, not a work address: check `git config user.email` first. The tray app that gathers and pushes the data is in the `ClaudeUsageScreen` repo. Paths in this skill are relative to this repo, unless they name ClaudeUsageScreen or are on spark. This repo has:

- `sprintdashboard/`: the dashboard (without `data/`)
- `esphome/tycho-epaper.yaml`: the firmware config. Its passwords are `!secret` names. The values are in `esphome/secrets.yaml` (ignored by git, so it only exists on this PC) and in spark's own `secrets.yaml`.
- `preview/`: a local preview of the screen at http://localhost:8080 (`cd preview; docker compose up --build -d`). It draws the `display:` lambda from the YAML and redraws on save. It's close to the panel, not pixel-exact. See `preview/README.md`.
- `deploy/deploy.ps1`: pushes changes to spark

Edit and preview locally, commit, then deploy:

```powershell
.\deploy\deploy.ps1 feed -DryRun      # diff with what's live on spark, changes nothing
.\deploy\deploy.ps1 feed              # back up, copy changed files, rebuild container, show all feeds
.\deploy\deploy.ps1 firmware -DryRun
.\deploy\deploy.ps1 firmware -Check   # validate + compile a temporary copy on spark; deploys nothing
.\deploy\deploy.ps1 firmware          # validate on spark, back up, overwrite, compile, OTA flash
```

The script asks before changing anything (`-Yes` skips the prompt) and prints the exact rollback command. After a successful deploy it stops the local preview container (`epaper-preview`). It doesn't after a dry run, a `-Check`, a deploy with nothing to change, a failed deploy, or a feed deploy where a feed check failed. Add `-KeepPreview` to keep it running, for example after a feed deploy when you still want to check the live feeds in the preview before flashing the firmware. It never deploys `.env`, `data/` (pushed by the tray app, or owned by spark) or `secrets.yaml`. Feed backups are `*.bak-<timestamp>` next to the files. Firmware backups go to `$SPARK_BACKUP_DIR`. If the firmware compile fails, it restores the old config itself. If someone changed files directly on spark, the dry-run diff shows it, so pull those changes into the repo first.

The manual steps below are what the script automates. Use them when the script can't run.

### The local preview (`preview/`)

Start it with `cd preview; docker compose up --build -d` and open http://localhost:8080. It only listens on 127.0.0.1, because YAML errors can echo config lines that hold passwords. Stop it with `docker compose down`. Run its tests with `cd preview; npm test`.

How it works: the server (`server.js`) reads `esphome/` read-only and polls it every 500 ms. File events don't cross Docker Desktop mounts on Windows, hence the polling. `public/translate.js` turns the C++ lambda into JavaScript. `public/render.js` draws it on an 800×480 canvas with ESPHome's `it` API and alignment, then makes every pixel pure black or white. Fonts: only Inter (400/700, from `@fontsource/inter`) and the icons (`@mdi/font`) are bundled.

- **Feed source** (dropdown):
  - the sample files in `preview/samples/`, one per feed, which also redraw on save
  - local sprintdashboard at `localhost:3033` (how to start it with data: `preview/README.md`)
  - live spark at `$SPARK_ADDRESS:3033`, over the VPN

  A failing feed shows what the device would show (`HTTP <code>`, `Feed request failed`), with the reason under the dropdown.
- **Device values:** temperature, humidity (empty means a failed read, so `isnan`/`has_state()` behave as on the device), "last updated" text, and Wi-Fi on/off, and which of the two screens is shown.
- **C++ lambdas:** `auto f = [&](int a, std::string b) -> int { ... };` works, with parameters passed by value and a `[&]` capture. Other captures are an error. A lambda returning an integer type truncates what it returns.
- **C++ rules it keeps:**
  - integer variables, integer division and `(int)`/`static_cast<int>` truncate
  - drawing coordinates are whole pixels
  - `find()` misses are `npos`
  - `snprintf` respects the `char buf[N]` size
  - printf accepts length modifiers (`%zu`, `%ld`)
- **Errors instead of a wrong picture:** these give an error that names the YAML line (for example "Line 3 of the display lambda (YAML line 296)"), and the last good picture stays on screen:
  - unknown methods (only a known set of `it.*` and string methods is allowed)
  - templates such as `std::vector`
  - pointers and references
  - character arithmetic (`'A' + 1`)
  - unknown printf conversions
  - `id()` names the preview doesn't provide

  Provided ids: the fonts, `my_prs_text`, `review_prs_text`, `claude_usage_text`, `next_meeting_text`, `meetings_text`, `show_meetings`, `last_success_str` (the "Last successful fetch" input, already formatted as the device would), `room_temperature`, `room_humidity`. If a lambda change needs another `id()` or C++ feature, extend `deviceIds()` in `public/app.js` or the rewrites in `translate.js`, and add a test first.

Known limits. Check these on the real panel after flashing:
- Not pixel-exact: browser font rendering differs slightly from ESPHome's.
- Characters missing from the firmware font's glyph set are blank on the panel but drawn in the preview.
- Integer division is only detected when both sides are visibly integers (int literals, `int` variables, `.size()`). An `int` and a `float` with the same name is an error.
- printf `%.Nf` rounds exact halves up, while the device rounds them to even. So 21.25 with `%.1f` shows 21.3 in the preview and 21.2 on the panel.
- `${...}` substitutions are only applied inside the lambda, not to font sizes.
- Two quick saves in a row can leave the older version drawn until the next save.
- `pages:` and multiple displays aren't supported. The preview reports "No display lambda".

The design and plan are in `docs/superpowers/specs/2026-12-14-epaper-preview-design.md` and `docs/superpowers/plans/2026-12-14-epaper-preview.md`.

## Part 1: the data (tray app) and the feeds (sprintdashboard)

### The tray app gathers and pushes

- **Main switch:** `sparkPush.enabled` in `%APPDATA%\ClaudeUsageScreen\settings.json`, or "Gather and push to spark" in the tray menu. Off means nothing is gathered or pushed, Claude usage included. The data on spark then goes out of date after 10 minutes.
- **Status:** the tray menu shows per source when it last arrived on spark, or the error. Errors also go to `%APPDATA%\ClaudeUsageScreen\debug.log`.
- **GitHub** (ClaudeUsageScreen repo, `Services/Gather/GitHubSources.cs` and `GitHubSearch.cs`) runs through `gh` with the login of `github.account` (`$TYCHO_GITHUB_LOGIN`), whichever account is active in `gh`. No token is stored or sent to spark. It sees only the repos that login can see; other private repos are silently left out.

| File in `data/tycho/` | What |
|---|---|
| `my-prs.json` | `is:pr author:<epaperLogin>`: open, plus merged today |
| `review-requests.json` | `is:pr is:open archived:false review-requested:<epaperLogin>`. Includes requests to a team the person is in. GitHub drops a request as soon as the person submits *any* review, and it comes back when the author asks again. |
| `claude-usage.json` | the Claude usage the widget shows |
| `meetings.json` | `meetings`: `{ start, end, name, online, allDay }` per meeting of today and tomorrow |

The PR and meeting files are `{ fetchedAt, data }`, with only the fields the display shows. A failed run pushes nothing, so the last good file stays. How to add a source: see "Adding a source" in the README of the ClaudeUsageScreen repo.

### The sprintdashboard

Location on spark: `$SPARK_DASHBOARD_DIR`

| File | Purpose |
|---|---|
| `server.js`, `app.js` | start-up, and the routes (Express, ESM, Node 20) |
| `sources.js` | reads the data files and decides if they are out of date |
| `tycho-epaper.js` | Tycho's display: which feeds it has and how they look |
| `meetings.js` | the two meeting feeds |
| `feeds.js` | shared by all displays: serving feeds, the at-desk rule, hidden PRs |
| `docker-compose.yml` | container `sprintdashboard`, port 3033, env vars |
| `data/tycho/*.json` | the files above, plus `presence.json` (at-desk check) |
| `data/tycho/ignored.json` | PRs to leave out: a list of `"owner/repo#number"`. Edit it by hand on spark; it works on the next fetch. |
| `Dockerfile` | `node:20-bookworm-slim`, copies the `.js` files |

### How the feeds are built

- The display makes **one call** per refresh: `/tycho/epaper/all.txt`, which has every feed under a line `== <feed>`. Keep it that way: new data for the display goes in a new feed in `tycho-epaper.js`, which is then in `all.txt` by itself, and gets a `section("<feed>")` line in the firmware (a test checks that the two match). A feed that fails gives `HTTP 500` in its own part only. Each feed also has its own `<feed>.txt`, for the preview and for checking by hand.
- There are only those addresses under `/tycho/epaper/`. Every data file is in `data/tycho/` (the `name` in `tycho-epaper.js`). Any other address answers 404. The web page with PRs was removed on 2026-12-15.
- The dashboard makes no calls to GitHub and has no logins. Every request reads the files again.
- **Out of date:** when `fetchedAt` is more than 10 minutes old, the table shows `No update since 14:05` (with the date if it was another day) and the footer `Claude usage: no update since 14:05`. A missing or broken file gives `No data yet`, `Claude usage: unavailable`.
- The feeds are formatted by `tycho-epaper.js`, which has tests (`npm test` in `sprintdashboard/`):
  - `/tycho/epaper/my-prs.txt`: `shortRepo|status|title`
  - `/tycho/epaper/review-requests.txt`: `shortRepo|author|title`
  - both are sorted by PR creation date, oldest first, and leave out PRs whose key (`owner/repo#number`) is in the ignored set
  - an empty list gives an empty body, which the device shows as "None"
  - at most 100 lines per feed, well under the device's 32 KB buffer
  - `shortRepo` = the text after the last `-` in `owner/repo`, truncated to 20 characters (`example-common` → `common`). Exceptions live in `REPO_LABELS` in `tycho-epaper.js`, keyed by repo name. Add a line there for a repo whose last word is misleading.
  - `status` comes from the `EPAPER_STATUS` map: `Approved`, `Changes req.`, `Review req.`, `No review`, `Merged`
  - `author` is the **first name** from the author's GitHub profile (`Alex Demo` → `Alex`, from `author { ... on User { name } }` in the search query). When the profile has no name, it's the login. That's the case for many people, and for GitHub apps. Truncated to 10 characters, because more can run into the title: the width per character varies a lot. `title` is truncated to 60. Both use `…`.
  - the feeds always answer 200: the device prints a line without `|` across the table, but shows only the number of any other status
- `/tycho/epaper/claude-usage.txt` reads `data/tycho/claude-usage.json` (`/data/tycho/` in the container) on every request. The tray app pushes that file. `formatClaudeUsage()` in `tycho-epaper.js` turns it into `Session: <sessionPct>% - Weekly: <weeklyPct>% - Reset @ <HH:MM>`: percentages are rounded, and the reset time is `sessionResetsAt` in Europe/Amsterdam time, because the container runs in UTC. It sends `Claude usage: unavailable` when the file is missing or unreadable, `status` isn't `"ok"`, or a field is missing. The deploy script never touches `data/`.
- **Meetings** (`meetings.js`), both from `meetings.json`, all in office time:
  - `/tycho/epaper/next-meeting.txt`: `+x|time|online|name`. The next meeting of today or tomorrow, until 10 minutes after its start. A meeting of tomorrow has the date after its time (`09:00 - 09:15 Wed 16 Dec`), and its name is cut at 48 characters; the display moves the icon and name to the right for it. `+x` counts the others still to come on that meeting's day, and is empty when there are none. All-day items are left out. With nothing left: `No upcoming meetings`. Other messages start with `Meetings: `.
  - `/tycho/epaper/meetings.txt`: `# Today - Tue 15 Dec`, its meetings as `time|online|name`, and the same for tomorrow. All-day items first. A message such as `No update since 14:05` has no `#` title; the display then titles it "Meetings".
  - `online` is the word `online` or empty. The name is last, so it may contain `|`. It's cut at 60 characters.
- **At-desk check:** when nobody is at Tycho's desk, `/tycho/epaper/my-prs.txt` and `/tycho/epaper/review-requests.txt` send an empty body, so the tables show "None". The meeting feeds are empty too. `/tycho/epaper/claude-usage.txt` then sends `404 - Tycho not found` (`AWAY_TEXT` in `tycho-epaper.js`).
  - `tycho-presence.sh` runs on the spark **host**, not in the container, from `$SPARK_USER`'s crontab every 2 minutes: `*/2 * * * * sh $SPARK_DASHBOARD_DIR/tycho-presence.sh # tycho-presence`, with the path written out. The crontab also holds lines of others (`$OTHER_CRON_JOBS`); leave those alone. The checking itself is in `presence.sh`, shared by all displays.
  - It probes the desk's network adapter by MAC `$TYCHO_DESK_MAC`. That's the Realtek **USB** adapter on the dock, so it means "someone is at the desk", not necessarily Tycho's laptop. Windows drops ping, but the ARP reply still confirms the address: `REACHABLE` 6 s after the probe means present; `FAILED` or no entry means away.
  - It tries the last known IP first (`data/tycho/presence.last-ip`). If that misses, it probes the whole office network (`$OFFICE_SUBNET.1` to `.254`) once, in about 7 s. The result goes to `data/tycho/presence.json` (`atDesk`, `ip`, `mac`, `checkedAt`).
  - `isAtDesk()` treats a missing, broken, or stale file (`checkedAt` older than 10 minutes) as present, so a dead cron job never hides the screen.
  - Other adapters, if the check should also recognise them: the built-in port `$TYCHO_DESK_MAC_BUILTIN`, and Wi-Fi `$TYCHO_DESK_MAC_WIFI`, which Windows may randomise per network.
  - `tycho-presence.sh` is in `$FeedFiles`, so `deploy.ps1 feed` copies it. The crontab line itself was installed by hand.
- Some PRs are opened by a GitHub app whose name looks like a person's: a PR can show your own login as its author because an app has the same name (`app/<login>`). Apps have no profile name, so they always show their login.
- New `.js` files in `sprintdashboard/` are picked up by the Dockerfile and `deploy.ps1` by themselves.

### Change whose PRs are shown

Current value: `$TYCHO_GITHUB_LOGIN` (Tycho). Look up a person's login with:

```powershell
gh api --paginate "orgs/$GITHUB_ORG/members?per_page=100" --jq '.[].login'
```

Display names are often empty, so confirm the right login with `git log --format='%an <%ae>'` in any shared repo, or by checking that person's open PRs: `gh search prs --author <login> --state open`.

Exit the tray app first, because it overwrites `settings.json` when it saves. Edit the `github` block and start the app again. The display follows within two minutes.

### Rebuild and verify the feed

```bash
cd $SPARK_DASHBOARD_DIR
cp app.js app.js.bak-$(date +%Y%m%d)              # before editing
cp docker-compose.yml docker-compose.yml.bak-$(date +%Y%m%d)
# ...edit...
node --check app.js                                # syntax check (node is in the image; or skip)
docker compose up -d --build
docker logs --tail 20 sprintdashboard              # expect "Sprint Dashboard running at ..."
curl -s http://$SPARK_LAN_ADDRESS:3033/tycho/epaper/my-prs.txt            # what the display will draw
curl -s http://$SPARK_LAN_ADDRESS:3033/tycho/epaper/review-requests.txt
```

Compare the output with GitHub (`gh search prs --author <login> --state open`) to check that the right PRs are listed.

If the host has no `node`, check the syntax inside the image instead: `docker run --rm -v "$PWD/app.js:/s.js" node:20-bookworm-slim node --check /s.js`.

Rollback: `cp app.js.bak-YYYYMMDD app.js && docker compose up -d --build`.

### Making the display pick it up now

The device fetches every minute, so a feed change shows within a minute. To see it right away, press the button on the device (it beeps and refetches). You don't need to touch the firmware.

### Feed format contract (keep it, or change the firmware too)

- UTF-8 plain text, `\n` between lines (a trailing `\r` is stripped). An empty body means an empty table ("None").
- A line containing `|` is split into at most 3 fields: `col1|col2|title`. Everything after the second `|` stays in the title.
- A line without `|` is printed as a full-width message
- The device buffers at most **32 KB** for `all.txt`. What doesn't fit is lost from the end, so the long PR lists come last. Both PR tables share **13 rows** (the two days on the meetings screen share 17): if both lists fit, every row is drawn. Otherwise a list shorter than half keeps its length and the other gets the rest; else each gets half, and My PRs gets the odd row. A cut-off table ends with `+N more`. The server's sort order decides which PRs get the rows.
- Column widths are small: repo 120 px, status/author 120 px, title about 536 px at Inter 16 px. That's why the server truncates. Long strings overlap the next column.

## Part 2: the firmware (ESPHome)

- Device: Seeed reTerminal E-series style board, ESP32-S3 (`esp32-s3-devkitc-1`, esp-idf), Waveshare 7.5" V2 panel (800×480, black/white), driven as model `7.50inV2p`, SHT4x temperature/humidity sensor on I2C 0x44, refresh button on GPIO3, previous on GPIO5, next on GPIO4, buzzer on GPIO45.
- Name: `epaperoffice1`, static IP `$TYCHO_DISPLAY_IP`, gateway `$OFFICE_GATEWAY`.
- Config: `tycho-epaper.yaml` inside the `esphome` container at `/config/`, which is `$SPARK_ESPHOME_DIR` on the host. Wi-Fi credentials, the API key, the OTA password and the hotspot password are in `secrets.yaml` next to it. The folder is **owned by root**. `$SPARK_USER` can overwrite `tycho-epaper.yaml` in place, but can't create, move or delete files there. That's why `deploy.ps1` validates a copy in `/tmp` inside the container.
- ESPHome dashboard (container `esphome`, version 2026.3.x) runs on spark. Home Assistant (`homeassistant` container, `$HOME_ASSISTANT_URL`) talks to the device over the ESPHome native API for the temperature sensor.

`tycho-epaper.yaml` refers to its passwords as `!secret epaperoffice_api_key`, `epaperoffice_ota_password` and `epaperoffice_ap_password`. Never write a value in the YAML: it's in a public repo. The network addresses are `{{NAME}}` placeholders from `.env`, so the YAML only compiles after `deploy.ps1` filled them in. `secrets.yaml` on spark is owned by root, so add a new name through the container, which runs as root: `docker exec -i esphome sh -c 'cat >> /config/secrets.yaml'`. Back it up first, and never print it.

### What's in the YAML (map of the parts you'd edit)

- `substitutions:` pins, network settings, and `feed_url` (on `http://{{SPARK_LAN_ADDRESS}}:3033/tycho/epaper/`)
- `time:` two clocks, `sntp` (`network_time`) and `homeassistant` (`ha_time`), **both with `timezone: Europe/Amsterdam`**. A clock without a timezone gets the compile machine's timezone (spark: UTC). That global timezone can still change at runtime: the display asks one connected API client for the time, and takes over that client's timezone. Home Assistant sends Europe/Amsterdam, but an `esphome logs` session from the `esphome` container (UTC) sends `UTC0`. So the footer time doesn't use the global timezone: `refresh_epaper_display` formats it with its own `office_tz` substitution (`CET-1CEST,M3.5.0,M10.5.0/3`) through `parse_posix_tz` and `epoch_to_local_tm`. The SNTP clock has `on_time` `minutes: /1`, which sets the refresh schedule: every minute. History on 2026-12-14: every 15 minutes, then every 5, then every minute once the panel had partial refresh.
- `display:` `model: 7.50inV2p` is the **partial-refresh** driver for this panel. The script `draw_screen` draws and sends the picture, not `component.update`: the driver's own `display()` sends 48,000 bytes one by one, and kept the display busy for 2.9 s per redraw (5.3 s for a full one, measured 2026-12-15). `draw_screen` gives the same panel commands but sends blocks. After an ESPHome upgrade, compare it with `WaveshareEPaper7P5InV2P::display()`. Each redraw quietly updates only changed pixels, and every 15th redraw is a full (flashing) refresh that clears ghosting. Boot and button presses count as redraws too, but switching screens is always a quiet one. The log has a line per redraw with its timing (`Quiet redraw: … ms drawing, … ms sending, … ms panel`). The old model `7.50inv2` only does full refreshes, and ESPHome refuses `full_update_every` for it. With that model, refreshing every minute would wear the panel. Someone switched the model directly on spark at 15:25 (via the ESPHome dashboard, `full_update_every: 8`), and it was synced into the repo afterwards. If the screen goes blank or garbled after a driver change, flash the previous config back.
- `globals:` `my_prs_text`, `review_prs_text`, `claude_usage_text`, `next_meeting_text` and `meetings_text` (the feed bodies), `show_meetings` (which screen; false after a restart), `last_success_epoch` and `last_success_str` (the footer time), plus `fetch_ok` (bookkeeping).
- `script: fetch_feeds`: GETs `all.txt` and puts each part in its own global. If the call fails, `show_feed_error` puts the error in every place: `HTTP <code>` or `Feed request failed` in the tables, and for example `Claude usage: HTTP <code>` in the footer. On a 200 it sets `fetch_ok`. Then it runs `refresh_epaper_display`. Boot, the 1-minute timer and the refresh button all run it.
- `script: switch_screen`: run by the previous and next buttons. Flips `show_meetings` and redraws, without fetching. No beep: a button only beeps when its action may not visibly change the screen, like the refresh button.
- `script: refresh_epaper_display`: waits up to 10 s for a valid clock, then turns `fetch_ok` into `last_success_epoch`. Taking the time after the wait means a fetch right after boot still gets a real time. It then builds `last_success_str`: `HH:MM` if that fetch was today, otherwise `dd-mm HH:MM`. Finally it reads the sensor and redraws the screen.
- `sensor: sht4x`: temperature `filters: offset: -1.3`. Calibration happens here, and Home Assistant and the temperature page apply their own extra offsets on top.
- `font:` `myFont` = Inter 700 at 22 px (titles and climate), `smallFont` = Inter 400 at 16 px (tables and usage line), `smallBoldFont` = Inter 700 at 16 px (the footer time and the next meeting), `iconFont` = Material Design Icons at 20 px. Only the icons in its `glyphs` list are on the device; the code of the online icon is the `icon_online` substitution. Fonts are downloaded from Google Fonts at compile time. A glyph that isn't in the font (some emoji) renders as nothing.
- `display: lambda:` the C++ drawing code. It uses helper C++ lambdas (`draw_rows`, `split_rows`, `draw_meeting` and so on) with parameters passed by value, because the preview can't run references or pointers.
  - top line: "My PRs" (bold) at (12,12), `xx.x°C   yy%` aligned right at x=788, and a line at y=40
  - My PRs header `Repo / Status / PR title` at y=48, rows from y=74, 20 px apart. Columns: `x_repo=12`, `x_col2=132`, `x_title=252`, `x_end=788`.
  - one empty line plus 8 px (`section_gap = 28`), then "Review requests" (bold), header `Repo / Author / PR title` 30 px below it, rows 26 px below the header
  - rows split as described in the feed contract (budget 13). `None` for an empty table, `+N more` when cut off.
  - next meeting at y=429 with a line above it: time (bold) at x=12, icon at x=132, name at x=160, `+x` aligned right at x=788
  - meetings screen: the title of today in place of "My PRs", rows from y=48; tomorrow's title 28 px below the last row. Same columns as the next meeting.
  - on both screens: climate top right, and the footer at y=472, bottom-aligned: `claude_usage_text` on the left (replaced by `WiFi: not connected` when Wi-Fi is down), and `last_success_str` on the right in `smallBoldFont`
- The layout is covered by `preview/test/firmware.test.js`, which runs the real lambda from the YAML. Change the tests together with the layout.

### Flash a firmware change (OTA over the network)

The device must be powered on and reachable. Check with `ping $TYCHO_DISPLAY_IP` from spark and make sure port 6053 is open.

```bash
# on spark
cd $SPARK_ESPHOME_DIR
cp tycho-epaper.yaml archive/tycho-epaper.yaml.bak-$(date +%Y%m%d)   # archive/ is root-owned: if cp fails, back up into ~ instead
# edit (the file is owned by uid 1000 = $SPARK_USER, so it's editable directly), then:
docker exec esphome esphome config  /config/tycho-epaper.yaml          # validate, fast
docker exec esphome esphome compile /config/tycho-epaper.yaml          # a few minutes the first time
docker exec esphome esphome upload  /config/tycho-epaper.yaml --device $TYCHO_DISPLAY_IP
docker exec -it esphome esphome logs /config/tycho-epaper.yaml --device $TYCHO_DISPLAY_IP   # Ctrl+C stops it (needs -it)
# non-interactive: put the timeout INSIDE the container
docker exec esphome timeout 60 esphome logs /config/tycho-epaper.yaml --device $TYCHO_DISPLAY_IP
```

You can also open the ESPHome dashboard in a browser and use Edit, then Install, then Wirelessly. It does the same thing.

After a flash the device reboots and fetches the feed about 8 s after boot, so the screen updates within about 30 s. The logger level is `WARN`. Expect `Boot: always-on WiFi firmware`, `WiFi connected`, a temperature line every minute, and `Alive: WiFi up` every 5 min.

If an OTA upload fails, nothing changes: the old firmware keeps running. If a bad firmware boots but can't reach Wi‑Fi, it opens the hotspot `Epaper2 Fallback Hotspot` (password in `esphome/secrets.yaml`). The last resort is flashing over USB-C from a laptop with the ESPHome dashboard or `esphome run` and the device connected by USB.

Rollback: copy the backup YAML back and run `upload` again.

## Troubleshooting quick reference

| Screen shows | Meaning / check |
|---|---|
| Footer time is old or shows a date | It's the last time the display could reach spark, and says nothing about the age of the data. The dashboard is down, or the device is off or off Wi-Fi. A screen without power keeps its last image. Run `ping $TYCHO_DISPLAY_IP`. If the device at that IP has a randomized MAC (`ip neigh show $TYCHO_DISPLAY_IP` on spark, second hex digit 2/6/A/E), someone else took the IP and the ESP32 isn't on the network. Power-cycle the device. |
| `No update since …` | The tray app on Tycho's PC stopped pushing: PC off or asleep, no VPN, the main switch is off, or an error. Look in the tray menu, then in `debug.log`. Check by hand with `ssh spark true` and `gh auth status`. |
| `Claude usage: unavailable` | The app couldn't fetch the usage, or is rate-limited. The tray menu says which. |
| `No data yet` | The file for that table is missing or broken: `ls -l $SPARK_DASHBOARD_DIR/data/tycho/` on spark. |
| `HTTP <code>` in a table | The dashboard answered with an error. Check `docker logs sprintdashboard`. `HTTP 404` means the feeds aren't deployed. |
| `Feed request failed` | The device can't reach spark:3033. Is the container up (`docker ps | grep sprintdashboard`)? |
| `Feed request failed` everywhere, and the log shows `Failed to create socket` | The display ran out of sockets: it has only 10 (`CONFIG_LWIP_MAX_SOCKETS`), and every API client takes one. On 2026-12-14 that was 7 orphaned `esphome logs` processes in the `esphome` container, left by `timeout … docker exec …`, which only stops the client on spark. They also set the device timezone to UTC. Count them: `docker exec esphome sh -c 'awk "NR>1 && \$3 ~ /^<HEX>:17A5/ && \$4 == \"01\"" /proc/net/tcp | wc -l'` (`17A5` is port 6053; `<HEX>` is `$TYCHO_DISPLAY_IP` with its four numbers in reverse order, each as two hex digits). Stop the leftover `esphome logs` processes in that container, and always use `docker exec -it …` or `docker exec esphome timeout N esphome logs …`. |
| `None` in a table | The feed works and there's nothing to list (no open or merged-today PRs, or no pending review requests), or they are all in `data/tycho/ignored.json`. |
| Wrong person's PRs | `github.epaperLogin` in the tray app's settings. |
| Temperature missing | The SHT4x read failed. Check the firmware logs (`epaper_climate`). |

The office temperature on `$TEMPERATURE_PAGE` comes from Home Assistant reading this device's sensor and pushing it every minute. When the device is off, that reading freezes too.

## After a change

Commit the change in this repo (or in ClaudeUsageScreen for the tray app), so git matches what's live. Tell the team what changed, and add a short note in this skill if behaviour changed (a new env var, a new column).
