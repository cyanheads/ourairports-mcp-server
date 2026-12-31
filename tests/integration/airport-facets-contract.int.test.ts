/**
 * @fileoverview Country/region discovery and search contract regressions.
 * @module tests/integration/airport-facets-contract.int.test
 */

import { z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { toolContractSuite } from '@cyanheads/mcp-ts-core/testing/vitest';
import { describe, expect, it, vi } from 'vitest';
import { loadExtendedAirportFixture, loadFixtureService } from '../fixtures/load.js';

const svc = await loadFixtureService();
vi.mock('@/services/airport-data/airport-data-service.js', async (orig) => {
  const actual = await orig<typeof import('@/services/airport-data/airport-data-service.js')>();
  return { ...actual, getAirportDataService: () => svc };
});
const { searchAirportsTool } = await import(
  '@/mcp-server/tools/definitions/search-airports.tool.js'
);
const { searchRunwaysTool } = await import('@/mcp-server/tools/definitions/search-runways.tool.js');
const { listCountriesTool } = await import('@/mcp-server/tools/definitions/list-countries.tool.js');
const { findAirportsTool } = await import('@/mcp-server/tools/definitions/find-airports.tool.js');
const { findNavaidsTool } = await import('@/mcp-server/tools/definitions/find-navaids.tool.js');
const { getAirportTool } = await import('@/mcp-server/tools/definitions/get-airport.tool.js');

const seattle = { latitude: 47.45, longitude: -122.31 };

describe('empty form fields at the tool boundary', () => {
  for (const [definition, args, keys] of [
    [searchAirportsTool, { country: 'US' }, ['type', 'continent']],
    [searchRunwaysTool, { country: 'US' }, ['type', 'surface', 'sort', 'continent']],
    [findAirportsTool, seattle, ['type']],
    [findNavaidsTool, { country: 'US' }, ['type', 'ident', 'airport_code']],
    [listCountriesTool, { country: 'US' }, ['continent']],
  ] as const) {
    it(`${definition.name} treats empty optional strings as absent but rejects whitespace`, async () => {
      const reference = await runToolContract(definition, args);
      expect(reference.isError).toBeFalsy();
      expect(reference.structuredContent).toMatchObject({ totalCount: expect.any(Number) });
      for (const key of keys) {
        const empty = await runToolContract(definition, { ...args, [key]: '' });
        expect(empty.structuredContent).toEqual(reference.structuredContent);
        expect(empty.content).toEqual(reference.content);
        const whitespace = await runToolContract(definition, { ...args, [key]: ' ' });
        expect(whitespace.structuredContent).toMatchObject({ error: { code: -32602 } });
        expect(JSON.stringify(whitespace.content)).toContain(key);
      }
      const blanks = Object.fromEntries(keys.map((key) => [key, '']));
      const combined = await runToolContract(definition, { ...args, ...blanks });
      expect(combined.structuredContent).toEqual(reference.structuredContent);
      expect(combined.content).toEqual(reference.content);
    });
  }

  it('still requires an anchor, a detail code and nonblank list members', async () => {
    const missing = await runToolContract(findNavaidsTool, { ident: '', airport_code: '' });
    expect(missing.structuredContent).toMatchObject({
      error: { data: { reason: 'mode_conflict' } },
    });
    for (const call of [
      runToolContract(getAirportTool, { code: '' }),
      runToolContract(searchRunwaysTool, { surface: ['grass', ''] }),
    ]) {
      expect((await call).structuredContent).toMatchObject({ error: { code: -32602 } });
    }
  });
});

// Exercise the wire parser with valid and intentionally malformed arguments.
function wireCall(tool: Parameters<typeof runToolContract>[0], input: Record<string, unknown>) {
  return runToolContract(tool, input);
}

describe('one or several types', () => {
  for (const [tool, args, count] of [
    [searchAirportsTool, { region: 'US-WA', include_closed: false }, 2],
    [findAirportsTool, { ...seattle, include_closed: false }, 2],
    [searchRunwaysTool, { region: 'US-WA', include_closed_airports: false }, 3],
  ] as const) {
    it(`${tool.name} selects closed and large airports before paging`, async () => {
      const input = { ...args, limit: 1, type: ['large_airport', 'closed', 'closed'] };
      const first = await wireCall(tool, input);
      expect(first.structuredContent).toMatchObject({ totalCount: count, nextOffset: 1 });
      expect(JSON.stringify(first.content)).toContain('KSEA');
      const last = await wireCall(tool, { ...input, offset: count - 1 });
      expect(last.structuredContent).toMatchObject({ totalCount: count });
      expect(JSON.stringify(last.content)).toContain('CLOSEDX');
      const past = await wireCall(tool, { ...input, offset: count });
      expect(past.structuredContent).toMatchObject({ totalCount: count });
      expect(JSON.stringify(past.content)).toContain('past');
    });
  }

  it('counts navaids once across selected types and reports the selection on exclusions', async () => {
    const type = ['VOR-DME', 'VORTAC', 'VORTAC', 'VOR'];
    const result = await wireCall(findNavaidsTool, { type, region: 'US-WA', limit: 1 });
    expect(result.structuredContent).toMatchObject({
      totalCount: 2,
      nextOffset: 1,
      navaids: [{ ident: 'SEA' }],
      notice: expect.stringMatching(/Excluded 1 .*VOR-DME.*VORTAC.*VOR/),
    });
    expect(JSON.stringify(result.content)).toMatch(/VOR-DME.*VORTAC.*VOR/);
    for (const [input, count] of [
      [{ ident: 'BIK' }, 1],
      [{ airport_code: 'KJFK' }, 1],
      [seattle, 2],
    ] as const) {
      const selected = await wireCall(findNavaidsTool, { ...input, type });
      expect(selected.structuredContent).toMatchObject({ totalCount: count });
      expect(JSON.stringify(selected.content)).toContain('VOR-DME');
    }
  });

  for (const [tool, args, types] of [
    [searchAirportsTool, { country: 'PN' }, ['heliport', 'closed']],
    [searchRunwaysTool, { country: 'PN' }, ['heliport', 'closed']],
    [findAirportsTool, { latitude: 0, longitude: 0 }, ['heliport', 'closed']],
    [findNavaidsTool, { country: 'PN' }, ['VOR-DME', 'NDB']],
  ] as const) {
    it(`${tool.name} names all selected types on a miss and rejects invalid selections`, async () => {
      const result = await wireCall(tool, { ...args, type: types });
      expect(result.structuredContent).toMatchObject({ totalCount: 0 });
      for (const type of types) {
        expect(result.structuredContent).toMatchObject({ notice: expect.stringContaining(type) });
        expect(JSON.stringify(result.content)).toContain(type);
      }
      for (const type of [[], [types[0], ''], [types[0], 'other'], 'other']) {
        const rejected = await wireCall(tool, { ...args, type });
        expect(rejected.structuredContent).toMatchObject({ error: { code: -32602 } });
        expect(JSON.stringify(rejected.content)).toContain('type');
        if (type.includes('other')) expect(JSON.stringify(rejected.content)).toContain(types[0]);
      }
    });
  }
});

describe('empty results suggest only filters that can widen the search', () => {
  const open = [
    'large_airport',
    'medium_airport',
    'small_airport',
    'heliport',
    'seaplane_base',
    'balloonport',
  ];
  const classes = [
    'asphalt',
    'concrete',
    'gravel',
    'grass',
    'dirt',
    'water',
    'snow_ice',
    'unclassified',
  ];

  for (const [tool, args] of [
    [searchAirportsTool, { query: 'CLOSEDX' }],
    [findAirportsTool, { airport_code: 'CLOSEDX', radius_km: 1 }],
    [searchRunwaysTool, { airport_code: 'CLOSEDX', radius_km: 1 }],
  ] as const) {
    it(`${tool.name} widens all open types by adding closed`, async () => {
      const miss = await wireCall(tool, { ...args, type: [...open, 'heliport'] });
      expect(miss.structuredContent).toMatchObject({ totalCount: 0 });
      for (const surface of [miss.structuredContent, miss.content]) {
        expect(JSON.stringify(surface)).toMatch(/add(?:ing)? closed to type/i);
        expect(JSON.stringify(surface)).not.toMatch(/drop(?:ping)? (?:the )?type/i);
      }
      const hit = await wireCall(tool, { ...args, type: [...open, 'closed'] });
      expect(hit.structuredContent).toMatchObject({ totalCount: 1 });
      expect(JSON.stringify(hit.content)).toContain('CLOSEDX');
    });
  }

  for (const [tool, args] of [
    [searchAirportsTool, { query: 'zzznotaplace' }],
    [findAirportsTool, { latitude: 0, longitude: 0 }],
    [
      searchRunwaysTool,
      { latitude: 0, longitude: 0, surface_class: classes, include_closed_runways: true },
    ],
  ] as const) {
    it(`${tool.name} echoes an exhaustive selection without suggesting its removal`, async () => {
      const result = await wireCall(tool, { ...args, type: [...open, 'closed'] });
      expect(result.structuredContent).toMatchObject({ totalCount: 0 });
      for (const surface of [result.structuredContent, result.content]) {
        expect(JSON.stringify(surface)).toContain('balloonport or closed');
        expect(JSON.stringify(surface)).not.toMatch(/drop|relax facets|adding closed/i);
      }
    });
  }

  it('drops zero minimums and single characters, preserving useful partial alternatives', async () => {
    const result = await wireCall(searchRunwaysTool, {
      latitude: 0,
      longitude: 0,
      surface_class: classes,
      surface: ['g', 'x'],
      min_length_ft: 0,
      min_width_ft: 0,
    });
    const partial = await wireCall(searchRunwaysTool, {
      latitude: 0,
      longitude: 0,
      surface_class: classes.slice(1),
      surface: ['g', 'xyz'],
      min_length_ft: 2,
      min_width_ft: 0,
    });
    for (const surface of [result.structuredContent, result.content]) {
      expect(JSON.stringify(surface)).toMatch(/dropping surface, min_length_ft, or min_width_ft/);
      expect(JSON.stringify(surface)).not.toMatch(/lowering|shortening/);
    }
    for (const surface of [partial.structuredContent, partial.content]) {
      expect(JSON.stringify(surface)).toMatch(
        /shortening surface fragments, lowering min_length_ft, dropping surface_class or min_width_ft/,
      );
    }
  });

  for (const args of [
    { ident: 'unknownzz' },
    { name: 'unknownzz' },
    { latitude: 0, longitude: 0 },
  ]) {
    it(`never suggests dropping a navaid type that can't help ${JSON.stringify(args)}`, async () => {
      const type = ['NDB', 'VOR', 'VOR-DME', 'VORTAC', 'TACAN', 'DME', 'NDB-DME'];
      const full = await wireCall(findNavaidsTool, { ...args, type });
      const partial = await wireCall(findNavaidsTool, { ...args, type: type.slice(1) });
      for (const key of ['structuredContent', 'content'] as const) {
        expect(JSON.stringify(full[key])).toContain('NDB-DME');
        for (const result of [full, partial])
          expect(JSON.stringify(result[key])).not.toMatch(/drop|remove filters/i);
      }
    });
  }
});

describe('advertised facet patterns', () => {
  const shapes = [
    { field: 'country', valid: [' us ', '\tca\r\n'], invalid: [' ', 'USA', 'U S'] },
    {
      field: 'region',
      valid: [' us-wa ', '\tks-u-a\r\n'],
      invalid: ['\n', 'WA', 'US_WA', 'US-W-A-X'],
    },
  ] as const;

  for (const definition of [
    searchAirportsTool,
    searchRunwaysTool,
    listCountriesTool,
    findNavaidsTool,
  ]) {
    const { properties } = z.toJSONSchema(definition.input, { io: 'input' });
    for (const { field, valid, invalid } of definition === listCountriesTool
      ? shapes.slice(0, 1)
      : shapes) {
      it(`${definition.name} advertises the same ${field} spelling it parses`, () => {
        const property = properties?.[field];
        if (typeof property !== 'object') throw new Error(`Missing advertised ${field} schema.`);
        const variants = property.anyOf;
        const pattern = variants?.find((variant) => typeof variant.pattern === 'string')?.pattern;
        if (typeof pattern !== 'string') throw new Error(`Missing advertised ${field} pattern.`);
        const regex = new RegExp(pattern);
        expect(variants).toContainEqual(expect.objectContaining({ const: '' }));
        for (const value of valid) {
          expect(definition.input.safeParse({ [field]: value }).success).toBe(true);
          expect(regex.test(value)).toBe(true);
        }
        for (const value of invalid) {
          expect(definition.input.safeParse({ [field]: value }).success).toBe(false);
          expect(regex.test(value)).toBe(false);
        }
      });
    }
  }
});

describe('facet validation and scoped discovery', () => {
  for (const definition of [searchAirportsTool, searchRunwaysTool]) {
    toolContractSuite(definition, {
      success: [{ name: 'accepts a valid empty country', input: { country: 'PN' } }],
      errors: [
        {
          name: 'unknown country',
          input: { country: 'UK' },
          code: JsonRpcErrorCode.NotFound,
          reason: 'unknown_country',
        },
        {
          name: 'unknown region',
          input: { region: 'US-ZZ' },
          code: JsonRpcErrorCode.NotFound,
          reason: 'unknown_region',
        },
      ],
    });
    it(`${definition.name} keeps valid empty selections, compound regions, and whitespace rejection`, async () => {
      for (const input of [
        { country: 'PN' },
        { region: 'KS-U-A' },
        { country: 'US', region: 'CA-BC' },
      ]) {
        const result = await runToolContract(definition, input);
        expect(result.isError).toBeFalsy();
        expect(result.structuredContent).toMatchObject({
          totalCount: 0,
          notice: expect.stringContaining('No '),
        });
        expect(JSON.stringify(result.content)).toContain('No ');
      }
      for (const input of [
        { country: 'us' },
        { country: ' us ' },
        { region: 'us-wa' },
        { region: ' us-wa ' },
        { region: 'ar-u' },
        { region: 'us-u-a' },
        { region: 'TW-X-KM' },
        { country: 'XK' },
        { country: 'XP' },
        { country: 'ZZ' },
      ]) {
        expect((await runToolContract(definition, input)).isError).toBeFalsy();
      }
      for (const input of [{ country: ' ' }, { region: '\n' }]) {
        const result = await runToolContract(definition, input);
        expect(result.structuredContent).toMatchObject({
          error: { code: JsonRpcErrorCode.InvalidParams },
        });
      }
    });
    it(`${definition.name} rejects malformed and unknown facets on both surfaces`, async () => {
      for (const input of [
        { country: 'USA' },
        { region: 'Washington' },
        { region: 'WA' },
        { region: 'US_WA' },
      ]) {
        const result = await runToolContract(definition, input);
        expect(result.isError).toBe(true);
        expect(result.structuredContent).toMatchObject({ error: { code: -32602 } });
        expect(JSON.stringify(result.content)).toMatch(/format|letters|segments/);
      }
      for (const [input, reason, code] of [
        [{ country: 'UK' }, 'unknown_country', 'UK'],
        [{ country: 'XX' }, 'unknown_country', 'XX'],
        [{ region: 'US-ZZ' }, 'unknown_region', 'US-ZZ'],
      ] as const) {
        const result = await runToolContract(definition, input);
        expect(result.isError).toBe(true);
        expect(result.structuredContent).toMatchObject({
          error: {
            code: -32001,
            message: expect.stringContaining(code),
            data: {
              reason,
              recovery: { hint: expect.stringContaining('ourairports_list_countries') },
            },
          },
        });
        expect(JSON.stringify(result.content)).toContain(reason);
        expect(JSON.stringify(result.content)).toContain('ourairports_list_countries');
      }
    });
    it(`${definition.name} accepts literal empty facets as unset`, async () => {
      const blank = await runToolContract(definition, { country: '', region: '', limit: 1 });
      const omitted = await runToolContract(definition, { limit: 1 });
      expect(blank.isError).toBeFalsy();
      expect(blank.structuredContent).toEqual(omitted.structuredContent);
    });
  }
  it('restricts nested regions to one country and ANDs continent', async () => {
    const result = await runToolContract(listCountriesTool, {
      country: ' us ',
      include_regions: true,
    });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      countries: [
        {
          code: 'US',
          regions: expect.arrayContaining([{ code: 'US-WA', name: 'Washington', airportCount: 2 }]),
        },
      ],
      totalCount: 1,
    });
    expect(JSON.stringify(result.content)).toContain('US-WA Washington');
    const mismatch = await runToolContract(listCountriesTool, { country: 'US', continent: 'EU' });
    expect(mismatch.isError).toBeFalsy();
    expect(mismatch.structuredContent).toMatchObject({
      countries: [],
      totalCount: 0,
      notice: expect.stringContaining('US'),
    });
    expect(JSON.stringify(mismatch.content)).toContain('EU');
    const kosovo = await runToolContract(listCountriesTool, {
      country: 'xk',
      include_regions: true,
    });
    expect(kosovo.structuredContent).toMatchObject({
      countries: [{ code: 'XK', regions: [{ code: 'KS-U-A' }] }],
      totalCount: 1,
    });
    expect(JSON.stringify(kosovo.content)).toContain('KS-U-A');
    expect(
      (await runToolContract(listCountriesTool, { include_regions: true })).isError,
    ).toBeFalsy();
    expect(
      (await runToolContract(listCountriesTool, { continent: 'EU', include_regions: true }))
        .isError,
    ).toBeFalsy();
    expect((await runToolContract(listCountriesTool, { country: '' })).structuredContent).toEqual(
      (await runToolContract(listCountriesTool, {})).structuredContent,
    );
    for (const country of ['USA', ' '])
      expect(
        (await runToolContract(listCountriesTool, { country })).structuredContent,
      ).toMatchObject({ error: { code: JsonRpcErrorCode.InvalidParams } });
  });
});

describe('closed type and scheduled service across the airport-facet tools (#33, #35)', () => {
  const ANKANG = { latitude: 32.7, longitude: 108.9 };
  toolContractSuite(searchAirportsTool, {
    success: [
      { name: 'type closed without include_closed', input: { type: 'closed' } },
      { name: 'scheduled_service', input: { scheduled_service: false, country: 'CN' } },
    ],
  });
  toolContractSuite(searchRunwaysTool, {
    success: [
      { name: 'type closed without include_closed_airports', input: { type: 'closed' } },
      { name: 'scheduled_service', input: { scheduled_service: true, region: 'US-WA' } },
    ],
  });
  toolContractSuite(findAirportsTool, {
    success: [
      { name: 'type closed without include_closed', input: { ...ANKANG, type: 'closed' } },
      { name: 'scheduled_service', input: { ...ANKANG, scheduled_service: true } },
    ],
  });

  /** totalCount on structuredContent and its `**N total**` line in content[]. */
  async function totals(results: Promise<Awaited<ReturnType<typeof runToolContract>>>[]) {
    return (await Promise.all(results)).map((result) => {
      expect(result.isError).toBeFalsy();
      const { totalCount } = result.structuredContent as { totalCount: number };
      expect(JSON.stringify(result.content)).toContain(`**${totalCount} total**`);
      return totalCount;
    });
  }

  it('type closed counts the closed airports with the closed flag omitted, false, or true', async () => {
    expect(
      await totals([
        runToolContract(searchAirportsTool, { type: 'closed', limit: 1 }),
        runToolContract(searchAirportsTool, { type: 'closed', include_closed: false, limit: 1 }),
        runToolContract(searchAirportsTool, { type: 'closed', include_closed: true, limit: 1 }),
        runToolContract(searchRunwaysTool, { type: 'closed', limit: 1 }),
        runToolContract(searchRunwaysTool, {
          type: 'closed',
          include_closed_airports: false,
          limit: 1,
        }),
        runToolContract(searchRunwaysTool, {
          type: 'closed',
          include_closed_airports: true,
          limit: 1,
        }),
        runToolContract(findAirportsTool, { ...ANKANG, type: 'closed', limit: 1 }),
        runToolContract(findAirportsTool, {
          ...ANKANG,
          type: 'closed',
          include_closed: false,
          limit: 1,
        }),
        runToolContract(findAirportsTool, { ...ANKANG, type: 'closed', include_closed: true }),
      ]),
    ).toEqual([6, 6, 6, 2, 2, 2, 1, 1, 1]);
  });

  it('scheduled_service narrows totalCount and leaves the closed exclusion in place', async () => {
    expect(
      await totals([
        runToolContract(searchAirportsTool, { limit: 1 }),
        runToolContract(searchAirportsTool, { scheduled_service: true, limit: 1 }),
        runToolContract(searchAirportsTool, { scheduled_service: false, limit: 1 }),
        runToolContract(searchAirportsTool, {
          scheduled_service: true,
          include_closed: true,
          limit: 1,
        }),
        runToolContract(searchAirportsTool, { scheduled_service: true, type: 'closed' }),
        runToolContract(searchRunwaysTool, { limit: 1 }),
        runToolContract(searchRunwaysTool, { scheduled_service: true, limit: 1 }),
        runToolContract(findAirportsTool, { ...ANKANG, limit: 1 }),
        runToolContract(findAirportsTool, { ...ANKANG, scheduled_service: true, limit: 1 }),
        runToolContract(findAirportsTool, { ...ANKANG, scheduled_service: false }),
      ]),
    ).toEqual([44, 19, 25, 20, 1, 9, 9, 3, 2, 1]);
  });
});

describe('continent across airport and runway search', () => {
  it.each([
    [searchAirportsTool, 21, 'KJFK', 'PALU'],
    [searchRunwaysTool, 5, 'KSEA', 'KBFI'],
  ] as const)('$name filters before counting and paging', async (tool, total, first, last) => {
    const page = await wireCall(tool, { continent: 'NA', limit: 1 });
    expect(page.structuredContent).toMatchObject({ totalCount: total, nextOffset: 1 });
    expect(JSON.stringify(page.content)).toContain(`(ident ${first},`);
    expect(JSON.stringify(page.content)).toContain('continent NA');
    const folded = await wireCall(tool, { continent: 'na', limit: 1 });
    expect(folded.structuredContent).toEqual(page.structuredContent);
    expect(folded.content).toEqual(page.content);
    const all = await wireCall(tool, { continent: 'NA', limit: 100 });
    expect(JSON.stringify(all.content)).toContain(`(ident ${last},`);
    expect(JSON.stringify(all.content)).not.toMatch(/continent (?!NA)/);
    const past = await wireCall(tool, { continent: 'NA', offset: total });
    expect(past.structuredContent).toMatchObject({
      totalCount: total,
      notice: expect.stringContaining('past'),
    });
    for (const continent of ['Africa', 'XX', ' ', ['NA']]) {
      const rejected = await wireCall(tool, { continent });
      expect(rejected.structuredContent).toMatchObject({ error: { code: -32602 } });
      expect(JSON.stringify(rejected.content)).toMatch(/continent.*AF.*SA/);
    }
  });

  it('combines with every other facet and the hidden closed count', async () => {
    const airports = await wireCall(searchAirportsTool, {
      continent: 'OC',
      country: 'sb',
      region: 'SB-CT',
      scheduled_service: true,
      type: ['medium_airport', 'closed'],
      min_elevation_ft: 28,
    });
    expect(airports.structuredContent).toMatchObject({
      totalCount: 1,
      airports: [{ ident: 'AGGH', continent: 'OC' }],
    });
    const runways = await wireCall(searchRunwaysTool, {
      continent: 'AS',
      airport_code: 'VIDP',
      surface: 'asp',
      sort: 'length_desc',
      limit: 1,
    });
    expect(runways.structuredContent).toMatchObject({
      totalCount: 2,
      airportCount: 1,
      runways: [{ airport: { ident: 'VIDP' }, runway: { lengthFt: 14534 } }],
    });
    const hidden = await wireCall(searchAirportsTool, { query: 'Etchemin', continent: 'NA' });
    expect(hidden.structuredContent).toMatchObject({ totalCount: 0, closedMatchCount: 1 });
    expect(JSON.stringify(hidden.content)).toContain('1 closed airport also matches');
    const elsewhere = await wireCall(searchAirportsTool, { query: 'Etchemin', continent: 'EU' });
    expect(elsewhere.structuredContent).toMatchObject({ totalCount: 0 });
    expect(elsewhere.structuredContent).not.toHaveProperty('closedMatchCount');
  });

  it('says the searches read the airport and the country list reads the country', () => {
    const airport = searchAirportsTool.input.shape.continent.description;
    expect(airport).toContain('OC (Oceania)');
    expect(airport).toContain('ourairports_list_countries, which groups by country');
    expect(searchRunwaysTool.input.shape.continent.description).toBe(airport);
    expect(listCountriesTool.input.shape.continent.description).toBe(
      'Restrict to one continent: AF (Africa), AN (Antarctica), AS (Asia), EU (Europe), NA (North America), OC (Oceania), SA (South America).',
    );
    expect(findAirportsTool.input.shape).not.toHaveProperty('continent');
    expect(findNavaidsTool.input.shape).not.toHaveProperty('continent');
  });
});

toolContractSuite(listCountriesTool, {
  success: [{ name: 'country-scoped regions', input: { country: 'US', include_regions: true } }],
  errors: [
    {
      name: 'unknown country with recovery',
      input: { country: 'UK' },
      code: JsonRpcErrorCode.NotFound,
      reason: 'unknown_country',
    },
  ],
});

describe('field elevation across airport and runway search', () => {
  it('distinguishes the airport elevation from the two runway ends without filters', async () => {
    const result = await runToolContract(searchRunwaysTool, { region: 'US-WA', limit: 1 });
    expect(result.structuredContent).toMatchObject({
      totalCount: 4,
      runways: [
        {
          airport: { ident: 'KSEA', elevationFt: 433 },
          runway: { leElevationFt: 432, heElevationFt: 393 },
        },
      ],
    });
    expect(JSON.stringify(result.content)).toContain('elevation 433 ft');
  });

  it('keeps below-sea-level fields and excludes missing elevations only with a bound', async () => {
    const { service, cleanup } = await loadExtendedAirportFixture([
      '991101,"LOW","small_airport","Basin Airfield",36,-116,-210,"NA","US","US-CA",,"no",,,,,,,',
      '991102,"UNK","small_airport","Basin Strip",36,-116,,"NA","US","US-CA",,"no",,,,,,,',
    ]);
    try {
      const base = { query: 'Basin', includeClosed: false, limit: 5 };
      expect(service.search(base).airports.map((a) => a.ident)).toEqual(['LOW', 'UNK']);
      for (const range of [{ minElevationFt: -210 }, { maxElevationFt: -210 }]) {
        expect(service.search({ ...base, ...range }).airports.map((a) => a.ident)).toEqual(['LOW']);
      }
      expect(service.search({ ...base, minElevationFt: -209.5 }).totalMatched).toBe(0);
    } finally {
      await cleanup();
    }
  });

  for (const definition of [searchAirportsTool, searchRunwaysTool]) {
    it(`${definition.name} filters before counting and paging and keeps exact boundaries`, async () => {
      const args = {
        region: ' us-wa ',
        scheduled_service: true,
        min_elevation_ft: 433,
        max_elevation_ft: 433,
        limit: 1,
      };
      const airportSearch = definition === searchAirportsTool;
      const total = airportSearch ? 1 : 2;
      const result = await runToolContract(definition, args);
      expect(result.structuredContent).toMatchObject(
        airportSearch
          ? { totalCount: 1, airports: [{ ident: 'KSEA' }] }
          : {
              totalCount: 2,
              nextOffset: 1,
              runways: [{ airport: { ident: 'KSEA' }, runway: { lengthFt: 11901 } }],
            },
      );
      expect(JSON.stringify(result.content)).toContain('elevation 433 ft');
      const past = await runToolContract(definition, { ...args, offset: total });
      expect(past.structuredContent).toMatchObject({
        totalCount: total,
        notice: expect.stringContaining('past'),
      });
      expect(JSON.stringify(past.content)).toContain('past');
      const zero = await runToolContract(definition, {
        region: 'US-WA',
        type: 'closed',
        min_elevation_ft: 0,
        max_elevation_ft: 0,
        limit: 101,
      });
      expect(zero.structuredContent).toMatchObject({
        totalCount: 1,
        notice: expect.stringContaining('100'),
      });
      expect(JSON.stringify(zero.content)).toContain('elevation 0 ft');
    });

    it(`${definition.name} distinguishes empty results from invalid bounds`, async () => {
      const empty = await runToolContract(definition, { region: 'US-WA', max_elevation_ft: -1 });
      expect(empty.structuredContent).toMatchObject({
        totalCount: 0,
        notice: expect.stringContaining('max_elevation_ft=-1'),
      });
      expect(JSON.stringify(empty.content)).toContain('max_elevation_ft=-1');
      const invalid = await runToolContract(definition, {
        min_elevation_ft: 3,
        max_elevation_ft: -2,
      });
      expect(invalid.structuredContent).toMatchObject({
        error: {
          data: { reason: 'invalid_arguments' },
          message: expect.stringMatching(/min_elevation_ft.*3.*max_elevation_ft.*-2/),
        },
      });
      expect(JSON.stringify(invalid.content)).toMatch(/min_elevation_ft.*3.*max_elevation_ft.*-2/);
    });
  }

  it('combines bounds with query and with distance, surface, length ordering and continuation', async () => {
    const airports = await runToolContract(searchAirportsTool, {
      query: 'Seattle',
      max_elevation_ft: 21,
    });
    expect(airports.structuredContent).toMatchObject({
      totalCount: 1,
      airports: [{ ident: 'KBFI' }],
    });
    const page = await runToolContract(searchRunwaysTool, {
      latitude: 47.53,
      longitude: -122.3,
      surface: ['con', 'asp'],
      sort: 'length_desc',
      min_elevation_ft: 22,
      limit: 1,
      offset: 1,
    });
    expect(page.structuredContent).toMatchObject({
      totalCount: 2,
      runways: [{ airport: { ident: 'KSEA' }, runway: { lengthFt: 9426 } }],
    });
    expect(JSON.stringify(page.content)).toContain('9426');
  });
});

describe('pre-change characterization', () => {
  it('preserves ranking, caps, totals, blank-query browse and tokenless-query empty', async () => {
    const ranked = svc.search({ includeClosed: false, limit: 3 });
    expect(ranked.airports.map((a) => a.ident)).toEqual(['VIDP', 'KJFK', 'SBGL']);
    expect(ranked.totalMatched).toBe(44);
    expect(svc.search({ query: '   ', includeClosed: false, limit: 3 })).toEqual(ranked);
    expect(svc.search({ query: '!!!', includeClosed: false, limit: 3 })).toEqual({
      airports: [],
      totalMatched: 0,
      noSearchableTerms: true,
    });
    const result = await runToolContract(searchAirportsTool, {
      query: ' seattle ',
      country: ' us ',
      region: ' us-wa ',
      limit: 1,
    });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      airports: [{ ident: 'KSEA' }],
      totalCount: 2,
      truncated: true,
      shown: 1,
      cap: 1,
    });
    expect(JSON.stringify(result.content)).toContain('Seattle Tacoma International Airport');
    const empty = await runToolContract(searchRunwaysTool, { country: 'US', region: 'AR-X' });
    expect(empty.isError).toBeFalsy();
    expect(empty.structuredContent).toMatchObject({
      runways: [],
      totalCount: 0,
      notice: expect.stringContaining('No runways matched'),
    });
    expect(JSON.stringify(empty.content)).toContain('No runways matched');
  });
});
