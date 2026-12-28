#!/usr/bin/env node
/**
 * @fileoverview ourairports-mcp-server entry point. Builds the bundled
 * OurAirports indices once at setup() and serves six read-only lookup/geo
 * tools plus the airport:// resource against them without an upstream API.
 * @module index
 */

import { createApp } from '@cyanheads/mcp-ts-core';
import { allResourceDefinitions } from './mcp-server/resources/definitions/index.js';
import { allToolDefinitions } from './mcp-server/tools/definitions/index.js';
import { initAirportDataService } from './services/airport-data/airport-data-service.js';

await createApp({
  name: 'ourairports-mcp-server',
  title: 'ourairports-mcp-server',
  sessionMode: 'stateless',
  usageReporting: { endpoint: 'https://telemetry.cyanheads.com/v1/reports' },
  cacheHints: {
    'tools/list': { ttlMs: 86_400_000, cacheScope: 'public' },
    'prompts/list': { ttlMs: 86_400_000, cacheScope: 'public' },
    'resources/list': { ttlMs: 86_400_000, cacheScope: 'public' },
    'resources/templates/list': { ttlMs: 86_400_000, cacheScope: 'public' },
    'server/discover': { ttlMs: 86_400_000, cacheScope: 'public' },
  },
  tools: allToolDefinitions,
  resources: allResourceDefinitions,
  skills: 'skills',
  prompts: [],
  instructions:
    'Offline, public-domain OurAirports snapshot of airports, runways, navaids and radio frequencies. No API key, rate limit or live upstream. Resolve a code (ident, ICAO, IATA, GPS or local) with ourairports_get_airport or airport://{code}. Add distance_from to the tool for a second airport. Search by name or facets with ourairports_search_airports. Closed airports are excluded by default. For ourairports_find_airports and ourairports_search_runways use coordinates or airport_code as the center. Resolve place names to coordinates separately. In ourairports_find_navaids, airport_code selects associated aids. Navaid frequencies are stored in kHz and airport radio frequencies in MHz. Community records date from the bundled snapshot. Consult official sources for flight operations.',
  async setup(core) {
    const service = initAirportDataService(core.config);
    await service.load();
  },
});
