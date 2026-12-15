import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadDisplayConfig } from '../lib/config.js';

const realYaml = readFileSync(new URL('../../esphome/tycho-epaper.yaml', import.meta.url), 'utf8');

test('extracts the display lambda from the real firmware config', () => {
  const cfg = loadDisplayConfig(realYaml);
  assert.match(cfg.lambda, /it\.fill\(COLOR_OFF\);/);
  assert.equal(cfg.model, '7.50inV2p');
});

test('extracts font ids with family, weight and pixel size', () => {
  const cfg = loadDisplayConfig(realYaml);
  assert.deepEqual(cfg.fonts.myFont, { family: 'Inter', weight: 700, size: 22 });
  assert.deepEqual(cfg.fonts.smallFont, { family: 'Inter', weight: 400, size: 16 });
  assert.deepEqual(cfg.fonts.iconFont, { family: 'Material Design Icons', weight: 400, size: 20 });
});

test('parses ESPHome tags like !secret and !lambda', () => {
  const yaml = [
    'wifi:',
    '  ssid: !secret wifi_ssid',
    'font:',
    '  - file: "gfonts://Inter@400"',
    '    id: f',
    '    size: 16',
    'display:',
    '  - platform: waveshare_epaper',
    '    model: 7.50inv2',
    '    lambda: !lambda |-',
    '      it.fill(COLOR_OFF);',
  ].join('\n');
  const cfg = loadDisplayConfig(yaml);
  assert.equal(cfg.lambda, 'it.fill(COLOR_OFF);');
});

test('throws a readable error on invalid YAML', () => {
  assert.throws(() => loadDisplayConfig('display:\n  - lambda: |-\n x\n   : [unclosed'), /YAML/);
});

test('throws when there is no display lambda', () => {
  assert.throws(() => loadDisplayConfig('esphome:\n  name: x\n'), /display lambda/);
});

test('reports the YAML line where the lambda code starts', () => {
  // the line after "    lambda: |-" in the display section
  const expected = realYaml.split('\n').findIndex((l) => l === '    lambda: |-') + 2;
  assert.ok(expected > 2);
  assert.equal(loadDisplayConfig(realYaml).lambdaLine, expected);
});
