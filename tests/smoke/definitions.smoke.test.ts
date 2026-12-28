/**
 * @fileoverview Smoke coverage for every MCP definition shipped by the server.
 * @module tests/smoke/definitions.smoke.test
 */

import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { describe, expect, it, vi } from 'vitest';
import { loadFixtureService } from '../fixtures/load.js';

const svc = await loadFixtureService();
vi.mock('@/services/airport-data/airport-data-service.js', async (orig) => {
  const actual = await orig<typeof import('@/services/airport-data/airport-data-service.js')>();
  return { ...actual, getAirportDataService: () => svc };
});

const { airportResource } = await import('@/mcp-server/resources/definitions/airport.resource.js');
const { findAirportsTool } = await import('@/mcp-server/tools/definitions/find-airports.tool.js');
const { findNavaidsTool } = await import('@/mcp-server/tools/definitions/find-navaids.tool.js');
const { getAirportTool } = await import('@/mcp-server/tools/definitions/get-airport.tool.js');
const { listCountriesTool } = await import('@/mcp-server/tools/definitions/list-countries.tool.js');
const { searchAirportsTool } = await import(
  '@/mcp-server/tools/definitions/search-airports.tool.js'
);
const { searchRunwaysTool } = await import('@/mcp-server/tools/definitions/search-runways.tool.js');

describe('definition smoke coverage', () => {
  it('distinguishes full runway length from usable distances in the tool catalog', () => {
    expect(getAirportTool.description).toMatch(
      /displaced thresholds and overruns.*usable takeoff or landing distance/i,
    );
  });

  it('keeps runway surface classes independent across tool and resource calls', async () => {
    const detail = await getAirportTool.handler(
      getAirportTool.input.parse({ code: 'KSEA' }),
      createMockContext({ errors: getAirportTool.errors }),
    );
    expect(detail.runways[0]?.surfaceClasses).toEqual(['concrete']);
    detail.runways[0]?.surfaceClasses.pop();
    const results = await searchRunwaysTool.handler(
      searchRunwaysTool.input.parse({ airport_code: 'KSEA', radius_km: 1 }),
      createMockContext({ errors: searchRunwaysTool.errors }),
    );
    expect(results.runways[0]?.runway.surfaceClasses).toEqual(['concrete']);
    results.runways[0]?.runway.surfaceClasses.pop();
    const resource = await airportResource.handler(
      airportResource.params!.parse({ code: 'KSEA' }),
      createMockContext({ errors: airportResource.errors, uri: new URL('airport://KSEA') }),
    );
    expect(resource.runways[0]?.surfaceClasses).toEqual(['concrete']);
  });

  it('executes every shipped tool and resource definition', async () => {
    const searchAirports = await searchAirportsTool.handler(
      searchAirportsTool.input.parse({ query: 'seattle' }),
      createMockContext({ errors: searchAirportsTool.errors }),
    );
    const searchRunways = await searchRunwaysTool.handler(
      searchRunwaysTool.input.parse({ country: 'US' }),
      createMockContext({ errors: searchRunwaysTool.errors }),
    );
    const getAirport = await getAirportTool.handler(
      getAirportTool.input.parse({ code: 'KSEA' }),
      createMockContext({ errors: getAirportTool.errors }),
    );
    const findAirports = await findAirportsTool.handler(
      findAirportsTool.input.parse({ latitude: 47.45, longitude: -122.31 }),
      createMockContext({ errors: findAirportsTool.errors }),
    );
    const findNavaids = await findNavaidsTool.handler(
      findNavaidsTool.input.parse({ airport_code: 'KSEA' }),
      createMockContext({ errors: findNavaidsTool.errors }),
    );
    const listCountries = await listCountriesTool.handler(
      listCountriesTool.input.parse({}),
      createMockContext({ errors: listCountriesTool.errors }),
    );
    const airport = await airportResource.handler(
      airportResource.params!.parse({ code: 'KSEA' }),
      createMockContext({ errors: airportResource.errors, uri: new URL('airport://KSEA') }),
    );

    expect(searchAirports.airports.length).toBeGreaterThan(0);
    expect(searchRunways.runways.length).toBeGreaterThan(0);
    expect(getAirport.airport.ident).toBe('KSEA');
    expect(findAirports.airports.length).toBeGreaterThan(0);
    expect(findNavaids.navaids.length).toBeGreaterThan(0);
    expect(listCountries.countries.length).toBeGreaterThan(0);
    expect(airport.airport.ident).toBe('KSEA');
  });
});
