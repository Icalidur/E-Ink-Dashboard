# Local collector: PC gathers the data, spark only shows it

Date: 2026-12-15. Status: approved by Tycho on 2026-12-15.

## Intent

Tycho's PC collects the dashboard data with the logins already on that PC, and pushes plain data
files to spark. The dashboard on spark reads only those files. Everything then lives in one
repository, `ClaudeUsageScreen`, and `InkScreenDisplay` is dropped.

Why (our reading, not stated by Tycho): no access token on spark that belongs to someone else, one
repository to maintain, and an easy way to add sources later. Tycho named Jira as an example of a
later source, and doesn't know yet what to show from it.

## Goals

1. The tray app ClaudeUsageScreen collects the GitHub data and pushes it to spark, next to the
   Claude usage it already pushes.
2. The dashboard has no GitHub token and makes no calls to GitHub.
3. The e-paper display and the web page show the same data as today.
4. A new source takes one collector class in the app plus a reader in the dashboard. The shared
   scheduling, push, file format and "out of date" handling don't change.
5. Gathering and pushing can be switched off as a whole. The app is then only the local Claude usage widget.
6. All of InkScreenDisplay's files move to ClaudeUsageScreen, without secrets in files or history.

## Non-goals

- Jira, or any other new source. No Jira code, setting, file or placeholder tab is added.
- Changes to the e-paper layout, or new tabs on the web page.
- A settings screen. Settings are edited in the JSON file.
- Moving the at-desk check or the hidden-PR list to the PC. Both stay on spark.

## Anti-goals

- A token, password or key in a pushed data file, in a file deployed to the dashboard, or in git.
- Old data that looks current.
- A failing source that stops the other sources or the usage widget.

## Current state

| Part | Today |
|---|---|
| ClaudeUsageScreen | .NET 8 WPF tray app, in its own repository. |
| Usage push | `SparkPublisher` on a branch that the installed app was built from. It pipes JSON over `ssh spark` to `data/claude-usage.json` (temp file, then rename). |
| sprintdashboard | Node/Express in Docker on spark, port 3033. Queries GitHub GraphQL with a colleague's token from `.env`. |
| E-paper feeds | `/epaper/my-prs.txt`, `/epaper/review-requests.txt` (Tycho's PRs), `/epaper/claude-usage.txt`. The device fetches them every minute. |
| Web page | `/api/prs`: PRs of the token owner. `/api/release-prs`: open PRs in the organisation that target `release/*`. `/api/ignored`, `/api/ignore`: shared hidden-PR list in `data/ignored.json`. |
| At-desk check | `presence.sh` on spark's cron writes `data/presence.json`. |
| Firmware | `esphome/epaperoffice.yaml` has the API key, OTA password and fallback hotspot password inline. |

Checked on 2026-12-15: Tycho's `gh` login returns the same PRs of the token owner as the live web page, and
the same release PRs.

## Approaches

| Approach | Trade-off |
|---|---|
| **A. Extend the tray app (chosen)** | It already runs at login, has the ssh push, settings and a tray icon. The app does more than its name says. |
| B. Separate background service | Clean split, but a second program to install, start and update. A Windows service also runs outside Tycho's login, where `gh` can't read its keyring login. |
| C. Scheduled scripts | Least code, but settings, errors and logging end up in two places. |

A was recommended. Tycho asked for ClaudeUsageScreen as the base, and corrected only the Jira part.

## Design

### Data flow

```
PC (ClaudeUsageScreen, tray app)                       spark
  Claude usage  ─┐
  my PRs         │                             data/claude-usage.json
  review requests├─ every 2 min ─ ssh ───────► data/my-prs.json            ─► sprintdashboard ─► e-paper
  web page PRs   │                             data/review-requests.json                      └► web page
  release PRs   ─┘                             data/web-prs.json
                                               data/release-prs.json
                                               data/ignored.json, presence.json  (stay spark's own)
```

### The app

- **Base:** a new branch on top of the one with the usage push, so the usage push is included.
- **Main switch:** `sparkPush.enabled`. When it's off, the app does only what the local usage widget needs: no
  source is created or run, `gh` and `ssh` are never started, and nothing is pushed, Claude usage included. This
  covers every later source too, because sources only run through the shared scheduler.
- **Tray menu:** "Gather and push to spark" switches it on or off right away and saves the setting, like the
  existing tray options. Switching off stops the timers, drops what's waiting and cancels a running collect or
  push. The status lines per source only show when it's on.
- **Per source:** with the main switch on, each source group has its own `enabled` (now only `github`).
- **A source** has a name (also its file name), an interval and a "collect" step that returns its data
  as JSON. One scheduler runs all registered sources, each independently. Runs of one source never overlap.
- **GitHub sources:** four, all using one shared GitHub search client that calls `gh api graphql`.
  They use today's queries, so the results stay the same:

  | File | Query |
  |---|---|
  | `my-prs.json` | Tycho: open, plus merged today (PC's local date) |
  | `review-requests.json` | open, review requested from Tycho |
  | `web-prs.json` | the colleague: open, plus merged today |
  | `release-prs.json` | open in the organisation, base branch starts with `release/` |

- **Account:** the app asks `gh auth token --user <account>` and passes the token to the child process
  in its environment (`GH_TOKEN`). The result doesn't depend on which `gh` account is active. The token
  stays in memory: it's never logged, written or pushed.
- **Push:** the existing ssh push, made reusable for any file. One shared queue, so there's one ssh
  connection at a time, and only the newest version of each file waits.
- **Usage:** keeps its own refresh, rate-limit back-off and file format.
- **Failure:** a failed collect or push is retried at the next interval. Failures are always written to
  `%APPDATA%\ClaudeUsageScreen\debug.log`, capped in size (today the log only exists with `CUS_DEBUG=1`). Nothing is pushed
  for a failed collect, so spark keeps the last good data and its age shows. The tray menu gets one
  line per source: last success time, or the error.
- **Sleep, VPN off, Claude desktop app closed:** collecting doesn't depend on the widget being visible.
  After sleep it continues at the next timer tick.

### File format

PR files share one envelope, which later sources use too:

```json
{
  "source": "my-prs",
  "fetchedAt": "2026-12-15T10:02:11+01:00",
  "data": { "login": "octocat", "prs": [ /* same PR objects as mapPr() makes today, without "ignored" */ ] }
}
```

`claude-usage.json` keeps its current format, because the installed app and live dashboard already use it.
The PC sends raw values. Labels, sorting, truncating and hiding PRs stay in the dashboard, so wording
changes don't need an app update.

### Settings and secrets

Settings stay in `%APPDATA%\ClaudeUsageScreen\settings.json`. That's outside the repository, so it can't be
committed. The `sparkPush` block gets:

| Setting | Default |
|---|---|
| `enabled` | `false`: a new install only shows usage. Tycho's settings file already says `true`, so it stays on there. |
| `host` | `spark` (as today) |
| `remoteDir` | `/home/user/sprintdashboard/data` (replaces `remotePath`; an old `remotePath` is ignored) |

A new `github` block has `enabled` (`true`, only used when the main switch is on), `account`, `epaperLogin`, `webLogin`,
`org` and `releasePrefix` (`release/`).

No setting is a secret today, because `gh` and the Claude login keep their own. A later source that needs a
token reads it from this same file. As a safety net, `.gitignore` gets `settings.json`, `.env` and `secrets.yaml`.

### The dashboard

- `server.js` loses the GitHub code, `GITHUB_TOKEN`, `GITHUB_ORG`, `RELEASE_BRANCH_PREFIX` and
  `EPAPER_PR_AUTHOR`. `docker-compose.yml` loses `env_file`. The `dotenv` package goes.
- One helper reads a source file and returns its data and age. Addresses and response formats stay the
  same, so the firmware and the web page keep working. `generatedAt` gets the file's `fetchedAt`.
- **Out of date** means `fetchedAt` is more than 10 minutes old:

  | Where | Out of date | File missing or broken |
  |---|---|---|
  | PR feeds | `No update since 14:05` (with date if not today) instead of the table | `No data yet` |
  | Usage line | `Claude usage: no update since 14:05` | `Claude usage: unavailable` (as today) |
  | Web page | list stays visible, "updated 14:05 (out of date)" in the header | error message, HTTP 503 |

  Feeds answer 200 with that text, because the firmware prints a line without `|` across the full width.
  Times are Amsterdam time.
- The time at the bottom right of the display keeps meaning "last time the display reached spark". It no
  longer freezes when GitHub fails, so the age of the data is shown in the tables and the usage line instead.
  Changing that would need a firmware change.
- When nobody is at the desk, the display shows what it shows today. That check comes first.

### The repository

- InkScreenDisplay's folders keep their names under the ClaudeUsageScreen root: `sprintdashboard/`,
  `esphome/`, `preview/`, `deploy/`, `docs/`, `.claude/skills/epaper-display-update/`. The C# project excludes them.
- They're copied as files, in new commits. The old history isn't imported, because it contains the
  firmware secrets.
- The three inline values in `epaperoffice.yaml` become `!secret` names. The values go into the git-ignored
  `esphome/secrets.yaml` on the PC, and into spark's existing `secrets.yaml` (written through the `esphome`
  container, which runs as root, after a backup). Spark compiles the firmware, so this is the one place
  where secrets stay on spark.
- Before the first commit and before the first push, a check confirms that none of the three values
  appears in any tracked file.
- The skill and READMEs are updated to the new location and data flow.

### Switching over

Each step that changes spark or the device asks Tycho first.

1. Build and test everything locally, with the dashboard reading local data files.
2. Install the new app. It starts pushing the four new files; the old dashboard ignores them.
3. Compare the new files with the live output.
4. Tell the colleague about the change: their tab will depend on Tycho's PC. Then deploy the dashboard and check
   all feeds and both web tabs.
5. Add the firmware secrets on spark and deploy the firmware config.
6. Remove the old token from spark, so it can be revoked.
7. Merge to `main` in ClaudeUsageScreen. Delete InkScreenDisplay only after Tycho confirms.

Rollback before step 6: restore the dashboard backup that `deploy.ps1` makes.

## Changed after approval (2026-12-15)

Tycho asked to move all data files to `data/tycho/` and to put every dashboard address under `/tycho/`. This
replaces the paths above, for `ignored.json` and `presence.json` too, and changes the switch-over:

- Once the new app is installed, the old dashboard no longer gets usage updates, because it reads the old
  folder. So steps 2 to 5 belong together, on one day.
- With step 4, spark's `ignored.json` is copied to `data/tycho/` before the new container starts.
- The display's firmware has the new addresses. Between steps 4 and 5 it shows `HTTP 404`, so the firmware
  is flashed right after the dashboard is deployed.
- The web page moves to `/tycho/`.
- After the switch-over, the old files in `data/` can go.

Later that day Tycho asked to push only what the display uses, and to remove the web page. So `web-prs.json`,
`release-prs.json`, the web page, its API and the fields only they used are gone. PRs are hidden by editing `data/tycho/ignored.json` on spark. Where the text above mentions the web
page, it no longer applies.

The at-desk check is renamed to `tycho-presence` (`tycho-presence.sh`, and the tag in the crontab), and writes to
`data/tycho/`. The list of hidden PRs (`ignored.json`) starts empty.

GitHub is gathered and pushed every minute instead of every 2, from start to start. Claude usage stays at 2 minutes,
because its endpoint is rate-limited.

The setup is prepared for more displays. Each has a name that keeps its data, addresses, code, at-desk check and
firmware apart. `epaper.js` became `tycho-epaper.js`; what all displays share is in `feeds.js` and `presence.sh`. The
tray app no longer has Tycho's folder and login as defaults. See "Adding a display" in `InkScreenDisplay/README.md`.

**Rolled out on 2026-12-15:** the app, the at-desk check, the dashboard and the firmware. The old files in `data/`
are gone.

Tycho also asked for a strict split of the repository: `GUI/` holds everything of the tray app, and
`InkScreenDisplay/` everything of the dashboard and the display. Only files about both stay in the root. Paths in
this document and in the plan are from before that split.

In the end Tycho asked to split the two repositories again. The tray app went back to ClaudeUsageScreen, and the
dashboard, firmware, preview and deploy script to InkScreenDisplay. They only share the data files.

Before the dashboard repo went to a public GitHub repository, all addresses, paths, names and other details of the
real setup were taken out. They are in a git-ignored `.env`, and `deploy.ps1` fills them in. Tests and samples use
made-up data.

## Consequences

- When Tycho's PC is off, asleep or off the network, or the main switch is off, all PR data and the usage line
  on spark stop updating, including the web page. After 10 minutes they show as out of date.
- The web page shows only PRs that Tycho's GitHub login can see.

## Testing

- **App (xUnit):** search paging, PR mapping, the account's token passed on but never logged, one failing
  source doesn't stop another, nothing pushed after a failed collect, newest version wins in the queue,
  settings defaults and old settings files. With the main switch off: no `gh` or `ssh` process starts and the
  usage widget still updates. Switching on and off while running works without a restart.
- **Dashboard (node:test):** each feed and API with fresh, old, missing and broken files, and at-desk first.
- **End to end:** the comparison in step 3, then the real display.

## Left to the builder

Class and file names, how the tray status lines look, how the shared push queue is built, commit split.
