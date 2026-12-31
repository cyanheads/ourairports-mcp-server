/**
 * @fileoverview Airport reference points across nearby airport and runway searches.
 * @module tests/integration/airport-origins-contract.int.test
 */
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { describe, expect, it, vi } from 'vitest';
import { loadExtendedAirportFixture } from '../fixtures/load.js';

const { service: svc, cleanup } = await loadExtendedAirportFixture([
  '988001,DUSK,closed,Dusk `Old` Field,-60,-60,,SA,AR,AR-X,,no,,,,,,,',
  '988002,DUSK-2,small_airport,(*)Dusk Field,-60,-61,,SA,AR,AR-X,,no,DUSK,,,,,,',
  '988003,XX-0876,closed,"Old *North* Field, City",-61,-60,,EU,FR,FR-U-A,,no,,,,,,,"EDDT, TXL, GXA"',
  '988004,XX-0877,small_airport,Second Field,-61,-61,,,,,,no,,,,,,,GXA',
]);
await cleanup();
vi.mock('@/services/airport-data/airport-data-service.js', async (orig) => {
  const actual = await orig<typeof import('@/services/airport-data/airport-data-service.js')>();
  return { ...actual, getAirportDataService: () => svc };
});
const { findAirportsTool } = await import('@/mcp-server/tools/definitions/find-airports.tool.js');
const { searchRunwaysTool } = await import('@/mcp-server/tools/definitions/search-runways.tool.js');
const { getAirportTool } = await import('@/mcp-server/tools/definitions/get-airport.tool.js');
const { findNavaidsTool } = await import('@/mcp-server/tools/definitions/find-navaids.tool.js');
const { airportResource } = await import('@/mcp-server/resources/definitions/airport.resource.js');

const seattle = { latitude: 47.449001, longitude: -122.308998 };

for (const tool of [findAirportsTool, searchRunwaysTool]) {
  describe(tool.name, () => {
    it.each([
      { limit: 1 },
      { radius_km: 1 },
      { radius_km: 100, offset: 1, limit: 1 },
      { radius_km: 20016, limit: 101 },
      { offset: 100 },
      { radius_km: 1, scheduled_service: false },
    ])('matches coordinate results and notices with a padded alias %j', async (query) => {
      const coordinates = await runToolContract(tool, { ...seattle, ...query, airport_code: '' });
      expect(coordinates.isError).toBeFalsy();
      const aliased = { airportIdent: ' sea ', ...query };
      const byCode = await runToolContract(tool, aliased);
      expect(byCode.structuredContent).toEqual(coordinates.structuredContent);
      expect(byCode.content).toEqual(coordinates.content);
    });

    it('retains the shared-code explanation on an empty page', async () => {
      const result = await runToolContract(tool, { airport_code: '5mo', radius_km: 1, offset: 99 });
      expect(result.structuredContent).toMatchObject({
        resolutionNote: expect.stringContaining('Applegate Airport (15MO, US, local_code)'),
        notice: expect.any(String),
      });
      expect(JSON.stringify(result.content)).toContain('15MO');
    });

    it('says a shared code centers on a closed airport and reads back exactly', async () => {
      const note =
        'Resolved via ident to Dusk `Old` Field (DUSK, AR), which is closed. "DUSK" is also a code of 1 other airport: (*)Dusk Field (DUSK-2, AR, icao_code). ident outranks icao_code (resolution priority: ident, icao_code, iata_code, gps_code, local_code). To fetch that airport, pass its ident.';
      const result = await runToolContract(tool, { airport_code: ' dusk ', limit: 1 });
      expect(result.structuredContent).toMatchObject({ resolutionNote: note });
      const text = result.content.flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('\n');
      expect(text).toContain(`**Resolution:** \`\`${note}\`\``);
    });

    it.each([
      [{ airport_code: 'SEA', airportIdent: 'SEA' }, 'invalid_arguments', 'alias'],
      [{ airport_code: ' ' }, 'invalid_arguments', 'airport_code'],
      [{ airport_code: 'SEA', radius_km: 0 }, 'invalid_arguments', 'radius_km'],
      [{ airport_code: 'SEA', radius_km: 20017 }, 'invalid_arguments', 'radius_km'],
      [{ airport_code: 'NONE' }, 'unknown_code', 'ourairports_search_airports'],
      [{ airport_code: 'NONE', latitude: 0 }, 'mode_conflict', 'longitude'],
      [{ airportIdent: 'SEA', longitude: 0 }, 'mode_conflict', 'latitude'],
      [{ airport_code: 'SEA', ...seattle }, 'mode_conflict', 'airport_code'],
      [
        { latitude: 0 },
        tool === findAirportsTool ? 'mode_conflict' : 'incomplete_coordinates',
        'longitude',
      ],
      [
        { longitude: 0 },
        tool === findAirportsTool ? 'mode_conflict' : 'incomplete_coordinates',
        'latitude',
      ],
      [
        { radius_km: 1 },
        tool === findAirportsTool ? 'mode_conflict' : 'incomplete_coordinates',
        'airport_code',
      ],
    ] as const)('rejects %j with actionable guidance', async (input, reason, detail) => {
      const result = await runToolContract(tool, input);
      expect(result.structuredContent).toMatchObject({ error: { data: { reason } } });
      const text = JSON.stringify(result.content);
      expect(text).toContain(detail);
      if (reason !== 'invalid_arguments') {
        const hint = tool.errors?.find((error) => error.reason === reason)?.recovery;
        expect(result.structuredContent).toMatchObject({ error: { data: { recovery: { hint } } } });
        expect(text).toContain(hint);
      }
    });

    it('retains a zero-distance row at the exact query coordinates', async () => {
      const result = await runToolContract(tool, { ...seattle, limit: 1 });
      expect(result.structuredContent).toMatchObject({
        nextOffset: 1,
        [tool === findAirportsTool ? 'airports' : 'runways']: [
          { airport: { ident: 'KSEA' }, distanceKm: 0, bearingDeg: 0 },
        ],
      });
      expect(JSON.stringify(result.content)).toContain('bearing 0°');
    });
  });
}

describe('unknown airport codes', () => {
  const discover =
    'Try ourairports_search_airports with a partial name or municipality to discover the correct code.';
  const lookups = [
    {
      name: 'ourairports_get_airport code',
      call: (code: string) => runToolContract(getAirportTool, { code }),
      parameter: 'code',
      hint: discover,
    },
    {
      name: 'ourairports_get_airport distance_from',
      call: (code: string) => runToolContract(getAirportTool, { code: 'SEA', distance_from: code }),
      parameter: 'distance_from',
      hint: discover,
    },
    {
      name: 'ourairports_find_airports airport_code',
      call: (code: string) => runToolContract(findAirportsTool, { airport_code: code }),
      parameter: 'airport_code',
      hint: discover,
    },
    {
      name: 'ourairports_search_runways airport_code',
      call: (code: string) => runToolContract(searchRunwaysTool, { airport_code: code }),
      parameter: 'airport_code',
      hint: discover,
    },
    {
      name: 'ourairports_find_navaids airport_code',
      call: (code: string) => runToolContract(findNavaidsTool, { airport_code: code }),
      parameter: 'code',
      hint: 'Verify the code with ourairports_search_airports or ourairports_get_airport, then retry airport mode.',
    },
  ];
  const north = {
    ident: 'XX-0876',
    name: 'Old *North* Field, City',
    isoCountry: 'FR',
    type: 'closed',
  };
  const second = {
    ident: 'XX-0877',
    name: 'Second Field',
    isoCountry: null,
    type: 'small_airport',
  };
  const pass = 'Pass the ident of the intended airport.';

  for (const { name, call, parameter, hint } of lookups) {
    const key = parameter === 'distance_from' ? 'distance_from' : 'code';

    it(`${name} keeps the plain error when no keyword lists the code`, async () => {
      const result = await call(' none ');
      const message = `No airport found for ${parameter} "none".`;
      expect(result.structuredContent).toEqual({
        error: {
          code: -32001,
          message,
          data: { [key]: 'none', reason: 'unknown_code', recovery: { hint } },
        },
      });
      const text = `Error: ${message}\n\nRecovery: ${hint}\n\n(reason unknown_code)`;
      expect(result.content).toEqual([{ type: 'text', text }]);
    });

    it(`${name} names the airports that list the code in their keywords`, async () => {
      const one = await call(' txl ');
      expect(one.structuredContent).toEqual({
        error: {
          code: -32001,
          message: `No airport found for ${parameter} "txl". It is listed in the keywords of Old *North* Field, City (XX-0876, FR, closed).`,
          data: {
            [key]: 'txl',
            keywordMatches: [north],
            reason: 'unknown_code',
            recovery: { hint: pass },
          },
        },
      });
      const text = JSON.stringify(one.content);
      expect(text).toContain('Old \\\\*North\\\\* Field, City (XX-0876, FR, closed).');
      expect(text).toContain(`Recovery: ${pass}`);
      const several = await call('GXA');
      expect(several.structuredContent).toMatchObject({
        error: {
          message: `No airport found for ${parameter} "GXA". It is listed in the keywords of 2 airports: Old *North* Field, City (XX-0876, FR, closed); Second Field (XX-0877, no country).`,
          data: { keywordMatches: [north, second] },
        },
      });
      expect(JSON.stringify(several.content)).toContain('Second Field (XX-0877, no country).');
    });
  }

  it('airport://{code} names the same airports and otherwise keeps the plain error', async () => {
    const read = async (code: string) =>
      airportResource.handler(
        airportResource.params!.parse({ code }),
        createMockContext({ errors: airportResource.errors }),
      );
    await expect(read(' txl ')).rejects.toMatchObject({
      message:
        'No airport found for code "txl". It is listed in the keywords of Old *North* Field, City (XX-0876, FR, closed).',
      data: {
        code: 'txl',
        keywordMatches: [north],
        reason: 'unknown_code',
        recovery: { hint: pass },
      },
    });
    await expect(read('NONE')).rejects.toMatchObject({
      message: 'No airport found for code "NONE".',
      data: { code: 'NONE', reason: 'unknown_code' },
    });
    await expect(read('NONE')).rejects.not.toHaveProperty('data.keywordMatches');
  });
});
