/**
 * @fileoverview SDK v2 contract coverage for navaid searches and airport code aliases.
 * @module tests/integration/find-navaids-contract.int.test
 */

import { appendFile, cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { toolContractSuite } from '@cyanheads/mcp-ts-core/testing/vitest';
import { expect, it, vi } from 'vitest';
import { AirportDataService } from '@/services/airport-data/airport-data-service.js';
import { FIXTURE_DATA_DIR } from '../fixtures/load.js';

async function loadNavaidFixture() {
  const dir = await mkdtemp(join(tmpdir(), 'ourairports-navaids-'));
  try {
    await cp(FIXTURE_DATA_DIR, dir, { recursive: true });
    await appendFile(join(dir, 'regions.csv'), '306045,US-MI,MI,Michigan,NA,US,,\n');
    await appendFile(
      join(dir, 'airports.csv'),
      '3487,KDET,medium_airport,Coleman A. Young Municipal Airport,42.40919876,-83.00990295,626,NA,US,US-MI,Detroit,no,,DET,KDET,DET,,,\n',
    );
    // YQG serves a US airport. SEA is an IATA code, not an airport ident in this fixture.
    await appendFile(
      join(dir, 'navaids.csv'),
      [
        '95804,Windsor_VOR-DME_CA,YQG,Windsor,VOR-DME,113800,42.2498,-82.8288,620,CA,113800,085X,,,,-6.001,-7.171,LO,HIGH, kdet ',
        '99001,,ALT,Alternate,NDB,350,0,0,,CA,,,,,,,,,,SEA',
        '99002,,XKO,Unassociated,NDB,350,0,0,,XK,,,,,,,,,,',
        '99003,,UNK,Missing country,NDB,350,0,0,,,,,,,,,,,,KDET',
        '99004,,HP,Hpapun,NDB,350,0,0,,MM,,,,,,,,,,',
        '99005,,PA,Hpa An,NDB,350,0,0,,MM,,,,,,,,,,',
        '99006,,IND,दिल्ली,NDB,350,0,0,,IN,,,,,,,,,,',
        '99007,,OH,Chicago O’Hare,NDB,350,0,0,,MX,,,,,,,,,,',
        '99008,,BP,Beach Point,NDB,350,0,0,,CA,,,,,,,,,,KDET',
        '99009,,B1,Béach,VOR,113000,0,0,,CA,,,,,,,,,,KDET',
        '99010,,B2,Beach,NDB,350,0,0,,CA,,,,,,,,,,KDET',
        '99011,,B3,Beach North,NDB,350,0,0,,CA,,,,,,,,,,',
        '99012,,B4,Beach South,DME,113000,0,0,,CA,,,,,,,,,,',
      ].join('\n'),
    );
    const service = new AirportDataService(dir);
    await service.load();
    return service;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const svc = await loadNavaidFixture();
vi.mock('@/services/airport-data/airport-data-service.js', async (orig) => {
  const actual = await orig<typeof import('@/services/airport-data/airport-data-service.js')>();
  return { ...actual, getAirportDataService: () => svc };
});

const { findNavaidsTool } = await import('@/mcp-server/tools/definitions/find-navaids.tool.js');
const { getAirportTool } = await import('@/mcp-server/tools/definitions/get-airport.tool.js');

// Aliases live outside the advertised schema and reach validation as raw arguments.
function wireCall(tool: Parameters<typeof runToolContract>[0], input: Record<string, unknown>) {
  return runToolContract(tool, input);
}

it.each(['code', 'ident', 'airportIdent', 'airport_code'])(
  'accepts %s with a projected airport detail',
  async (key) => {
    const result = await wireCall(getAirportTool, { [key]: ' 5mo ', include: [] });
    expect(result.structuredContent).toMatchObject({
      airport: { ident: '5MO' },
      resolvedVia: 'ident',
      included: [],
    });
    expect(JSON.stringify(result.content)).toContain('Plattsburg');
  },
);

it.each([
  [getAirportTool, { ident: 'SEA', code: 'KSEA' }],
  [getAirportTool, { ident: 'KSEA', airportIdent: 'KSEA' }],
  [getAirportTool, { ident: 'SEA', airportIdent: 'SEA', airport_code: 'SEA' }],
  [findNavaidsTool, { airport_code: 'KSEA', airportIdent: 'KSEA' }],
] as const)('rejects conflicting names on %s', async (tool, input) => {
  const result = await wireCall(tool, input);
  expect(result.structuredContent).toMatchObject({
    error: {
      data: { reason: 'invalid_arguments', recovery: { hint: expect.stringContaining('alias') } },
    },
  });
  expect(JSON.stringify(result.content)).toContain('alias');
});

it.each(['iata', 'icao', 'gps_code', 'local_code', 'code'])(
  'keeps ambiguous %s rejected',
  async (key) => {
    const result = await wireCall(key === 'code' ? findNavaidsTool : getAirportTool, {
      [key]: 'SEA',
    });
    expect(result.structuredContent).toMatchObject({
      error: { data: { reason: 'invalid_arguments' } },
    });
    expect(JSON.stringify(result.content)).toContain(key);
  },
);

it.each([findNavaidsTool, getAirportTool])(
  'preserves unknown code recovery through airportIdent on $name',
  async (tool) => {
    const result = await wireCall(tool, { airportIdent: 'NONE' });
    expect(result.structuredContent).toMatchObject({
      error: {
        data: {
          reason: 'unknown_code',
          recovery: { hint: expect.stringContaining('ourairports_search_airports') },
        },
      },
    });
    expect(JSON.stringify(result.content)).toContain('ourairports_search_airports');
  },
);

it('composes the airport alias and radius with independent cross-border facets', async () => {
  const query = { airportIdent: ' kdet ', country: ' ca ', region: ' us-mi ', radius_km: 30 };
  const result = await wireCall(findNavaidsTool, query);
  expect(result.structuredContent).toMatchObject({
    mode: 'airport',
    airportIdent: 'KDET',
    totalCount: 1,
    navaids: [{ ident: 'YQG', isoCountry: 'CA' }],
  });
  expect(JSON.stringify(result.content)).toMatch(/YQG.*30 km/);
  for (const change of [{ country: 'US' }, { region: 'CA-BC' }, { radius_km: 1 }]) {
    const empty = await wireCall(findNavaidsTool, { ...query, ...change });
    expect(empty.structuredContent).toMatchObject({
      totalCount: 0,
      notice: expect.stringMatching(/country=.*region=/),
    });
    expect(JSON.stringify(empty.content)).toMatch(/country=.*region=/);
  }
});

it('pages geography in dataset order and keeps scoped exclusions separate from the filtered total', async () => {
  const query = { region: ' us-ny ', limit: 1, radius_km: 10 };
  for (const [offset, ident] of [
    [0, 'JFK'],
    [1, 'CRI'],
    [2, null],
  ] as const) {
    const result = await runToolContract(findNavaidsTool, { ...query, offset });
    expect(result.structuredContent).toMatchObject({
      mode: 'geography',
      airportIdent: null,
      totalCount: 2,
      navaids: ident ? [{ ident, distanceKm: null, bearingDeg: null }] : [],
      notice: expect.stringMatching(/ignored radius_km.*5 US navaids/),
    });
    expect(JSON.stringify(result.content)).toMatch(/geography.*ignored radius_km.*5 US navaids/);
    if (offset === 0) expect(result.structuredContent).toMatchObject({ nextOffset: 1, cap: 1 });
    else expect(result.structuredContent).not.toHaveProperty('nextOffset');
    if (!ident) expect(JSON.stringify(result.content)).toMatch(/offset 2 is past.*region=US-NY/);
  }
});

it('keeps unassociated navaids in country-only searches', async () => {
  const result = await runToolContract(findNavaidsTool, { country: ' us ', type: 'NDB' });
  expect(result.structuredContent).toMatchObject({
    totalCount: 4,
    navaids: [{ ident: 'JFK' }, { ident: 'AZW' }, { ident: 'LG' }, { ident: 'OGY' }],
  });
  expect(JSON.stringify(result.content)).toMatch(/JFK.*AZW.*LG.*OGY/);
});

it.each([
  [{ ident: 'UNK', country: 'US' }, 0, 'no recorded country'],
  [{ ident: 'UNK', region: 'US-MI' }, 1, 'Missing country'],
  [{ region: 'US-WA', type: 'NDB' }, 0, '3 US navaids'],
  [{ region: 'US-WA', ident: 'ALT', country: 'CA' }, 0, '1 CA navaid'],
  [{ region: 'KS-U-A' }, 0, '1 XK navaid'],
  [
    { region: 'US-NY', latitude: 40.6413, longitude: -73.7781, radius_km: 60, type: 'NDB' },
    1,
    '2 US navaids',
  ],
  [{ region: 'US-MI', ident: 'YQG' }, 1, 'Windsor'],
] as const)('scopes region matches and omissions for %j', async (input, totalCount, text) => {
  const result = await runToolContract(findNavaidsTool, input);
  expect(result.structuredContent).toMatchObject({ totalCount });
  expect(JSON.stringify(result.structuredContent)).toContain(text);
  expect(JSON.stringify(result.content)).toContain(text);
});

it.each([
  [{ country: 'XX' }, 'unknown_country', 'ourairports_list_countries'],
  [{ region: 'US-XX' }, 'unknown_region', 'include_regions'],
  [{ country: '  ' }, 'invalid_arguments', 'format'],
  [{ region: 'WA' }, 'invalid_arguments', 'format'],
  [{ region: '', country: '' }, 'mode_conflict', 'country'],
  [{ country: 'US', latitude: 0 }, 'mode_conflict', 'without longitude'],
  [{ region: 'US-WA', airportIdent: 'KSEA', ident: 'SEA' }, 'mode_conflict', 'cannot be combined'],
] as const)('explains invalid facet queries %j', async (input, reason, text) => {
  const result = await wireCall(findNavaidsTool, input);
  expect(result.structuredContent).toMatchObject({ error: { data: { reason } } });
  expect(JSON.stringify(result.structuredContent)).toContain(text);
  expect(JSON.stringify(result.content)).toContain(text);
});

it('pages whole names before other matches after filtering by type, country and airport region', async () => {
  const query = {
    name: ' BEACH ',
    country: 'CA',
    region: 'US-MI',
    type: ['VOR', 'NDB'],
    limit: 1,
    radius_km: 1,
  };
  for (const [offset, ident] of ['B1', 'B2', 'BP', null].entries()) {
    const result = await wireCall(findNavaidsTool, { ...query, offset });
    expect(result.structuredContent).toMatchObject({
      mode: 'name',
      airportIdent: null,
      totalCount: 3,
      navaids: ident ? [{ ident, distanceKm: null, bearingDeg: null }] : [],
      notice: expect.stringMatching(/Name mode ignored radius_km.*Excluded 1 CA navaid/),
    });
    const text = JSON.stringify(result.content);
    expect(text).toMatch(/Mode:.+name.*Name mode ignored radius_km.*Excluded 1 CA navaid/);
    if (ident) expect(text).toContain(ident);
    else expect(text).toMatch(/offset 3 is past.*country=CA.*region=US-MI/);
    if (offset < 2)
      expect(result.structuredContent).toMatchObject({ nextOffset: offset + 1, cap: 1 });
    else expect(result.structuredContent).not.toHaveProperty('nextOffset');
  }
});

it.each([
  ['Hpa An', 'PA'],
  ['दिल्ली', 'IND'],
  ['ohare', 'OH'],
  ["O'Hare", 'OH'],
  ['Chicago O’Hare', 'OH'],
] as const)('preserves significant words and marks in %s', async (name, ident) => {
  const result = await runToolContract(findNavaidsTool, { name });
  expect(result.structuredContent).toMatchObject({ totalCount: 1, navaids: [{ ident }] });
  expect(JSON.stringify(result.content)).toContain(ident);
});

it.each([
  [{ name: 'दल्ली' }, 'No navaids matched'],
  [{ name: 'Missing', country: 'US', region: 'US-MI' }, '1 otherwise matching navaid'],
  [{ name: '...', country: 'US', limit: 51 }, 'clamped to 50'],
] as const)('explains an empty name page for %j', async (query, notice) => {
  const result = await runToolContract(findNavaidsTool, query);
  expect(result.structuredContent).toMatchObject({
    mode: 'name',
    totalCount: 0,
    navaids: [],
    notice: expect.stringContaining(notice),
  });
  expect(JSON.stringify(result.content)).toContain(notice);
});

it.each([
  [{ name: '', country: 'US' }, 'geography'],
  [{ name: '', ident: 'SEA' }, 'ident'],
] as const)('treats literal empty name as unset for %j', async (query, mode) => {
  const result = await runToolContract(findNavaidsTool, query);
  expect(result.structuredContent).toMatchObject({ mode });
  expect(JSON.stringify(result.content)).toContain(mode);
});

it.each([
  [{ name: '   ', country: 'US' }, 'invalid_arguments', 'name'],
  [{ name: 'x', airportIdent: 'KSEA' }, 'mode_conflict', 'name cannot'],
  [{ name: 'x', ident: 'SEA' }, 'mode_conflict', 'name cannot'],
  [{ name: 'x', latitude: 0, longitude: 0 }, 'mode_conflict', 'name cannot'],
  [{ name: 'x', longitude: 0 }, 'mode_conflict', 'without latitude'],
  [{ name: '' }, 'mode_conflict', 'Supply latitude'],
] as const)('rejects invalid name combinations %j', async (query, reason, detail) => {
  const result = await wireCall(findNavaidsTool, query);
  expect(result.structuredContent).toMatchObject({ error: { data: { reason } } });
  expect(JSON.stringify(result.structuredContent)).toContain(detail);
  expect(JSON.stringify(result.content)).toContain(detail);
  if (reason === 'mode_conflict') {
    expect(result.structuredContent).toMatchObject({
      error: { data: { recovery: { hint: expect.stringContaining('name') } } },
    });
    expect(JSON.stringify(result.content)).toMatch(/Recovery:.*name/);
  }
});

it('keeps a navaid ident separate from the airport code of the same spelling', async () => {
  const result = await runToolContract(findNavaidsTool, { ident: ' len ' });
  expect(result.structuredContent).toMatchObject({
    mode: 'ident',
    airportIdent: null,
    totalCount: 1,
    navaids: [{ ident: 'LEN', associatedAirport: 'LELN' }],
  });
  expect(JSON.stringify(result.content)).toContain('Serves:** LELN');
});

it('preserves the unrestricted airport association order and the coordinate default', async () => {
  const airport = await runToolContract(findNavaidsTool, { airport_code: 'KJFK' });
  expect(airport.structuredContent).toMatchObject({
    totalCount: 2,
    navaids: [{ ident: 'JFK' }, { ident: 'CRI' }],
  });
  expect(airport.structuredContent).not.toHaveProperty('notice');
  const point = { latitude: 40.639801, longitude: -73.7789 };
  const implicit = await runToolContract(findNavaidsTool, point);
  const explicit = await runToolContract(findNavaidsTool, { ...point, radius_km: 100 });
  expect(implicit.structuredContent).toEqual(explicit.structuredContent);
  expect(implicit.content).toEqual(explicit.content);
});

it('filters airport associations by radius before counting and renders the applied filter', async () => {
  const result = await runToolContract(findNavaidsTool, { airport_code: 'KJFK', radius_km: 2 });
  expect(result.structuredContent).toMatchObject({
    totalCount: 1,
    navaids: [{ ident: 'JFK', distanceKm: 0.76 }],
    notice: expect.stringContaining('2 km'),
  });
  expect(JSON.stringify(result.content)).toContain('2 km');
});

it('compares the unrounded distance at the radius boundary', async () => {
  const query = { airport_code: 'KJFK', type: 'VOR-DME' } as const;
  const outside = await runToolContract(findNavaidsTool, { ...query, radius_km: 10.2092 });
  const inside = await runToolContract(findNavaidsTool, { ...query, radius_km: 10.2097 });
  expect(outside.structuredContent).toMatchObject({ totalCount: 0, navaids: [] });
  expect(inside.structuredContent).toMatchObject({
    totalCount: 1,
    navaids: [{ ident: 'CRI', distanceKm: 10.21 }],
  });
});

it.each([
  { airport_code: 'KSEA' },
  { ident: 'SEA' },
  { latitude: 47.435372, longitude: -122.309608, radius_km: 1 },
])('shows the recorded DME transmitter position and elevation for %j', async (input) => {
  const result = await runToolContract(findNavaidsTool, input);
  expect(result.structuredContent).toMatchObject({
    navaids: [{ dmeLatitudeDeg: 47.435372, dmeLongitudeDeg: -122.309608, dmeElevationFt: 425 }],
  });
  expect(JSON.stringify(result.content)).toContain(
    'DME position:** 47.435372, -122.309608 · elevation 425 ft',
  );
});

it.each([
  ['2J', 49.02, 0, '49.02, — · elevation 0 ft'],
  ['NDLS', null, null, '—, — · elevation — ft'],
] as const)(
  'preserves partial or absent DME records for %s',
  async (ident, lat, elevation, text) => {
    const result = await runToolContract(findNavaidsTool, { ident });
    expect(result.structuredContent).toMatchObject({
      navaids: [{ dmeLatitudeDeg: lat, dmeLongitudeDeg: null, dmeElevationFt: elevation }],
    });
    expect(JSON.stringify(result.content)).toContain(`DME position:** ${text}`);
  },
);

it('explains an empty radius-filtered set and composes the limit warning', async () => {
  const result = await runToolContract(findNavaidsTool, {
    airport_code: 'KJFK',
    type: 'VOR-DME',
    radius_km: 2,
    limit: 51,
  });
  const notice = /clamped to 50.*No associated navaids of type VOR-DME within 2 km/;
  expect(result.isError).toBeFalsy();
  expect(result.structuredContent).toMatchObject({
    totalCount: 0,
    navaids: [],
    notice: expect.stringMatching(notice),
  });
  expect(JSON.stringify(result.content)).toMatch(notice);
});

it('pages through radius-filtered associations and explains a past-end page', async () => {
  const query = { airport_code: 'KJFK', radius_km: 100, limit: 1 };
  const first = await runToolContract(findNavaidsTool, query);
  expect(first.structuredContent).toMatchObject({
    totalCount: 2,
    navaids: [{ ident: 'JFK' }],
    nextOffset: 1,
    notice: expect.stringMatching(/100 km.*Continue with offset 1/),
  });
  expect(JSON.stringify(first.content)).toMatch(/100 km.*Continue with offset 1/);
  const last = await runToolContract(findNavaidsTool, { ...query, offset: 1 });
  expect(last.structuredContent).toMatchObject({ totalCount: 2, navaids: [{ ident: 'CRI' }] });
  expect(last.structuredContent).not.toHaveProperty('nextOffset');
  const past = await runToolContract(findNavaidsTool, { ...query, radius_km: 2, offset: 1 });
  const notice = /2 km.*offset 1 is past/;
  expect(past.structuredContent).toMatchObject({
    totalCount: 1,
    navaids: [],
    notice: expect.stringMatching(notice),
  });
  expect(past.structuredContent).not.toHaveProperty('nextOffset');
  expect(JSON.stringify(past.content)).toMatch(notice);
});

it('discloses the ignored radius in ident mode on both surfaces', async () => {
  const result = await runToolContract(findNavaidsTool, { ident: 'SEA', radius_km: 5 });
  expect(result.isError).toBeFalsy();
  expect(result.structuredContent).toMatchObject({
    mode: 'ident',
    navaids: [{ ident: 'SEA', distanceKm: null, bearingDeg: null }],
    notice: 'Ident mode ignored radius_km.',
  });
  expect(JSON.stringify(result.content)).toContain('Ident mode ignored radius_km.');
});

it.each([
  { airport_code: 'KSEA', radius_km: 0 },
  { ident: 'SEA', radius_km: 20017 },
])('still rejects an out-of-bounds radius for %j', async (input) => {
  const result = await runToolContract(findNavaidsTool, input);
  expect(result.isError).toBe(true);
  expect(result.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.InvalidParams, data: { reason: 'invalid_arguments' } },
  });
  expect(JSON.stringify(result.content)).toContain('radius_km');
});

it.each([
  [{ latitude: 47 }, 'longitude'],
  [{ longitude: 0 }, 'latitude'],
  [{ latitude: 0, airport_code: 'KSEA' }, 'longitude'],
  [{ longitude: -122, airport_code: 'KSEA' }, 'latitude'],
])('names the missing counterpart for %j on both error surfaces', async (input, missing) => {
  const result = await runToolContract(findNavaidsTool, input);
  expect(result.isError).toBe(true);
  expect(result.structuredContent).toMatchObject({
    error: {
      code: JsonRpcErrorCode.ValidationError,
      message: expect.stringContaining(`without ${missing}`),
      data: { reason: 'mode_conflict', recovery: { hint: findNavaidsTool.errors![0]!.recovery } },
    },
  });
  expect(JSON.stringify(result.content)).toContain(`without ${missing}`);
  if ('airport_code' in input)
    expect(JSON.stringify(result.content)).toContain('airport_code cannot be combined');
});

it.each([
  [
    {},
    'Supply latitude/longitude, airport_code, ident, or name. For geography mode, supply country or region or both.',
  ],
  [
    { latitude: 0, longitude: 0, airport_code: 'KSEA' },
    'Both latitude/longitude and airport_code were supplied.',
  ],
])('accurately describes the complete-mode conflict for %j', async (input, message) => {
  const result = await runToolContract(findNavaidsTool, input);
  expect(result.structuredContent).toMatchObject({
    error: {
      code: JsonRpcErrorCode.ValidationError,
      message,
      data: {
        reason: 'mode_conflict',
        recovery: { hint: expect.stringContaining('exactly one mode') },
      },
    },
  });
  expect(JSON.stringify(result.content)).toContain(message);
  expect(JSON.stringify(result.content)).toContain('exactly one mode');
});

it.each([{ latitude: 0, longitude: 0 }, { airport_code: ' ksea ' }])(
  'preserves valid input mode %j',
  async (input) => {
    const result = await runToolContract(findNavaidsTool, input);
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toHaveProperty(
      'mode',
      'airport_code' in input ? 'airport' : 'coordinate',
    );
    expect(JSON.stringify(result.content)).toContain(
      'airport_code' in input ? 'airport' : 'coordinate',
    );
  },
);

toolContractSuite(findNavaidsTool, {
  // `expected` is typed to the domain output, so enrichment fields and partial
  // navaid shapes are pinned in `assert` against the assembled structuredContent.
  success: [
    {
      name: 'validates, invokes, and formats coordinate mode',
      input: { latitude: 47.45, longitude: -122.31, radius_km: 200 },
      assert: (result) => {
        expect(result.structuredContent).toMatchObject({
          mode: 'coordinate',
          totalCount: 2,
          navaids: [{ ident: 'SEA' }, { ident: 'PAE' }],
        });
      },
    },
    {
      name: 'validates, invokes, and formats airport mode with every navaid field',
      input: { airport_code: 'KSEA' },
      assert: (result) => {
        expect(result.structuredContent).toMatchObject({
          mode: 'airport',
          airportIdent: 'KSEA',
          totalCount: 1,
          navaids: [
            {
              ident: 'SEA',
              frequencyKhz: 116800,
              frequencyMhz: 116.8,
              dmeFrequencyKhz: 116800,
              usageType: 'BOTH',
              power: 'HIGH',
              magneticVariationDeg: 16.123,
              slavedVariationDeg: 18.5,
              distanceKm: 1.52,
              bearingDeg: 181.7,
            },
          ],
        });
      },
    },
    {
      name: 'discloses a pre-limit total and truncation in coordinate mode',
      input: { latitude: 40.6413, longitude: -73.7781, radius_km: 60, limit: 1 },
      assert: (result) => {
        expect(result.structuredContent).toMatchObject({
          totalCount: 4,
          truncated: true,
          shown: 1,
          cap: 1,
        });
      },
    },
    {
      name: 'keeps the resolution note beside truncation in airport mode',
      input: { airport_code: 'LEN', limit: 1 },
      assert: (result) => {
        expect(result.structuredContent).toMatchObject({
          airportIdent: 'LELN',
          totalCount: 2,
          truncated: true,
          shown: 1,
          cap: 1,
          resolutionNote: expect.stringMatching(/^Resolved via iata_code\./),
        });
      },
    },
    {
      name: 'nulls MHz for an NDB-DME while keeping its DME paired frequency',
      input: { latitude: 49.0175, longitude: -118.424, radius_km: 5 },
      assert: (result) => {
        expect(result.structuredContent).toMatchObject({
          navaids: [
            { type: 'NDB-DME', frequencyKhz: 250, frequencyMhz: null, dmeFrequencyKhz: 109700 },
          ],
        });
      },
    },
  ],
  errors: [
    {
      name: 'returns the declared dual-surface error envelope',
      input: { airport_code: 'ZZZZZZ' },
      code: JsonRpcErrorCode.NotFound,
      reason: 'unknown_code',
    },
    {
      name: 'preserves the patch-compatible mode conflict contract',
      input: {},
      code: JsonRpcErrorCode.ValidationError,
      reason: 'mode_conflict',
    },
  ],
});
