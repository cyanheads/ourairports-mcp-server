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
        // NDBs from 108 to 136 kHz share their digits with VOR frequencies in MHz.
        '99013,,LS,Lymanske,NDB,116,46.6,29.9,,UA,,,,,,,,,,',
        '99014,,AR,Arkalyk,NDB,108,50.3,66.9,,KZ,,,,,,,,,,',
        '99015,,MO,Morozovsk,NDB,136,48.3,41.8,,RU,,,,,,,,,,',
        '99016,,KU,Kumertau,NDB,137,52.8,55.8,,RU,,,,,,,,,,',
        // Names shared across types, and recorded names and an ident that hold a type word.
        '99017,,HMQ,Homer,NDB,235,0,0,,BR,,,,,,,,,,',
        '99018,,HOM,Homer,VOR-DME,114600,0,0,,BR,114600,,,,,,,,,',
        '99019,,HO2,Homer North,VOR,114700,0,0,,BR,,,,,,,,,,',
        '99020,,HO3,Homer South,NDB,236,0,0,,BR,,,,,,,,,,',
        '99021,,OLM,Olimbos,VOR-DME,114800,0,0,,GR,114800,,,,,,,,,',
        '99022,,OLM,Olmedo,NDB,237,0,0,,ES,,,,,,,,,,',
        '99023,,TAC,Tacloban,VOR-DME,115900,0,0,,PH,115900,,,,,,,,,',
        '99024,,RDM,Rotterdam,VOR-DME,110400,0,0,,NL,110400,,,,,,,,,',
        '99025,,PS,Rotterdam Locator,NDB,369,0,0,,NL,,,,,,,,,,',
        '99026,,D,Inner Beacon,NDB,238,0,0,,IN,,,,,,,,,,',
        '99027,,VKT,Vorkuta,NDB,239,0,0,,RU,,,,,,,,,,',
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
    'Supply latitude/longitude, airport_code, ident, name, or frequency_khz. For geography mode, supply country or region or both.',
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

/** One call through the contract, with its joined text and the idents it returned. */
async function find(input: Record<string, unknown>) {
  const result = await wireCall(findNavaidsTool, input);
  const text = result.content.flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('\n');
  const data = result.structuredContent as {
    mode: string;
    navaids: { id: number; ident: string; distanceKm: number | null; bearingDeg: number | null }[];
    totalCount: number;
    nextOffset?: number;
    notice?: string;
  };
  return { data, text, idents: data.navaids?.map((n) => n.ident) };
}

const KHZ_EXAMPLES = 'frequency_khz is in kHz, such as 281 for an NDB or 112300 for 112.3 MHz.';

it.each([
  [{ frequency_khz: 116800 }, 'frequency', ['SEA', 'BIK']],
  [{ frequency_khz: 116800, name: '' }, 'frequency', ['SEA', 'BIK']],
  [{ frequency_khz: 116800, type: 'VORTAC' }, 'frequency', ['SEA']],
  [{ frequency_khz: 250 }, 'frequency', ['2J']],
  [{ frequency_khz: 109700 }, 'frequency', ['2J']], // the DME side of the same NDB-DME
  [{ frequency_khz: 116800, country: 'us' }, 'geography', ['SEA']],
  [{ frequency_khz: 116800, region: 'US-WA' }, 'geography', ['SEA']],
  [
    { frequency_khz: 116800, latitude: 47.45, longitude: -122.31, radius_km: 200 },
    'coordinate',
    ['SEA'],
  ],
  [{ frequency_khz: 112300, airport_code: 'KJFK' }, 'airport', ['CRI']],
  [{ frequency_khz: 116800, ident: 'BIK' }, 'ident', ['BIK']],
  [{ frequency_khz: 330, name: 'leon' }, 'name', ['LEN']],
] as const)('finds navaids on a frequency with %j', async (input, mode, expected) => {
  const { data, text, idents } = await find(input);
  expect(data).toMatchObject({ mode, totalCount: expected.length });
  expect(data).not.toHaveProperty('notice');
  expect(idents).toEqual(expected);
  const located = mode === 'coordinate' || mode === 'airport';
  expect(data.navaids.every((n) => (n.distanceKm !== null) === located)).toBe(true);
  expect(text).toContain(`**Mode:** ${mode} |`);
  for (const ident of expected) expect(text).toContain(`**${ident} — `);
});

it('counts only aids on the frequency in the country and region omission notices', async () => {
  const region = await find({ frequency_khz: 350, country: 'CA', region: 'US-MI' });
  expect(region.idents).toEqual(['BP', 'B2']);
  const noCountry = 'Excluded 1 otherwise matching navaid with no recorded country.';
  const noRegion =
    'Excluded 2 CA navaids on 350 kHz matching the other filters without a known associated airport region.';
  expect(region.data.notice).toBe(`${noCountry} ${noRegion}`);
  expect(region.text).toContain(noRegion);
  expect((await find({ frequency_khz: 350, country: 'IN' })).data.notice).toBe(noCountry);
  expect((await find({ frequency_khz: 332, country: 'US' })).data).not.toHaveProperty('notice');
});

it.each([
  [{ frequency_khz: 281000 }, `No navaids are recorded on 281000 kHz. ${KHZ_EXAMPLES}`],
  [
    { frequency_khz: 116800, type: 'NDB' },
    `No navaids of type NDB are recorded on 116800 kHz. Drop type to match 2 navaids. ${KHZ_EXAMPLES}`,
  ],
  [
    { frequency_khz: 999, region: 'US-WA' },
    `No navaids matched these filters. Drop frequency_khz to match 2 navaids. ${KHZ_EXAMPLES} Filters: region=US-WA, frequency_khz=999.`,
  ],
  [
    { frequency_khz: 999, latitude: 47.45, longitude: -122.31, radius_km: 200 },
    `No navaids within 200 km of 47.45, -122.31 on 999 kHz. Widen radius_km (max 20016) and retry. Drop frequency_khz to match 2 navaids. ${KHZ_EXAMPLES}`,
  ],
  [
    { frequency_khz: 999, latitude: 47.45, longitude: -122.31, radius_km: 20016 },
    `No navaids within 20016 km of 47.45, -122.31 on 999 kHz. Drop frequency_khz to match 49 navaids. ${KHZ_EXAMPLES}`,
  ],
  [
    { frequency_khz: 999, airport_code: 'KSEA' },
    `No associated navaids on 999 kHz for KSEA. Drop frequency_khz to match 1 navaid. Try coordinate mode around 47.449001, -122.308998 to find nearby enroute navaids. ${KHZ_EXAMPLES}`,
  ],
  [
    { frequency_khz: 116800, airport_code: 'KSEA', radius_km: 1 },
    `No associated navaids on 116800 kHz within 1 km of the KSEA reference point. Drop radius_km to match 1 navaid. Try coordinate mode to include navaids without this association. ${KHZ_EXAMPLES}`,
  ],
  [
    { frequency_khz: 281, airport_code: '00AA' },
    `Airport 00AA was found but has no associated navaids in the dataset. Many small fields have none; try coordinate mode around 38.704022, -101.473911 to find nearby enroute navaids. ${KHZ_EXAMPLES}`,
  ],
  [
    { frequency_khz: 113000, ident: 'SEA' },
    `No navaids matched ident "SEA" on 113000 kHz. Drop frequency_khz to match 1 navaid. ${KHZ_EXAMPLES}`,
  ],
  [
    { frequency_khz: 116800, ident: 'SEA', type: 'NDB' },
    `No navaids matched ident "SEA" of type NDB on 116800 kHz. Drop type to match 1 navaid. ${KHZ_EXAMPLES}`,
  ],
  [
    { frequency_khz: 113000, ident: 'SEA', type: 'NDB', country: 'CA' },
    `No navaids matched ident "SEA" of type NDB on 113000 kHz with these filters. Drop frequency_khz, type, and country to match 1 navaid. ${KHZ_EXAMPLES} Filters: country=CA, type=NDB, frequency_khz=113000.`,
  ],
  [
    { frequency_khz: 281, ident: 'unknownzz' },
    `No navaids matched ident "unknownzz" on 281 kHz. Verify the navaid ident; use airport_code only for an airport identifier. ${KHZ_EXAMPLES}`,
  ],
  [
    { frequency_khz: 999, name: 'Leon' },
    `No navaids matched name "Leon" on 999 kHz. Drop frequency_khz to match 2 navaids. ${KHZ_EXAMPLES}`,
  ],
  [
    { frequency_khz: 112 },
    'No navaids are recorded on 112 kHz. frequency_khz 112 means 112 kHz. A VOR, DME or TACAN on 112 MHz is 112000.',
  ],
] as const)('explains the empty result of %j', async (input, notice) => {
  const { data, text } = await find(input);
  expect(data).toMatchObject({ totalCount: 0, navaids: [], notice });
  expect(text.replaceAll('\\', '')).toContain(notice);
});

it.each([
  [{ ident: 'SEA', type: 'NDB' }, 'of type NDB. Drop type to match 1 navaid.'],
  [{ name: 'Leon', country: 'US' }, 'Drop country to match 2 navaids.'],
  [{ airport_code: 'KSEA', type: 'NDB' }, 'in the dataset. Drop type to match 1 navaid.'],
  [
    { airport_code: 'KJFK', type: 'VOR-DME', radius_km: 2 },
    'Drop type to match 1 navaid or radius_km to match 1 navaid.',
  ],
  [
    { country: 'ES', region: 'US-WA' },
    'Drop country to match 2 navaids or region to match 3 navaids.',
  ],
])('names each filter that emptied %j', async (input, remedy) => {
  const { data, text } = await find(input);
  expect(data).toMatchObject({ totalCount: 0, notice: expect.stringContaining(remedy) });
  expect(data.notice).not.toMatch(/Verify|Try a word|Many small fields|Check the navaid/);
  expect(text).toContain(remedy);
});

it.each([
  [107, [], false],
  [108, ['AR'], true],
  [116, ['LS'], true],
  [136, ['MO'], true],
  [137, ['KU'], false],
] as const)('says how %s kHz reads as MHz only from 108 to 136', async (khz, expected, stated) => {
  const { data, text, idents } = await find({ frequency_khz: khz });
  expect(idents).toEqual(expected);
  const sentence = `frequency_khz ${khz} means ${khz} kHz. A VOR, DME or TACAN on ${khz} MHz is ${khz}000.`;
  if (stated) expect(data.notice).toBe(sentence);
  else expect(data.notice ?? '').not.toContain('means');
  expect(text.replaceAll('\\', '').includes(sentence)).toBe(stated);
});

it.each([
  [116.8, 'Multiply MHz by 1,000 (112.3 MHz is 112300).'],
  [332.5, 'Multiply MHz by 1,000 (112.3 MHz is 112300).'],
  [0, 'expected number to be >0'],
  [-1, 'expected number to be >0'],
])('rejects frequency_khz %s', async (frequency_khz, message) => {
  const result = await wireCall(findNavaidsTool, { frequency_khz });
  expect(result.isError).toBe(true);
  expect(result.structuredContent).toMatchObject({
    error: { message: expect.stringContaining(message), data: { reason: 'invalid_arguments' } },
  });
  expect(JSON.stringify(result.content)).toContain(message);
});

it('keeps type alone a mode conflict that offers frequency_khz', async () => {
  const result = await wireCall(findNavaidsTool, { type: 'TACAN' });
  expect(result.structuredContent).toMatchObject({
    error: {
      message: expect.stringContaining('frequency_khz'),
      data: {
        reason: 'mode_conflict',
        recovery: { hint: expect.stringContaining('frequency_khz') },
      },
    },
  });
  expect(JSON.stringify(result.content)).toMatch(/frequency_khz.*Recovery:.*frequency_khz/);
});

/** The notice for type words left out of a name or ident. */
const ignoredNotice = (input: 'ident' | 'name', words: string, plural = false) =>
  `Ignored ${words} in ${input} as ${plural ? 'navaid type words' : 'a navaid type word'}. Only the type input filters by type.`;

it.each([
  [{ name: 'Seattle VORTAC' }, ['SEA'], '"VORTAC"', false],
  [{ name: 'seattle vor/tac' }, ['SEA'], '"vor" and "tac"', true],
  [{ name: 'Canarsie VOR' }, ['CRI'], '"VOR"', false],
  [{ name: 'Canarsie DVOR/DME' }, ['CRI'], '"DVOR" and "DME"', true],
  [{ name: 'Leon radio beacon' }, ['LEN', 'EON'], '"radio" and "beacon"', true],
  // Whole names stay ahead of partial ones, and the named type leads within each group.
  [{ name: 'Homer VOR' }, ['HOM', 'HMQ', 'HO2', 'HO3'], '"VOR"', false],
  [{ name: 'Homer NDB' }, ['HMQ', 'HOM', 'HO3', 'HO2'], '"NDB"', false],
  [{ name: 'Homer VOR beacon' }, ['HOM', 'HMQ', 'HO2', 'HO3'], '"VOR" and "beacon"', true],
  [{ name: 'Rotterdam VOR' }, ['RDM', 'PS'], '"VOR"', false],
  [{ ident: 'SEA VORTAC' }, ['SEA'], '"VORTAC"', false],
  [{ ident: 'VOR-DME cri' }, ['CRI'], '"VOR" and "DME"', true],
  [{ ident: 'TAC VOR' }, ['TAC'], '"VOR"', false],
] as const)('leaves the type words out of %j', async (input, expected, words, plural) => {
  const { data, text, idents } = await find(input);
  expect(idents).toEqual(expected);
  const notice = ignoredNotice('name' in input ? 'name' : 'ident', words, plural);
  expect(data).toMatchObject({ totalCount: expected.length, notice });
  expect(text).toContain(notice);
});

it.each([
  ['OLM NDB', ['Olmedo', 'Olimbos']],
  ['OLM VOR', ['Olimbos', 'Olmedo']],
  ['OLM', ['Olimbos', 'Olmedo']],
])('ranks the holders of an ident by the type in %s', async (ident, names) => {
  const { data, text } = await find({ ident });
  expect(data.navaids).toMatchObject(names.map((name) => ({ name })));
  expect(text.indexOf(`— ${names[0]}`)).toBeLessThan(text.indexOf(`— ${names[1]}`));
});

it.each([
  [{ name: 'Rotterdam Locator' }, ['PS']],
  [{ name: 'Inner Beacon' }, ['D']],
  [{ name: 'Vorkuta VOR' }, ['VKT']],
  [{ name: 'Homer' }, ['HMQ', 'HOM', 'HO2', 'HO3']],
  [{ ident: 'TAC' }, ['TAC']],
  [{ ident: 'DME' }, []],
  [{ name: 'VORTAC' }, []],
  [{ name: 'Seattle ILS' }, []],
] as const)('matches %j as typed', async (input, expected) => {
  const { data, text, idents } = await find(input);
  expect(idents).toEqual(expected);
  expect(data.notice ?? '').not.toContain('Ignored');
  expect(text).not.toContain('Ignored');
});

it('keeps the ignored words, order and total on later pages', async () => {
  const ignored = ignoredNotice('name', '"VOR"');
  const query = { name: 'Homer VOR', limit: 1 };
  const more = (offset: number) =>
    `${ignored} Continue with offset ${offset} (nextOffset) and the same query to read more navaids.`;
  for (const [offset, expected, notice] of [
    [0, ['HOM'], more(1)],
    [1, ['HMQ'], more(2)],
    [3, ['HO3'], ignored],
    [
      4,
      [],
      `${ignored} The offset 4 is past the 4 matching navaids. Retry with offset 0 or a previous nextOffset.`,
    ],
  ] as const) {
    const { data, idents } = await find({ ...query, offset });
    expect(idents).toEqual(expected);
    expect(data).toMatchObject({ totalCount: 4, notice });
  }
});

it.each([
  [
    { name: 'Canarsie VOR', type: 'VOR' },
    `${ignoredNotice('name', '"VOR"')} No navaids matched name "Canarsie VOR" of type VOR. Drop type to match 1 navaid.`,
  ],
  [
    { ident: 'SEA VORTAC', country: 'CA' },
    `${ignoredNotice('ident', '"VORTAC"')} No navaids matched ident "SEA VORTAC" with these filters. Drop country to match 1 navaid. Filters: country=CA.`,
  ],
  [
    { name: 'Nowhere VOR' },
    `${ignoredNotice('name', '"VOR"')} No navaids matched name "Nowhere VOR". Try a word or prefix from the navaid name.`,
  ],
  [
    { name: 'Seattle VORTAC', frequency_khz: 113000 },
    `${ignoredNotice('name', '"VORTAC"')} No navaids matched name "Seattle VORTAC" on 113000 kHz. Drop frequency_khz to match 1 navaid. ${KHZ_EXAMPLES}`,
  ],
] as const)('says the type word was ignored when %j finds nothing', async (input, notice) => {
  const { data, text } = await find(input);
  expect(data).toMatchObject({ totalCount: 0, navaids: [], notice });
  expect(text.replaceAll('\\', '')).toContain(notice);
});

it.each([
  [{ ident: 'Seattle VORTAC' }, 'name', 'SEA'],
  [{ ident: 'Seattle VORTAC', region: 'US-WA', frequency_khz: 116800 }, 'name', 'SEA'],
  [{ name: 'JFK VOR' }, 'ident', 'JFK'],
  [{ name: 'JFK' }, 'ident', 'JFK'],
  [{ name: 'CRI VOR', type: 'VOR-DME', country: 'US' }, 'ident', 'CRI'],
] as const)(
  'suggests the other input for %j, which finds the navaid',
  async (input, other, found) => {
    const { data, text } = await find(input);
    const { ident, name, ...filters } = input as Record<string, unknown>;
    const typed = other === 'name' ? 'ident' : 'name';
    const sentence = `Try ${other} instead of ${typed} with offset 0`;
    expect(data).toMatchObject({ totalCount: 0, notice: expect.stringContaining(sentence) });
    expect(text).toContain(sentence);
    const suggested = await find({ ...filters, [other]: ident ?? name });
    expect(suggested.idents).toContain(found);
  },
);

it('suggests no ident that the other filters exclude', async () => {
  const { data } = await find({ name: 'JFK VOR', type: 'VOR' });
  expect(data.notice).toContain('Try a word or prefix from the navaid name');
  expect(data.notice).not.toContain('Try ident');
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
          resolutionNote: expect.stringMatching(
            /^Resolved via iata_code to León Airport \(LELN, ES\)\./,
          ),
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
