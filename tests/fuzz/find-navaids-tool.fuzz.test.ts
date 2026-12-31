/**
 * @fileoverview Property-based SDK v2 safety coverage for all navaid input modes.
 * @module tests/fuzz/find-navaids-tool.fuzz.test
 */

import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { fuzzTool } from '@cyanheads/mcp-ts-core/testing/fuzz';
import * as fc from 'fast-check';
import { expect, it, vi } from 'vitest';
import { loadFixtureService } from '../fixtures/load.js';

const svc = await loadFixtureService();
vi.mock('@/services/airport-data/airport-data-service.js', async (orig) => {
  const actual = await orig<typeof import('@/services/airport-data/airport-data-service.js')>();
  return { ...actual, getAirportDataService: () => svc };
});

const { findNavaidsTool } = await import('@/mcp-server/tools/definitions/find-navaids.tool.js');

it('never lets punctuation alone select a geography browse', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.constantFrom('.', '/', '!', '—', '’', '*', '_'), { minLength: 1 }),
      async (parts) => {
        const result = await runToolContract(findNavaidsTool, {
          name: parts.join(''),
          country: 'US',
        });
        expect(result.structuredContent).toMatchObject({
          mode: 'name',
          totalCount: 0,
          navaids: [],
        });
        expect(JSON.stringify(result.content)).toContain('No navaids matched name');
      },
    ),
    { seed: 56, numRuns: 40 },
  );
});

it('returns the rows of the same query that carry the frequency, in the same order', async () => {
  const anchors = [
    { country: 'US' },
    { region: 'US-NY' },
    { country: 'US', type: ['NDB', 'VOR-DME'] },
    { latitude: 40.6413, longitude: -73.7781, radius_km: 5000 },
    { latitude: 0, longitude: 0, radius_km: 20016, type: 'NDB' },
    { airport_code: 'KJFK' },
    { airport_code: 'LELN', radius_km: 100 },
    { ident: 'BIK' },
    { name: 'leon' },
  ];
  type Rows = {
    navaids: { id: number; frequencyKhz: number | null; dmeFrequencyKhz: number | null }[];
    totalCount: number;
  };
  const rows = async (input: Record<string, unknown>) =>
    (await runToolContract(findNavaidsTool as Parameters<typeof runToolContract>[0], input))
      .structuredContent as Rows;
  await fc.assert(
    fc.asyncProperty(
      fc.constantFrom(...anchors),
      fc.oneof(
        fc.constantFrom(116800, 112300, 353, 332, 414, 330, 112000, 109700, 250, 320),
        fc.integer({ min: 1, max: 136_000 }),
      ),
      async (anchor, khz) => {
        const all = await rows({ ...anchor, limit: 50 });
        const some = await rows({ ...anchor, limit: 50, frequency_khz: khz });
        const expected = all.navaids.filter((n) =>
          [n.frequencyKhz, n.dmeFrequencyKhz].includes(khz),
        );
        expect(some.navaids).toEqual(expected);
        expect(some.totalCount).toBe(expected.length);
      },
    ),
    { seed: 77, numRuns: 120 },
  );
});

it('keeps all navaid modes safe across generated and adversarial inputs', async () => {
  const report = await fuzzTool(findNavaidsTool, {
    numRuns: 50,
    numAdversarial: 30,
    seed: 20_260_824,
  });

  expect(report.crashes).toHaveLength(0);
  expect(report.leaks).toHaveLength(0);
  expect(report.prototypePollution).toBe(false);
});
