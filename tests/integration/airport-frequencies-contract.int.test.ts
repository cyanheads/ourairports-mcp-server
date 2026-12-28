/**
 * @fileoverview Frequency filtering through both airport tools on one radio inventory.
 * @module tests/integration/airport-frequencies-contract.int.test
 */

import { appendFile, cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { expect, it, vi } from 'vitest';
import { AirportDataService } from '@/services/airport-data/airport-data-service.js';
import { FIXTURE_DATA_DIR } from '../fixtures/load.js';

const dir = await mkdtemp(join(tmpdir(), 'ourairports-radio-'));
const svc = new AirportDataService(dir);
try {
  await cp(FIXTURE_DATA_DIR, dir, { recursive: true });
  await appendFile(
    join(dir, 'airport-frequencies.csv'),
    [
      '',
      '901,3577,KSEA,TWR,Short,118.27',
      '902,3577,KSEA,APP,Approach *east*,118.275',
      '903,800001,KBFI,TWR,,118.275',
      '904,99999,CLOSEDX,ATIS,,118.275',
      '905,800001,KBFI,APP,,118.255',
      '906,3577,KSEA,TWR,,118.25',
      '907,3577,KSEA,OPS,,30.87',
      '908,3577,KSEA,TWR,,128.2',
      '909,3577,KSEA,GND,,0',
    ].join('\n'),
  );
  await svc.load();
} finally {
  await rm(dir, { recursive: true, force: true });
}

vi.mock('@/services/airport-data/airport-data-service.js', async (orig) => {
  const actual = await orig<typeof import('@/services/airport-data/airport-data-service.js')>();
  return { ...actual, getAirportDataService: () => svc };
});
const { searchAirportsTool } = await import(
  '@/mcp-server/tools/definitions/search-airports.tool.js'
);
const { findAirportsTool } = await import('@/mcp-server/tools/definitions/find-airports.tool.js');

for (const [tool, origin] of [
  [searchAirportsTool, { region: 'US-WA' }],
  [findAirportsTool, { latitude: 47.45, longitude: -122.31 }],
] as const) {
  const call = (args: Record<string, unknown>) => runToolContract(tool, { ...origin, ...args });
  const airport = (ident: string) =>
    tool === searchAirportsTool ? { ident } : { airport: { ident } };

  it(`${tool.name} omits radio rows without a filter`, async () => {
    const result = await call({});
    expect(result.structuredContent).toMatchObject({ totalCount: 2 });
    expect(JSON.stringify(result.structuredContent)).not.toContain('matchedFrequencies');
    expect(JSON.stringify(result.content)).not.toContain('MHz');
  });

  it.each([118.27, 118.275])(
    `${tool.name} preserves every role at %s before paging`,
    async (frequency_mhz) => {
      const args = { frequency_mhz, limit: 1, type: ['large_airport', 'medium_airport'] };
      const first = await call(args);
      expect(first.structuredContent).toMatchObject({
        totalCount: 2,
        nextOffset: 1,
        notice: expect.stringMatching(/118\.27.*118\.275/),
        airports: [
          {
            ...airport('KSEA'),
            matchedFrequencies: [
              { id: 901, type: 'TWR', frequencyMhz: 118.27, description: 'Short' },
              { id: 902, type: 'APP', frequencyMhz: 118.275, description: 'Approach *east*' },
            ],
          },
        ],
      });
      const text = first.content.flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('\n');
      expect(text).toMatch(/TWR.*901.*118\.27 MHz.*Short/);
      expect(text).toMatch(/APP.*902.*118\.275 MHz.*Approach/);
      expect(text).toContain('\\*east\\*');
      expect(text).toContain('nextOffset');
      const second = await call({ ...args, offset: 1 });
      expect(second.structuredContent).toMatchObject({
        totalCount: 2,
        airports: [{ ...airport('KBFI'), matchedFrequencies: [{ id: 903, description: null }] }],
      });
      expect(JSON.stringify(second.content)).toContain('903');
      const past = await call({ ...args, offset: 2 });
      expect(past.structuredContent).toMatchObject({ totalCount: 2, airports: [] });
      expect(JSON.stringify(past.content)).toContain('past');
      expect(JSON.stringify(past.content)).not.toContain('coverage');
    },
  );

  it.each([
    [118.25, 'KSEA'],
    [118.255, 'KBFI'],
    [30.87, 'KSEA'],
    [128.2, 'KSEA'],
  ] as const)(`${tool.name} keeps %s distinct`, async (frequency_mhz, ident) => {
    const result = await call({ frequency_mhz });
    expect(result.structuredContent).toMatchObject({ totalCount: 1, airports: [airport(ident)] });
    expect(JSON.stringify(result.content)).toContain(`${frequency_mhz} MHz`);
  });

  it(`${tool.name} distinguishes sparse coverage from malformed frequencies`, async () => {
    const miss = await call({ frequency_mhz: 30.875, limit: 200 });
    expect(miss.structuredContent).toMatchObject({
      totalCount: 0,
      notice: expect.stringContaining('30.875'),
    });
    expect(JSON.stringify(miss.content)).toContain('no recorded frequencies');
    for (const frequency_mhz of [0, -1, 118.2749]) {
      const invalid = await call({ frequency_mhz });
      expect(invalid.structuredContent).toMatchObject({ error: { code: -32602 } });
      expect(JSON.stringify(invalid.content)).toContain('frequency_mhz');
    }
  });
}

it('counts hidden matches only on the requested channel', async () => {
  const args = { query: 'Field', region: 'US-WA', frequency_mhz: 118.275 };
  const filtered = await runToolContract(searchAirportsTool, args);
  expect(filtered.structuredContent).toMatchObject({ closedMatchCount: 1, totalCount: 1 });
  expect(JSON.stringify(filtered.content)).toContain('1 closed airport');
  const other = await runToolContract(searchAirportsTool, { ...args, frequency_mhz: 118.255 });
  expect(other.structuredContent).not.toHaveProperty('closedMatchCount');
});
