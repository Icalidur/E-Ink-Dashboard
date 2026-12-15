# E-paper screen preview

Shows how the office e-paper screen will look, drawn from the real
`esphome/epaperoffice.yaml`, in a web page on this PC. Nothing is sent to
spark or the device.

## Start

```powershell
cd preview
docker compose up --build -d
```

Open http://localhost:8080 (only reachable from this PC). Stop it with `docker compose down`. A successful `deploy\deploy.ps1` run stops it too (add `-KeepPreview` to keep it).

Without Docker: `npm install` then `npm start` (needs Node 20+).

## Use

- Edit `esphome/epaperoffice.yaml` (the `display:` lambda, fonts) and save:
  the page redraws within about a second.
- **PR feeds**: the screen draws two feeds, *My PRs* and *Review requests*.
  The source picks where both come from:
  - *Sample files*: `preview/samples/my-prs.txt`,
    `preview/samples/review-requests.txt` and `preview/samples/claude-usage.txt`
    (the footer line), which also redraw on save.
  - *Local sprintdashboard*: `http://localhost:3033/tycho/epaper/<feed>.txt`, for
    testing feed changes before they go to spark.
  - *Live on spark*: the real feeds. Needs `SPARK_ADDRESS` in `../.env`, see
    `../.env.example`.
  If a feed fails, its table shows what the device would show
  (`HTTP 502`, `Feed request failed`) and the reason is shown under it.
- **Device values** set temperature, humidity (empty = failed sensor read),
  the last successful fetch time as the device would format it, and Wi-Fi
  status.

### A local sprintdashboard

It shows the data files in `sprintdashboard/data/tycho/` (ignored by git). Copy them from spark, then start it
on the port the preview expects:

```powershell
cd sprintdashboard
npm ci
scp "user@spark.example:/home/user/sprintdashboard/data/tycho/*.json" (New-Item -ItemType Directory -Force data/tycho)
$env:PORT = 3033; npm start
```

After 10 minutes it shows the copied data as out of date, like the real one would. Copy again for fresh data.

## How it works and its limits

The page converts the C++ display lambda to JavaScript (`public/translate.js`)
and runs it against a canvas version of ESPHome's `it` object
(`public/render.js`), then turns every pixel black or white.

- It is close to the panel, not pixel-exact: the browser renders the Inter
  font slightly differently than ESPHome does.
- Only Inter is bundled. Other font families are drawn with Inter.
- It understands the C++ the current lambda uses plus common extras
  (`printf`, rectangles, circles, `std::string` methods), and keeps C++ rules
  that change the picture: integer variables, integer division and `(int)`
  casts truncate, `find()` misses are `npos`, `snprintf` respects the buffer
  size, coordinates are whole pixels. Unknown methods, templates, pointers
  and character arithmetic give an error (with the YAML line) instead of a
  picture; extend `translate.js` for them.
- Integer division is only detected when both sides are visibly integers
  (int literals, `int` variables, `.size()`); an `int` variable declared with
  the same name as a `float` elsewhere is an error.
- Characters missing from the firmware's font glyph set are blank on the
  real panel but still drawn here.

The real test is still the panel after an OTA flash (see the
`epaper-display-update` skill).

## Tests

```powershell
npm test
```
