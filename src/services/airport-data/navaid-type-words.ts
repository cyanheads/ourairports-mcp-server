/**
 * @fileoverview Type words in a navaid name or ident. Navaids are spoken as name plus
 * type (Seattle VORTAC), while the recorded name leaves the type out. A search that
 * matches nothing as typed drops these words and ranks by them instead, since people
 * call a VOR-DME a VOR.
 * @module src/services/airport-data/navaid-type-words
 */

import { NAVAID_TYPES, type NavaidType } from './types.js';

const VOR: readonly NavaidType[] = ['VOR', 'VOR-DME', 'VORTAC'];
const VOR_WITH_DME: readonly NavaidType[] = ['VOR-DME', 'VORTAC'];
const VORTAC: readonly NavaidType[] = ['VORTAC'];
const NDB: readonly NavaidType[] = ['NDB', 'NDB-DME'];

/** Each word with the recorded types that have every component it names. */
const TYPE_WORDS = new Map<string, readonly NavaidType[]>([
  ['VOR', VOR],
  ['DVOR', VOR],
  ['CVOR', VOR],
  ['VORDME', VOR_WITH_DME],
  ['DVORDME', VOR_WITH_DME],
  ['VORTAC', VORTAC],
  ['TACAN', ['TACAN', 'VORTAC']],
  ['DME', ['DME', 'VOR-DME', 'NDB-DME', 'TACAN', 'VORTAC']],
  ['NDB', NDB],
  ['LOCATOR', NDB],
  ['NDBDME', ['NDB-DME']],
  ['NAVAID', NAVAID_TYPES],
]);

/** Punctuation separates words, so `VOR/DME` reads as two. */
const WORD = /[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu;

/** A name or ident without its type words. */
export interface TypeWordQuery {
  /** The words left out, as typed, each once. */
  ignored: string[];
  /** The other words. */
  rest: string;
  /** Types that have every component the ignored words name. Empty when no type has them all. */
  types: ReadonlySet<string>;
}

/** Split off the type words. Undefined when there are none or nothing else remains. */
export function splitTypeWords(text: string): TypeWordQuery | undefined {
  const words = text.match(WORD) ?? [];
  const keys = words.map((word) => word.toUpperCase());
  const rest: string[] = [];
  const ignored = new Set<string>();
  let types: readonly NavaidType[] | undefined;

  for (const [i, word] of words.entries()) {
    const key = keys[i] as string;
    const isBeacon =
      key === 'BEACON' || key === 'RADIOBEACON' || (key === 'RADIO' && keys[i + 1] === 'BEACON');
    // TAC alone is an ident and starts recorded names, so it needs a VOR word before it.
    const named =
      key === 'TAC' && TYPE_WORDS.get(keys[i - 1] ?? '') === VOR ? VORTAC : TYPE_WORDS.get(key);
    if (!named && !isBeacon) {
      rest.push(word);
      continue;
    }
    ignored.add(word);
    if (named) types = types?.filter((type) => named.includes(type)) ?? named;
  }

  if (!rest.length || !ignored.size) return;
  // "VOR beacon" is a VOR, so a beacon is an NDB only when no other word names a type.
  return { ignored: [...ignored], rest: rest.join(' '), types: new Set(types ?? NDB) };
}
