/** @fileoverview Search text normalization, alternatives, and ordered name scoring. */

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

/** Ordered split tokens plus independent joined spellings for apostrophe words. */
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

/** Exact alternatives and forward prefixes qualify a text token, as in #1 and #26. */
export function matchesTextToken(haystack: ReadonlySet<string>, needle: string): boolean {
  if (haystack.has(needle)) return true;
  for (const indexed of haystack) {
    if (indexed.startsWith(needle)) return true;
  }
  const alternative = NAME_ALTERNATIVES.get(needle);
  return alternative !== undefined && haystack.has(alternative);
}

/** Whole-token containment preserves the exact-code municipality tier (#38). */
export function containsPhrase(tokens: readonly string[], query: readonly string[]): boolean {
  const lastStart = tokens.length - query.length;
  for (let i = 0; i <= lastStart; i++) {
    if (query.every((token, j) => tokens[i + j] === token)) return true;
  }
  return false;
}

function hasExactMatch(candidate: string, token: string): boolean {
  return candidate === token || candidate === NAME_ALTERNATIVES.get(token);
}

function splitNameScore(name: readonly string[], query: readonly string[]): number {
  const lastStart = name.length - query.length;
  for (let i = 0; i <= lastStart; i++) {
    let whole = lastStart === 0;
    const matches = query.every((token, j) => {
      const candidate = name[i + j] as string;
      if (hasExactMatch(candidate, token)) return true;
      whole = false;
      return j === query.length - 1 && candidate.startsWith(token);
    });
    if (matches) return whole ? 30 : 10;
  }
  return 0;
}

function choices(text: SearchText, position: number): { token: string; end: number }[] {
  const literal = text.split[position];
  if (literal === undefined) return [];
  return [
    { token: literal, end: position + 1 },
    ...text.joined.filter(({ start }) => start === position),
  ];
}

/** A whole name earns +30; a consecutive match, allowing a final prefix, earns +10. */
export function nameScore(name: SearchText, query: SearchText, minQueryLength: number): number {
  const splitScore = splitNameScore(name.split, query.split);
  if (
    splitScore === 30 ||
    (!name.joined.length && !query.joined.length) ||
    minQueryLength > name.split.length
  )
    return splitScore;

  let score = splitScore;
  for (let start = 0; start <= name.split.length - minQueryLength; start++) {
    const remaining = [{ nameAt: start, queryAt: 0 }];
    const visited = new Set<string>();
    for (const { nameAt, queryAt } of remaining) {
      const key = `${nameAt}:${queryAt}`;
      if (visited.has(key)) continue;
      visited.add(key);
      for (const indexed of choices(name, nameAt)) {
        for (const needle of choices(query, queryAt)) {
          const exact = hasExactMatch(indexed.token, needle.token);
          if (needle.end === query.split.length) {
            if (exact && start === 0 && indexed.end === name.split.length) return 30;
            if (exact || indexed.token.startsWith(needle.token)) score = 10;
          } else if (exact) {
            remaining.push({ nameAt: indexed.end, queryAt: needle.end });
          }
        }
      }
    }
  }
  return score;
}
