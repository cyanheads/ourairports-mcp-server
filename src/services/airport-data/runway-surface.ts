/**
 * @fileoverview Whole-word search categories for free-form runway descriptions.
 * @module src/services/airport-data/runway-surface
 */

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

const vocabulary: Record<SurfaceClass, Set<string>> = {
  asphalt: new Set(['ASP', 'ASPH', 'ASPHALT', 'BIT', 'BITUMEN', 'BITUMINOUS', 'TARMAC', 'PEM']),
  concrete: new Set(['CON', 'CONC', 'CONCRETE', 'CEMENT', 'PEM']),
  gravel: new Set(['GVL', 'GRVL', 'GRV', 'GRAVEL']),
  grass: new Set(['GRS', 'GRASS', 'GRASSED', 'TURF', 'SOD']),
  dirt: new Set(['GRE', 'DIRT', 'EARTH', 'SOIL', 'CLA', 'CLAY', 'SAN', 'SAND', 'LAT', 'LATERITE']),
  water: new Set(['WATER', 'WAT']),
  snow_ice: new Set(['SNO', 'SNOW', 'ICE']),
};

/** Match words independently of condition suffixes and punctuation at CSV load. */
export function classifySurface(surface: string | undefined): SurfaceClass[] {
  const words = surface?.toUpperCase().match(/\p{L}+/gu);
  return words
    ? SURFACE_CLASSES.filter((tag) => words.some((word) => vocabulary[tag].has(word)))
    : [];
}
