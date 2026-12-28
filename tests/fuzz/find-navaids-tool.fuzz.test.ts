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
