/**
 * @fileoverview The order of airport search results.
 * @module services/airport-data/airport-rank
 */

import {
  matchPhrase,
  PHRASE,
  type Phrase,
  type SearchText,
  wordAfter,
} from './airport-search-text.js';
import { isAirportWord, isInternational } from './airport-words.js';
import type { Airport } from './types.js';

/** What ranking reads of one airport's text, each field's words in order. */
export interface RankedText {
  /** The municipality up to a bracket, comma or slash: Sydney, for Sydney (Mascot). */
  city: SearchText;
  /** Each entry on its own, for an `isAirlineAirport`. Empty for the rest, which never lead by one. */
  keywords: readonly SearchText[];
  municipality: SearchText;
  name: SearchText;
}

/** What ranking reads of one way to read a query. */
export interface RankedReading {
  /** Set when the words open with a connector that can be part of a name, and whose name. */
  connector?: 'name' | 'nameOrCity';
  countries?: ReadonlySet<string>;
  /** Every airport carrying the code, when the reading is one word and that is a code. */
  exactCodeHolders: ReadonlySet<number> | undefined;
  minQueryLength: number;
  /**
   * Set when the query's last words are the name of a country or region: `text` where they
   * are among this reading's words (Mount Washington), `place` where they were taken as
   * the place (Mount in Washington).
   */
  namedPlace?: 'text' | 'place';
  /** Set when the words include an airport word, so a keyword that equals them is a name, not a city. */
  namesAirport?: boolean;
  /** Set when one of those is a kind of field, such as airpark. */
  namesField?: boolean;
  /** Set when it also leaves out an article that was typed: la, in aeropuerto de la Ciudad de México. */
  omittedArticle?: boolean;
  /**
   * Set when the reading leaves out an airport word or international: Ramstein airport, read
   * as Ramstein. It lists the airport words, so it is empty when only international went.
   */
  omittedWords?: readonly string[];
  queryTokens: SearchText;
  regions?: ReadonlySet<string>;
  upper: string;
}

const SIZE: Record<string, number> = {
  large_airport: 6,
  medium_airport: 5,
  small_airport: 4,
  seaplane_base: 3,
  heliport: 2,
  balloonport: 1,
  closed: 0,
};

/**
 * The order, strongest reason first. Each outweighs all those after it together, so one
 * number holds it.
 *
 * 1. `code`: for a one-word code, its holders and the airports whose municipality carries
 *    the word (#38). Before a place (HFD, US) only the holders.
 * 2. `leading`: a large or medium airport with airline service that carries the query's
 *    words in a row, each whole, or an airport of any size typed by its full name (#70).
 *    With `literal`, two kinds precede the rest. One's name opens with a connector that was
 *    typed: airport Del Norte is the airport of that name before a hub that only says Norte.
 *    The other's full name was typed with its kind of field: Houston Airpark.
 * 3. `literal`: a name or municipality that carries the phrase when its last words are also
 *    a place's name (#54), so New Mexico is not New in Mexico.
 * 4. `leadingByPlace`: `leading`, but found only by that place (#71), or only without an
 *    article that was typed. Assis Brasil is the airport of that name before a larger one
 *    named Assis in Brazil.
 * 5. `airportWord`: the text carries the airport word that was typed (#72). International is
 *    not asked for: Porto's record lacks it, and Porto Alegre's has it. Among airports that
 *    lead it is only a few points of the score, because which records say it is chance:
 *    Aeropuerto is a keyword of Miguel de la Madrid in Colima, not of Madrid.
 * 6. `score`, 0 to 145.
 * 7. `cityOpens`, then `cityContains`: the municipality begins with the phrase or contains it.
 *    A name such as Addison Airport counts as one when no municipality is recorded, or when a
 *    smaller field has an IATA code.
 * 8. `asTyped`: the text matches every word typed, international included. It only breaks a
 *    tie: Buenos Aires international is Ezeiza International, not Aeroparque.
 *
 * The caller settles the rest by name, then dataset order.
 */
const WEIGHT = {
  code: 8000,
  leading: 4000,
  literal: 2000,
  leadingByPlace: 1000,
  airportWord: 200,
  cityOpens: 0.5,
  cityContains: 0.25,
  asTyped: 0.01,
} as const;

/**
 * For an airport that leads, over the 2 points by which Dallas Love Field passes Dallas Fort
 * Worth for the city, and under the 7 for naming the city.
 */
const LEADING_AIRPORT_WORD = 3;

/** Large or medium, with scheduled airline service. */
export function isAirlineAirport({ scheduledService, type }: Airport): boolean {
  return scheduledService && (type === 'large_airport' || type === 'medium_airport');
}

/**
 * Rank an airport for one reading it matches. It takes the highest over all of them.
 * `carries` is what its text holds whichever reading is ranked: the typed airport word, every
 * word as typed, and the words last in the query rather than only the place they name.
 */
export function rankReading(
  reading: RankedReading,
  airport: Airport,
  text: RankedText,
  carries: { airportWord: boolean; asTyped: boolean; lastWords: boolean },
): number {
  const { exactCodeHolders, omittedWords } = reading;
  const phraseIn = (field: SearchText) =>
    matchPhrase(field, reading.queryTokens, reading.minQueryLength);
  const inName = phraseIn(text.name);
  const inCity = phraseIn(text.municipality);
  const inKeywords = Math.max(PHRASE.none, ...text.keywords.map(phraseIn));
  const holdsCode = exactCodeHolders?.has(airport.id) ?? false;
  const isPlaced = reading.countries || reading.regions;

  // An airport word right after the phrase makes it the airport's name: Kos International Airport.
  const nextInName = wordAfter(text.name, reading.queryTokens);
  const isCalled = isAirportWord(nextInName) || isInternational(nextInName);
  const isFullName = inName === PHRASE.entire || (reading.namesAirport === true && isCalled);
  const isAirfield = (SIZE[airport.type] ?? 0) >= 4;
  const isMediumUp = (SIZE[airport.type] ?? 0) >= 5;

  let rank = 0;
  let leads = false;
  if (exactCodeHolders && !omittedWords && (holdsCode || (inCity >= PHRASE.within && !isPlaced))) {
    rank += WEIGHT.code;
  } else {
    const isNamed = inName >= PHRASE.within || inCity >= PHRASE.within;
    // Any words of a large airport's keywords count, but only a whole entry of a medium one's.
    // Anderson is not La Ceiba, which lists Guillermo Anderson International Airport.
    const enough = airport.type === 'large_airport' ? PHRASE.within : PHRASE.entire;
    leads = isAirlineAirport(airport)
      ? isNamed || holdsCode || inKeywords >= enough
      : // Small airports and up. A balloonport is named exactly Liepāja, like the city it is in.
        isFullName && isAirfield && !omittedWords;
    const opensWithConnector =
      reading.connector === 'nameOrCity'
        ? isAirfield && Math.max(inName, inCity) >= PHRASE.opening
        : reading.connector === 'name' && isMediumUp && inName >= PHRASE.opening;
    leads ||= opensWithConnector;
    if (leads)
      rank += carries.lastWords && !reading.omittedArticle ? WEIGHT.leading : WEIGHT.leadingByPlace;
    if (
      opensWithConnector ||
      (isFullName && reading.namesField) ||
      (isNamed && reading.namedPlace === 'text')
    )
      rank += WEIGHT.literal;
  }

  if (carries.airportWord) rank += leads ? LEADING_AIRPORT_WORD : WEIGHT.airportWord;
  if (carries.asTyped) rank += WEIGHT.asTyped;

  const isWholeCity =
    inCity === PHRASE.entire ||
    (inCity === PHRASE.opening && phraseIn(text.city) === PHRASE.entire);
  const isAlsoCalled = text.keywords.some((entry) =>
    isAirportWord(wordAfter(entry, reading.queryTokens)),
  );
  rank += score(reading, airport, {
    inName,
    inCity,
    inKeywords,
    isFullName,
    isCalled,
    isAlsoCalled,
    isWholeCity,
    leads,
  });
  const standsForCity = isCalled && (!airport.municipality || (!leads && airport.iataCode));
  if (inCity >= PHRASE.opening || standsForCity) return rank + WEIGHT.cityOpens;
  return inCity === PHRASE.within ? rank + WEIGHT.cityContains : rank;
}

/**
 * Size, airline service, IATA code, and the words in the name. Without its airport word a
 * query reads as a code or a city, so the municipality counts for more than the name.
 */
function score(
  { upper, namesAirport, omittedWords }: RankedReading,
  airport: Airport,
  {
    inName,
    inCity,
    inKeywords,
    isFullName,
    isCalled,
    isAlsoCalled,
    isWholeCity,
    leads,
  }: {
    inName: Phrase;
    inCity: Phrase;
    inKeywords: number;
    isFullName: boolean;
    isCalled: boolean;
    isAlsoCalled: boolean;
    isWholeCity: boolean;
    leads: boolean;
  },
): number {
  let points = (SIZE[airport.type] ?? 0) * 10;
  if (airport.scheduledService) points += 5;
  // 13 is under the 30 for a full name typed: NAN is Nadi, but Nan Airport is in Thailand.
  if (airport.iataCode?.toUpperCase() === upper) points += omittedWords && leads ? 13 : 50;
  if (!omittedWords) {
    // Alice International is as much the name of Alice International Airport.
    if (isFullName) points += 30;
    // Another name its record lists. Zia International Airport is Dhaka's, over the 13 of the
    // code ZIA. A medium airport stays a point behind a small one that has it as its main name.
    else if (namesAirport && inKeywords === PHRASE.entire) points += 14;
    else if (inName > PHRASE.none) points += 10;
    // Being in the whole city is nearly as good: for New York, JFK before Stewart, which has only
    // the name. Of two in the city, the one named for it still leads.
    else if (leads && isWholeCity) points += 9.9;
    // Breslau is another name for Wrocław, a size over a village of that name in Ontario.
    else if (leads && inKeywords === PHRASE.entire) points += 0.45;
  } else {
    // Over the 5 by which a strip named Las Vegas Airport passes the city's large one, under a size.
    if (inCity >= PHRASE.opening) points += 7;
    // The whole city: Porto before Porto Alegre.
    if (isWholeCity) points += 2;
    // The name says it: of two in Rome, the one named for it. In any city, so that Naples
    // Airport in Napoli stays ahead of a smaller one in the Naples of Florida.
    if (inName >= PHRASE.within) points += 1;
    // Called by the word. KOS is the code of Sihanoukville, but Kos airport is on Kos. Under a
    // size, so London airport is not the one in Ontario. An alternate name counts as it does
    // typed in full: Goa Airport, for Goa international airport, over the holder of GOA.
    if (isAlsoCalled) points += 14;
    else if (isCalled || isFullName) points += 9;
  }
  return points;
}
