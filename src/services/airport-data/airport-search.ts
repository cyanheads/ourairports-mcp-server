/**
 * @fileoverview Airport text index and ranked search over the complete filtered corpus.
 * @module services/airport-data/airport-search
 */

import { passesAirportFacets } from './airport-facets.js';
import {
  isAirlineAirport,
  type RankedReading,
  type RankedText,
  rankReading,
} from './airport-rank.js';
import {
  indexSearchText,
  type JoinedToken,
  keywordEntries,
  matchesTextToken,
  type SearchText,
  STOPWORDS,
  tokenizeSearchText,
} from './airport-search-text.js';
import { FIELD_WORDS, onlyConnects, withoutAirportWords } from './airport-words.js';
import { PlaceSuffixes } from './place-suffixes.js';
import { RankedPage } from './ranked-page.js';
import type { Airport, CodeHolder, SearchFilters, SearchResult } from './types.js';

/** One airport's search text: every indexed token, plus what ranking reads in order. */
interface AirportText extends RankedText {
  tokens: Set<string>;
}

const NO_ENTRIES: readonly SearchText[] = [];

function addIndexedTokens(index: Set<string>, text: SearchText): void {
  for (const token of text.split) index.add(token);
  for (const { token } of text.joined) index.add(token);
}

/** An airport matches a code term by code equality or by satisfying its text requirements. */
interface SearchTerm {
  codeHolders: ReadonlySet<number> | undefined;
  text: TextRequirements;
}

interface TextRequirements {
  joined: Map<string, { token: string; split: readonly string[] }>;
  literal: Set<string>;
}

function addRequirements(requirements: TextRequirements, text: SearchText): void {
  let cursor = 0;
  for (const { start, end, token } of text.joined) {
    for (; cursor < start; cursor++) requirements.literal.add(text.split[cursor] as string);
    const split = [...new Set(text.split.slice(start, end))];
    const key = `${token} ${split.join(' ')}`;
    if (!requirements.joined.has(key)) requirements.joined.set(key, { token, split });
    cursor = end;
  }
  for (; cursor < text.split.length; cursor++)
    requirements.literal.add(text.split[cursor] as string);
}

function meetsRequirements(tokens: ReadonlySet<string>, requirements: TextRequirements): boolean {
  for (const token of requirements.literal) {
    if (!matchesTextToken(tokens, token)) return false;
  }
  for (const { token, split } of requirements.joined.values()) {
    if (!matchesTextToken(tokens, token) && !split.every((part) => matchesTextToken(tokens, part)))
      return false;
  }
  return true;
}

/** One way to read a query, with what an airport needs to match it. */
interface Reading extends RankedReading {
  terms: SearchTerm[];
}

function matches(reading: Reading, airport: Airport, text: AirportText): boolean {
  const { countries, regions, terms, exactCodeHolders } = reading;
  if (countries && !(airport.isoCountry && countries.has(airport.isoCountry.toUpperCase())))
    return false;
  if (regions && !(airport.isoRegion && regions.has(airport.isoRegion.toUpperCase()))) return false;
  // Asking for an airport is not asking for one of these, unless its record uses the word.
  if (reading.omittedWords && (airport.type === 'heliport' || airport.type === 'balloonport'))
    return false;
  if (!terms.length) return !exactCodeHolders || exactCodeHolders.has(airport.id);
  for (const term of terms) {
    if (!term.codeHolders?.has(airport.id) && !meetsRequirements(text.tokens, term.text))
      return false;
  }
  return true;
}

/** The airport's highest rank over the readings it matches, or undefined when it matches none. */
function rankAirport(
  readings: readonly Reading[],
  airport: Airport,
  text: AirportText,
): number | undefined {
  let best: number | undefined;
  const carries = { airportWord: false, asTyped: false, lastWords: false };
  for (const reading of readings) {
    if (!matches(reading, airport, text)) continue;
    // Readings run from the typed words outward, so what its text carries is settled first.
    carries.airportWord ||=
      reading.omittedWords?.every((word) => matchesTextToken(text.tokens, word)) ?? true;
    carries.asTyped ||= !reading.omittedWords;
    carries.lastWords ||= reading.namedPlace !== 'place';
    const rank = rankReading(reading, airport, text, carries);
    if (best === undefined || rank > best) best = rank;
  }
  return best;
}

/** Search uses the lookup service's priority and collision maps without duplicating them. */
export class AirportSearch {
  readonly places = new PlaceSuffixes();
  private readonly codeIndex: ReadonlyMap<string, number>;
  private readonly sharedCodeHolders: ReadonlyMap<string, readonly CodeHolder[]>;
  private readonly textByAirportId = new Map<number, AirportText>();

  constructor(
    codeIndex: ReadonlyMap<string, number>,
    sharedCodeHolders: ReadonlyMap<string, readonly CodeHolder[]>,
  ) {
    this.codeIndex = codeIndex;
    this.sharedCodeHolders = sharedCodeHolders;
  }

  /** Index alternate spellings only on the data side. */
  indexTokens(airport: Airport): void {
    const name = indexSearchText(airport.name);
    const municipality = indexSearchText(airport.municipality ?? '');
    const [cityName = ''] = airport.municipality?.split(/\s*[(/,]/, 1) ?? [];
    const city =
      cityName === (airport.municipality ?? '') ? municipality : indexSearchText(cityName);
    const entries = keywordEntries(airport.keywords).map(indexSearchText);
    const tokens = new Set<string>();
    for (const text of [name, municipality, ...entries]) addIndexedTokens(tokens, text);
    const keywords = isAirlineAirport(airport) ? entries : NO_ENTRIES;
    this.textByAirportId.set(airport.id, { city, keywords, municipality, name, tokens });
  }

  private holders(code: string, winner: number): Set<number> {
    const ids = new Set([winner]);
    for (const holder of this.sharedCodeHolders.get(code) ?? []) ids.add(holder.airport.id);
    return ids;
  }

  /**
   * Split a trimmed query into its AND terms and its tokens in query order, which
   * ranking reads. A word that is an exact code becomes a term its code holders
   * also satisfy; the tokens of every other word join one shared text term. Each
   * distinct word is tokenized once and each distinct token or code term matched
   * once, so matching work grows with the number of distinct tokens and codes in
   * the query.
   */
  private queryTerms(query: string): Reading {
    const words = query.split(/\s+/);
    const tokensByWord = new Map<string, SearchText>();
    const textTokens: TextRequirements = { literal: new Set(), joined: new Map() };
    /** Keyed by code and tokens, which together decide what a code term matches. */
    const codeTerms = new Map<string, SearchTerm>();
    const queryJoined: JoinedToken[] = [];
    const queryTokens: SearchText = { split: [], joined: queryJoined };
    let minQueryLength = 0;
    let exactCodeHolders: ReadonlySet<number> | undefined;
    for (const word of words) {
      let tokens = tokensByWord.get(word);
      if (tokens === undefined) {
        tokens = tokenizeSearchText(word);
        tokensByWord.set(word, tokens);
        if (tokens.split.length > 0) {
          const code = word.toUpperCase();
          const winner = this.codeIndex.get(code);
          if (winner === undefined) {
            addRequirements(textTokens, tokens);
          } else {
            const key = `${code} ${JSON.stringify(tokens)}`;
            if (!codeTerms.has(key)) {
              const codeHolders = this.holders(code, winner);
              const text: TextRequirements = { literal: new Set(), joined: new Map() };
              addRequirements(text, tokens);
              codeTerms.set(key, { codeHolders, text });
              if (words.length === 1) exactCodeHolders = codeHolders;
            }
          }
        }
      }
      const offset = queryTokens.split.length;
      for (const token of tokens.split) queryTokens.split.push(token);
      minQueryLength += tokens.split.length;
      for (const { token, start, end } of tokens.joined) {
        queryJoined.push({ token, start: start + offset, end: end + offset });
        minQueryLength -= end - start - 1;
      }
    }
    const terms = [...codeTerms.values()];
    if (textTokens.literal.size || textTokens.joined.size)
      terms.push({ codeHolders: undefined, text: textTokens });
    return {
      upper: query.toUpperCase(),
      exactCodeHolders,
      queryTokens,
      minQueryLength,
      terms,
    };
  }

  /**
   * The ways to read a query, from the typed words outward: as text, with its last words as
   * a place, then both again without its airport words. A single stopword matches only as a
   * whole exact code, never as a prefix.
   */
  private interpretations(query: string): Reading[] {
    const full = this.queryTerms(query);
    if (query && !full.terms.length) {
      const winner = this.codeIndex.get(full.upper);
      if (winner === undefined || !STOPWORDS.has(query.toLowerCase())) return [];
      full.exactCodeHolders = this.holders(full.upper, winner);
      return [full];
    }
    const typed = this.placeReadings(full, query);
    const readings = [...typed];
    const { airportWords, connector, queries } = withoutAirportWords(query);
    const namesField = airportWords.some((word) => FIELD_WORDS.has(word));
    if (queries.length)
      for (const reading of typed) Object.assign(reading, { namesAirport: true, namesField });
    for (const [i, shorter] of queries.entries()) {
      const reading = this.queryTerms(shorter);
      if (!reading.terms.length) continue;
      reading.omittedWords = airportWords;
      if (i === 0 && connector) reading.connector = connector;
      if (i === 2) reading.omittedArticle = true;
      for (const shortened of this.placeReadings(reading, shorter)) {
        readings.push(shortened);
        if (shortened.namedPlace !== 'text') continue;
        // La Laguna Airport is as literal as La Laguna, whose last word is a province.
        for (const same of typed) {
          if (same.countries === shortened.countries && same.regions === shortened.regions)
            same.namedPlace = 'text';
        }
      }
      // With an article that can be left out: Le Havre is not Havre, Montana.
      if (i === 1 && queries.length === 3) reading.namedPlace = 'text';
    }
    return readings;
  }

  /** `full` and a reading for each place the last words of its query can name, longest text first. */
  private placeReadings(full: Reading, query: string): Reading[] {
    const readings = [full];
    for (const { prefix, named, ...place } of this.places.matches(query)) {
      const shorter = this.queryTerms(prefix);
      const { connector, omittedArticle, omittedWords } = full;
      // Aeroporto do Porto is not the airport "do" in the region of Porto.
      if (!shorter.terms.length || (omittedWords && onlyConnects(shorter.queryTokens.split)))
        continue;
      if (named) {
        for (const reading of readings) {
          if (reading.upper.length > shorter.upper.length) reading.namedPlace = 'text';
        }
      }
      readings.push({
        ...shorter,
        ...place,
        ...(omittedWords && { omittedWords }),
        ...(connector && { connector }),
        ...(omittedArticle && { omittedArticle }),
      });
    }
    if (full.namedPlace) for (const reading of readings) reading.namedPlace ??= 'place';
    return readings;
  }

  /** Count once per airport, by the reading that ranks it highest. */
  search(filters: SearchFilters, airports: Iterable<Airport>): SearchResult {
    const query = filters.query?.trim() ?? '';
    const readings = this.interpretations(query);
    if (!readings.length) return { airports: [], totalMatched: 0, noSearchableTerms: true };
    const countClosed = query && !filters.includeClosed && !filters.type;
    const facets = countClosed ? { ...filters, includeClosed: true } : filters;
    let closedMatchCount = 0;
    const country = filters.country?.toUpperCase();
    const region = filters.region?.toUpperCase();
    type Candidate = { airport: Airport; rank: number; order: number };
    const compareRank = (airport: Airport, rank: number, b: Candidate) =>
      b.rank - rank || airport.name.localeCompare(b.airport.name);
    const compare = (a: Candidate, b: Candidate) =>
      compareRank(a.airport, a.rank, b) || a.order - b.order;
    const page = new RankedPage(filters.limit, filters.offset ?? 0, compare);
    let totalMatched = 0;

    for (const airport of airports) {
      if (!passesAirportFacets(airport, facets)) continue;
      if (country && airport.isoCountry?.toUpperCase() !== country) continue;
      if (region && airport.isoRegion?.toUpperCase() !== region) continue;

      const text = this.textByAirportId.get(airport.id);
      if (!text) continue;
      const rank = rankAirport(readings, airport, text);
      if (rank === undefined) continue;
      if (countClosed && airport.type === 'closed') {
        closedMatchCount++;
        continue;
      }
      const order = totalMatched++;
      // Later dataset rows lose comparator ties. Reject before allocating a candidate.
      const worst = page.worst;
      if (worst && compareRank(airport, rank, worst) >= 0) continue;
      page.offer({ airport, rank, order });
    }

    return {
      airports: page.rows().map((m) => m.airport),
      totalMatched,
      ...(closedMatchCount && { closedMatchCount }),
    };
  }
}
