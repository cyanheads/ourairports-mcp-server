/**
 * @fileoverview Match trailing place names and codes, including ambiguous local codes.
 * @module services/airport-data/place-suffixes
 */

import { tokenizeSearchText } from './airport-search-text.js';
import type { Country, Region } from './types.js';

const ALIASES = new Map([
  ['US', 'USA'],
  ['GB', 'UK'],
  ['AE', 'UAE'],
]);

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

/** Look only as far back as a recorded label can extend. */
class Labels {
  private readonly codes = new Map<string, Set<string>>();
  private readonly names = new Set<string>();
  private maxWords = 0;

  add(code: string, name: string, alias?: string): void {
    for (const label of [code, name, alias]) {
      if (!label) continue;
      const key = placeKey(label);
      if (!key) continue;
      if (label === name) this.names.add(key);
      this.maxWords = Math.max(this.maxWords, label.split(separators).length);
      let group = this.codes.get(key);
      if (!group) {
        group = new Set();
        this.codes.set(key, group);
      }
      group.add(code.toUpperCase());
    }
  }

  *endingAt(words: readonly string[], end: number) {
    for (let i = end - 1; i > 0 && i >= end - this.maxWords; i--) {
      const key = words.slice(i, end).filter(Boolean).join(' ');
      const codes = this.codes.get(key);
      if (codes) yield { start: i, codes, named: this.names.has(key) };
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

  addCountry({ code, name }: Country): void {
    this.countries.add(code, name, ALIASES.get(code.toUpperCase()));
  }

  addRegion({ code, name, localCode }: Region): void {
    this.regions.add(code, name, localCode);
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
