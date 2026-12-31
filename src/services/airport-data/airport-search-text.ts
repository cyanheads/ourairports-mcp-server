/** @fileoverview Search text normalization, alternate spellings, and ordered phrase matching. */

import { decompose } from './decompose.js';

/** Standalone words normally omitted from airport text. */
export const STOPWORDS = new Set(['the', 'of', 'and', 'a', 'an']);
const NAME_ALTERNATIVES = new Map([
  ['intl', 'international'],
  ['rgnl', 'regional'],
  ['muni', 'municipal'],
  ['fld', 'field'],
  ['mem', 'memorial'],
  ['ft', 'fort'],
  ['mt', 'mount'],
  ['st', 'saint'],
  ['saint', 'st'],
  ['ste', 'sainte'],
  ['sainte', 'ste'],
]);
const LATIN_FOLD = new Map([
  ['æ', 'ae'],
  ['đ', 'd'],
  ['ð', 'd'],
  ['ħ', 'h'],
  ['ı', 'i'],
  ['ł', 'l'],
  ['ø', 'o'],
  ['œ', 'oe'],
  ['ß', 'ss'],
  ['þ', 'th'],
  ['ŧ', 't'],
  ['ə', 'e'],
  ['ᵫ', 'ue'],
]);

/** A joined spelling or indexed variant replaces the tokens in [start, end). */
export interface JoinedToken {
  end: number;
  start: number;
  token: string;
}

/** Ordered split tokens plus independent joined spellings for apostrophe words and initials. */
export interface SearchText {
  joined: readonly JoinedToken[];
  split: string[];
}

const NO_JOINED_TOKENS: readonly JoinedToken[] = [];

function fold(text: string): string {
  return text
    .replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
    .normalize('NFC')
    .replace(/[æđðħıłøœßþŧəᵫ]/g, (letter) => LATIN_FOLD.get(letter) ?? letter);
}

/** Normalize text while preserving native-script marks and the existing Latin folds. */
export function tokenizeSearchText(
  text: string,
  { keepStopwords = false, indexSpellings = false } = {},
): SearchText {
  if (!/['`\P{ASCII}]/u.test(text)) {
    const split = text
      .toLowerCase()
      .match(/[a-z0-9]+/g)
      ?.filter((word) => keepStopwords || !STOPWORDS.has(word));
    return { split: split ?? [], joined: NO_JOINED_TOKENS };
  }

  // NFKD turns ´ into a space and a combining acute, but can introduce ʼ (ŉ → ʼn).
  const normalized = decompose(text.replaceAll('´', "'"))
    .toLowerCase()
    .replace(/[’ʼʻ‘`]/g, "'");
  const words = normalized.match(
    /[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:'[\p{L}\p{N}][\p{L}\p{N}\p{M}]*)*/gu,
  );
  const split: string[] = [];
  let joined: JoinedToken[] | undefined;
  for (const word of words ?? []) {
    const literal = fold(word);
    const expanded =
      indexSpellings && /[aou]\u0308|a\u030a|ø/.test(word)
        ? fold(
            word
              .replace(/([aou])\u0308/g, '$1e')
              .replaceAll('a\u030a', 'aa')
              .replaceAll('ø', 'oe'),
          )
        : undefined;
    if (!literal.includes("'") && !keepStopwords && STOPWORDS.has(literal)) {
      if (expanded) split.push(expanded);
      continue;
    }
    const start = split.length;
    for (const part of literal.split("'")) split.push(part);
    if (literal.includes("'")) {
      joined ??= [];
      joined.push({ token: literal.replaceAll("'", ''), start, end: split.length });
    }
    if (expanded) {
      joined ??= [];
      for (const [i, token] of expanded.split("'").entries()) {
        if (token !== split[start + i])
          joined.push({ token, start: start + i, end: start + i + 1 });
      }
      if (expanded.includes("'"))
        joined.push({ token: expanded.replaceAll("'", ''), start, end: split.length });
    }
  }
  return { split, joined: joined ?? NO_JOINED_TOKENS };
}

/**
 * Two or more single capitals in a row, apart from any longer word: O.R., V. C., J F K.
 * Lowercase single letters are connecting words (Norte e Sul), and scripts without case
 * write single characters as words.
 */
const INITIALS = /(?<![\p{L}\p{M}\p{N}'’])\p{Lu}(?:(?:\.\s*|\s+)\p{Lu})+(?![\p{L}\p{M}\p{N}'’])/gu;

/** Tokenize recorded text with the other ways to spell it: ae for ä, and initials as one word. */
export function indexSearchText(text: string): SearchText {
  const { split, joined } = tokenizeSearchText(text, { indexSpellings: true });
  const initials: JoinedToken[] = [];
  for (const { 0: run, index } of text.matchAll(INITIALS)) {
    const [token] = tokenizeSearchText(run.replace(/[.\s]/g, '')).split;
    if (!token) continue;
    const start = tokenizeSearchText(text.slice(0, index)).split.length;
    initials.push({ token, start, end: start + tokenizeSearchText(run).split.length });
  }
  return { split, joined: initials.length ? [...joined, ...initials] : joined };
}

/** The entries of a recorded `keywords` field. A few records separate them with semicolons. */
export function keywordEntries(keywords: string | undefined): string[] {
  return (keywords ?? '')
    .split(/[,;]/)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

/** Exact alternatives and forward prefixes qualify a text token, as in #1 and #26. */
export function matchesTextToken(haystack: ReadonlySet<string>, needle: string): boolean {
  if (haystack.has(needle)) return true;
  for (const indexed of haystack) {
    if (indexed.startsWith(needle)) return true;
  }
  const alternative = NAME_ALTERNATIVES.get(needle);
  return alternative !== undefined && haystack.has(alternative);
}

/**
 * How a text carries a query's words in a row, weakest first: not at all, with the last word
 * unfinished, whole somewhere after the start, whole from the start, or as the entire text.
 */
export const PHRASE = { none: 0, unfinished: 1, within: 2, opening: 3, entire: 4 } as const;
export type Phrase = (typeof PHRASE)[keyof typeof PHRASE];

/** A whole word or its listed alternative, never a longer word that begins with it. */
function isWholeWord(candidate: string, token: string): boolean {
  return candidate === token || candidate === NAME_ALTERNATIVES.get(token);
}

/** The word right after the query's, when it has any and `text` opens with them as typed. */
export function wordAfter(text: SearchText, query: SearchText): string | undefined {
  if (!query.split.length) return;
  const opens = query.split.every((token, i) => isWholeWord(text.split[i] ?? '', token));
  return opens ? text.split[query.split.length] : undefined;
}

function wholePhrase(start: number, end: number, textLength: number): Phrase {
  if (start > 0) return PHRASE.within;
  return end === textLength ? PHRASE.entire : PHRASE.opening;
}

function matchSplitPhrase(text: readonly string[], query: readonly string[]): Phrase {
  let best: Phrase = PHRASE.none;
  for (let start = 0; start + query.length <= text.length; start++) {
    let whole = true;
    const matches = query.every((token, i) => {
      const candidate = text[start + i] as string;
      if (isWholeWord(candidate, token)) return true;
      whole = false;
      return i === query.length - 1 && candidate.startsWith(token);
    });
    if (matches && whole) return wholePhrase(start, start + query.length, text.length);
    if (matches) best = PHRASE.unfinished;
  }
  return best;
}

function choices(text: SearchText, position: number): { token: string; end: number }[] {
  const literal = text.split[position];
  if (literal === undefined) return [];
  return [
    { token: literal, end: position + 1 },
    ...text.joined.filter(({ start }) => start === position),
  ];
}

/**
 * The strongest way `text` carries the query's words in a row. `minQueryLength` is the
 * query's length with every joined spelling taken, so a longer query is refused at once.
 */
export function matchPhrase(text: SearchText, query: SearchText, minQueryLength: number): Phrase {
  if (!query.split.length || minQueryLength > text.split.length) return PHRASE.none;
  let best = matchSplitPhrase(text.split, query.split);
  if (best === PHRASE.entire || (!text.joined.length && !query.joined.length)) return best;

  for (let start = 0; start <= text.split.length - minQueryLength; start++) {
    const remaining = [{ textAt: start, queryAt: 0 }];
    const visited = new Set<string>();
    for (const { textAt, queryAt } of remaining) {
      const key = `${textAt}:${queryAt}`;
      if (visited.has(key)) continue;
      visited.add(key);
      for (const indexed of choices(text, textAt)) {
        for (const needle of choices(query, queryAt)) {
          const whole = isWholeWord(indexed.token, needle.token);
          if (needle.end < query.split.length) {
            if (whole) remaining.push({ textAt: indexed.end, queryAt: needle.end });
            continue;
          }
          const found = whole
            ? wholePhrase(start, indexed.end, text.split.length)
            : indexed.token.startsWith(needle.token)
              ? PHRASE.unfinished
              : PHRASE.none;
          if (found > best) best = found;
        }
      }
    }
  }
  return best;
}
