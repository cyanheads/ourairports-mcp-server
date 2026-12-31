/**
 * @fileoverview The words people call any airport, whatever its record says, and a
 * query read without them: Ramstein airport is recorded as Ramstein Air Base.
 * @module services/airport-data/airport-words
 */

import { tokenizeSearchText } from './airport-search-text.js';

/**
 * From the 2026-12-28 snapshot, every such word its names and keywords carry five times or
 * more. The everyday word of a large language is here at any count. Words that tell records
 * apart are not: Love Field and Hickam Air Force Base are names.
 */
const AIRPORT_WORDS = new Set(
  [
    'airport',
    'aerodrome',
    'airfield',
    'airstrip',
    'airpark',
    'aeropuerto',
    'aeroporto',
    'aeroport',
    'aerodromo',
    'aerodrom',
    'aerodromul',
    'flughafen',
    'flugplatz',
    'lufthavn',
    'flyplass',
    'flygplats',
    'flygfält',
    'luchthaven',
    'lentoasema',
    'lotnisko',
    'letiště',
    'letisko',
    'repülőtér',
    'havaalanı',
    'havalimanı',
    'bandara',
    'аэропорт',
    'аэродром',
    'аеропорт',
    'аеродром',
    'مطار',
  ].flatMap((word) => tokenizeSearchText(word).split),
);

/**
 * International in the same languages. People add it to an airport word, or say it in place
 * of one, whether or not the record does: Munich International, for Munich Airport.
 */
const INTERNATIONAL = new Set(
  [
    'international',
    'intl',
    'internationale',
    'internationaler',
    'internationell',
    'internasjonal',
    'internacional',
    'internazionale',
    'internațional',
    'međunarodni',
    'kansainvälinen',
    'międzynarodowe',
    'mezinárodní',
    'medzinárodné',
    'nemzetközi',
    'uluslararası',
    'internasional',
    'международный',
    'міжнародний',
    'међународни',
    'الدولي',
  ].flatMap((word) => tokenizeSearchText(word).split),
);

/** Those that say what kind of field it is. Houston Airpark is not another way to say Houston airport. */
export const FIELD_WORDS: ReadonlySet<string> = new Set([
  'aerodrome',
  'aerodromo',
  'airfield',
  'airpark',
  'airstrip',
  'flugplatz',
]);

/** Whether a folded word of recorded text is an airport word. */
export const isAirportWord = (word = '') => AIRPORT_WORDS.has(word);
/** Whether it is international. */
export const isInternational = (word = '') => INTERNATIONAL.has(word);

/** Words that join an airport word to the place it serves: aeropuerto de Barajas. */
const CONNECTORS = new Set(['de', 'del', 'do', 'da', 'di', 'du', 'des']);
/** The same, and the article, written onto the next word: aéroport d'Orly, l'aéroport. */
const ELIDED = /^[dl]['’ʼʻ‘`´]/i;
const APOSTROPHES = /['’ʼʻ‘`´]/g;
/** Articles that can follow a connector: aeropuerto de la Ciudad de México. */
const ARTICLES = new Set(['la', 'las', 'los', 'el', 'le', 'les']);
/** Airport words in the languages of the connectors. After airport, De Kalb is a name. */
const ROMANCE = /^(?:aero|interna[cz]ional)/;

/** Whether every word is a connector or an article, so the words name nothing. */
export function onlyConnects(words: readonly string[]): boolean {
  return words.every((word) => CONNECTORS.has(word) || ARTICLES.has(word));
}

/** A query without its airport words. */
interface ShorterQueries {
  /** What was left out, apart from international. */
  airportWords: string[];
  /**
   * Set when `queries` opens with a connector: what can carry it as part of a name. After
   * airport that is the town too (De Kalb), after aeropuerto only the airport's own name
   * (Del Norte), since de León is León and not the De Leon of Texas.
   */
  connector?: 'name' | 'nameOrCity';
  /**
   * The rest of the query, then also without a connector right after an airport word, then
   * without an article after that. Empty when the query has no airport word.
   */
  queries: string[];
}

/**
 * International counts as an airport word, except as the first word, where it can open a
 * name (International Falls), unless an airport word comes next.
 */
export function withoutAirportWords(query: string): ShorterQueries {
  const airportWords: string[] = [];
  const kept: string[] = [];
  const unconnected: string[] = [];
  const unarticled: string[] = [];
  let connector: ShorterQueries['connector'];
  let isRomance = false;
  let found = false;
  let afterAirportWord = false;
  let afterConnector = false;
  let opensInternational = false;
  // A comma can stand between two words without a space.
  for (const word of query.split(/\s+|(?<=,)/)) {
    const bare = word.replace(ELIDED, '');
    const { split } = tokenizeSearchText(bare.replace(APOSTROPHES, ''));
    const only = split.length === 1 ? (split[0] as string) : '';
    if (isAirportWord(only) || (isInternational(only) && (found || kept.length))) {
      if (isAirportWord(only)) airportWords.push(only);
      if (opensInternational) {
        for (const words of [kept, unconnected, unarticled]) words.pop();
        opensInternational = false;
      }
      isRomance ||= ROMANCE.test(only);
      found = true;
      afterAirportWord = true;
      afterConnector = false;
      continue;
    }
    opensInternational = isInternational(only);
    const connects = afterAirportWord && CONNECTORS.has(only);
    if (afterConnector && kept.length === 1) connector = isRomance ? 'name' : 'nameOrCity';
    kept.push(word);
    if (!connects) {
      const rest = afterAirportWord ? bare : word;
      unconnected.push(rest);
      if (!(afterConnector && ARTICLES.has(only))) unarticled.push(rest);
    }
    afterAirportWord = false;
    afterConnector = connects;
  }
  const queries = found
    ? [...new Set([kept, unconnected, unarticled].map((words) => words.join(' ')))]
    : [];
  return { airportWords, queries, ...(connector && { connector }) };
}
