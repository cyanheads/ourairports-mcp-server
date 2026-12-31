/**
 * @fileoverview Airport search query terms and their cost. Matching work per call
 * grows with the number of distinct tokens and codes in the query, while ranking
 * reads every word in query order. On a corpus where every airport, navaid and
 * runway matches, the CPU of an airport search, a navaid name or ident lookup or a
 * runway surface filter across query doublings stays within a growth bound from the
 * smallest size and an absolute per-call bound at every size.
 * @module tests/services/query-cost.test
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AirportDataService } from '@/services/airport-data/airport-data-service.js';
import { tokenizeSearchText } from '@/services/airport-data/airport-search-text.js';
import { FIXTURE_DATA_DIR, loadFixtureService } from '../fixtures/load.js';

describe('airport search query terms', () => {
  let fixture: AirportDataService;
  beforeAll(async () => {
    fixture = await loadFixtureService();
  });
  const search = (query: string) => fixture.search({ query, includeClosed: false, limit: 20 });
  const idents = (query: string) => search(query).airports.map((a) => a.ident);

  it.each([
    ['faro faro', ['BR-0110', 'FARO']],
    ['HBE hbe', ['SAHBE', 'USHBE']],
    ['hbe Hbe HBE', ['SAHBE', 'USHBE']],
    ['faro-faro', ['BR-0110']],
  ])('matches %s as its distinct words', (query, expected) => {
    expect(idents(query)).toEqual(expected);
  });

  it('matches a query by its tokens', () => {
    const result = search('st. st, louis ST louis');
    expect(new Set(result.airports.map((a) => a.ident))).toEqual(
      new Set(['CA-0101', 'CA-0102', 'CA-0103']),
    );
    expect(result.totalMatched).toBe(3);
  });

  it.each([
    ['field', ['KBFI', 'PG-0109', '00AK']],
    ['field field', ['PG-0109', 'KBFI', '00AK']],
    ['field-field', ['PG-0109', 'KBFI', '00AK']],
    ['mcmur', ['CA-0104', 'CA-0105']],
    ['mcmur mcmur', ['CA-0105', 'CA-0104']],
    ['saint louis airport', ['CA-0103', 'CA-0101']],
    ['saint louis airport airport', ['CA-0101', 'CA-0103']],
  ])('ranks %s by every word in query order', (query, expected) => {
    expect(idents(query)).toEqual(expected);
  });

  it('flags a stopword-only query as having no searchable terms', () => {
    expect(search('the the of of')).toEqual({
      airports: [],
      totalMatched: 0,
      noSearchableTerms: true,
    });
  });

  it('preserves canonical order and native marks across word and composition boundaries', () => {
    const word = `${'ت'.repeat(63)}𐐨${'\u0301\u0323\u0300'.repeat(40)}\u034f\u0300\u0323`;
    const expected = `${'ت'.repeat(63)}𐐨${'\u0323'.repeat(40)}${'\u0301\u0300'.repeat(40)}\u034f\u0323\u0300`;
    expect(tokenizeSearchText(word).split).toEqual([expected]);
  });
});

const AIRPORT_COUNT = 16_000;
const NAVAID_COUNT = 11_000;
/** Navaids that share the ident ALPHA. */
const IDENT_HOLDERS = 22;
const BASE_SIZE = 5_000;
const MAX_SIZE = 320_000;
const MAX_GROWTH = 256;
/** Per-call thread CPU ceiling at every size, in microseconds. */
const MAX_CALL_MICROS = 250_000;

describe('text query cost', () => {
  let dataDir: string;
  let svc: AirportDataService;

  /** Every airport and navaid carries the tokens `alpha` and `field`, and every airport one runway. */
  function writeCorpus(dir: string): void {
    const rows = [
      'id,ident,type,name,latitude_deg,longitude_deg,municipality,iso_country,iso_region',
    ];
    for (let id = 1; id <= AIRPORT_COUNT; id++) {
      rows.push(
        `${id},"QC${id}","small_airport","Alpha Field ${id}",${(id % 170) - 85},${(id % 350) - 175},"Alpha",,`,
      );
    }
    writeFileSync(join(dir, 'airports.csv'), `${rows.join('\n')}\n`);
    const navaids = ['id,ident,name,type,latitude_deg,longitude_deg,associated_airport'];
    for (let id = 1; id <= NAVAID_COUNT; id++) {
      const ident = id % (NAVAID_COUNT / IDENT_HOLDERS) ? `N${id}` : 'ALPHA';
      navaids.push(`${id},${ident},Alpha Field ${id},${id % 2 ? 'NDB' : 'VOR-DME'},0,0,`);
    }
    writeFileSync(join(dir, 'navaids.csv'), `${navaids.join('\n')}\n`);
    const runways = ['id,airport_ref,airport_ident,length_ft,width_ft,surface,lighted,closed'];
    for (let id = 1; id <= AIRPORT_COUNT; id++)
      runways.push(`${id},${id},QC${id},900,30,Asphalt ${id % 700},0,0`);
    writeFileSync(join(dir, 'runways.csv'), `${runways.join('\n')}\n`);
    for (const file of ['countries.csv', 'regions.csv', 'airport-frequencies.csv']) {
      const [header] = readFileSync(join(FIXTURE_DATA_DIR, file), 'utf8').split('\n', 1);
      writeFileSync(join(dir, file), `${header}\n`);
    }
  }

  beforeAll(async () => {
    dataDir = mkdtempSync(join(tmpdir(), 'ourairports-query-cost-'));
    writeCorpus(dataDir);
    svc = new AirportDataService(dataDir);
    await svc.load();
  });

  afterAll(() => {
    rmSync(dataDir, { recursive: true, force: true });
  });

  const search = (query: string) => svc.search({ query, includeClosed: false, limit: 20 });

  type Run = (query: string) => { totalMatched: number };

  /** Thread CPU per call, in microseconds. */
  function cpuMicros(run: Run, query: string, calls: number): number {
    const start = process.threadCpuUsage();
    for (let call = 0; call < calls; call++) run(query);
    const elapsed = process.threadCpuUsage(start);
    return (elapsed.user + elapsed.system) / calls;
  }

  /** Check the matches at the smallest and largest size, and the cost at every doubling between. */
  function expectBoundedCost(run: Run, build: (size: number) => string, matches: number): void {
    const baseline = build(BASE_SIZE);
    expect(run(baseline).totalMatched).toBe(matches);
    for (let size = BASE_SIZE * 2; size <= MAX_SIZE; size *= 2) {
      const input = build(size);
      let bestGrowth = Number.POSITIVE_INFINITY;
      let bestTime = Number.POSITIVE_INFINITY;
      for (let attempt = 0; attempt < 5; attempt++) {
        const small = cpuMicros(run, baseline, 3);
        const large = cpuMicros(run, input, 1);
        bestGrowth = Math.min(bestGrowth, large / Math.max(small, 1));
        bestTime = Math.min(bestTime, large);
      }
      expect(bestTime).toBeLessThan(MAX_CALL_MICROS);
      expect(bestGrowth).toBeLessThan(MAX_GROWTH);
    }
    expect(run(build(MAX_SIZE)).totalMatched).toBe(matches);
  }

  const word = (i: number) =>
    `alpha${i.toString(6).replace(/\d/g, (digit) => '.,;:!?'[Number(digit)] as string)}`;

  /** Words joined by `separator` up to `size` characters, then `last`. */
  function words(separator: string, size: number, last: string): string {
    const parts: string[] = [];
    let length = last.length;
    for (let i = 0; length < size; i++) {
      const next = word(i) + separator;
      parts.push(next);
      length += next.length;
    }
    return parts.join('') + last;
  }

  const cases = [
    { name: 'Unicode', build: (size: number) => `alpha${'\u0301\u0323'.repeat(size / 2)} field` },
    { name: 'one line ending in a break', build: (size: number) => words(' ', size, '\nfield') },
    { name: 'line breaks throughout', build: (size: number) => words('\r\n', size, 'field') },
    {
      name: 'no whitespace',
      build: (size: number) => `${'alpha-'.repeat(Math.floor((size - 5) / 6))}field`,
    },
    {
      name: 'airport words',
      build: (size: number) => `alpha ${'international airport '.repeat(size / 22)}field`,
    },
    {
      name: 'connectors after airport words',
      build: (size: number) => `alpha ${'airport de '.repeat(size / 11)}\nfield`,
    },
    {
      name: 'commas after an airport word',
      build: (size: number) => `alpha airport${','.repeat(size)}field`,
    },
  ];

  it.each(cases)(
    'bounds CPU growth across query doublings on $name',
    ({ build }) => {
      expectBoundedCost(search, build, AIRPORT_COUNT);
    },
    0,
  );

  /** Names and idents read again without their type words. The counts are for name, then ident. */
  const navaidCases = [
    {
      name: 'one type word repeated',
      build: (size: number) => `alpha ${'VOR '.repeat(size / 4)}`,
      matches: [NAVAID_COUNT, IDENT_HOLDERS],
    },
    {
      name: 'an opener that never closes',
      build: (size: number) => `alpha ${'radio '.repeat(Math.floor(size / 6))}VOR`,
      matches: [0, 0],
    },
    {
      name: 'one line ending in a break',
      build: (size: number) => words(' ', size, 'VOR\n'),
      matches: [NAVAID_COUNT, 0],
    },
    {
      name: 'line breaks throughout',
      build: (size: number) => words('\r\n', size, 'VOR'),
      matches: [NAVAID_COUNT, 0],
    },
    {
      name: 'separators',
      build: (size: number) => `alpha${'/-'.repeat(size / 2)}VOR`,
      matches: [NAVAID_COUNT, IDENT_HOLDERS],
    },
    {
      name: 'one long word',
      build: (size: number) => `${'a'.repeat(size)} VOR`,
      matches: [0, 0],
    },
    {
      name: 'combining marks',
      build: (size: number) => `alpha${'\u0301\u0323'.repeat(size / 2)} VOR`,
      matches: [NAVAID_COUNT, 0],
    },
  ];

  it.each(navaidCases)(
    'bounds CPU growth of navaid lookups on $name',
    ({ build, matches: [names, idents] }) => {
      expectBoundedCost((name) => svc.navaidsByName(name, {}, 20), build, names as number);
      expectBoundedCost((ident) => svc.navaidsByIdent(ident, {}, 20), build, idents as number);
    },
    0,
  );

  it.each([
    ['combining marks', (size: number) => `${'\u0301\u0323'.repeat(size / 2)}asph`, AIRPORT_COUNT],
    ['one long word', (size: number) => 'a'.repeat(size), 0],
  ] as const)(
    'bounds CPU growth of a runway surface fragment on %s',
    (_, build, matches) => {
      const run = (surface: string) =>
        svc.searchRunways({
          surface,
          includeClosedAirports: false,
          includeClosedRunways: false,
          limit: 20,
        });
      expectBoundedCost(run, build, matches);
    },
    0,
  );
});
