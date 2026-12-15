import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatPrintf } from '../public/printf.js';

test('formats a float with fixed decimals and keeps unicode', () => {
  assert.equal(formatPrintf('%.1f°C', [21.04]), '21.0°C');
});

test('rounds %.0f and turns %% into a percent sign', () => {
  assert.equal(formatPrintf('   %.0f%%', [45.6]), '   46%');
});

test('pads integers with zeros and inserts strings', () => {
  assert.equal(formatPrintf('%03d|%s', [7, 'a']), '007|a');
});

test('supports %u, %x, %c and right-aligned width', () => {
  assert.equal(formatPrintf('%u %x %c [%5s]', [12, 255, 65, 'ab']), '12 ff A [   ab]');
});

test('plain %f uses six decimals like C', () => {
  assert.equal(formatPrintf('%f', [1.5]), '1.500000');
});

test('length modifiers like %zu and %ld are accepted', () => {
  assert.equal(formatPrintf('%zu PRs, %d open', [5, 3]), '5 PRs, 3 open');
  assert.equal(formatPrintf('%ld/%d', [5, 7]), '5/7');
});

test('an unsupported conversion is an error', () => {
  assert.throws(() => formatPrintf('%p', [1]), /%p/);
});
