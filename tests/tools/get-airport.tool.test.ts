/**
 * @fileoverview Tests for ourairports_get_airport — code resolution, inline
 * runways/frequencies, the resolution note for shared codes, displaced
 * thresholds, Markdown escaping and exact coordinates in content[], include
 * trimming, and the unknown_code error contract.
 * @module tests/tools/get-airport.tool.test
 */

import {
  createMockContext as createBaseMockContext,
  runToolContract,
} from '@cyanheads/mcp-ts-core/testing';
import { describe, expect, it, vi } from 'vitest';
import { loadExtendedAirportFixture } from '../fixtures/load.js';

const { service: svc, cleanup } = await loadExtendedAirportFixture([
  '987601,ORIGIN,small_airport,"John F.\n*Test* & [abc]",0,0,,NA,US,US-WA,,no,UNIQ,,,,,,',
  '987602,ANTIPODE,small_airport,Opposite,0,180,,NA,US,US-WA,,no,,,,,,,',
  '987603,DATEWEST,small_airport,West,0,-180,,NA,US,US-WA,,no,,,,,,,',
  '987604,NEAR,small_airport,Nearby,0,0.000001,,NA,US,US-WA,,no,,,,,,,',
  '987605,NORTH,small_airport,North Pole,90,140,,NA,US,US-WA,,no,,,,,,,',
  '987611,SHUT,closed,"Old Field, North",1,1,,NA,US,US-WA,,no,,,,,,,',
  '987612,SHUT-2,closed,Older Field,1,2,,NA,,,,no,,,SHUT,,,,',
  '987613,SHUT-3,small_airport,New Field,1,3,,NA,US,US-WA,,no,,,,SHUT,,,',
  '987614,GONE,closed,Lost Field,2,1,,NA,US,US-WA,,no,,,,,,,',
  '987615,GONE-2,closed,Lost Field Annex,2,2,,NA,US,US-WA,,no,,,GONE,,,,',
  '987616,TICK,small_airport,Fazenda Pingo d`Água Airport,3,1,,SA,BR,BR-MT,,no,,,,,,,',
  '987617,TICK-2,closed,Tick *Annex*,3,2,,SA,BR,BR-MT,,no,,,TICK,,,,',
  // The fixture's Nellis TACAN serves KLSV and sits exactly on this reference point.
  '987621,KLSV,large_airport,Nellis Air Force Base,36.24470138549805,-115.0250015258789,1870,NA,US,US-WA,,no,,LSV,,,,,',
]);
await cleanup();
vi.mock('@/services/airport-data/airport-data-service.js', async (orig) => {
  const actual = await orig<typeof import('@/services/airport-data/airport-data-service.js')>();
  return { ...actual, getAirportDataService: () => svc };
});

const { getAirportTool } = await import('@/mcp-server/tools/definitions/get-airport.tool.js');
const { findNavaidsTool } = await import('@/mcp-server/tools/definitions/find-navaids.tool.js');
const createMockContext = () => createBaseMockContext({ errors: getAirportTool.errors });

/** Run the tool through its public contract (output parse + format + enrichment trailer). */
async function call(code: string, include?: ('runways' | 'frequencies' | 'navaids')[]) {
  const result = await runToolContract(getAirportTool, { code, ...(include && { include }) });
  expect(result.isError).toBeFalsy();
  const text = result.content.flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('\n');
  const structured = result.structuredContent as Awaited<ReturnType<typeof getAirportTool.handler>>;
  return { text, structured };
}

describe('getAirportTool', () => {
  it('keeps destination selection independent of an empty include list', async () => {
    const result = await runToolContract(getAirportTool, { code: ' JFK ', include: [] });
    expect(result.structuredContent).toMatchObject({
      airport: { ident: 'KJFK' },
      resolutionNote: 'Resolved via iata_code.',
      included: [],
      frequencies: [],
      runways: [],
    });
    expect(JSON.stringify(result.content)).toContain('John F Kennedy International Airport');
  });

  it('reports a true initial bearing from the origin and preserves the destination projection', async () => {
    const result = await runToolContract(getAirportTool, {
      code: ' JFK ',
      distance_from: ' sea ',
      include: [],
    });
    expect(result.structuredContent).toMatchObject({
      airport: { ident: 'KJFK' },
      distanceFrom: {
        ident: 'KSEA',
        name: 'Seattle Tacoma International Airport',
        resolutionNote: 'Resolved via iata_code.',
        distanceKm: 3886.64,
        bearingDeg: 83,
      },
      included: [],
      frequencies: [],
      runways: [],
    });
    const text = result.content.flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('\n');
    expect(text).toContain('Seattle Tacoma International Airport (KSEA)');
    expect(text).toContain('3886.64 km');
    expect(text).toContain('83° true');
    expect(text).toContain('**Origin resolution:** Resolved via iata');
    expect(text).toContain('**Included:** none');
  });

  it('separates the notes when both codes have other holders', async () => {
    const result = await runToolContract(getAirportTool, { code: 'GIG', distance_from: ' hbi ' });
    expect(result.structuredContent).toMatchObject({
      airport: { ident: 'GIG' },
      resolutionNote: expect.stringContaining('SBGL'),
      distanceFrom: {
        ident: 'AR-0572',
        resolutionNote: expect.stringContaining(
          'Honinabi Airport (AYHH, PG, local_code); Asheboro Regional Airport (KHBI, US, local_code)',
        ),
      },
    });
    const text = JSON.stringify(result.content);
    for (const ident of ['SBGL', 'AYHH', 'KHBI']) expect(text).toContain(ident);
  });

  it.each([
    ['ORIGIN', 'ANTIPODE', 20015.11, null],
    ['ANTIPODE', 'DATEWEST', 0, null],
    ['ORIGIN', 'NEAR', 0, 90],
    ['NEAR', 'ANTIPODE', 20015.11, 90],
    ['NORTH', 'ORIGIN', 10007.56, null],
  ] as const)(
    'uses unrounded geometry for %s to %s',
    async (distance_from, code, distanceKm, bearingDeg) => {
      const result = await runToolContract(getAirportTool, { code, distance_from });
      expect(result.structuredContent).toMatchObject({ distanceFrom: { distanceKm, bearingDeg } });
      expect(JSON.stringify(result.content)).toContain(
        bearingDeg === null ? 'bearing undefined' : '90° true',
      );
    },
  );

  it('escapes the origin independently and retains the ICAO resolution with a destination alias', async () => {
    const tool: Parameters<typeof runToolContract>[0] = getAirportTool;
    const result = await runToolContract(tool, {
      airportIdent: ' sea ',
      distance_from: ' uniq ',
      include: ['runways'],
    });
    expect(result.structuredContent).toMatchObject({
      airport: { ident: 'KSEA' },
      distanceFrom: {
        name: 'John F.\n*Test* & [abc]',
        resolutionNote: 'Resolved via icao_code.',
      },
      frequencies: [],
      included: ['runways'],
    });
    const text = result.content.flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('\n');
    expect(text).toContain('John F.\\\n\\*Test\\* & \\[abc\\] (ORIGIN)');
    expect(text).toContain('16L');
  });

  it('distinguishes a coincident origin from an omitted origin', async () => {
    const same = await runToolContract(getAirportTool, { code: 'KSEA', distance_from: 'SEA' });
    expect(same.structuredContent).toMatchObject({
      distanceFrom: { distanceKm: 0, bearingDeg: null },
    });
    expect(JSON.stringify(same.content)).toContain('0 km');
    expect(JSON.stringify(same.content)).toContain('bearing undefined');
    const absent = await call('KSEA');
    expect(absent.structured.distanceFrom).toBeNull();
    expect(absent.text).not.toContain('Origin resolution');
    const blank = await runToolContract(getAirportTool, { code: 'KSEA', distance_from: '' });
    expect(blank.structuredContent).toEqual(absent.structured);
  });

  it.each([
    ['KSEA', ' NONE ', 'unknown_code', 'distance_from "NONE"'],
    ['NONE', 'KSEA', 'unknown_code', 'code "NONE"'],
    ['NONE', 'BAD', 'unknown_code', 'code "NONE"'],
    ['KSEA', ' ', 'invalid_arguments', 'distance_from'],
  ])('identifies the failed code in %s from %s', async (code, distance_from, reason, field) => {
    const result = await runToolContract(getAirportTool, { code, distance_from });
    expect(result.structuredContent).toMatchObject({
      error: { message: expect.stringContaining(field), data: { reason } },
    });
    const text = result.content.flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('\n');
    expect(text).toContain(field);
    if (reason === 'unknown_code') {
      const hint =
        'Try ourairports_search_airports with a partial name or municipality to discover the correct code.';
      expect(result.structuredContent).toMatchObject({ error: { data: { recovery: { hint } } } });
      expect(text).toContain(hint);
    }
  });

  it('resolves by IATA with inline runways and frequencies', async () => {
    const ctx = createMockContext();
    const input = getAirportTool.input.parse({ code: 'SEA' });
    const result = await getAirportTool.handler(input, ctx);

    expect(result.airport.ident).toBe('KSEA');
    expect(result.airport.iataCode).toBe('SEA');
    expect(result.resolvedVia).toBe('iata_code');
    expect(result.runways.length).toBe(2);
    expect(result.frequencies.length).toBeGreaterThanOrEqual(3);
    expect(result.airport.countryName).toBe('United States');
    expect(result.airport.regionName).toBe('Washington');
  });

  it('reports absent codes as null (00AA has no IATA/ICAO)', async () => {
    const ctx = createMockContext();
    const result = await getAirportTool.handler(getAirportTool.input.parse({ code: '00AA' }), ctx);
    expect(result.airport.iataCode).toBeNull();
    expect(result.airport.icaoCode).toBeNull();
    expect(result.airport.gpsCode).toBe('00AA');
  });

  it('names the other airport sharing a national code and why this one won (HBE, same-space tie)', async () => {
    const ctx = createMockContext();
    const result = await getAirportTool.handler(getAirportTool.input.parse({ code: 'HBE' }), ctx);
    expect(result.resolutionNote).toBe(
      'Resolved via gps_code to Hebron Collision US Airport (USHBE, US). "HBE" is also a code of 1 other airport: Hebron Collision AR Airport (SAHBE, AR, gps_code and local_code). Among airports carrying it as gps_code, dataset row order selected this one. To fetch that airport, pass its ident.',
    );
  });

  // #2: a globally-unique ident resolves to its own airport even when an earlier
  // CSV row uses the same string as a gps/local code.
  it('resolves a shadowed unique ident to its own airport (5MO → Plattsburg)', async () => {
    const ctx = createMockContext();
    const result = await getAirportTool.handler(getAirportTool.input.parse({ code: '5MO' }), ctx);
    expect(result.airport.ident).toBe('5MO');
    expect(result.airport.name).toBe('Plattsburg Airpark');
    expect(result.resolvedVia).toBe('ident');
  });

  // #5: `include` selection is echoed via the `included` output field, and
  // format() distinguishes an omitted relation ("not requested") from a
  // genuinely empty one ("None recorded").
  it('include default returns runways and frequencies and lists them in `included`', async () => {
    const ctx = createMockContext();
    const result = await getAirportTool.handler(getAirportTool.input.parse({ code: 'KSEA' }), ctx);
    expect(result.included).toEqual(['runways', 'frequencies']);
    expect(result.runways.length).toBe(2);
    expect(result.frequencies.length).toBeGreaterThanOrEqual(3);
    const text = (getAirportTool.format?.(result) ?? [])
      .flatMap((content) => (content.type === 'text' ? [content.text] : []))
      .join('\n');
    expect(text).toContain('**Included:** runways, frequencies\n');
    expect(text.match(/_Not requested/g)?.length).toBe(1); // navaids, which the default leaves out
    expect(text).not.toContain('None recorded');
  });

  it('include ["runways"] omits frequencies and labels the section "not requested", not "None recorded"', async () => {
    const ctx = createMockContext();
    const result = await getAirportTool.handler(
      getAirportTool.input.parse({ code: 'KSEA', include: ['runways'] }),
      ctx,
    );
    expect(result.included).toEqual(['runways']);
    expect(result.runways.length).toBe(2);
    expect(result.frequencies).toEqual([]);
    const text = (getAirportTool.format?.(result) ?? [])
      .flatMap((content) => (content.type === 'text' ? [content.text] : []))
      .join('\n');
    // KSEA HAS frequencies — omitting them must not read as "None recorded".
    expect(text).toMatch(/### Frequencies\n_Not requested/);
    expect(text).not.toContain('### Frequencies (0)');
    expect(text).toContain('16L'); // runways still rendered
  });

  it('include [] omits every relation (none shown as "None recorded")', async () => {
    const ctx = createMockContext();
    const result = await getAirportTool.handler(
      getAirportTool.input.parse({ code: 'KSEA', include: [] }),
      ctx,
    );
    expect(result.included).toEqual([]);
    expect(result.runways).toEqual([]);
    expect(result.frequencies).toEqual([]);
    expect(result.navaids).toEqual([]);
    const text = (getAirportTool.format?.(result) ?? [])
      .flatMap((content) => (content.type === 'text' ? [content.text] : []))
      .join('\n');
    expect(text).toContain('**Included:** none');
    expect(text).not.toContain('None recorded');
    expect(text.match(/_Not requested/g)?.length).toBe(3);
  });

  it('a requested relation with no records still reads "None recorded" (00AA has no frequencies)', async () => {
    const ctx = createMockContext();
    const result = await getAirportTool.handler(
      getAirportTool.input.parse({ code: '00AA', include: ['frequencies'] }),
      ctx,
    );
    expect(result.included).toEqual(['frequencies']);
    expect(result.frequencies).toEqual([]);
    const text = (getAirportTool.format?.(result) ?? [])
      .flatMap((content) => (content.type === 'text' ? [content.text] : []))
      .join('\n');
    expect(text).toMatch(/### Frequencies \(0\)\n_None recorded\._/);
    expect(text).toMatch(/### Runways\n_Not requested/); // runways not requested here
  });

  it('airport mode of ourairports_find_navaids measures a coincident navaid as 0 km at 0°', async () => {
    const result = await runToolContract(findNavaidsTool, { airport_code: 'KLSV' });
    expect(result.structuredContent).toMatchObject({
      totalCount: 1,
      navaids: [{ ident: 'LSV', distanceKm: 0, bearingDeg: 0 }],
    });
    expect(JSON.stringify(result.content)).toContain('**Distance:** 0 km at 0°');
  });

  it.each([
    ['KSEA', [['SEA', 1.52, 181.7]]],
    [
      ' jfk ',
      [
        ['JFK', 0.76, 174.3],
        ['CRI', 10.21, 252.7],
      ],
    ],
    ['KLSV', [['LSV', 0, 0]]],
  ] as const)(
    'returns the associated navaids of %s as ourairports_find_navaids does',
    async (code, expected) => {
      const { text, structured } = await call(code, ['navaids']);
      expect(structured.included).toEqual(['navaids']);
      expect(structured.navaids.map((n) => [n.ident, n.distanceKm, n.bearingDeg])).toEqual(
        expected,
      );
      const search = await runToolContract(findNavaidsTool, { airport_code: code });
      expect(search.structuredContent).toMatchObject({ navaids: structured.navaids });
      expect(text).toContain(`### Navaids (${expected.length})\n`);
      const rows = search.content.flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('\n');
      for (const block of rows.split('\n\n').filter((part) => part.includes('(id ')))
        expect(text).toContain(block);
      expect(text).toMatch(/### Runways\n_Not requested.*\n\n### Frequencies\n_Not requested/);
    },
  );

  it('renders every navaid field in airport detail (KSEA)', async () => {
    const { text } = await call('KSEA', ['navaids']);
    expect(text).toContain(
      [
        '### Navaids (1)',
        '',
        '**SEA — SEATTLE** [VORTAC] (id 87123)',
        '**Frequency:** 116800 kHz (paired VHF 116.8 MHz)',
        '**Usage:** BOTH | **Power:** HIGH | **Magnetic variation:** 16.123° actual, 18.5° slaved',
        '**Position:** 47.435372, -122.309608 · elevation 425 ft',
        '**Distance:** 1.52 km at 181.7°',
        '**DME channel:** 115X · paired VHF 116800 kHz | **Serves:** KSEA | **Country:** US',
        '**DME position:** 47.435372, -122.309608 · elevation 425 ft',
      ].join('\n'),
    );
  });

  it('lists every requested relation once, in a fixed order, and names navaids in the default text', async () => {
    const all = await call('KSEA', ['navaids', 'runways', 'navaids', 'frequencies']);
    expect(all.structured.included).toEqual(['runways', 'frequencies', 'navaids']);
    expect(all.structured.navaids).toHaveLength(1);
    expect(all.text).toContain('**Included:** runways, frequencies, navaids');
    expect(all.text).not.toContain('Not requested');

    const standard = await call('KSEA');
    expect(standard.structured.navaids).toEqual([]);
    expect(standard.text).toContain(
      '### Navaids\n_Not requested — add "navaids" to `include` to fetch._',
    );
    const { navaids: _omitted, included: _echo, ...rest } = all.structured;
    expect(standard.structured).toMatchObject(rest);
  });

  it('reports an airport without associated navaids as "None recorded" (00AA)', async () => {
    const { text, structured } = await call('00AA', ['navaids']);
    expect(structured.included).toEqual(['navaids']);
    expect(structured.navaids).toEqual([]);
    expect(text).toMatch(/### Navaids \(0\)\n_None recorded\._/);
  });

  it('measures navaids from the returned airport, not from distance_from', async () => {
    const result = await runToolContract(getAirportTool, {
      code: 'KSEA',
      distance_from: 'JFK',
      include: ['navaids'],
    });
    expect(result.structuredContent).toMatchObject({
      distanceFrom: { ident: 'KJFK', distanceKm: 3886.64 },
      navaids: [{ ident: 'SEA', distanceKm: 1.52, bearingDeg: 181.7 }],
    });
    expect(JSON.stringify(result.content)).toContain('**Distance:** 1.52 km at 181.7°');
  });

  it('throws unknown_code for an unknown code', () => {
    const ctx = createMockContext();
    expect(() => getAirportTool.handler(getAirportTool.input.parse({ code: 'ZZZZ' }), ctx)).toThrow(
      /No airport found/,
    );
  });

  it('format() renders runways and frequencies', async () => {
    const ctx = createMockContext();
    const result = await getAirportTool.handler(getAirportTool.input.parse({ code: 'KSEA' }), ctx);
    const text = (getAirportTool.format?.(result) ?? [])
      .flatMap((content) => (content.type === 'text' ? [content.text] : []))
      .join('\n');
    expect(text).toContain('Seattle Tacoma International Airport');
    expect(text).toContain('16L');
    expect(text).toContain('119.9 MHz');
  });

  // #7: code is trimmed before lookup; a padded code resolves, and a
  // whitespace-only code fails schema validation rather than becoming unknown_code.
  it('resolves a padded code by trimming ("  SEA  " → KSEA)', async () => {
    const ctx = createMockContext();
    const result = await getAirportTool.handler(
      getAirportTool.input.parse({ code: '  SEA  ' }),
      ctx,
    );
    expect(result.airport.ident).toBe('KSEA');
  });

  it('rejects a whitespace-only code at schema validation, not as unknown_code', () => {
    expect(() => getAirportTool.input.parse({ code: '   ' })).toThrow();
  });
});

describe('getAirportTool content rendering', () => {
  it('exposes airport keywords, detail links, and runway-end centers in both response surfaces', async () => {
    const { text, structured } = await call('KSEA', ['runways']);
    expect(structured.airport).toMatchObject({
      keywords: 'Sea-Tac, SeaTac',
      homeLink: 'https://www.portseattle.org/sea-tac',
      wikipediaLink: 'https://en.wikipedia.org/wiki/Seattle%E2%80%93Tacoma_International_Airport',
    });
    expect(text).toContain('**Keywords:** Sea-Tac, SeaTac');
    expect(text).toContain(
      '[https://www.portseattle.org/sea-tac](<https://www.portseattle.org/sea-tac>)',
    );
    expect(text).toContain(
      '(<https://en.wikipedia.org/wiki/Seattle%E2%80%93Tacoma_International_Airport>)',
    );
    expect(structured.runways[0]).toMatchObject({
      leLatitudeDeg: 47.46383,
      leLongitudeDeg: -122.30775,
      leElevationFt: 432,
      heLatitudeDeg: 47.43597,
      heLongitudeDeg: -122.30744,
      heElevationFt: 393,
    });
    expect(text).toContain(
      'end centers (lat, lon, elevation MSL): 16L 47.46383°, -122.30775°, 432 ft / 34R 47.43597°, -122.30744°, 393 ft',
    );
  });

  it('keeps recorded zero elevations distinct from missing geometry', async () => {
    const closed = await call('CLOSEDX', ['runways']);
    expect(closed.structured.runways[0]).toMatchObject({ leElevationFt: 0, heElevationFt: 0 });
    expect(closed.text).toContain('18 47.505°, -122.405°, 0 ft / 36 47.495°, -122.395°, 0 ft');

    const sparse = await call('CA-1094', ['runways']);
    expect(sparse.structured.runways[0]).toMatchObject({
      leLatitudeDeg: null,
      leLongitudeDeg: null,
      leElevationFt: null,
      heLatitudeDeg: null,
      heLongitudeDeg: null,
      heElevationFt: null,
    });
    expect(sparse.text).toContain('end centers (lat, lon, elevation MSL): 06 —, —, — / 24 —, —, —');
  });

  it('renders missing links and keywords as null in structured output and dashes in text', async () => {
    const { text, structured } = await call('00AA', []);
    expect(structured.airport).toMatchObject({
      keywords: null,
      homeLink: null,
      wikipediaLink: null,
    });
    expect(text).toContain('**Keywords:** —\n**Wikipedia:** —\n**Website:** —');
  });

  it('returns when the record was last edited and its OurAirports page', async () => {
    const { text, structured } = await call('SEA', []);
    expect(structured.airport).toMatchObject({
      ident: 'KSEA',
      lastUpdated: '2024-04-03T14:19:11+00:00',
      sourceUrl: 'https://ourairports.com/airports/KSEA/',
    });
    expect(text).toContain(
      '**Airport record last edited:** 2024-04-03T14:19:11+00:00\n**OurAirports page:** [https://ourairports.com/airports/KSEA/](<https://ourairports.com/airports/KSEA/>)\n',
    );
  });

  it('keeps the page and returns null when the edit date is unknown', async () => {
    const { text, structured } = await call('ar-0572', []);
    expect(structured.airport).toMatchObject({
      lastUpdated: null,
      sourceUrl: 'https://ourairports.com/airports/AR-0572/',
    });
    expect(text).toContain('**Airport record last edited:** —\n**OurAirports page:** [https://');
  });

  it('says that runway and frequency edits may not change the edit date', () => {
    const { lastUpdated } = getAirportTool.output.shape.airport.shape;
    expect(lastUpdated.description).toMatch(/airport record/);
    expect(lastUpdated.description).toMatch(/runway and frequency edits may not change it/);
  });

  it('renders plain upstream values byte-identically (00AA summary lines)', async () => {
    const { text } = await call('00AA');
    expect(text).toContain(
      [
        '## Aero B Ranch Airport',
        '**Aero B Ranch Airport** (ident 00AA, id 6523)',
        '**Type:** small_airport | **Scheduled service:** no',
        '**Codes:** IATA — · ICAO — · GPS 00AA · Local 00AA',
      ].join('\n'),
    );
    expect(text).toContain('**Place:** Leoti, region Kansas (US-KS), country United States (US)');
    expect(text).toContain('**Resolved via:** ident\n**Resolution:** Resolved via ident.');
  });

  it('renders plain runway and frequency lines byte-identically (KSEA)', async () => {
    const { text } = await call('KSEA');
    expect(text).toContain(
      '- **16L/34R** (id 244323) — length 11901 ft × width 150 ft | surface: CON | lighted: yes | closed: no\n  - headings (true): 16L 180° / 34R 360°',
    );
    expect(text).toContain('- **TWR** (id 67890) — 119.9 MHz — Seattle Tower');
  });

  it('renders coordinates as the exact structuredContent numbers (KSEA)', async () => {
    const { text, structured } = await call('KSEA');
    expect(structured.airport.latitudeDeg).toBe(47.449001);
    expect(structured.airport.longitudeDeg).toBe(-122.308998);
    expect(text).toContain('**Location:** 47.449001, -122.308998 · elevation 433 ft');
  });

  it('escapes Markdown in upstream text while structuredContent keeps the raw value (CA-1094 surface)', async () => {
    const { text, structured } = await call('CA-1094');
    expect(structured.runways[0]?.surface).toBe('GRASS&amp;GRAVEL');
    expect(text).toContain('| surface: GRASS&amp;amp;GRAVEL |');
  });

  it('escapes the heading, name, and frequency lines (GR-0109)', async () => {
    const { text, structured } = await call('GR-0109');
    expect(structured.airport.name).toBe('(*)Kasteli Hellenic Air Force Base');
    expect(text).toContain('## (\\*)Kasteli Hellenic Air Force Base\n**(\\*)Kasteli Hellenic');
    expect(structured.frequencies[0]?.description).toBe('Kasteli *Tower* <b>ops</b> & [mil](x)');
    expect(text).toContain(
      '- **A/G\\_** (id 900001) — 122.1 MHz — Kasteli \\*Tower\\* \\<b>ops\\</b> & [mil\\](x)',
    );
  });

  it('preserves a hash-only airport name as text in the heading', async () => {
    const resolved = svc.resolveByCode('GR-0109');
    if (!resolved) throw new Error('Missing GR-0109 fixture.');
    vi.spyOn(svc, 'resolveByCode').mockReturnValueOnce({
      ...resolved,
      airport: { ...resolved.airport, name: '#######' },
    });

    const { text, structured } = await call('GR-0109');
    expect(structured.airport.name).toBe('#######');
    expect(text.split('\n')[0]).toBe('## \\#######');
  });

  it('escapes a hash-only line in recorded keywords', async () => {
    const resolved = svc.resolveByCode('GR-0109');
    if (!resolved) throw new Error('Missing GR-0109 fixture.');
    vi.spyOn(svc, 'resolveByCode').mockReturnValueOnce({
      ...resolved,
      airport: { ...resolved.airport, keywords: 'Kasteli\n#######' },
    });

    const { text, structured } = await call('GR-0109');
    expect(structured.airport.keywords).toBe('Kasteli\n#######');
    expect(text).toContain('**Keywords:** Kasteli\\\n\\#######');
  });

  it('escapes a backtick in the municipality (BR-2199)', async () => {
    const { text, structured } = await call('BR-2199');
    expect(structured.airport.municipality).toBe('Lambari d`Oeste');
    expect(text).toContain('**Place:** Lambari d\\`Oeste, region');
  });
});

describe('getAirportTool displaced thresholds', () => {
  it('exposes both displaced thresholds on the runway and renders them next to their end idents (VIDP 271000)', async () => {
    const { text, structured } = await call('VIDP', ['runways']);
    const runway = structured.runways.find((r) => r.id === 271000);
    expect(runway).toMatchObject({
      lengthFt: 14534,
      leIdent: '11R',
      leDisplacedThresholdFt: 2100,
      heIdent: '29L',
      heDisplacedThresholdFt: 4790,
    });
    expect(text).toContain(
      '  - headings (true): 11R 103° / 29L 283° | displaced threshold: 11R 2100 ft / 29L 4790 ft',
    );
  });

  it('reports a threshold recorded on one end only, null (never 0) on the other (VIDP 236778)', async () => {
    const { text, structured } = await call('VIDP', ['runways']);
    const runway = structured.runways.find((r) => r.id === 236778);
    expect(runway?.leDisplacedThresholdFt).toBeNull();
    expect(runway?.heDisplacedThresholdFt).toBe(499);
    expect(text).toContain('| displaced threshold: 09 — / 27 499 ft');
  });

  it('returns null for empty upstream threshold cells and leaves lengthFt unchanged (KSEA)', async () => {
    const { text, structured } = await call('KSEA', ['runways']);
    for (const runway of structured.runways) {
      expect(runway.leDisplacedThresholdFt).toBeNull();
      expect(runway.heDisplacedThresholdFt).toBeNull();
    }
    expect(structured.runways.map((r) => r.lengthFt)).toEqual([11901, 9426]);
    expect(text).toContain('| displaced threshold: 16L — / 34R —');
  });

  it('describes lengthFt as the full runway surface, not usable distance', () => {
    const runwayShape = getAirportTool.output.shape.runways.element.shape;
    expect(runwayShape.lengthFt.description).toMatch(/full runway surface/);
    expect(runwayShape.lengthFt.description).toMatch(/displaced thresholds/);
  });
});

describe('getAirportTool resolution note for shared codes', () => {
  it.each([
    ['SEA', 'Resolved via iata_code.'],
    ['KSEA', 'Resolved via ident.'],
    ['KJFK', 'Resolved via ident.'],
  ])('keeps the plain note for a code on one airport (%s)', async (code, note) => {
    const { structured } = await call(code);
    expect(structured.resolutionNote).toBe(note);
  });

  it('names the IATA owner an ident shadows (GIG → ranch; SBGL holds IATA GIG)', async () => {
    const { structured } = await call('GIG');
    expect(structured.airport.ident).toBe('GIG');
    expect(structured.resolvedVia).toBe('ident');
    expect(structured.resolutionNote).toBe(
      'Resolved via ident to Black Diamond/Flying R Ranch Airport (GIG, CA). "GIG" is also a code of 1 other airport: Rio Galeão – Tom Jobim International Airport (SBGL, BR, iata_code). ident outranks iata_code (resolution priority: ident, icao_code, iata_code, gps_code, local_code). To fetch that airport, pass its ident.',
    );
  });

  it('names the ICAO owner an ident shadows (LGTL → closed LGTL; GR-0109 holds ICAO LGTL)', async () => {
    const { text, structured } = await call('LGTL');
    expect(structured.resolutionNote).toBe(
      'Resolved via ident to Kasteli International Airport(Under Construction) (LGTL, GR), which is closed. "LGTL" is also a code of 1 other airport: (*)Kasteli Hellenic Air Force Base (GR-0109, GR, icao_code). ident outranks icao_code (resolution priority: ident, icao_code, iata_code, gps_code, local_code). To fetch that airport, pass its ident.',
    );
    expect(text).toContain(
      '1 other airport: (\\*)Kasteli Hellenic Air Force Base (GR-0109, GR, icao_code).',
    );
  });

  it.each([
    [
      'SHUT',
      'Resolved via ident to Old Field, North (SHUT, US), which is closed. "SHUT" is also a code of 2 other airports: Older Field (SHUT-2, no country, closed, gps_code); New Field (SHUT-3, US, local_code). ident outranks gps_code and local_code (resolution priority: ident, icao_code, iata_code, gps_code, local_code). To fetch one of them, pass its ident.',
    ],
    [
      'GONE',
      'Resolved via ident to Lost Field (GONE, US), which is closed. "GONE" is also a code of 1 other airport: Lost Field Annex (GONE-2, US, closed, gps_code). ident outranks gps_code (resolution priority: ident, icao_code, iata_code, gps_code, local_code). To fetch that airport, pass its ident.',
    ],
    [
      'TICK',
      'Resolved via ident to Fazenda Pingo d`Água Airport (TICK, BR). "TICK" is also a code of 1 other airport: Tick *Annex* (TICK-2, BR, closed, gps_code). ident outranks gps_code (resolution priority: ident, icao_code, iata_code, gps_code, local_code). To fetch that airport, pass its ident.',
    ],
  ])('says which holders of %s are closed, on both codes', async (code, note) => {
    const result = await runToolContract(getAirportTool, { code, distance_from: ` ${code} ` });
    expect(result.structuredContent).toMatchObject({
      resolutionNote: note,
      distanceFrom: { resolutionNote: note },
    });
    const text = result.content.flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('\n');
    const escaped = note.replace(/[\\`*]/g, '\\$&');
    expect(text).toContain(`**Resolution:** ${escaped}\n`);
    expect(text).toContain(`**Origin resolution:** ${escaped}\n`);
  });

  it('keeps the plain note for a closed airport that shares its code with none', async () => {
    const { structured } = await call('CLOSEDX');
    expect(structured.resolutionNote).toBe('Resolved via ident.');
  });

  it('says IATA outranks a local code and names the local holder (AKA)', async () => {
    const { structured } = await call('AKA');
    expect(structured.airport.ident).toBe('ZLAK');
    expect(structured.resolutionNote).toBe(
      'Resolved via iata_code to Ankang Fuqiang Airport (ZLAK, CN). "AKA" is also a code of 1 other airport: Atkamba Airport (ABP, PG, local_code). iata_code outranks local_code (resolution priority: ident, icao_code, iata_code, gps_code, local_code). To fetch that airport, pass its ident.',
    );
  });

  it('says dataset row order decided a same-space tie and names both others (HBI)', async () => {
    const { structured } = await call('HBI');
    expect(structured.airport.ident).toBe('AR-0572');
    expect(structured.resolutionNote).toBe(
      'Resolved via local_code to Centro Cívico Bicentenario Heliport (AR-0572, AR). "HBI" is also a code of 2 other airports: Honinabi Airport (AYHH, PG, local_code); Asheboro Regional Airport (KHBI, US, local_code). Among airports carrying it as local_code, dataset row order selected this one. To fetch one of them, pass its ident.',
    );
  });

  it('lists every space another airport carries the code in (1A8 → 0L5 gps and local)', async () => {
    const { structured } = await call('1A8');
    expect(structured.resolutionNote).toContain(
      '1 other airport: Goldfield Airport (0L5, US, gps_code and local_code). ident outranks gps_code and local_code',
    );
  });

  it.each([
    ['5MO', 'Applegate Airport (15MO, US, local_code)'],
    ['ERT', 'Estancia Don Roberto Airport (AR-0143, AR, local_code)'],
  ])('names the national-code holder a unique ident shadows (%s)', async (code, holder) => {
    const { structured } = await call(code);
    expect(structured.airport.ident).toBe(code);
    expect(structured.resolutionNote).toContain(`1 other airport: ${holder}`);
  });

  it.each(['HBE', 'GIG', 'LGTL', 'AKA', 'HBI', '1A8', '5MO', 'ERT'])(
    'never suggests the input code or the resolved ident, and never says "first match" (%s)',
    async (code) => {
      const { structured } = await call(code);
      const listed = structured.resolutionNote.split(': ').slice(1).join(': ');
      expect(listed).toMatch(/\([A-Z0-9-]+, /);
      expect(listed).not.toContain(`(${structured.airport.ident}, `);
      expect(listed).not.toContain(`(${code}, `);
      expect(structured.resolutionNote).not.toMatch(/first match/);
    },
  );

  it('renders the note in content[] (GIG)', async () => {
    const { text, structured } = await call('GIG');
    expect(text).toContain(`**Resolution:** ${structured.resolutionNote}`);
  });
});
