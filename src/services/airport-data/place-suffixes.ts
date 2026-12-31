/**
 * @fileoverview Match trailing place names and codes, including ambiguous local codes.
 * @module services/airport-data/place-suffixes
 */

import { keywordEntries, tokenizeSearchText } from './airport-search-text.js';
import type { Country, Region } from './types.js';

/** Everyday codes the source does not carry. */
const ALIASES = new Map([
  ['US', 'USA'],
  ['GB', 'UK'],
  ['AE', 'UAE'],
]);

/**
 * What the names in the 2026-12-28 regions.csv call the kind of place, the qualifiers of
 * one (Autonomous, Capital) and its misspelling of Chiefdom included.
 */
const PLACE_KINDS = [
  'administrative',
  'archipelago',
  'area',
  'arrondissement',
  'atoll',
  'autonomous',
  'capital',
  'cheifdom',
  'chiefdom',
  'city',
  'county',
  'democratic',
  'department',
  'dependency',
  'district',
  'division',
  'emirate',
  'federation',
  'governorate',
  'indigenous',
  'krai',
  'län',
  'metropolitan',
  'municipality',
  'oblast',
  'okrug',
  'parish',
  'prefecture',
  'province',
  'region',
  'republic',
  'sector',
  'self-governing',
  'special',
  'state',
  'statistical',
  'territory',
  'urban',
  'voivodeship',
  'zone',
];
const KIND = `(?:${PLACE_KINDS.join('|')})`;
/** Guangdong Province. */
const KIND_AFTER = new RegExp(`\\s+${KIND}$`, 'iu');
/** County Cork, Republic of Tatarstan, Autonomous Region of the Azores. */
const KIND_BEFORE = new RegExp(`^(?:county|(?:${KIND}\\s+)+of(?:\\s+the)?)\\s+`, 'iu');
const ONLY_KIND = new RegExp(`^${KIND}$`, 'iu');

interface Qualifier {
  countries?: ReadonlySet<string>;
  named: boolean;
  prefix: string;
  regions?: ReadonlySet<string>;
}

function placeKey(text: string): string {
  return tokenizeSearchText(text, { keepStopwords: true }).split.join(' ');
}

const separators = /[\s,]+/;

/**
 * A name, and what is left as each kind of place comes off it: Bogotá Capital District,
 * Bogotá Capital, Bogotá. A kind alone (Capital Region) names no place.
 */
function* withoutKinds(name: string): Generator<string> {
  let left = name;
  while (left && !ONLY_KIND.test(left)) {
    yield left;
    const shorter = left.replace(KIND_AFTER, '');
    const next = shorter === left ? left.replace(KIND_BEFORE, '') : shorter;
    if (next === left) return;
    left = next;
  }
}

/**
 * The forms of a recorded name that callers type: each side of "and", and the text around
 * and inside parentheses, all with and without the kind of place. Lowercase text inside
 * parentheses is only that kind, as in Baku (city).
 */
function* typedForms(name: string): Generator<string> {
  yield* withoutKinds(name);
  if (name.includes('(')) {
    yield* withoutKinds(name.replace(/\s*\([^)]*\)/g, ''));
    for (const [, inside] of name.matchAll(/\((\p{Lu}[^)]*)\)/gu))
      yield* withoutKinds(inside as string);
  }
  if (name.includes(' and '))
    for (const side of name.split(/,\s*| and /)) yield* withoutKinds(side);
}

interface Label {
  codes: Set<string>;
  /** Whether it is a name. A code is too often an ordinary word to protect a literal phrase. */
  named: boolean;
}

/** Look only as far back as a recorded label can extend. */
class Labels {
  private readonly labels = new Map<string, Label>();
  private maxWords = 0;

  add(
    { code, name, keywords }: Pick<Region, 'code' | 'keywords' | 'name'>,
    alias: string | undefined,
  ): void {
    for (const typed of [code, alias]) {
      if (!typed) continue;
      this.addLabel(code, typed, false);
      // D.C. and U.S.A. arrive as separate letters.
      if (/^\p{L}{2,3}$/u.test(typed)) this.addLabel(code, [...typed].join(' '), false);
    }
    // A two-letter keyword is a code that belongs to another place, such as SC for Sicily.
    const alternates = keywordEntries(keywords).filter((entry) => entry.length > 2);
    for (const recorded of [name, ...alternates])
      for (const typed of typedForms(recorded)) this.addLabel(code, typed, true);
  }

  private addLabel(code: string, text: string, named: boolean): void {
    const key = placeKey(text);
    if (!key) return;
    this.maxWords = Math.max(this.maxWords, text.split(separators).length);
    let label = this.labels.get(key);
    if (!label) {
      label = { codes: new Set(), named };
      this.labels.set(key, label);
    }
    label.codes.add(code.toUpperCase());
    label.named ||= named;
  }

  *endingAt(words: readonly string[], end: number) {
    for (let start = end - 1; start > 0 && start >= end - this.maxWords; start--) {
      const label = this.labels.get(words.slice(start, end).filter(Boolean).join(' '));
      if (label) yield { start, ...label };
    }
  }

  get width(): number {
    return this.maxWords;
  }
}

/** Index geography separately so a place alone never turns into a facet browse. */
export class PlaceSuffixes {
  private readonly countries = new Labels();
  private readonly regions = new Labels();

  addCountry(country: Country): void {
    this.countries.add(country, ALIASES.get(country.code.toUpperCase()));
  }

  addRegion(region: Region): void {
    this.regions.add(region, region.localCode);
  }

  /** A country can follow either an airport phrase or an airport phrase and region. */
  matches(query: string): Qualifier[] {
    if (!/[\s,]/.test(query)) return [];
    const words = query.split(separators).filter(Boolean);
    const keys = words.slice(-this.regions.width - this.countries.width - 1).map(placeKey);
    const matches: Qualifier[] = [];
    const prefix = (end: number) => words.slice(0, words.length - keys.length + end).join(' ');
    for (const { start, codes: regions, named } of this.regions.endingAt(keys, keys.length))
      matches.push({ prefix: prefix(start), regions, named });
    for (const { start, codes: countries, named } of this.countries.endingAt(keys, keys.length)) {
      matches.push({ prefix: prefix(start), countries, named });
      for (const region of this.regions.endingAt(keys, start))
        matches.push({
          prefix: prefix(region.start),
          regions: region.codes,
          countries,
          named: region.named,
        });
    }
    return matches.sort((a, b) => b.prefix.length - a.prefix.length);
  }
}
