// Page logic: fetch the lambda and feed, run the lambda on a canvas, and
// redraw when the YAML, the sample feed or a control changes.
import { compileLambda } from './translate.js';
import { createDisplay, threshold, COLOR_ON, COLOR_OFF, TextAlign, WIDTH, HEIGHT } from './render.js';
import { formatPrintf } from './printf.js';

const $ = (id) => document.getElementById(id);
const screen = $('screen').getContext('2d');

const state = {
  fonts: {}, // id → { family, weight, size }
  compiled: null,
  displayError: null,
  fontNotes: [],
  feeds: {
    'my-prs': { text: '', error: null },
    'review-requests': { text: '', error: null },
    'claude-usage': { text: '', error: null },
    'next-meeting': { text: '', error: null },
    meetings: { text: '', error: null },
  },
  lastDrawn: null,
};

// Only Inter (from @fontsource/inter) and the icons (from @mdi/font) are
// bundled; other families fall back to Inter.
const FONT_FILES = {
  Inter: (weight) => `inter-latin-${weight}-normal.woff2`,
  'Material Design Icons': () => 'materialdesignicons-webfont.woff2',
};
const loadedFaces = new Set();
async function loadFonts(fonts) {
  state.fontNotes = [];
  const drawFonts = {};
  for (const [id, f] of Object.entries(fonts)) {
    let family = f.family;
    if (!Object.hasOwn(FONT_FILES, family)) {
      state.fontNotes.push(`Font "${id}" uses ${family}, which the preview doesn't have; drawn with Inter.`);
      family = 'Inter';
    }
    const key = `${family}@${f.weight}`;
    if (!loadedFaces.has(key)) {
      const face = new FontFace(family, `url(/fonts/${FONT_FILES[family](f.weight)})`, { weight: String(f.weight) });
      document.fonts.add(await face.load());
      loadedFaces.add(key);
    }
    drawFonts[id] = { ...f, family };
  }
  return drawFonts;
}

async function loadDisplay() {
  const res = await fetch('/api/display');
  const body = await res.json();
  if (!res.ok) {
    state.displayError = body.error;
    return;
  }
  try {
    state.fonts = await loadFonts(body.fonts);
    state.compiled = compileLambda(body.lambda, { firstLine: body.lambdaLine });
    state.displayError = null;
  } catch (err) {
    state.displayError = err.message;
  }
}

async function loadFeed(name) {
  const source = $('source').value;
  let feed;
  try {
    const res = await fetch(`/api/feed?feed=${name}&source=${encodeURIComponent(source)}`);
    feed = await res.json();
  } catch (err) {
    feed = { text: 'Feed request failed', error: err.message };
  }
  state.feeds[name] = feed;
  $(`${name}-text`).textContent = feed.text;
  const note = $(`${name}-note`);
  note.textContent = feed.error ?? (feed.url ? `From ${feed.url}` : `From samples/${name}.txt`);
  note.classList.toggle('bad', Boolean(feed.error));
}

const loadFeeds = () => Promise.all(Object.keys(state.feeds).map(loadFeed));

const number = (input) => (input.value.trim() === '' ? NaN : Number(input.value));
const sensor = (value) => ({ state: value, has_state: () => !Number.isNaN(value) });

function deviceIds() {
  return {
    ...state.fonts,
    my_prs_text: state.feeds['my-prs'].text,
    review_prs_text: state.feeds['review-requests'].text,
    claude_usage_text: state.feeds['claude-usage'].text,
    next_meeting_text: state.feeds['next-meeting'].text,
    meetings_text: state.feeds.meetings.text,
    show_meetings: $('show-meetings').checked,
    last_success_str: $('updated').value,
    room_temperature: sensor(number($('temp'))),
    room_humidity: sensor(number($('hum'))),
  };
}

function render() {
  const errors = [];
  if (state.displayError) errors.push(state.displayError);

  if (state.compiled && !state.displayError) {
    const off = document.createElement('canvas');
    off.width = WIDTH;
    off.height = HEIGHT;
    const ctx = off.getContext('2d', { willReadFrequently: true });
    const ids = deviceIds();
    const env = {
      it: createDisplay(ctx),
      id: (name) => {
        if (!Object.hasOwn(ids, name)) {
          throw new Error(`id(${name}) isn't available in the preview. Available: ${Object.keys(ids).join(', ')}`);
        }
        return ids[name];
      },
      wifi: { is_connected: () => $('wifi').checked },
      COLOR_ON,
      COLOR_OFF,
      TextAlign,
      fmt: formatPrintf,
    };
    try {
      env.it.fill(COLOR_OFF);
      state.compiled(env);
      threshold(ctx);
      screen.drawImage(off, 0, 0);
      state.lastDrawn = new Date();
    } catch (err) {
      errors.push(`While drawing: ${err.message}`);
    }
  }

  const box = $('errors');
  box.hidden = errors.length === 0;
  box.textContent = errors.length ? `${errors.join('\n\n')}\n\nThe screen shows the last good drawing.` : '';
  const notes = state.fontNotes.length ? ` ${state.fontNotes.join(' ')}` : '';
  $('status').textContent = state.lastDrawn
    ? `Last drawn ${state.lastDrawn.toLocaleTimeString()}.${notes}`
    : `Nothing drawn yet.${notes}`;
}

const pad = (n) => String(n).padStart(2, '0');
// The firmware shows HH:MM for a fetch today, dd-mm HH:MM for an older one.
function nowText() {
  const d = new Date();
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function wire() {
  $('updated').value = nowText();
  $('now').addEventListener('click', () => { $('updated').value = nowText(); render(); });
  for (const id of ['temp', 'hum', 'updated', 'wifi', 'show-meetings']) $(id).addEventListener('input', render);
  $('source').addEventListener('change', async () => { await loadFeeds(); render(); });
  $('refetch').addEventListener('click', async () => { await loadFeeds(); render(); });
  $('zoom').addEventListener('change', () => $('frame').classList.toggle('zoom-2', $('zoom').value === '2'));

  const events = new EventSource('/api/events');
  events.addEventListener('change', async (e) => {
    const { file } = JSON.parse(e.data);
    if (file === 'display') await loadDisplay();
    else if ($('source').value === 'sample') await loadFeeds();
    else return;
    render();
  });
}

wire();
await Promise.all([loadDisplay(), loadFeeds()]);
render();
