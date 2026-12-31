/**
 * @fileoverview Sparse runway dimensions and radio frequencies at the CSV boundary.
 * @module tests/services/runway-measurements.test
 */

import { appendFile, cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { expect, it, vi } from 'vitest';
import { AirportDataService } from '@/services/airport-data/airport-data-service.js';
import { FIXTURE_DATA_DIR } from '../fixtures/load.js';

const dir = await mkdtemp(join(tmpdir(), 'ourairports-dimensions-'));
const service = new AirportDataService(dir);
try {
  await cp(FIXTURE_DATA_DIR, dir, { recursive: true });
  await appendFile(
    join(dir, 'runways.csv'),
    [
      '',
      '990001,3577,KSEA,0,-1,GVL,0,0,01,0,0,-6,0,0,19,,,0',
      '990002,3577,KSEA,-1,1,GVL,0,0',
      '990003,3577,KSEA,1,0,GVL,0,0',
      '990004,3577,KSEA,,,GVL,0,0',
      '990005,3577,KSEA,1,2,,1,0',
      '990006,3577,KSEA,2,2,MAC,0,0',
      '990007,3577,KSEA,3,2,PEM,0,0',
      '990008,26555,VIDP,4,,Pi\u00e7arra,0,0',
      '990009,26555,VIDP,4,,GRVL/PIC\u0327,0,0',
      '990010,26555,VIDP,4,,Picarra gravel,0,0',
      '',
    ].join('\n'),
  );
  await appendFile(
    join(dir, 'airport-frequencies.csv'),
    '\n980001,3577,KSEA,122.8 unicom,,0\n980002,3577,KSEA,TWR,,-1\n980003,3577,KSEA,TWR,,130.555\n',
  );
  await service.load();
} finally {
  await rm(dir, { recursive: true, force: true });
}

const filters = {
  surface: 'gvl',
  includeClosedAirports: false,
  includeClosedRunways: false,
  limit: 5,
} as const;

vi.mock('@/services/airport-data/airport-data-service.js', async (orig) => {
  const actual = await orig<typeof import('@/services/airport-data/airport-data-service.js')>();
  return { ...actual, getAirportDataService: () => service };
});
const { getAirportTool } = await import('@/mcp-server/tools/definitions/get-airport.tool.js');
const { airportResource } = await import('@/mcp-server/resources/definitions/airport.resource.js');
const { searchRunwaysTool } = await import('@/mcp-server/tools/definitions/search-runways.tool.js');

it('projects absent measurements as nulls and dashes on detail, resource and search', async () => {
  const input = { code: 'KSEA' };
  const resource = await airportResource.handler(
    input,
    createMockContext({ errors: airportResource.errors }),
  );
  expect(resource.runways.find((r) => r.id === 990001)).toMatchObject({
    lengthFt: null,
    widthFt: null,
  });
  expect(resource.frequencies.slice(-3)).toMatchObject([
    { type: '122.8 unicom', frequencyMhz: null },
    { frequencyMhz: null },
    { frequencyMhz: 130.555 },
  ]);
  const detail = await runToolContract(getAirportTool, input);
  expect(detail.structuredContent).toMatchObject({
    runways: resource.runways,
    frequencies: resource.frequencies,
  });
  const text = JSON.stringify(detail.content);
  expect(text).toContain('980001) — — MHz');
  expect(text).toContain('130.555 MHz');
  expect(text).toContain('990001) — length — ft × width — ft');
  const result = await runToolContract(searchRunwaysTool, {
    surface_class: 'gravel',
    region: 'US-WA',
    limit: 1,
  });
  expect(result.structuredContent).toMatchObject({
    totalCount: 4,
    airportCount: 1,
    runways: [{ runway: { id: 990001, lengthFt: null, widthFt: null } }],
  });
  expect(JSON.stringify(result.content)).toContain('990001) — length — ft × width — ft');
});

it('selects empty lists explicitly and counts composites once, even when both categories match', async () => {
  const result = await runToolContract(searchRunwaysTool, {
    region: 'US-WA',
    surface_class: ['unclassified', 'concrete', 'asphalt'],
    min_length_ft: 1,
    lighted: false,
  });
  expect(result.structuredContent).toMatchObject({
    totalCount: 2,
    airportCount: 1,
    runways: [
      { runway: { surface: 'MAC', surfaceClasses: [] } },
      { runway: { surface: 'PEM', surfaceClasses: ['asphalt', 'concrete'] } },
    ],
  });
  const text = JSON.stringify(result.content);
  expect(text).toContain('surface classes: unclassified');
  expect(text).toContain('surface classes: asphalt, concrete');
  const missing = await runToolContract(searchRunwaysTool, {
    surface_class: 'unclassified',
    lighted: true,
  });
  expect(missing.structuredContent).toMatchObject({
    totalCount: 1,
    runways: [{ runway: { surface: null, surfaceClasses: [] } }],
  });
  expect(JSON.stringify(missing.content)).toContain('surface: —');
});

it('preserves signed measurements, zero headings and thresholds, fractional MHz and blank cells', () => {
  const rows = service.searchRunways(filters).matches;
  expect(rows.map(({ runway }) => runway.id)).toEqual([990001, 990002, 990003, 990004]);
  expect(rows[0]?.runway).toMatchObject({
    leLatitudeDeg: 0,
    leLongitudeDeg: 0,
    leElevationFt: -6,
    leHeadingDegT: 0,
    leDisplacedThresholdFt: 0,
    heElevationFt: 0,
  });
  expect(rows[3]?.runway.lengthFt).toBeUndefined();
  expect(service.frequenciesForAirport(3577).at(-1)?.frequencyMhz).toBe(130.555);
});

it('omits nonpositive dimensions from measurements and orders unknown lengths last', () => {
  const { matches } = service.searchRunways({ ...filters, sort: 'length_desc' });
  expect(matches.map(({ runway: r }) => [r.id, r.lengthFt, r.widthFt])).toEqual([
    [990003, 1, undefined],
    [990001, undefined, undefined],
    [990002, undefined, 1],
    [990004, undefined, undefined],
  ]);
});

it('excludes unknowns from each minimum independently, even at zero', () => {
  for (const min of [0, 1]) {
    expect(service.searchRunways({ ...filters, minLengthFt: min })).toMatchObject({
      matches: [{ runway: { id: 990003 } }],
    });
    expect(service.searchRunways({ ...filters, minWidthFt: min })).toMatchObject({
      matches: [{ runway: { id: 990002 } }],
    });
  }
});

it.each([
  ['picarra', [990008, 990010]],
  ['Pi\u00e7arra', [990008, 990010]],
  ['PIC\u0327ARRA', [990008, 990010]],
  ['pi\u00e7', [990008, 990009, 990010]],
  [' pic ', [990008, 990009, 990010]],
  ['arra grav', [990010]],
  // Marks alone name no surface, whatever else they are listed with.
  ['\u0327', []],
  ['\u00b4', []],
  [['\u0327', 'grvl/'], [990009]],
] as const)('compares the surface fragment %j without accents on either side', (surface, ids) => {
  const { matches, totalMatched } = service.searchRunways({ ...filters, surface, country: 'IN' });
  expect(matches.map(({ runway }) => runway.id)).toEqual(ids);
  expect(totalMatched).toBe(ids.length);
});

it('retains each radio type without interpreting it as a frequency', () => {
  expect(
    service
      .frequenciesForAirport(3577)
      .slice(-3)
      .map((f) => [f.type, f.frequencyMhz]),
  ).toEqual([
    ['122.8 unicom', undefined],
    ['TWR', undefined],
    ['TWR', 130.555],
  ]);
});
