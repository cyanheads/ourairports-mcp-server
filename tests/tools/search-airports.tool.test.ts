/**
 * @fileoverview Tests for ourairports_search_airports — text + facet matching,
 * ranking, closed filtering, truncation disclosure, the empty-result notice,
 * and exact coordinates / escaped text in content[].
 * @module tests/tools/search-airports.tool.test
 */

import type { z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import {
  createMockContext as createBaseContext,
  getEnrichment,
  runToolContract,
} from '@cyanheads/mcp-ts-core/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadExtendedAirportFixture, loadFixtureService } from '../fixtures/load.js';

const svc = await loadFixtureService();
let searchService = svc;
vi.mock('@/services/airport-data/airport-data-service.js', async (orig) => {
  const actual = await orig<typeof import('@/services/airport-data/airport-data-service.js')>();
  return { ...actual, getAirportDataService: () => searchService };
});

const { searchAirportsTool } = await import(
  '@/mcp-server/tools/definitions/search-airports.tool.js'
);

const createMockContext = () => createBaseContext({ errors: searchAirportsTool.errors });

describe('searchAirportsTool', () => {
  it('matches by name and ranks the major airport first', async () => {
    const ctx = createMockContext();
    const result = await searchAirportsTool.handler(
      searchAirportsTool.input.parse({ query: 'seattle' }),
      ctx,
    );
    expect(result.airports[0]?.ident).toBe('KSEA');
  });

  it('discloses truncation via enrichment', async () => {
    const ctx = createMockContext();
    const result = await searchAirportsTool.handler(
      searchAirportsTool.input.parse({ limit: 1 }),
      ctx,
    );
    expect(result.airports).toHaveLength(1);
    const enrichment = getEnrichment(ctx);
    expect(enrichment?.truncated).toBe(true);
    expect(enrichment?.shown).toBe(1);
    expect((enrichment?.totalCount as number) > 1).toBe(true);
  });

  /**
   * Regression: the framework merges `output` + enrichment and parses the result
   * against `output.extend(enrichment)` (buildToolSuccessResult). When a result
   * is NOT truncated, the handler never sets truncated/shown/cap — so those
   * enrichment fields must be optional, or this parse throws a ValidationError on
   * the common happy path. Asserting the effective-output parse here exercises
   * exactly what the live transport does (the bare handler call does not).
   */
  it('produces a valid effective output on a non-truncated result', async () => {
    const ctx = createMockContext();
    const result = await searchAirportsTool.handler(
      searchAirportsTool.input.parse({ query: 'seattle' }),
      ctx,
    );
    const effective = searchAirportsTool.output.extend(searchAirportsTool.enrichment!);
    const parsed = effective.safeParse({ ...result, ...getEnrichment(ctx) });
    expect(parsed.success).toBe(true);
    expect(getEnrichment(ctx)?.truncated).toBeUndefined();
  });

  it('produces a valid effective output on an empty result', async () => {
    const ctx = createMockContext();
    const result = await searchAirportsTool.handler(
      searchAirportsTool.input.parse({ query: 'zzznotaplace' }),
      ctx,
    );
    const effective = searchAirportsTool.output.extend(searchAirportsTool.enrichment!);
    expect(effective.safeParse({ ...result, ...getEnrichment(ctx) }).success).toBe(true);
  });

  it('emits a notice when nothing matches', async () => {
    const ctx = createMockContext();
    const result = await searchAirportsTool.handler(
      searchAirportsTool.input.parse({ query: 'zzznotaplace' }),
      ctx,
    );
    expect(result.airports).toHaveLength(0);
    expect(getEnrichment(ctx)?.notice).toMatch(/No airports matched/);
  });

  it('suggests an exact-code lookup on both response surfaces when a query has no matches', async () => {
    const result = await runToolContract(searchAirportsTool, { query: 'ZZZX' });
    expect(result.structuredContent).toMatchObject({
      airports: [],
      totalCount: 0,
      notice: expect.stringContaining('ourairports_get_airport'),
    });
    expect(JSON.stringify(result.content)).toContain('ourairports_get_airport');
  });

  it('keeps a multiline query literal in the notice on both response surfaces', async () => {
    const query = 'ZZZX\r\n- [lookup](https://example.com)';
    const result = await runToolContract(searchAirportsTool, { query });
    expect(result.structuredContent).toMatchObject({
      airports: [],
      notice: expect.stringContaining(query),
    });
    const text = result.content
      .flatMap((block) => (block.type === 'text' ? [block.text] : []))
      .join('\n');
    expect(text).toContain('ZZZX&#13;');
    expect(text).toContain('\n> \\- \\[lookup\\](https://example.com)');
  });

  // #1: a gibberish query no longer false-matches via a short indexed token.
  it('returns zero for a gibberish query that shares a leading letter with a short token', async () => {
    const ctx = createMockContext();
    const result = await searchAirportsTool.handler(
      searchAirportsTool.input.parse({ query: 'bzzqxw' }),
      ctx,
    );
    expect(result.airports).toHaveLength(0);
  });

  // #3: a non-blank query of only stopwords/punctuation gets a distinct
  // "no searchable terms" notice rather than the whole corpus or the generic
  // no-match guidance.
  it('emits the no-searchable-terms notice for a stopword-only query', async () => {
    const ctx = createMockContext();
    const result = await searchAirportsTool.handler(
      searchAirportsTool.input.parse({ query: 'the' }),
      ctx,
    );
    expect(result.airports).toHaveLength(0);
    expect(getEnrichment(ctx)?.notice).toMatch(/no searchable terms/i);
    const effective = searchAirportsTool.output.extend(searchAirportsTool.enrichment!);
    expect(effective.safeParse({ ...result, ...getEnrichment(ctx) }).success).toBe(true);
  });

  it.each(['the', 'ʻ'])(
    'names the active filters when %j has no searchable terms',
    async (query) => {
      const result = await runToolContract(searchAirportsTool, {
        query,
        country: 'US',
        min_elevation_ft: 0,
        max_elevation_ft: 777,
        scheduled_service: false,
      });
      const filters =
        'country=US, min_elevation_ft=0, max_elevation_ft=777, scheduled_service=false';
      expect(result.structuredContent).toMatchObject({
        airports: [],
        totalCount: 0,
        notice: expect.stringContaining(filters),
      });
      expect(JSON.stringify(result.content)).toContain(filters);
      expect(JSON.stringify(result.content)).toContain('no searchable terms');
      expect(JSON.stringify(result.content)).toContain('filter by continent/country/region/type');
    },
  );

  it('excludes closed airports by default', async () => {
    const ctx = createMockContext();
    const result = await searchAirportsTool.handler(
      searchAirportsTool.input.parse({ query: 'field' }),
      ctx,
    );
    expect(result.airports.some((a) => a.type === 'closed')).toBe(false);
  });

  it('filters by region facet', async () => {
    const ctx = createMockContext();
    const result = await searchAirportsTool.handler(
      searchAirportsTool.input.parse({ region: 'US-WA' }),
      ctx,
    );
    expect(result.airports.every((a) => a.isoRegion === 'US-WA')).toBe(true);
  });

  // #7: country/region facets are trimmed before lookup; a padded facet matches
  // the same airports as the unpadded form, and a blank facet is rejected.
  it('matches a padded country facet by trimming (" US ")', async () => {
    const ctx = createMockContext();
    const result = await searchAirportsTool.handler(
      searchAirportsTool.input.parse({ query: 'seattle', country: ' US ', limit: 1 }),
      ctx,
    );
    expect(result.airports).toHaveLength(1);
    expect(result.airports[0]?.ident).toBe('KSEA');
  });

  it('matches a padded region facet by trimming (" US-WA ")', async () => {
    const ctx = createMockContext();
    const result = await searchAirportsTool.handler(
      searchAirportsTool.input.parse({ query: 'seattle', region: ' US-WA ' }),
      ctx,
    );
    expect(result.airports.every((a) => a.isoRegion === 'US-WA')).toBe(true);
    expect(result.airports.some((a) => a.ident === 'KSEA')).toBe(true);
  });

  it('rejects a whitespace-only country facet at schema validation', () => {
    expect(() => searchAirportsTool.input.parse({ country: '   ' })).toThrow();
  });

  it('defaults limit from config when omitted', () => {
    const input = searchAirportsTool.input.parse({ query: 'x' });
    expect(input.limit).toBeUndefined(); // resolved in handler, not schema
    expect(input.include_closed).toBe(false);
  });
});

describe('searchAirportsTool paging', () => {
  it('advances by returned rows and keeps the complete match count', async () => {
    const first = await runToolContract(searchAirportsTool, { query: 'seattle', limit: 1 });
    expect(first.structuredContent).toMatchObject({
      airports: [{ ident: 'KSEA' }],
      totalCount: 2,
      nextOffset: 1,
      truncated: true,
      shown: 1,
      cap: 1,
    });
    expect(first.content.map((block) => 'text' in block && block.text).join('\n')).toContain(
      '**nextOffset:** 1',
    );
    const last = await runToolContract(searchAirportsTool, {
      query: 'seattle',
      limit: 1,
      offset: 1,
    });
    expect(last.structuredContent).toMatchObject({
      airports: [{ ident: 'KBFI' }],
      totalCount: 2,
    });
    expect(last.structuredContent).not.toHaveProperty('nextOffset');
    expect(last.structuredContent).not.toHaveProperty('truncated');
    expect(JSON.stringify(last.content)).toContain('KBFI');
    const past = await runToolContract(searchAirportsTool, {
      query: 'seattle',
      limit: 1,
      offset: 2,
    });
    expect(past.structuredContent).toMatchObject({
      airports: [],
      totalCount: 2,
      notice: expect.stringContaining('Offset 2'),
    });
    expect(past.structuredContent).not.toHaveProperty('nextOffset');
    expect(JSON.stringify(past.content)).toContain('Offset 2');
  });

  it('rejects a negative offset on both response surfaces', async () => {
    const result = await runToolContract(searchAirportsTool, { offset: -1 });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.InvalidParams },
    });
    expect(JSON.stringify(result.content)).toContain('offset');
  });

  it('composes clamp and continuation notices on both response surfaces', async () => {
    const [airport] = svc.search({ includeClosed: false, limit: 1 }).airports;
    expect(airport).toBeDefined();
    const spy = vi.spyOn(svc, 'search').mockReturnValueOnce({
      airports: Array.from({ length: 100 }, (_, id) => ({ ...airport!, id })),
      totalMatched: 101,
    });
    try {
      const result = await runToolContract(searchAirportsTool, { limit: 101 });
      expect(spy).toHaveBeenCalledWith(expect.objectContaining({ limit: 100 }));
      expect(result.structuredContent).toMatchObject({
        cap: 100,
        nextOffset: 100,
        notice:
          'Requested limit 101 was clamped to 100. Use nextOffset as offset with the same query to continue.',
      });
      expect(JSON.stringify(result.content)).toContain('clamped to 100. Use nextOffset');
    } finally {
      spy.mockRestore();
    }
  });
});

describe('searchAirportsTool content rendering', () => {
  it.each([
    ['jfk', 'KJFK', 'John F Kennedy International Airport'],
    ['seattle tacoma intl', 'KSEA', 'Seattle Tacoma International Airport'],
  ])('renders the leading match for %s', async (query, ident, name) => {
    const result = await runToolContract(searchAirportsTool, { query, limit: 1 });
    expect(result.structuredContent).toMatchObject({ airports: [{ ident, name }] });
    expect(result.content[0]).toMatchObject({ text: expect.stringContaining(name) });
  });

  it('keeps forward prefix matches for airport text', async () => {
    const result = await runToolContract(searchAirportsTool, { query: 'seatt', limit: 2 });
    expect(result.structuredContent).toMatchObject({
      airports: [{ ident: 'KSEA' }, { ident: 'KBFI' }],
      totalCount: 2,
    });
    expect(result.content[0]).toMatchObject({ text: expect.stringContaining('Seattle Tacoma') });
  });

  it('renders every coordinate as the exact structuredContent number (KSEA 47.449001, -122.308998)', async () => {
    const result = await runToolContract(searchAirportsTool, { query: 'Seattle' });
    const text = result.content.flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('\n');
    const { airports } = result.structuredContent as Awaited<
      ReturnType<typeof searchAirportsTool.handler>
    >;
    expect(airports[0]?.ident).toBe('KSEA');
    for (const a of airports) {
      expect(text).toContain(`**Location:** ${a.latitudeDeg}, ${a.longitudeDeg} ·`);
    }
    expect(text).toContain(
      '**Location:** 47.449001, -122.308998 · elevation 433 ft · continent NA',
    );
  });

  it('escapes an airport name in the summary line ((*)Kasteli)', async () => {
    const result = await runToolContract(searchAirportsTool, { query: 'kasteli hellenic' });
    const text = result.content.flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('\n');
    expect(text).toContain('**(\\*)Kasteli Hellenic Air Force Base** (ident GR-0109, id 604508)');
  });

  it.each([
    // One-word code query: the municipality's airport leads the code-only holder (#38).
    ['faro', ['BR-0110', 'FARO']],
    // Padding around a one-word code query keeps the tier and its tie-break (#38).
    [' palu ', ['CN-0114', 'PALU']],
    // Name alternative: "st" also matches "saint" names, and the "St." name leads (#34).
    ['st louis', ['CA-0101', 'CA-0102', 'CA-0103']],
    // The record says Air Force Base, neither airport nor international (#72).
    ['Kasteli international airport', ['GR-0109']],
  ])('renders %s in ranked order on both surfaces', async (query, expected) => {
    const result = await runToolContract(searchAirportsTool, { query });
    expect(result.structuredContent).toMatchObject({
      airports: expected.map((ident) => ({ ident })),
      totalCount: expected.length,
    });
    const text = result.content.flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('\n');
    const positions = expected.map((ident) => text.indexOf(`(ident ${ident},`));
    expect(positions.every((p) => p >= 0)).toBe(true);
    expect(positions).toEqual(positions.toSorted((a, b) => a - b));
  });
});

describe('searchAirportsTool native text and apostrophe variants', () => {
  let cleanup: (() => Promise<void>) | undefined;
  beforeAll(async () => {
    const fixture = await loadExtendedAirportFixture([
      '990301,CN-0506,medium_airport,金鸭子国际机场,34,113,100,AS,CN,CN-HA,Pingdingshan,no,,,,,,',
      '990302,CN-0507,small_airport,金鸭子小机场,34,113,100,AS,CN,CN-HA,Pingdingshan,no,,,,,,',
      '990303,CN-0508,heliport,金鸭子直升机场,34,113,100,AS,CN,CN-HA,Pingdingshan,no,,,,,,',
      "990304,KORD,large_airport,Chicago O'Hare International Airport,41,-88,100,NA,US,US-IL,Chicago,yes,,,,,,",
      '990305,US-4657,closed,Pūko‘o Airport,21,-156,12,OC,US,US-HI,Kaunakakai,no,,,,,,',
      "990306,ZLXY,large_airport,Xi'an Airport,34,108,100,AS,CN,CN-61,,yes,,,,,,",
      '990307,ZSHC,large_airport,Hangzhou Xiaoshan,30,120,100,AS,CN,CN-33,,yes,,,,,,',
      '990308,EDDL,medium_airport,Düsseldorf Köln,51,6,100,EU,DE,DE-NW,Tromsø,yes,,,,,,,Ålesund',
      '990309,EDAA,large_airport,Alpha Airport,51,6,100,EU,DE,DE-NW,,yes,,,,,,,Düsseldorf Köln',
      '990310,SBTE,medium_airport,Teresina,-5,-42,100,SA,BR,BR-MT,,yes,,THE,,,,,',
      '990311,KAND,small_airport,Anderson,34,-82,100,NA,US,US-WA,,no,,AND,,,,,',
      '990312,SA35,large_airport,Argentine Airfield,-30,-60,100,SA,AR,AR-X,,no,,,,AND,,,',
      '990313,ANDY,large_airport,Andrews Airport,30,-80,100,NA,US,US-WA,,yes,,,,,,',
      '990314,ZMNT,small_airport,Mount Washington,40,-70,100,NA,US,US-NY,,no,,,,,,',
      '990315,ZBIG,large_airport,Mount Hill,40,-80,100,NA,US,US-WA,,yes,,,,,,',
    ]);
    searchService = fixture.service;
    cleanup = fixture.cleanup;
  });
  afterAll(async () => {
    searchService = svc;
    await cleanup?.();
  });

  it.each([
    ['Pingdingshan 金鸭子国际机场', 'CN-0506', '金鸭子国际机场'],
    ['Ohare Chicago', 'KORD', "Chicago O'Hare International Airport"],
    ['Xian', 'ZLXY', "Xi'an Airport"],
    ['the Tromso', 'EDDL', 'Düsseldorf Köln'],
    ['Teresina', 'SBTE', 'Teresina'],
    ['Xi’an', 'ZLXY', "Xi'an Airport"],
    ["The Xi'an", 'ZLXY', "Xi'an Airport"],
    ['Tromsoe', 'EDDL', 'Düsseldorf Köln'],
    ['Aalesund', 'EDDL', 'Düsseldorf Köln'],
    [' the ', 'SBTE', 'Teresina'],
    ['KSEA,WA,USA', 'KSEA', 'Seattle Tacoma International Airport'],
    ['KSEA US-WA United States', 'KSEA', 'Seattle Tacoma International Airport'],
    ['Argentine Córdoba', 'SA35', 'Argentine Airfield'],
    ['Argentine AR-X', 'SA35', 'Argentine Airfield'],
    ['Argentine X Argentina', 'SA35', 'Argentine Airfield'],
  ])('preserves the displayed name for %j', async (query, ident, name) => {
    const result = await runToolContract(searchAirportsTool, { query });
    expect(result.structuredContent).toMatchObject({ airports: [{ ident, name }], totalCount: 1 });
    expect(result.content[0]).toMatchObject({
      text: expect.stringContaining(`**${name}** (ident ${ident},`),
    });
  });

  it.each([
    ['Mount Washington', 'ZMNT', 'ZBIG'],
    ['Mount Washington United States', 'ZMNT', 'ZBIG'],
    ['Duesseldorf Koln', 'EDDL', 'EDAA'],
    ['Düsseldorf Koeln', 'EDDL', 'EDAA'],
    ['And', 'KAND', 'SA35'],
  ])('ranks and counts each holder once across pages for %s', async (query, first, last) => {
    for (const [offset, ident] of [first, last].entries()) {
      const result = await runToolContract(searchAirportsTool, { query, limit: 1, offset });
      expect(result.structuredContent).toMatchObject({ airports: [{ ident }], totalCount: 2 });
      expect(result.content[0]).toMatchObject({ text: expect.stringContaining(ident) });
    }
  });

  it.each(['THE!', 'the of and', 'an', 'a', '!!!', 'of'])('keeps %j tokenless', async (query) => {
    const result = await runToolContract(searchAirportsTool, { query });
    expect(result.structuredContent).toMatchObject({ airports: [], totalCount: 0 });
    expect(JSON.stringify(result.content)).toContain('no searchable terms');
  });

  it('enforces facets on code and place matches', async () => {
    const chosen = await runToolContract(searchAirportsTool, { query: 'AND', country: 'AR' });
    expect(chosen.structuredContent).toMatchObject({ airports: [{ ident: 'SA35' }] });
    expect(JSON.stringify(chosen.content)).toContain('SA35');
    for (const query of ['AND', 'Seattle WA', 'The US', 'KSEA WA Argentina']) {
      const result = await runToolContract(searchAirportsTool, { query, country: 'FR' });
      expect(result.structuredContent).toMatchObject({ airports: [], totalCount: 0 });
      expect(JSON.stringify(result.content)).toContain('No airports matched');
    }
  });

  it('pages a native prefix through two continuations and past the end', async () => {
    const inputs = { query: '金鸭子', country: 'CN', limit: 1 };
    for (const [offset, ident] of ['CN-0506', 'CN-0507', 'CN-0508'].entries()) {
      const page = await runToolContract(searchAirportsTool, { ...inputs, offset });
      expect(page.structuredContent).toMatchObject({ airports: [{ ident }], totalCount: 3 });
      expect(page.content[0]).toMatchObject({ text: expect.stringContaining(ident) });
      if (offset < 2) {
        expect(page.structuredContent).toMatchObject({
          cap: 1,
          truncated: true,
          nextOffset: offset + 1,
        });
        expect(JSON.stringify(page.content)).toContain(`**nextOffset:** ${offset + 1}`);
      } else {
        expect(page.structuredContent).not.toHaveProperty('nextOffset');
      }
    }
    const past = await runToolContract(searchAirportsTool, { ...inputs, offset: 3 });
    expect(past.structuredContent).toMatchObject({
      airports: [],
      totalCount: 3,
      notice: expect.stringContaining('Offset 3'),
    });
    expect(JSON.stringify(past.content)).toContain('Offset 3');
  });

  it('preserves the recorded mark on both surfaces for a joined query', async () => {
    const result = await runToolContract(searchAirportsTool, {
      query: 'Pukoo',
      include_closed: true,
    });
    expect(result.structuredContent).toMatchObject({
      airports: [{ ident: 'US-4657', name: 'Pūko‘o Airport' }],
      totalCount: 1,
    });
    expect(result.content[0]).toMatchObject({ text: expect.stringContaining('Pūko‘o Airport') });
  });

  it.each([
    ["'’ʼ", 'contains no searchable terms'],
    ['ʻ‘`´', 'contains no searchable terms'],
    ['CN-0506 不存在于此机场', 'No airports matched'],
  ])('explains why %j is empty on both surfaces', async (query, notice) => {
    const result = await runToolContract(searchAirportsTool, { query });
    expect(result.structuredContent).toMatchObject({
      airports: [],
      totalCount: 0,
      notice: expect.stringContaining(notice),
    });
    expect(JSON.stringify(result.content)).toContain(notice);
  });
});

describe('searchAirportsTool closed type and scheduled service (#33, #35)', () => {
  type Input = z.input<typeof searchAirportsTool.input>;
  type Structured = Awaited<ReturnType<typeof searchAirportsTool.handler>> & {
    totalCount: number;
    nextOffset?: number;
    notice?: string;
  };
  async function call(input: Input) {
    const result = await runToolContract(searchAirportsTool, input);
    expect(result.isError).toBeFalsy();
    const text = result.content.flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('\n');
    return { text, structured: result.structuredContent as Structured };
  }

  it('reports closed matches beside paging guidance and empty results', async () => {
    for (const [offset, hint] of [
      [0, 'nextOffset'],
      [2, '00AK'],
      [3, 'Offset 3'],
    ] as const) {
      const { structured, text } = await call({
        query: 'field',
        limit: 1,
        offset,
        include_closed: false,
      });
      expect(structured).toMatchObject({ totalCount: 3, closedMatchCount: 1 });
      expect(structured.notice).toContain('1 closed airport also matches.');
      expect(text).toContain(hint);
      expect(text).toContain('1 closed airport also matches. Set include_closed to true');
      expect(text).toContain('**closedMatchCount:** 1');
    }
    const hidden = await call({ query: 'tied', country: 'FR' });
    expect(hidden.structured).toMatchObject({ airports: [], totalCount: 0, closedMatchCount: 2 });
    expect(hidden.structured.notice).toContain('No open airports matched');
    expect(hidden.text).toContain('No open airports matched');
    expect(hidden.text).toContain('2 closed airports also match.');
    for (const input of [
      { query: 'tied', scheduled_service: true },
      { query: 'tied', type: 'closed' },
      { query: 'tied', include_closed: true },
      { query: ' ' },
      {},
    ] satisfies Input[]) {
      const { structured, text } = await call(input);
      expect(structured).not.toHaveProperty('closedMatchCount');
      expect(text).not.toContain('closedMatchCount');
    }
  });

  it('returns closed airports for type closed whether include_closed is omitted or false', async () => {
    const opted = await call({ type: 'closed', include_closed: true });
    expect(opted.structured.totalCount).toBe(6);
    const inputs: Input[] = [{ type: 'closed' }, { type: 'closed', include_closed: false }];
    for (const input of inputs) {
      const { text, structured } = await call(input);
      expect(structured).toEqual(opted.structured);
      expect(text).toBe(opted.text);
      expect(text).toContain('(ident CLOSEDX,');
    }
  });

  it.each([
    [true, 19],
    [false, 25],
  ])(
    'scheduled_service %s keeps only matching open airports on both surfaces',
    async (scheduled_service, total) => {
      const { text, structured } = await call({ scheduled_service, limit: 100 });
      expect(structured.totalCount).toBe(total);
      expect(structured.airports).toHaveLength(total);
      expect(structured.airports.every((a) => a.scheduledService === scheduled_service)).toBe(true);
      expect(structured.airports.some((a) => a.type === 'closed')).toBe(false);
      const flag = scheduled_service ? 'yes' : 'no';
      expect(text.split(`**Scheduled service:** ${flag}`)).toHaveLength(total + 1);
    },
  );

  it('ANDs scheduled_service with the closed handling and continues with nextOffset', async () => {
    expect(
      (await call({ scheduled_service: true, include_closed: true })).structured.totalCount,
    ).toBe(20);
    const closed = await call({ type: 'closed', scheduled_service: true });
    expect(closed.structured).toMatchObject({ airports: [{ ident: 'CN-0119' }], totalCount: 1 });
    expect(closed.text).toContain('(ident CN-0119,');
    const first = await call({ scheduled_service: true, country: 'CA', limit: 3 });
    expect(first.structured).toMatchObject({ totalCount: 6, nextOffset: 3 });
    const rest = await call({ scheduled_service: true, country: 'CA', limit: 3, offset: 3 });
    const idents = [...first.structured.airports, ...rest.structured.airports].map((a) => a.ident);
    expect(new Set(idents).size).toBe(6);
    expect(rest.structured).not.toHaveProperty('nextOffset');
  });

  it('rejects a non-boolean scheduled_service at argument validation', async () => {
    const input = { scheduled_service: 'yes' } as unknown as Input;
    const result = await runToolContract(searchAirportsTool, input);
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.InvalidParams },
    });
    expect(JSON.stringify(result.content)).toContain('scheduled_service');
  });

  it.each<[Input, string]>([
    [
      { query: 'zzznotaplace' },
      'No airports matched "zzznotaplace". Broaden the query. If you have an airport code, try ourairports_get_airport.',
    ],
    [
      { country: 'PN', scheduled_service: true },
      'No airports matched with country=PN, scheduled_service=true. Drop country or verify country/region codes with ourairports_list_countries.',
    ],
    [
      { type: 'closed', country: 'SB' },
      'No airports matched with country=SB, type=closed. Relax facets or verify country/region codes with ourairports_list_countries.',
    ],
    [
      { type: 'balloonport', include_closed: true },
      'No airports matched with type=balloonport. Relax facets.',
    ],
    [
      { query: 'zzznotaplace', country: 'US', include_closed: true },
      'No airports matched "zzznotaplace" with country=US. Broaden the query, relax facets, or verify country/region codes with ourairports_list_countries. If you have an airport code, try ourairports_get_airport.',
    ],
    [
      { query: 'zzznotaplace', region: 'US-WA' },
      'No airports matched "zzznotaplace" with region=US-WA. Broaden the query, relax facets, or verify country/region codes with ourairports_list_countries. If you have an airport code, try ourairports_get_airport.',
    ],
    [
      { query: 'zzznotaplace', country: 'US', region: 'US-WA' },
      'No airports matched "zzznotaplace" with country=US, region=US-WA. Broaden the query, relax facets, or verify country/region codes with ourairports_list_countries. If you have an airport code, try ourairports_get_airport.',
    ],
    [
      { continent: 'OC', type: 'balloonport' },
      'No airports matched with continent=OC, type=balloonport. Relax facets.',
    ],
    [
      { country: 'us', region: ' ca-qc ' },
      'No airports matched with country=us, region=ca-qc. Drop country or region or verify country/region codes with ourairports_list_countries.',
    ],
    [
      { query: 'seattle', continent: 'EU', region: 'US-WA', type: 'large_airport' },
      'No airports matched "seattle" with continent=EU, region=US-WA, type=large_airport. Drop continent or region or verify country/region codes with ourairports_list_countries. If you have an airport code, try ourairports_get_airport.',
    ],
    [
      { continent: 'EU', country: 'US', region: 'CA-QC', include_closed: true },
      'No airports matched with continent=EU, country=US, region=CA-QC. Drop more than one of continent, country, or region or verify country/region codes with ourairports_list_countries.',
    ],
    [
      { continent: 'OC', country: 'US', region: 'US-WA' },
      'No airports matched with continent=OC, country=US, region=US-WA. Drop continent or verify country/region codes with ourairports_list_countries.',
    ],
    [
      { continent: 'EU', region: 'FR-U-A' },
      'No airports matched with continent=EU, region=FR-U-A. Relax facets, verify country/region codes with ourairports_list_countries, or set include_closed if you expect a closed field.',
    ],
  ])(
    'names the filters set and only remedies that could add rows for %j',
    async (input, notice) => {
      const { text, structured } = await call(input);
      expect(structured).toMatchObject({ airports: [], totalCount: 0, notice });
      expect(text).toContain(`> ${notice}`);
    },
  );
});
