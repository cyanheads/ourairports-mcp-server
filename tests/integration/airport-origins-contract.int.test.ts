/**
 * @fileoverview Airport reference points across nearby airport and runway searches.
 * @module tests/integration/airport-origins-contract.int.test
 */
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { describe, expect, it, vi } from 'vitest';
import { loadFixtureService } from '../fixtures/load.js';

const svc = await loadFixtureService();
vi.mock('@/services/airport-data/airport-data-service.js', async (orig) => {
  const actual = await orig<typeof import('@/services/airport-data/airport-data-service.js')>();
  return { ...actual, getAirportDataService: () => svc };
});
const { findAirportsTool } = await import('@/mcp-server/tools/definitions/find-airports.tool.js');
const { searchRunwaysTool } = await import('@/mcp-server/tools/definitions/search-runways.tool.js');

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
        resolutionNote: expect.stringContaining('15MO (US, local_code)'),
        notice: expect.any(String),
      });
      expect(JSON.stringify(result.content)).toContain('15MO');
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
