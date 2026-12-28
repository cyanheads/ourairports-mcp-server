/**
 * @fileoverview Airport text index and ranked search over the complete filtered corpus.
 * @module services/airport-data/airport-search
 */

import { passesAirportFacets } from './airport-facets.js';
import {
  containsPhrase,
  type JoinedToken,
  matchesTextToken,
  nameScore,
  type SearchText,
  STOPWORDS,
  tokenizeSearchText,
} from './airport-search-text.js';
import { PlaceSuffixes } from './place-suffixes.js';
import { RankedPage } from './ranked-page.js';
import type { Airport, CodeHolder, SearchFilters, SearchResult } from './types.js';

/** One airport's search text: every indexed token, plus name and municipality in order. */
interface AirportText {
  municipality: string[];
  name: SearchText;
  tokens: Set<string>;
}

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

interface Query {
  countries?: ReadonlySet<string>;
  exactCodeHolders: ReadonlySet<number> | undefined;
  minQueryLength: number;
  protectPhrase?: boolean;
  queryTokens: SearchText;
  regions?: ReadonlySet<string>;
  terms: SearchTerm[];
  upper: string;
}

function matches(query: Query, airport: Airport, text: AirportText): boolean {
  const { countries, regions, terms, exactCodeHolders } = query;
  if (countries && !(airport.isoCountry && countries.has(airport.isoCountry.toUpperCase())))
    return false;
  if (regions && !(airport.isoRegion && regions.has(airport.isoRegion.toUpperCase()))) return false;
  if (!terms.length) return !exactCodeHolders || exactCodeHolders.has(airport.id);
  for (const term of terms) {
    if (!term.codeHolders?.has(airport.id) && !meetsRequirements(text.tokens, term.text))
      return false;
  }
  return true;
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
    const name = tokenizeSearchText(airport.name, { indexSpellings: true });
    const municipality = tokenizeSearchText(airport.municipality ?? '', { indexSpellings: true });
    const tokens = new Set<string>();
    addIndexedTokens(tokens, name);
    addIndexedTokens(tokens, municipality);
    if (airport.keywords)
      addIndexedTokens(tokens, tokenizeSearchText(airport.keywords, { indexSpellings: true }));
    this.textByAirportId.set(airport.id, { municipality: municipality.split, name, tokens });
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
  private queryTerms(query: string): Query {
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
    return { upper: query.toUpperCase(), exactCodeHolders, queryTokens, minQueryLength, terms };
  }

  /** Match a single stopword only as a whole exact code, never as a prefix. */
  private interpretations(query: string): Query[] {
    const full = this.queryTerms(query);
    if (query && !full.terms.length) {
      const winner = this.codeIndex.get(full.upper);
      if (winner === undefined || !STOPWORDS.has(query.toLowerCase())) return [];
      full.exactCodeHolders = this.holders(full.upper, winner);
      return [full];
    }
    const readings = [full];
    for (const { prefix, named, ...place } of this.places.matches(query)) {
      const shorter = this.queryTerms(prefix);
      if (!shorter.terms.length) continue;
      if (named) {
        for (const reading of readings) {
          if (reading.upper.length > shorter.upper.length) reading.protectPhrase = true;
        }
      }
      readings.push({ ...shorter, ...place });
    }
    return readings;
  }

  /** Count once per airport, taking the most literal matching interpretation. */
  search(filters: SearchFilters, airports: Iterable<Airport>): SearchResult {
    const query = filters.query?.trim() ?? '';
    const readings = this.interpretations(query);
    if (!readings.length) return { airports: [], totalMatched: 0, noSearchableTerms: true };
    const countClosed = query && !filters.includeClosed && !filters.type;
    const facets = countClosed ? { ...filters, includeClosed: true } : filters;
    let closedMatchCount = 0;
    const country = filters.country?.toUpperCase();
    const region = filters.region?.toUpperCase();
    /**
     * A one-word code query leads with a tier of its code holders and the airports
     * whose municipality contains that word as whole tokens; a municipality holder
     * wins a score tie (#38).
     */
    type Candidate = { airport: Airport; tier: number; score: number; city: number; order: number };
    const compareRank = (
      airport: Airport,
      tier: number,
      score: number,
      city: number,
      b: Candidate,
    ) =>
      b.tier - tier ||
      b.score - score ||
      b.city - city ||
      airport.name.localeCompare(b.airport.name);
    const compare = (a: Candidate, b: Candidate) =>
      compareRank(a.airport, a.tier, a.score, a.city, b) || a.order - b.order;
    const page = new RankedPage(filters.limit, filters.offset ?? 0, compare);
    let totalMatched = 0;

    for (const airport of airports) {
      if (!passesAirportFacets(airport, facets)) continue;
      if (country && airport.isoCountry?.toUpperCase() !== country) continue;
      if (region && airport.isoRegion?.toUpperCase() !== region) continue;

      const text = this.textByAirportId.get(airport.id);
      if (!text) continue;
      let match: Query | undefined;
      for (const reading of readings) {
        if (matches(reading, airport, text)) {
          match = reading;
          break;
        }
      }
      if (!match) continue;
      if (countClosed && airport.type === 'closed') {
        closedMatchCount++;
        continue;
      }
      const { exactCodeHolders, queryTokens, minQueryLength, upper } = match;
      const phrase = queryTokens.split;
      const city =
        exactCodeHolders && phrase.length && containsPhrase(text.municipality, phrase) ? 1 : 0;
      // A literal place or name (Fort Washington) precedes a shorter qualified reading.
      const literal =
        match.protectPhrase &&
        phrase.length > 1 &&
        (containsPhrase(text.municipality, phrase) || containsPhrase(text.name.split, phrase));
      const tier = literal ? phrase.length : city || exactCodeHolders?.has(airport.id) ? 1 : 0;
      const score = scoreAirport(airport, upper, text.name, queryTokens, minQueryLength);
      const order = totalMatched++;
      // Later dataset rows lose comparator ties. Reject before allocating a candidate.
      const worst = page.worst;
      if (worst && compareRank(airport, tier, score, city, worst) >= 0) continue;
      page.offer({ airport, tier, score, city, order });
    }

    return {
      airports: page.rows().map((m) => m.airport),
      totalMatched,
      ...(closedMatchCount && { closedMatchCount }),
    };
  }
}

/**
 * Light relevance score: prefer operational over closed, larger airports over
 * smaller, scheduled-service fields, IATA equality, and name hits on the query.
 * Transparent ordering criteria — no synthetic composite "confidence".
 */
const TYPE_RANK: Record<string, number> = {
  large_airport: 6,
  medium_airport: 5,
  small_airport: 4,
  seaplane_base: 3,
  heliport: 2,
  balloonport: 1,
  closed: 0,
};

function scoreAirport(
  airport: Airport,
  query: string,
  name: SearchText,
  queryTokens: SearchText,
  minQueryLength: number,
): number {
  let score = (TYPE_RANK[airport.type] ?? 0) * 10;
  if (airport.scheduledService) score += 5;
  if (query) {
    if (airport.iataCode?.toUpperCase() === query) score += 50;
    if (minQueryLength) score += nameScore(name, queryTokens, minQueryLength);
  }
  return score;
}
