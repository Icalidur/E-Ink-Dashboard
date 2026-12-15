// Reads an ESPHome YAML config and pulls out what the preview needs:
// the display lambda (C++ source), the font definitions and the panel model.
import { parseDocument, LineCounter, isMap, isSeq } from 'yaml';

// ESPHome tags. The preview only needs their text, so each one resolves to
// the plain scalar value.
const SCALAR_TAGS = ['!secret', '!lambda', '!include', '!env_var', '!extend', '!remove'].map((tag) => ({
  tag,
  resolve: (value) => value,
}));

const ESPHOME_DEFAULT_FONT_SIZE = 20;

export function loadDisplayConfig(yamlText) {
  const lineCounter = new LineCounter();
  const parsed = parseDocument(yamlText, { customTags: SCALAR_TAGS, prettyErrors: true, lineCounter });
  if (parsed.errors.length) throw new Error(`YAML error: ${parsed.errors[0].message}`);
  const doc = parsed.toJS();
  if (!doc || typeof doc !== 'object') throw new Error('YAML error: the file is empty');

  const displays = [].concat(doc.display ?? []);
  const index = displays.findIndex((d) => d && typeof d.lambda === 'string');
  if (index === -1) throw new Error('No display lambda found in the YAML (display: ... lambda: |-)');
  const display = displays[index];

  return {
    lambda: applySubstitutions(display.lambda, doc.substitutions ?? {}),
    lambdaLine: lambdaStartLine(parsed, index, lineCounter),
    fonts: readFonts(doc.font),
    model: String(display.model ?? ''),
  };
}

// The YAML line of the lambda's first line of code. A block scalar (|-) starts
// on the line after its indicator.
function lambdaStartLine(parsed, index, lineCounter) {
  const section = parsed.get('display', true);
  const path = isSeq(section) ? [index, 'lambda'] : isMap(section) ? ['lambda'] : null;
  const node = path && section.getIn(path, true);
  if (!node?.range) return undefined;
  const { line } = lineCounter.linePos(node.range[0]);
  return /^BLOCK_/.test(node.type ?? '') ? line + 1 : line;
}

function applySubstitutions(text, subs) {
  return text.replace(/\$\{(\w+)\}|\$(\w+)/g, (match, a, b) => {
    const key = a ?? b;
    return Object.hasOwn(subs, key) ? String(subs[key]) : match;
  });
}

function readFonts(fontSection) {
  const fonts = {};
  for (const f of [].concat(fontSection ?? [])) {
    if (!f || !f.id) continue;
    fonts[f.id] = { ...parseFontFile(f.file), size: Number(f.size ?? ESPHOME_DEFAULT_FONT_SIZE) };
  }
  return fonts;
}

// "gfonts://Inter@700" or { type: gfonts, family: Inter, weight: 700 }.
// { type: web, url: .../materialdesignicons-webfont.ttf } is the icon font.
// Anything else (a local .ttf) has no family the browser knows.
function parseFontFile(file) {
  if (typeof file === 'string') {
    const m = /^gfonts:\/\/([^@]+)(?:@(\w+))?$/.exec(file.trim());
    if (m) return { family: m[1], weight: parseWeight(m[2]) };
    return { family: 'sans-serif', weight: 400 };
  }
  if (file && file.type === 'gfonts') {
    return { family: String(file.family), weight: parseWeight(file.weight) };
  }
  if (file && file.type === 'web' && /\/materialdesignicons-webfont\.ttf$/.test(file.url)) {
    return { family: 'Material Design Icons', weight: 400 };
  }
  return { family: 'sans-serif', weight: 400 };
}

function parseWeight(w) {
  if (w === undefined || w === null) return 400;
  if (w === 'regular') return 400;
  if (w === 'bold') return 700;
  return Number(w);
}
