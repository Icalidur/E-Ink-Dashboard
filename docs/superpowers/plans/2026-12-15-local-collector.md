# Local collector Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The ClaudeUsageScreen tray app gathers GitHub data with Tycho's own login and pushes JSON files to spark; the dashboard only reads those files; all of InkScreenDisplay moves into ClaudeUsageScreen.

**Architecture:** `SparkSync` is the on/off controller. When on, it owns a `SparkPusher` (one ssh at a time, newest version per file wins) and a `GatherEngine` (one independent loop per `IGatherSource`). The dashboard gets a `sources.js` reader and loses all GitHub code.

**Tech Stack:** .NET 8 WPF + xUnit, `gh` CLI, Windows OpenSSH, Node 20 + Express + node:test, ESPHome YAML.

**Spec:** `docs/superpowers/specs/2026-12-15-local-collector-design.md`

**Where:** a new branch of ClaudeUsageScreen. Paths below are relative to its root.

## Global Constraints

- Main switch `sparkPush.enabled`, default `false`. Off: no source created, no `gh` or `ssh` process, nothing pushed, Claude usage included.
- No token, password or key in a pushed file, a dashboard file, a log or git.
- Interval 2 minutes per source. Out of date: `fetchedAt` more than 10 minutes old.
- Files: `my-prs.json`, `review-requests.json`, `web-prs.json`, `release-prs.json` (envelope `source`, `fetchedAt`, `data`), and `claude-usage.json` in its current format.
- Defaults: `host` `spark`, `remoteDir` `/home/user/sprintdashboard/data`, `releasePrefix` `release/`; the logins and the organisation come from the settings.
- Feed and API addresses don't change. No Jira code. Nothing on spark, the display or the installed app changes in this plan; that's the switch-over, with Tycho's OK per step.

## Review Focus

1. ssh dies or is cancelled halfway: the live file on spark must stay the previous complete version (Task 1).
2. PR titles with `é`, `–` or emoji must arrive unchanged (Task 1 for the push, Task 2 for `gh` output).
3. A typo in the hand-edited `settings.json`: the file must not be lost when the app saves (Task 3).
4. Switching off during a running collect: no push may follow (Task 3).
5. The PC clock is ahead of spark's: data counts as fresh, not broken (Task 5).

---

### Task 1: Process runner and pusher

**Files:**
- Create: `Services/ProcessRunner.cs`, `Services/SparkPusher.cs`
- Modify: `Services/DebugLog.cs`
- Test: `ClaudeUsageScreen.Tests/ProcessRunnerTests.cs`, `SparkPusherTests.cs`, `DebugLogTests.cs`

**Interfaces (produces):**
- `record ProcessResult(int ExitCode, string StdOut, string StdErr)`
- `interface IProcessRunner { Task<ProcessResult> RunAsync(string fileName, IReadOnlyList<string> args, string? stdin, IReadOnlyDictionary<string,string>? env, TimeSpan timeout, CancellationToken ct); }`. stdin/stdout are UTF-8 without BOM. Timeout throws `TimeoutException`; cancel throws `OperationCanceledException`; both kill the process tree.
- `SparkPusher(string host, string remoteDir, IProcessRunner runner, CancellationToken ct)`, `void Enqueue(string name, string json)`, `event Action<string, string?>? Completed` (name, error or null), `Task WhenIdle()`
- `static string SparkPusher.BuildRemoteCommand(string remotePath, int byteCount)`
- `DebugLog.Error(string)`: always written. `DebugLog.Write` stays opt-in. `internal static void Append(string path, string line, long maxBytes)` moves a full log to `<path>.old`. Cap 1 MB.

- [ ] Write tests: UTF-8 round trip through a real process; timeout kills; remote command is `mkdir … && cat > tmp && [ "$(wc -c < tmp)" -eq N ] && mv …` with the UTF-8 byte count; tilde and quote escaping as before; two enqueues of one name while a push runs send only the newest; pushes never overlap; non-zero exit reports stderr; nothing runs after cancel; log rotates at the cap.
- [ ] Run `dotnet test ClaudeUsageScreen.Tests`: fails to compile. Implement. Run again: passes.
- [ ] Check the remote command in a real POSIX shell: full input replaces the file, cut-off input leaves the old one.
- [ ] Commit.

### Task 2: Sources

**Files:**
- Create: `Services/Gather/IGatherSource.cs`, `GitHubSearch.cs`, `GitHubSources.cs`, `GatherEngine.cs`
- Test: `ClaudeUsageScreen.Tests/GitHubSearchTests.cs`, `GatherEngineTests.cs`

**Interfaces (produces):**
- `interface IGatherSource { string Name { get; } string Label { get; } TimeSpan Interval { get; } Task<JsonObject> CollectAsync(CancellationToken ct); }`
- `GitHubSearch(IProcessRunner runner, string account)`, `Task<GitHubSearchResult> SearchAsync(string query, CancellationToken ct)`, `record GitHubSearchResult(string Login, IReadOnlyList<JsonObject> PullRequests)`: mapped PRs with the fields of today's `mapPr()`
- `static IReadOnlyList<IGatherSource> GitHubSources.Create(GitHubSettings s, IProcessRunner runner, Func<DateTimeOffset> now)`
- `GatherEngine(IReadOnlyList<IGatherSource> sources, Action<string,string> push, Action<string,string?> report, Func<DateTimeOffset> now, Func<TimeSpan,CancellationToken,Task> delay)`, `Task RunAsync(CancellationToken ct)`

`gh` is called as `gh auth token --user <account>`, then `gh api graphql --input -` with the JSON body on stdin and `GH_TOKEN` in the environment. The GraphQL query is copied from `server.js`. At most 10 pages.

- [ ] Write tests: paging passes `endCursor`; PR mapping (merged becomes `MERGED`, no decision becomes `NO_REVIEW`, missing author becomes `—`, missing name becomes empty); token in the environment, not in arguments, and removed from error messages; the exact query strings per source, with the local date; release filter on base branch; envelope has `source`, `fetchedAt`, `data`; failed collect pushes nothing and reports the error; one failing source doesn't stop another; a source's runs don't overlap.
- [ ] Run: fails. Implement. Run: passes. Commit.

### Task 3: Settings, main switch, usage publisher

**Files:**
- Create: `Services/SparkSync.cs`, `Services/UsagePublisher.cs`, `Services/GitHubSettings.cs`, `Services/SparkPushSettings.cs`
- Delete: `Services/SparkPublisher.cs`
- Modify: `Services/AppSettings.cs`
- Test: `ClaudeUsageScreen.Tests/SparkSyncTests.cs`, `AppSettingsTests.cs`; move the `PublishedUsage` tests to `PublishedUsageTests.cs`

**Interfaces (produces):**
- `SparkSync(SparkPushSettings spark, GitHubSettings gitHub, WeeklyPaceSettings pace, IProcessRunner runner, …)`, `bool IsOn`, `void SetEnabled(bool on)`, `IReadOnlyList<SourceStatus> Statuses`, `UsagePublisher Usage`, `Dispose()`
- `record SourceStatus(string Name, string Label, DateTimeOffset? LastSuccess, string? Error)`
- `UsagePublisher`: `OnUpdated(UsageSnapshot)`, `OnFailed(string)`, `OnBackoffChanged(DateTimeOffset?)`. It remembers the latest state while off, and publishes it when switched on.
- `AppSettings.Load(string? path = null)`. A file that can't be parsed is copied to `settings.json.invalid`.

- [ ] Write tests: off means the runner is never called, also after usage updates; on starts four sources and pushes the usage; off during a collect gives no push; on again works; `github.enabled: false` pushes only usage; defaults; the old settings file with `remotePath` keeps `enabled: true`; a broken file is kept as `.invalid`. An error is logged once until it changes.
- [ ] Run: fails. Implement. Run: passes. Commit.

### Task 4: Tray menu

**Files:** Modify `App.xaml.cs`, `ClaudeUsageScreen.csproj` (version 0.2.0)

- [ ] Wire `SparkSync` to `UsageService`; dispose it on exit.
- [ ] Add the checkable item "Gather and push to spark" (saves the setting, applies right away) and, when on, one disabled line per source: `My PRs: 14:05` or `My PRs: <error>`. Refresh the lines when the menu opens.
- [ ] `dotnet build -c Release`: no warnings. Commit.

### Task 5: Move the files, dashboard reads files

**Files:**
- Create: `sprintdashboard/`, `esphome/`, `preview/`, `deploy/`, `docs/`, `.claude/skills/` (copied), `sprintdashboard/sources.js`, `sprintdashboard/app.js`, `esphome/secrets.yaml` (ignored)
- Modify: `.gitignore`, `.gitattributes`, `ClaudeUsageScreen.csproj` (exclude the folders), `esphome/epaperoffice.yaml`, `sprintdashboard/{server.js,epaper.js,package.json,Dockerfile,docker-compose.yml,public/index.html}`
- Test: `sprintdashboard/test/{sources,app}.test.js`

**Interfaces (produces):**
- `readSource(dir, name, now = new Date())` returns `{ state: 'fresh' | 'old' | 'missing', data, fetchedAt }`
- `noUpdateSince(fetchedAt, now)` returns `No update since 14:05`, or `No update since 14-12 14:05` on another day (Amsterdam)
- `createApp({ dataDir, now })` returns the Express app; `server.js` only starts it

- [ ] Copy the tracked files without history and without `sprintdashboard/data/`. Replace the three inline values with `!secret epaperoffice_api_key`, `!secret epaperoffice_ota_password` and `!secret epaperoffice_ap_password`. Confirm that none of the values is in a file git would add. Only then commit.
- [ ] Write the dashboard tests: every feed and API with fresh, old, missing and broken files; away comes first; hidden PRs; a clock ahead counts as fresh; 503 with an error for a missing file; `outOfDate` in the API.
- [ ] Run `npm test`: fails. Implement, remove GitHub code and `dotenv`. Run: passes. Preview tests pass. Commit.

### Task 6: Deploy script, skill, READMEs

- [ ] `deploy.ps1`: add `app.js` and `sources.js` to `$FeedFiles`, update the comments about `.env` and secrets. `feed -DryRun` still works (it only reads from spark).
- [ ] Rewrite the parts of the skill, `README.md` and `preview/README.md` that describe the old flow. Add "Adding a source" to the README.
- [ ] Commit.

### Task 7: Everything together, locally

- [ ] Run the real sources against GitHub from a scratch program, writing to a local folder.
- [ ] Run the dashboard container on that folder. Compare every feed and API with live spark.
- [ ] Check the web page in a browser, with fresh and old data. Check the preview with the local dashboard.
- [ ] Repeat the secret check over all commits on the branch.
- [ ] Review of the whole branch by a fresh reviewer. Fix what's real.

## Switch-over (not part of this build; ask Tycho per step)

Steps 2 to 7 of the spec. For step 5, the three values go into spark's `secrets.yaml` through the `esphome` container, after a backup.
