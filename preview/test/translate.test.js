import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileLambda, translateLambda, TranslateError } from '../public/translate.js';
import { formatPrintf } from '../public/printf.js';

// Records every drawing call so tests can check what the lambda drew.
function recordingEnv(ids, { connected = true } = {}) {
  const calls = [];
  const it = new Proxy({}, { get: (_, name) => (...args) => calls.push({ name, args }) });
  const env = {
    it,
    id: (name) => {
      if (!Object.hasOwn(ids, name)) throw new Error(`Unknown id(${name})`);
      return ids[name];
    },
    wifi: { is_connected: () => connected },
    COLOR_ON: 'on',
    COLOR_OFF: 'off',
    TextAlign: { TOP_RIGHT: 'TOP_RIGHT', TOP_LEFT: 'TOP_LEFT' },
    fmt: formatPrintf,
  };
  return { env, calls };
}

const prints = (calls) => calls.filter((c) => c.name === 'print').map((c) => [c.args[0], c.args[1], c.args.at(-1)]);

test('string literals are not rewritten', () => {
  const js = translateLambda('it.print(0, 0, id(f), "x.size() // y %% std::string");');
  assert.match(js, /"x\.size\(\) \/\/ y %% std::string"/);
});

test('unsupported C++ throws TranslateError with the line number', () => {
  assert.throws(
    () => translateLambda('it.fill(COLOR_OFF);\nstd::vector<int> v;'),
    (err) => err instanceof TranslateError && err.line === 2,
  );
});

test('an unknown id() fails at run time with its name', () => {
  const { env } = recordingEnv({});
  assert.throws(() => compileLambda('it.print(0, 0, id(nope), "x");')(env), /nope/);
});

// --- C++ semantics the preview must keep (final review findings) ---

function run(cpp, extraIds = {}) {
  const { env, calls } = recordingEnv({ f: 'f', room_temperature: { state: 21.47 }, ...extraIds });
  compileLambda(cpp)(env);
  return prints(calls);
}

test('int division truncates on assignment', () => {
  assert.equal(run('int cols = 7 / 2;\nfor (int i = 0; i < cols; i++) it.print(i, 0, id(f), "x");').length, 3);
});

test('int division truncates inside a parenthesised expression', () => {
  assert.equal(run('int pages = (2 + 9) / 10;\nfor (int i = 0; i < pages; i++) it.print(0, 0, id(f), "x");').length, 1);
});

test('int division truncates inline in a loop condition', () => {
  assert.equal(run('int n = 7;\nfor (int i = 0; i < n / 2; i++) it.print(i, 0, id(f), "x");').length, 3);
});

test('assigning a float to an int truncates it', () => {
  assert.deepEqual(run('int t = id(room_temperature).state;\nit.print(0, 0, id(f), std::to_string(t).c_str());'), [[0, 0, '21']]);
});

test('(int) and static_cast<int> truncate', () => {
  const { env, calls } = recordingEnv({ f: 'f', room_temperature: { state: 21.47 } });
  compileLambda([
    'it.printf(0, 0, id(f), "%.2f", (int)(id(room_temperature).state * 10) / 10.0);',
    'it.print(static_cast<int>(2.7), 0, id(f), "y");',
  ].join('\n'))(env);
  assert.equal(calls.find((c) => c.name === 'printf').args.at(-1), 21.4);
  assert.deepEqual(prints(calls), [[2, 0, 'y']]);
});

test('!x.empty() works with nested parentheses in the receiver', () => {
  const p = run('std::string line = "a|b";\nif (!line.substr(0, line.find(\'|\')).empty()) it.print(0, 0, id(f), "yes");');
  assert.deepEqual(p, [[0, 0, 'yes']]);
});

test('names that start with a type name or contain one are fine', () => {
  const p = run('int interval = 5;\nbool long_press = false;\nstd::string size_text = "x";\nit.print(interval, 0, id(charging), size_text.c_str());', { charging: 'f' });
  assert.deepEqual(p, [[5, 0, 'x']]);
});

test('std::abs works', () => {
  assert.deepEqual(run('it.print(std::abs(-3), 0, id(f), "x");'), [[3, 0, 'x']]);
});

test('snprintf truncates to the buffer size like C', () => {
  assert.deepEqual(run('char b[4];\nsnprintf(b, sizeof(b), "%s", "abcdef");\nit.print(0, 0, id(f), b);'), [[0, 0, 'abc']]);
});

test('std::string(n, c) repeats the character', () => {
  assert.deepEqual(run('std::string bar = std::string(3, \'-\');\nit.print(0, 0, id(f), bar.c_str());'), [[0, 0, '---']]);
});

test('find() that misses behaves like npos', () => {
  const p = run([
    'std::string s = "abc";',
    'size_t p = s.find(\'z\');',
    'if (p < s.size()) it.print(0, 0, id(f), "found");',
    'if (p == std::string::npos) it.print(0, 0, id(f), "npos");',
  ].join('\n'));
  assert.deepEqual(p, [[0, 0, 'npos']]);
});

test('a string method the preview does not know is an error, not a no-op', () => {
  assert.throws(() => translateLambda('std::string s = "abc";\ns.replace(0, 1, "X");'), (e) => e instanceof TranslateError && e.line === 2);
});

test('character arithmetic is an error', () => {
  assert.throws(() => translateLambda("char c = 'A' + 1;"), TranslateError);
});

test('error messages also give the YAML line when the lambda start is known', () => {
  assert.throws(() => translateLambda('it.fill(COLOR_OFF);\nstd::vector<int> v;', { firstLine: 294 }), /YAML line 295/);
});

test('a C++ lambda becomes a JavaScript function and keeps int params', () => {
  const p = run('auto row = [&](int x, std::string t) {\n  it.print(x, 0, id(f), t.c_str());\n};\nrow(7 / 2, "a");\nrow(9 / 2, "b");');
  assert.deepEqual(p, [[3, 0, 'a'], [4, 0, 'b']]);
});

test('a lambda with a return type and an int param that is divided truncates', () => {
  const p = run('auto half = [&](int n) -> int {\n  return n / 2;\n};\nit.print(half(7), 0, id(f), "x");');
  assert.deepEqual(p, [[3, 0, 'x']]);
});

test('a lambda parameter passed by reference is an error', () => {
  assert.throws(() => translateLambda('auto row = [&](const std::string &t) {\n  it.print(0, 0, id(f), t.c_str());\n};'), TranslateError);
});

test('a lambda returning int makes its call result an integer in a division', () => {
  assert.deepEqual(run('auto n = [&]() -> int {\n  return 7;\n};\nit.print(n() / 2, 0, id(f), "x");'), [[3, 0, 'x']]);
});

test('a lambda returning int truncates what it returns', () => {
  assert.deepEqual(run('float v = 2.7;\nauto g = [&]() -> int {\n  return v;\n};\nit.print(g(), 0, id(f), "x");'), [[2, 0, 'x']]);
});

test('a lambda capturing by value is an error (JS would see later changes)', () => {
  assert.throws(() => translateLambda('int a = 1;\nauto g = [=]() -> int {\n  return a;\n};'), TranslateError);
});
