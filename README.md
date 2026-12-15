# InkScreenDisplay

The dashboard on spark and the e-paper displays on people's desks. It only shows the data files that a tool
on someone's own PC pushes to spark, and has no logins of its own. For Tycho that tool is the tray app in the
**ClaudeUsageScreen** repo. The two repos only share the data files.

```
PC of <name>  --ssh-->  spark: data/<name>/*.json  -->  /<name>/epaper/*.txt  -->  display of <name>
```

Everything of a display is kept apart by its name. There's one now: `tycho`.

| Folder | What |
|---|---|
| `sprintdashboard/` | the dashboard (Node, in Docker on spark): the feeds of each display, at `http://spark.example:3033/<name>/epaper/` |
| `esphome/` | firmware config per display. The passwords are in `esphome/secrets.yaml`, which git ignores. |
| `preview/` | shows on this PC what the display will look like ([README](preview/README.md)) |
| `deploy/` | `deploy.ps1` puts dashboard and firmware changes live |
| `docs/` | designs and plans of the display |
| `.env.example` | the settings of your own setup, to copy to `.env` |

## Set up

Addresses, paths and passwords of the real setup aren't in this repo. Make your own copies, which git ignores:

```powershell
Copy-Item .env.example .env        # addresses and paths, explained in the file
```

`esphome/secrets.yaml` holds the passwords: the `!secret` names in the firmware files, such as `epaperoffice_api_key`.

The deploy script fills in the values: `{{NAME}}` in a file becomes the value of `NAME` from `.env`. The files in
the repo never change, and a missing value stops the deploy. The examples below use made-up values, such as
`user` and `spark.example`.

## Test

```powershell
cd sprintdashboard; npm ci; npm test
cd ../preview; npm ci; npm test
```

## Deploy

In this folder. `-DryRun` only shows what would change.

```powershell
.\deploy\deploy.ps1 feed -DryRun
.\deploy\deploy.ps1 firmware -DryRun
```

For another display than Tycho's, add `-Display <name>` to `firmware`.

## Adding a display

For a display called `maria` (small letters, digits and `-`):

1. **Data.** Maria's PC pushes to `data/maria/` on spark, with Maria's own logins. With the tray app: set
   `sparkPush.remoteDir` to `/home/user/sprintdashboard/data/maria`, see "Settings" in the README of the ClaudeUsageScreen repo.
   Another tool works too, as long as it replaces a file in one go (write a temp file, then rename) and uses this
   format, where `fetchedAt` is when the data was gathered:

   ```json
   { "fetchedAt": "2026-12-15T10:02:11+01:00", "data": { } }
   ```

   Maria needs ssh access to spark. Never put a token or password in a data file: the feeds are open to everyone
   on the network.
2. **Feeds.** Add `sprintdashboard/maria-epaper.js`, with `tycho-epaper.js` as the example, and add it to `DISPLAYS`
   in `app.js`. For the same PR tables, import the `format…` functions from `tycho-epaper.js`. A feed is plain text
   of at most 16 KB. A line with `|` becomes a table row, and a line without it goes across the table.
3. **At-desk check** (optional). Add `sprintdashboard/maria-presence.sh` like `tycho-presence.sh`, with
   `{{MARIA_DESK_MAC}}`: the MAC address of the network adapter at that desk. Put the value in `.env`, and add the
   line from the script to the crontab on spark. Without it the display
   always shows the data.
4. **Firmware.** Copy `esphome/tycho-epaper.yaml` to `esphome/maria-epaper.yaml` and change the `name` and
   `friendly_name`, `wifi_static_ip` (`{{MARIA_DISPLAY_IP}}`, with the value in `.env`), the three feed addresses, the hotspot's `ssid` and the three `!secret` names.
   Put the new secrets in `esphome/secrets.yaml` and in `secrets.yaml` on spark. Use new values: don't share
   passwords between displays.
5. **Deploy.** Add the display to `$Displays` in `deploy/deploy.ps1`, then run `feed`. Flash a new device over USB the
   first time. After that, `firmware -Display maria` works over the network.

To see it in the preview: `$env:DISPLAY_NAME = 'maria'; $env:CONFIG_FILE = 'maria-epaper.yaml'` before
`docker compose up --build -d`. The preview knows Tycho's three feeds; other feeds have to be added there.

Everything else, such as changing the layout and solving problems, is in
`.claude/skills/epaper-display-update/SKILL.md`.
