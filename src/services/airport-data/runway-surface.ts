/**
 * @fileoverview Whole-word search categories for free-form runway descriptions, and
 * the accent-free form they and surface fragments are compared in.
 * @module src/services/airport-data/runway-surface
 */

import { decompose } from './decompose.js';

/** Each class appears at most once, in vocabulary order. PEM is composite. */
export const SURFACE_CLASSES = [
  'asphalt',
  'concrete',
  'gravel',
  'grass',
  'dirt',
  'water',
  'snow_ice',
] as const;

/** Unclassified runways have an empty list. */
export type SurfaceClass = (typeof SURFACE_CLASSES)[number];

/**
 * Whole words in uppercase without accents, misspellings as the source records them.
 * A word the data doesn't tie to one class (MAC, CORAL, CALICHE) stays out.
 */
const vocabulary: Record<SurfaceClass, Set<string>> = {
  asphalt: new Set([
    'ASP',
    'ASPH',
    'ASPHALT',
    'BIT',
    'BITUM',
    'BITUMEN',
    'BITUMINOUS',
    'TARMAC',
    'TAR',
    'TARRED',
    'BLACKTOP',
    'CHIPSEAL',
    'PEM',
    'ASFALT',
    'ASFALTO',
    'APSH',
    'ASHP',
    'ASHPALT',
    'ASHPHALT',
    'ASPHAULT',
  ]),
  concrete: new Set([
    'CON',
    'CONC',
    'CONCRETE',
    'CEM',
    'CEMENT',
    'PEM',
    'CDNCRETE',
    'COCCRETE',
    'COCRETE',
  ]),
  gravel: new Set([
    'GVL',
    'GRVL',
    'GRV',
    'GRAV',
    'GRAVEL',
    'CRUSHED',
    'OILGRAVEL',
    'OLIGRAVEL',
    // Piçarra, Portuguese for a gravelly mix of stone and earth.
    'PIC',
    'PICARRA',
    'PICAARA',
    // Spanish for graded crushed stone.
    'ZAHORRA',
  ]),
  grass: new Set([
    'GRS',
    'GRASS',
    'GRASSED',
    'GRASSY',
    'TURF',
    'SOD',
    'GRAS',
    'GRAAS',
    'HERBE',
    'HERBA',
    'ERBA',
    'GRASSS',
    'TORF',
    'TUEF',
  ]),
  dirt: new Set([
    'GRE',
    'DIRT',
    'EARTH',
    'SOIL',
    'CLA',
    'CLAY',
    'SAN',
    'SAND',
    'SILT',
    'LOAM',
    'MUD',
    'LAT',
    'LATERITE',
    // Brazil's ROTAER codes for earth (terra) and clay (argila).
    'TER',
    'ARG',
    // Portuguese for clayey sand.
    'SAIBRO',
    'EARTTH',
    'EERTH',
  ]),
  water: new Set(['WATER', 'WAT']),
  snow_ice: new Set(['SNO', 'SNOW', 'ICE']),
};

/** Uppercase without accents. Text made only of marks folds to an empty string. */
export function foldSurface(text: string): string {
  return decompose(text)
    .replace(/\p{M}+/gu, '')
    .trim()
    .toUpperCase();
}

/** Match words independently of accents, condition suffixes and punctuation at CSV load. */
export function classifySurface(surface: string | undefined): SurfaceClass[] {
  const words = surface && foldSurface(surface).match(/\p{L}+/gu);
  return words
    ? SURFACE_CLASSES.filter((tag) => words.some((word) => vocabulary[tag].has(word)))
    : [];
}
