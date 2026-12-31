/**
 * @fileoverview Surface vocabulary, composite codes and word boundaries.
 * @module tests/services/runway-surface.test
 */

import { expect, it } from 'vitest';
import { classifySurface } from '@/services/airport-data/runway-surface.js';

it.each([
  ['asphalt', 'asp asph asphalt bit bitumen bituminous tarmac'],
  ['asphalt', 'asfalt asfalto bitum blacktop chipseal tar tarred'],
  ['asphalt', 'apsh ashp ashpalt ashphalt asphault'],
  ['concrete', 'con conc concrete cem cement cdncrete coccrete cocrete'],
  ['gravel', 'gvl grvl grv grav gravel crushed oilgravel oligravel'],
  ['gravel', 'pi\u00e7arra pic\u0327arra picarra pi\u00e7 pic pi\u00e7aara picaara zahorra'],
  ['grass', 'grs grass grassed grasss grassy turf sod'],
  ['grass', 'gras graas herbe herba erba torf tuef'],
  ['dirt', 'gre dirt earth soil cla clay san sand lat laterite'],
  ['dirt', 'ter arg saibro silt loam mud eartth eerth'],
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
  ['GRAS TURF', ['grass']],
  ['Oilgravel/sand', ['gravel', 'dirt']],
  ['Asphalt/Cdncrete', ['asphalt', 'concrete']],
  ['Pic\u0327arra Gravel', ['gravel']],
  ['Grassed brown silt loam', ['grass', 'dirt']],
  ['TURF/CHIPSEAL', ['asphalt', 'grass']],
  ['Tar - lights 5 clicks on 124.8', ['asphalt']],
  ['CRUSHED ROCK', ['gravel']],
  ['G GRAVELLY unpaved UNK MAC Macadam glass', []],
  ['paved sealed hard ground GR GRA GG PAD COP COM PER', []],
  ['Coral COR Caliche Hardcore Murram tarp terrain', []],
  ['PI\u00c7ARRAL PICTURE', []],
  [undefined, []],
] as const)('classifies %s once per whole-word category', (surface, tags) => {
  expect(classifySurface(surface)).toEqual(tags);
});
