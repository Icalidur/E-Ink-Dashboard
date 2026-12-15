// Translates the small subset of C++ used in ESPHome display lambdas into
// JavaScript, so the browser can run the drawing code from the YAML as-is.
//
// The translation is a set of rewrites on the code between string literals,
// plus the C++ rules that would otherwise silently change the picture:
// integer variables, integer division and casts truncate; find() misses are
// npos; snprintf respects the buffer size. Anything it does not recognise
// must fail loudly (TranslateError), never produce a quietly different picture.

export class TranslateError extends Error {
  constructor(message, line, firstLine) {
    let where = '';
    if (line && firstLine) where = `Line ${line} of the display lambda (YAML line ${firstLine + line - 1}): `;
    else if (line) where = `Line ${line}: `;
    super(where + message);
    this.name = 'TranslateError';
    this.line = line;
  }
}

// String helpers with C++ semantics, called by the translated code.
// find()/rfind() return Infinity for npos, so `p < s.size()` stays false.
const STRING_HELPERS = {
  __find(needle, pos = 0) {
    const i = this.indexOf(needle, pos);
    return i < 0 ? Infinity : i;
  },
  __rfind(needle, pos) {
    const i = pos === undefined ? this.lastIndexOf(needle) : this.lastIndexOf(needle, pos);
    return i < 0 ? Infinity : i;
  },
  __empty() {
    return this.length === 0;
  },
};
for (const [name, fn] of Object.entries(STRING_HELPERS)) {
  if (!Object.hasOwn(String.prototype, name)) {
    Object.defineProperty(String.prototype, name, { value: fn, configurable: true, writable: true });
  }
}

const INT_TYPES = 'int|long|short|size_t|unsigned|signed|uint8_t|uint16_t|uint32_t|uint64_t|int8_t|int16_t|int32_t|int64_t';
const OTHER_TYPES = 'float|double|bool|char|auto|std::string';
// A C++ type as written in a declaration.
const TYPE = `(?:const\\s+)?(?:(?:unsigned|signed)\\s+)?(?:std::string|auto|char|float|double|bool|${INT_TYPES})\\b(?:\\s+(?:int|long)\\b)?`;
const IS_INT_TYPE = new RegExp(`^(?:const\\s+)?(?:(?:unsigned|signed)\\s+)?(?:${INT_TYPES})\\b`);

// Methods the translated code may call. Anything else is an error, because
// a C++ method with a JavaScript namesake (replace, insert...) would
// otherwise run with a different meaning.
const IT_METHODS = [
  'print', 'printf', 'line', 'fill', 'clear', 'draw_pixel_at', 'rectangle', 'filled_rectangle',
  'circle', 'filled_circle', 'horizontal_line', 'vertical_line', 'get_width', 'get_height',
];
const ALLOWED_METHODS = new Set([
  ...IT_METHODS,
  'is_connected', 'has_state',
  '__find', '__rfind', '__empty', 'at', 'substr', 'slice', 'repeat',
  'trunc', 'abs', 'min', 'max', 'round', 'floor', 'ceil', 'sqrt', 'pow', 'sin', 'cos',
]);

// Split the source into code and literal pieces. Comments are replaced by
// whitespace with the same number of newlines, so line numbers stay right.
function split(cpp) {
  const literals = [];
  let code = '';
  let i = 0;
  while (i < cpp.length) {
    const c = cpp[i];
    const next = cpp[i + 1];
    if (c === '/' && next === '/') {
      while (i < cpp.length && cpp[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && next === '*') {
      const end = cpp.indexOf('*/', i + 2);
      const stop = end === -1 ? cpp.length : end + 2;
      code += cpp.slice(i, stop).replace(/[^\n]/g, '');
      i = stop;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < cpp.length && cpp[j] !== c && cpp[j] !== '\n') j += cpp[j] === '\\' ? 2 : 1;
      literals.push(cpp.slice(i, j + 1));
      code += `\u0001${literals.length - 1}\u0001`;
      i = j + 1;
      continue;
    }
    code += c;
    i++;
  }
  return { code, literals };
}

const lineAt = (text, index) => text.slice(0, index).split('\n').length;

function defaultFor(type) {
  if (/std::string|char/.test(type)) return '""';
  if (/bool/.test(type)) return 'false';
  if (/auto/.test(type)) return 'undefined';
  return '0';
}

// Index just past the bracket that closes the one at `open`.
function matchForward(text, open) {
  const pairs = { '(': ')', '[': ']', '{': '}' };
  const close = pairs[text[open]];
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === text[open]) depth++;
    else if (text[i] === close && --depth === 0) return i + 1;
  }
  return text.length;
}

// Index of the bracket that opens the one closing at `close`.
function matchBackward(text, close) {
  const pairs = { ')': '(', ']': '[' };
  const open = pairs[text[close]];
  let depth = 0;
  for (let i = close; i >= 0; i--) {
    if (text[i] === text[close]) depth++;
    else if (text[i] === open && --depth === 0) return i;
  }
  return 0;
}

// The operand starting at `start`: a parenthesised expression, or a name,
// number or literal followed by .member, (call) and [index] parts.
function operandEnd(text, start) {
  let i = start;
  if (text[i] === '-' || text[i] === '+') i++;
  if (text[i] === '(') return matchForward(text, i);
  const m = /^(?:[A-Za-z_]\w*|\d+(?:\.\d*)?|\u0001\d+\u0001)/.exec(text.slice(i));
  if (!m) return i;
  i += m[0].length;
  for (;;) {
    if (text[i] === '(' || text[i] === '[') i = matchForward(text, i);
    else if (text[i] === '.' && /[A-Za-z_]/.test(text[i + 1] ?? '')) {
      i++;
      while (/\w/.test(text[i] ?? '')) i++;
    } else return i;
  }
}

function operandStart(text, end) {
  let i = end;
  for (;;) {
    if (text[i - 1] === ')' || text[i - 1] === ']') i = matchBackward(text, i - 1);
    else if (/[\w.\u0001]/.test(text[i - 1] ?? '')) {
      while (/[\w.\u0001]/.test(text[i - 1] ?? '')) i--;
    } else return i;
  }
}

// Does this expression only combine integers? (int literals, int variables,
// .length, results of Math.trunc or of a lambda returning int, and
// + - * / % with parentheses)
function isIntExpr(text, intNames, intFuncs = new Set()) {
  const tokens = text.match(/Math\.trunc|[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*|\d+\.\d*|\.\d+|\d+|\u0002|\S/g) ?? [];
  for (let k = 0; k < tokens.length; k++) {
    const t = tokens[k];
    if (t === 'Math.trunc' || (intFuncs.has(t) && tokens[k + 1] === '(')) {
      // skip the call's arguments: its result is an integer whatever they are
      let depth = 0;
      for (k++; k < tokens.length; k++) {
        if (tokens[k] === '(') depth++;
        else if (tokens[k] === ')' && --depth === 0) break;
      }
      continue;
    }
    if (/^\d+$/.test(t) || intNames.has(t) || /\.length$/.test(t) || /^[-+*%()\u0002]$/.test(t)) continue;
    return false;
  }
  return tokens.length > 0;
}

// a / b → Math.trunc(a / b) when both sides are integer expressions.
function truncateIntDivision(js, intNames, intFuncs) {
  let out = js;
  for (;;) {
    const i = out.search(/\/(?!=)/);
    if (i === -1) break;
    const leftEnd = /\s*$/.exec(out.slice(0, i)).index;
    const leftStart = operandStart(out, leftEnd);
    const rightStart = i + 1 + /^\s*/.exec(out.slice(i + 1))[0].length;
    const rightEnd = operandEnd(out, rightStart);
    const left = out.slice(leftStart, leftEnd);
    const right = out.slice(rightStart, rightEnd);
    if (left && right && isIntExpr(left, intNames, intFuncs) && isIntExpr(right, intNames, intFuncs)) {
      out = `${out.slice(0, leftStart)}Math.trunc(${left} \u0002 ${right})${out.slice(rightEnd)}`;
    } else {
      out = `${out.slice(0, i)}\u0002${out.slice(i + 1)}`;
    }
  }
  return out.replace(/\u0002/g, '/');
}

// Where the right-hand side starting at `start` ends: ; , or an unmatched ).
function exprEnd(text, start) {
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') {
      if (depth === 0) return i;
      depth--;
    } else if ((c === ';' || c === ',') && depth === 0) return i;
  }
  return text.length;
}

// x = expr → x = Math.trunc(expr) and x op= expr → x = Math.trunc(x op expr)
// for integer variables.
function truncateIntAssignments(js, intNames) {
  if (intNames.size === 0) return js;
  const names = [...intNames].join('|');
  const re = new RegExp(`(?<![\\w.])(${names})\\s*([-+*/%]?)=(?!=)\\s*`, 'g');
  let out = '';
  let last = 0;
  let m;
  while ((m = re.exec(js))) {
    const before = js.slice(0, m.index).trimEnd();
    if (/[=!<>]$/.test(before)) continue;
    const start = m.index + m[0].length;
    const end = exprEnd(js, start);
    const rhs = js.slice(start, end).trim();
    const value = m[2] ? `${m[1]} ${m[2]} (${rhs})` : rhs;
    out += `${js.slice(last, m.index)}${m[1]} = Math.trunc(${value})`;
    last = end;
    re.lastIndex = end;
  }
  return out + js.slice(last);
}

// (int)x and static_cast<int>(x) → Math.trunc(x); float casts are dropped.
function rewriteCasts(js) {
  let out = js
    .replace(/\bstatic_cast\s*<\s*(?:float|double)\s*>\s*/g, '')
    .replace(new RegExp(`\\bstatic_cast\\s*<\\s*(?:(?:unsigned|signed)\\s+)?(?:${INT_TYPES})\\s*>\\s*\\(`, 'g'), 'Math.trunc(')
    .replace(/\(\s*(?:float|double)\s*\)\s*/g, '')
    .replace(new RegExp(`\\(\\s*(?:(?:unsigned|signed)\\s+)?(?:${INT_TYPES})\\s*\\)\\s*`, 'g'), '\u0003');
  for (;;) {
    const i = out.indexOf('\u0003');
    if (i === -1) return out;
    const end = operandEnd(out, i + 1);
    out = `${out.slice(0, i)}Math.trunc(${out.slice(i + 1, end)})${out.slice(end)}`;
  }
}

export function translateLambda(cpp, { firstLine } = {}) {
  const { code, literals } = split(cpp);
  const fail = (message, text, index) => {
    throw new TranslateError(message, lineAt(text, index), firstLine);
  };
  const literalPlaceholder = (text) => {
    literals.push(text);
    return `\u0001${literals.length - 1}\u0001`;
  };
  const isCharLiteral = (n) => literals[Number(n)].startsWith("'");

  // --- checks on the original code, so line numbers point at the source ---
  for (const templ of code.matchAll(/\b[A-Za-z_][\w:]*\s*<\s*[A-Za-z_][\w:\s,*<>]*>\s*[A-Za-z_(]/g)) {
    if (!/^static_cast\b/.test(templ[0])) {
      fail('templates (like std::vector<int>) are not supported by the preview', code, templ.index);
    }
  }

  const intNames = new Set();
  const intFuncs = new Set();
  const otherNames = new Set();
  const arrayNames = new Set();
  const charBuffers = new Map();
  const declRe = new RegExp(`\\b(${TYPE})\\s*&?\\s*([A-Za-z_]\\w*)\\s*(\\[\\s*([^\\]]*)\\])?`, 'g');
  for (const m of code.matchAll(declRe)) {
    const [, type, name, isArray, size] = m;
    if (isArray) {
      arrayNames.add(name);
      if (/\bchar\b/.test(type)) charBuffers.set(name, /^\d+$/.test(size) ? Number(size) : Infinity);
      continue;
    }
    (IS_INT_TYPE.test(type) ? intNames : otherNames).add(name);
  }
  for (const name of intNames) {
    if (otherNames.has(name)) {
      fail(`"${name}" is declared both as an integer and as another type; the preview can't tell them apart. Use different names.`,
        code, code.search(new RegExp(`\\b${name}\\b`)));
    }
  }

  // char arithmetic: 'A' + 1 is a number in C++ but "A1" in JavaScript
  const charMath = new RegExp(String.raw`\u0001(\d+)\u0001\s*[-+]\s*(?![\s=])|[\w)\]]\s*[-+]\s*\u0001(\d+)\u0001`, 'g');
  for (const m of code.matchAll(charMath)) {
    if (isCharLiteral(m[1] ?? m[2])) fail('arithmetic with a character literal is not supported by the preview', code, m.index);
  }

  // --- rewrites ---
  let js = code;
  const rewrite = (pattern, replacement) => { js = js.replace(pattern, replacement); };

  rewrite(/\bwifi::global_wifi_component\s*->\s*/g, 'wifi.');
  rewrite(/\bstd::string::npos\b/g, 'Infinity');
  rewrite(/\bTextAlign::/g, 'TextAlign.');
  rewrite(/\bstd::to_string\s*\(/g, 'String(');
  rewrite(/(?<![.\w])(?:std::)?isnan\s*\(/g, 'isNaN(');
  rewrite(/(?<![.\w])(?:std::)?f?(abs|min|max|round|floor|ceil|sqrt|pow|sin|cos)\s*\(/g, 'Math.$1(');
  rewrite(/\bESP_LOG[DIWEVC]\s*\(/g, '__log(');
  rewrite(/\bnullptr\b/g, 'null');
  rewrite(/\bNAN\b/g, 'NaN');
  rewrite(/\bM_PI\b/g, 'Math.PI');
  rewrite(/\b(\d+\.\d*|\.\d+|\d+)(?:[fF]|[uU][lL]{0,2}|[lL]{1,2})\b/g, '$1');
  // id(name) → id("name"), with the quoted name protected like a literal
  rewrite(/\bid\s*\(\s*([A-Za-z_]\w*)\s*\)/g, (m, name) => `id(${literalPlaceholder(`"${name}"`)})`);
  // snprintf(buf, sizeof(buf), ...) → buf = __fmtn(size, ...)
  js = js.replace(/\bsnprintf\s*\(\s*([A-Za-z_]\w*)\s*,\s*(sizeof\s*\(\s*\1\s*\)|\d+)\s*,/g, (m, buf, size, offset) => {
    const n = /^\d+$/.test(size) ? Number(size) : charBuffers.get(buf);
    if (n === undefined) fail(`snprintf into "${buf}": the preview can't see its size`, js, offset);
    return `${buf} = __fmtn(${n}, `;
  });
  rewrite(/\bsprintf\s*\(\s*([A-Za-z_]\w*)\s*,/g, '$1 = __fmtn(Infinity, ');
  // C++ lambdas: auto f = [&](int a, std::string b) -> int { ... };
  //   → const f = (a, b) => { ... };   Parameters must be passed by value and
  // captures must be [&] (a JS closure always sees later changes). A lambda
  // returning an integer type truncates what it returns, and its calls count
  // as integers in divisions.
  const lambdaRe = /\bauto\s+([A-Za-z_]\w*)\s*=\s*\[([^\]]*)\]\s*\(([^)]*)\)\s*(?:->\s*([\w:]+(?:\s+[\w:]+)?)\s*)?\{/g;
  for (const m of [...js.matchAll(lambdaRe)].reverse()) {
    const [header, name, capture, , returnType] = m;
    if (capture.trim() !== '&' && capture.trim() !== '') {
      fail(`lambda capture [${capture}] is not supported by the preview; use [&]`, js, m.index);
    }
    if (returnType && IS_INT_TYPE.test(returnType)) {
      intFuncs.add(name);
      const open = m.index + header.length - 1;
      const close = matchForward(js, open);
      const body = js.slice(open, close).replace(/\breturn\s+([^;]+);/g, 'return Math.trunc($1);');
      js = js.slice(0, open) + body + js.slice(close);
    }
  }
  js = js.replace(lambdaRe, (m, name, capture, params, returnType, offset) => {
    const names = params.split(',').map((p) => p.trim()).filter(Boolean).map((p) => {
      if (/[&*]/.test(p)) fail(`lambda parameter "${p}" is passed by reference or pointer; pass it by value for the preview`, js, offset);
      const pm = new RegExp(`^${TYPE}\\s+([A-Za-z_]\\w*)$`).exec(p);
      if (!pm) fail(`lambda parameter "${p}" is not supported by the preview`, js, offset);
      return pm[1];
    });
    return `const ${name} = (${names.join(', ')}) => {`;
  });
  js = rewriteCasts(js);
  // range-for: for (char c : body) → for (const c of body)
  rewrite(new RegExp(`\\bfor\\s*\\(\\s*${TYPE}\\s*&?\\s*([A-Za-z_]\\w*)\\s*:\\s*`, 'g'), 'for (const $1 of ');
  // declarations
  rewrite(new RegExp(`\\b(${TYPE})\\s+([A-Za-z_]\\w*)\\s*\\[\\s*([^\\]]+?)\\s*\\]\\s*=\\s*\\{([^}]*)\\}`, 'g'), 'let $2 = [$4]');
  rewrite(/\bchar\s+([A-Za-z_]\w*)\s*\[[^\]]*\]\s*;/g, 'let $1 = "";');
  rewrite(new RegExp(`\\b(${TYPE})\\s+([A-Za-z_]\\w*)\\s*\\[\\s*([^\\]]+?)\\s*\\]\\s*;`, 'g'),
    (m, type, name, n) => `let ${name} = Array(${n}).fill(${defaultFor(type)});`);
  rewrite(new RegExp(`\\b(${TYPE})\\s+([A-Za-z_]\\w*)\\s*;`, 'g'), (m, type, name) => `let ${name} = ${defaultFor(type)};`);
  rewrite(new RegExp(`\\b(${TYPE})\\s+([A-Za-z_]\\w*)\\s*=`, 'g'),
    (m, type, name) => `${/^const\b/.test(type) ? 'const' : 'let'} ${name} =`);
  // std::string(n, c) → c repeated n times; std::string(x) → String(x)
  rewrite(/\bstd::string\s*\(\s*([^,()]+?)\s*,\s*([^,()]+?)\s*\)/g, 'String($2).repeat($1)');
  rewrite(/\bstd::string\s*\(/g, 'String(');
  // std::string methods
  rewrite(/\.c_str\s*\(\s*\)/g, '');
  rewrite(/\.(?:size|length)\s*\(\s*\)/g, '.length');
  rewrite(/\.empty\s*\(/g, '.__empty(');
  rewrite(/\.find\s*\(/g, '.__find(');
  rewrite(/\.rfind\s*\(/g, '.__rfind(');
  rewrite(/\.back\s*\(\s*\)/g, '.at(-1)');
  rewrite(/\.front\s*\(\s*\)/g, '.at(0)');
  rewrite(/\b([A-Za-z_]\w*(?:\[[^\]]+\])?)\.pop_back\s*\(\s*\)/g, '$1 = $1.slice(0, -1)');
  rewrite(/\b([A-Za-z_]\w*(?:\[[^\]]+\])?)\.(?:push_back|append)\s*\(([^()]*)\)/g, '$1 += $2');
  rewrite(/\b([A-Za-z_]\w*(?:\[[^\]]+\])?)\.clear\s*\(\s*\)(?=\s*;)/g, (m, name) => (name === 'it' ? m : `${name} = ""`));
  rewrite(/->/g, '.');

  // --- C++ integer semantics ---
  for (const name of arrayNames) intNames.delete(name);
  js = truncateIntAssignments(js, intNames);
  js = truncateIntDivision(js, intNames, intFuncs);

  // --- anything left that the preview can't run faithfully ---
  for (const m of js.matchAll(/\.\s*([A-Za-z_]\w*)\s*\(/g)) {
    if (!ALLOWED_METHODS.has(m[1])) fail(`.${m[1]}() is not supported by the preview`, js, m.index);
  }
  const leftovers = [
    [/#\s*\w+/, 'preprocessor directives are not supported'],
    [/::/, 'this C++ name (with ::) is not supported by the preview'],
    [new RegExp(`\\b(?:${INT_TYPES}|${OTHER_TYPES.replace('|std::string', '')})\\b\\s*[*&]?\\s*[A-Za-z_]\\w*`),
      'this declaration is not supported (pointers, references or unknown form)'],
    [/\b(?:new|delete|template|typename|struct|class|sizeof|static_cast|reinterpret_cast|dynamic_cast|const_cast|goto)\b/,
      'this C++ keyword is not supported by the preview'],
  ];
  for (const [pattern, message] of leftovers) {
    const m = pattern.exec(js);
    if (m) fail(`${message}: ${m[0].trim()}`, js, m.index);
  }

  return js.replace(/\u0001(\d+)\u0001/g, (m, n) => literals[Number(n)]);
}

const ENV_NAMES = ['it', 'id', 'wifi', 'COLOR_ON', 'COLOR_OFF', 'TextAlign', 'fmt'];
const PRELUDE = [
  '"use strict";',
  'const __fmtn = (n, f, ...a) => { const s = fmt(f, a); return n === Infinity ? s : s.slice(0, Math.max(0, n - 1)); };',
  'const __log = () => {};',
  '',
].join('\n');

export function compileLambda(cpp, options = {}) {
  const js = translateLambda(cpp, options);
  let fn;
  try {
    // eslint-disable-next-line no-new-func
    fn = new Function(...ENV_NAMES, PRELUDE + js);
  } catch (err) {
    throw new TranslateError(`the translated code is not valid JavaScript (${err.message}). Translated code:\n${js}`);
  }
  return (env) => fn(...ENV_NAMES.map((name) => env[name]));
}
