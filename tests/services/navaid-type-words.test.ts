/**
 * @fileoverview Type words a caller adds to a navaid name or ident: which are left
 * out, what remains, and which recorded types have everything they name.
 * @module tests/services/navaid-type-words.test
 */

import { describe, expect, it } from 'vitest';
import { splitTypeWords } from '@/services/airport-data/navaid-type-words.js';

const ANY = ['NDB', 'VOR-DME', 'VORTAC', 'TACAN', 'VOR', 'DME', 'NDB-DME'];

describe('splitTypeWords', () => {
  it.each([
    ['Homer VOR', ['VOR'], ['VOR-DME', 'VORTAC', 'VOR']],
    ['Homer dvor', ['dvor'], ['VOR-DME', 'VORTAC', 'VOR']],
    ['Homer CVOR', ['CVOR'], ['VOR-DME', 'VORTAC', 'VOR']],
    ['Homer VORTAC', ['VORTAC'], ['VORTAC']],
    ['Homer VOR/TAC', ['VOR', 'TAC'], ['VORTAC']],
    ['Homer DVOR TAC', ['DVOR', 'TAC'], ['VORTAC']],
    ['Homer VOR/TACAN', ['VOR', 'TACAN'], ['VORTAC']],
    ['Homer TACAN', ['TACAN'], ['VORTAC', 'TACAN']],
    ['Homer DME', ['DME'], ['VOR-DME', 'VORTAC', 'TACAN', 'DME', 'NDB-DME']],
    ['Homer VOR-DME', ['VOR', 'DME'], ['VOR-DME', 'VORTAC']],
    ['Homer VORDME', ['VORDME'], ['VOR-DME', 'VORTAC']],
    ['Homer (DVOR/DME)', ['DVOR', 'DME'], ['VOR-DME', 'VORTAC']],
    ['Homer DVORDME', ['DVORDME'], ['VOR-DME', 'VORTAC']],
    ['Homer NDB', ['NDB'], ['NDB', 'NDB-DME']],
    ['Homer Locator', ['Locator'], ['NDB', 'NDB-DME']],
    ['Homer NDB DME', ['NDB', 'DME'], ['NDB-DME']],
    ['Homer NDBDME', ['NDBDME'], ['NDB-DME']],
    ['Homer beacon', ['beacon'], ['NDB', 'NDB-DME']],
    ['Homer radiobeacon', ['radiobeacon'], ['NDB', 'NDB-DME']],
    ['Homer radio beacon', ['radio', 'beacon'], ['NDB', 'NDB-DME']],
    // A beacon is an NDB only when nothing else says what it is.
    ['Homer VOR beacon', ['VOR', 'beacon'], ['VOR-DME', 'VORTAC', 'VOR']],
    ['radio beacon Homer TACAN', ['radio', 'beacon', 'TACAN'], ['VORTAC', 'TACAN']],
    ['Homer navaid', ['navaid'], ANY],
    ['VOR Homer VOR', ['VOR'], ['VOR-DME', 'VORTAC', 'VOR']],
    // No type has both, so none ranks above another.
    ['Homer VOR NDB', ['VOR', 'NDB'], []],
  ])('reads %s', (text, ignored, types) => {
    const query = splitTypeWords(text);
    expect(query?.ignored).toEqual(ignored);
    expect(query?.rest).toBe('Homer');
    expect(query?.types).toEqual(new Set(types));
  });

  it.each([
    ['TAC VOR', 'TAC', ['VOR']],
    ['TAC VOR/TAC', 'TAC', ['VOR', 'TAC']],
    ['Kunsan DME TAC', 'Kunsan TAC', ['DME']],
    ['Radio Homer beacon', 'Radio Homer', ['beacon']],
    ["Chicago O'Hare VOR", 'Chicago O Hare', ['VOR']],
    ['दिल्ली NDB', 'दिल्ली', ['NDB']],
    ['St. Louis, VOR', 'St Louis', ['VOR']],
  ])('keeps the other words of %s', (text, rest, ignored) => {
    expect(splitTypeWords(text)).toMatchObject({ rest, ignored });
  });

  it.each([
    'Homer',
    'Homer ILS',
    'Homer TAC',
    'Vorkuta',
    'VOR/DME',
    'VOR TAC',
    'beacon',
    '...',
    '',
  ])('leaves %j whole', (text) => {
    expect(splitTypeWords(text)).toBeUndefined();
  });
});
