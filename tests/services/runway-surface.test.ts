/**
 * @fileoverview Surface vocabulary, composite codes and word boundaries.
 * @module tests/services/runway-surface.test
 */

import { expect, it } from 'vitest';
import { classifySurface } from '@/services/airport-data/runway-surface.js';

it.each([
  ['asphalt', 'asp asph asphalt bit bitumen bituminous tarmac'],
  ['concrete', 'con conc concrete cement'],
  ['gravel', 'gvl grvl grv gravel'],
  ['grass', 'grs grass grassed turf sod'],
  ['dirt', 'gre dirt earth soil cla clay san sand lat laterite'],
  ['water', 'water wat'],
  ['snow_ice', 'sno snow ice'],
])('recognizes every %s code in isolation', (tag, tokens) => {
  for (const token of tokens.split(' ')) expect(classifySurface(token)).toEqual([tag]);
});

it.each([
  ['TURF-GRVL', ['gravel', 'grass']],
  ['Grassed red clay', ['grass', 'dirt']],
  ['PEM', ['asphalt', 'concrete']],
  ['GRVL-G', ['gravel']],
  ['ASP/GRE', ['asphalt', 'dirt']],
  ['Gravel.\nGVL/TURF-GRASS', ['gravel', 'grass']],
  ['snow & ice', ['snow_ice']],
  ['G GRAVELLY unpaved UNK MAC Macadam glass GRASSY', []],
  [undefined, []],
] as const)('classifies %s once per whole-word category', (surface, tags) => {
  expect(classifySurface(surface)).toEqual(tags);
});
