/**
 * @fileoverview Frequency filtering through both airport tools on one radio inventory.
 * @module tests/integration/airport-frequencies-contract.int.test
 */

import { appendFile, cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { describe, expect, it, vi } from 'vitest';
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
      '911,3577,KSEA,PTD,PTD,37.22',
      '912,800001,KBFI,PTD,PTD,372.2',
      '913,800001,KBFI,ATIS,ATIS,28.392',
      '914,3577,KSEA,FSS,MANILA RDO,544.75',
      '915,3577,KSEA,MISC,SAN FRANCISCO ARINC,1133',
      '916,800001,KBFI,RDO,BOGOTA RDO,348.8',
      '917,3577,KSEA,OPS,ARNG OPS,36.7',
      // Fixture NDBs near KJFK: 353 kHz at the field, 414 kHz at 11.8 km, 332 kHz at 15.2 km.
      '921,3878,KJFK,AWOS,AWOS 3,35.3',
      '922,3878,KJFK,MISC,TWEB,41.4',
      '923,3878,KJFK,AWOS,AWOS 3,33.2',
      '924,3878,KJFK,OPS,ARNG OPS,35.3',
      // An ATIS broadcast over the Canarsie VOR-DME's 112.3 MHz.
      '931,3577,KSEA,ATIS,,112.3',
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
const { findNavaidsTool } = await import('@/mcp-server/tools/definitions/find-navaids.tool.js');
const { getAirportTool } = await import('@/mcp-server/tools/definitions/get-airport.tool.js');
const { airportResource } = await import('@/mcp-server/resources/definitions/airport.resource.js');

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

const LIKELY_NOTICE =
  'Some records matched through likelyMhz, the probable channel when a frequency was recorded at the wrong scale. Confirm it before use.';
const aliasNotice = (low: number, high: number) =>
  `Searched both ${low} and ${high} MHz as alternative channel displays. Results retain the recorded values.`;

describe.each([
  [searchAirportsTool, { region: 'US-WA' }],
  [findAirportsTool, { latitude: 47.45, longitude: -122.31 }],
] as const)('likely channels in $name', (tool, origin) => {
  const call = async (args: Record<string, unknown>) => {
    const { content, structuredContent } = await runToolContract(tool, { ...origin, ...args });
    const { airports, notice, totalCount } = structuredContent as {
      airports: {
        airport?: { ident: string };
        ident?: string;
        matchedFrequencies: { frequencyMhz: number; id: number; likelyMhz: number | null }[];
      }[];
      notice?: string;
      totalCount: number;
    };
    return {
      notice,
      rows: airports.flatMap((a) =>
        a.matchedFrequencies.map((f) => [
          a.airport?.ident ?? a.ident,
          f.id,
          f.frequencyMhz,
          f.likelyMhz,
        ]),
      ),
      text: content.flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('\n'),
      totalCount,
    };
  };

  it.each([
    // The published channel finds the misrecorded one, and the recorded value still does.
    [11.33, ['KSEA', 915, 1133, 11.33], LIKELY_NOTICE],
    [1133, ['KSEA', 915, 1133, 11.33], undefined],
    [3.488, ['KBFI', 916, 348.8, 3.488], LIKELY_NOTICE],
    [348.8, ['KBFI', 916, 348.8, 3.488], undefined],
    [37.22, ['KSEA', 911, 37.22, 372.2], undefined],
    // A half-kHz channel, from either whole kHz beside it and as returned.
    [5.447, ['KSEA', 914, 544.75, 5.4475], LIKELY_NOTICE],
    [5.448, ['KSEA', 914, 544.75, 5.4475], LIKELY_NOTICE],
    [5.4475, ['KSEA', 914, 544.75, 5.4475], LIKELY_NOTICE],
    // Either display of a UHF channel.
    [283.92, ['KBFI', 913, 28.392, 283.925], `${aliasNotice(283.92, 283.925)} ${LIKELY_NOTICE}`],
    [283.925, ['KBFI', 913, 28.392, 283.925], `${aliasNotice(283.92, 283.925)} ${LIKELY_NOTICE}`],
    // 36.7 can be a genuine VHF-FM channel, so it has no other reading.
    [36.7, ['KSEA', 917, 36.7, null], undefined],
  ] as const)('%s MHz finds the record that means it', async (frequency_mhz, row, notice) => {
    const result = await call({ frequency_mhz });
    expect(result).toMatchObject({ totalCount: 1, rows: [row] });
    expect(result.notice).toBe(notice);
    const [, id, recorded, likely] = row;
    const reading = likely === null ? '' : ` (likely ${likely} MHz)`;
    expect(result.text).toContain(`(id ${id}) — ${recorded} MHz${reading} —`);
  });

  it.each([5.446, 5.449, 367, 11.329, 348.799])('%s MHz matches no record', async (value) => {
    const result = await call({ frequency_mhz: value });
    expect(result.totalCount).toBe(0);
    expect(result.notice).not.toContain('likelyMhz');
  });

  it('says a match is probable only on the page that carries it', async () => {
    const first = await call({ frequency_mhz: 372.2, limit: 1 });
    expect(first).toMatchObject({ totalCount: 2, rows: [['KSEA', 911, 37.22, 372.2]] });
    expect(first.notice).toBe(
      `Use nextOffset as offset with the same query to continue. ${LIKELY_NOTICE}`,
    );
    const second = await call({ frequency_mhz: 372.2, limit: 1, offset: 1 });
    expect(second).toMatchObject({ totalCount: 2, rows: [['KBFI', 912, 372.2, null]] });
    expect(second.notice).toBeUndefined();
    const past = await call({ frequency_mhz: 372.2, offset: 5 });
    expect(past.notice).toBe(
      'Offset 5 is past the 2 matching airports. Use a smaller offset to see results.',
    );
  });

  it('names the alias but no probable match when the other filters leave none', async () => {
    const { notice, totalCount } = await call({ frequency_mhz: 283.92, type: 'heliport' });
    expect(totalCount).toBe(0);
    expect(notice).toContain(
      'Searched both 283.92 and 283.925 MHz as alternative channel displays.',
    );
    expect(notice).not.toContain('Results retain');
    expect(notice).not.toContain('likelyMhz');
  });
});

it('returns the same likelyMhz from detail, the resource and both airport searches', async () => {
  const expected = [
    [921, 35.3, 0.353],
    [922, 41.4, 0.414],
    [923, 33.2, null],
    [924, 35.3, null],
  ];
  const pick = (rows: { frequencyMhz: number | null; id: number; likelyMhz: number | null }[]) =>
    rows.filter((f) => f.id < 1000).map((f) => [f.id, f.frequencyMhz, f.likelyMhz]);
  const detail = await runToolContract(getAirportTool, { code: 'JFK' });
  const text = detail.content.flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('\n');
  expect(pick((detail.structuredContent as { frequencies: never[] }).frequencies)).toEqual(
    expected,
  );
  expect(text).toContain('- **AWOS** (id 921) — 35.3 MHz (likely 0.353 MHz) — AWOS 3');
  expect(text).toContain('- **OPS** (id 924) — 35.3 MHz — ARNG OPS');
  const resource = airportResource.output!.parse(
    await airportResource.handler(
      { code: 'JFK' },
      createMockContext({ errors: airportResource.errors }),
    ),
  );
  expect(pick(resource.frequencies)).toEqual(expected);
  for (const [tool, args] of [
    [searchAirportsTool, { query: 'JFK' }],
    [findAirportsTool, { airport_code: 'JFK', radius_km: 1 }],
  ] as const) {
    const { structuredContent } = await runToolContract(tool, { ...args, frequency_mhz: 35.3 });
    expect(structuredContent).toMatchObject({
      airports: [
        {
          matchedFrequencies: [
            { id: 921, likelyMhz: 0.353 },
            { id: 924, likelyMhz: null },
          ],
        },
      ],
    });
  }
});

describe.each([
  [searchAirportsTool, { region: 'US-WA' }],
  [findAirportsTool, { latitude: 47.45, longitude: -122.31, radius_km: 50 }],
] as const)('navaid pointer in $name', (tool, origin) => {
  const notice = async (args: Record<string, unknown>) => {
    const result = await runToolContract(tool, { ...origin, ...args });
    const { notice, totalCount } = result.structuredContent as {
      notice?: string;
      totalCount: number;
    };
    const text = result.content.flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('\n');
    return { notice, text: text.replaceAll('\\', ''), totalCount };
  };
  const pointer = (mhz: number, khz: number) =>
    `${mhz} MHz is a recorded navaid frequency. Call ourairports_find_navaids with frequency_khz ${khz} for the navaids on it.`;

  it.each([
    [112.3, 112300, 1],
    [116.8, 116800, 0],
    [0.353, 353, 0],
  ])('names the navaid call for %s MHz, which returns rows', async (mhz, khz, airports) => {
    const result = await notice({ frequency_mhz: mhz });
    expect(result.totalCount).toBe(airports);
    expect(result.notice?.endsWith(pointer(mhz, khz))).toBe(true);
    expect(result.notice?.includes('checks recorded channels only')).toBe(airports === 0);
    expect(result.text).toContain(pointer(mhz, khz));
    const navaids = await runToolContract(findNavaidsTool, { frequency_khz: khz });
    expect(navaids.structuredContent).not.toMatchObject({ totalCount: 0 });
  });

  it('keeps the pointer past the last page', async () => {
    expect((await notice({ frequency_mhz: 112.3, offset: 5 })).notice).toBe(
      `Offset 5 is past the 1 matching airport. Use a smaller offset to see results. ${pointer(112.3, 112300)}`,
    );
  });

  // 135.5 MHz pairs with a TACAN, but above 118 MHz these are ordinary airport channels.
  // 0.3525 MHz lies between whole kHz, so it is not the 353 kHz NDB.
  it.each([121.5, 135.5, 117.95, 0.3525])('names no navaid call for %s MHz', async (mhz) => {
    const result = await notice({ frequency_mhz: mhz });
    expect(result.notice).not.toContain('navaid');
    expect(result.text).not.toContain('ourairports_find_navaids');
  });
});

it('counts hidden matches only on the requested channel', async () => {
  const args = { query: 'Field', region: 'US-WA', frequency_mhz: 118.275 };
  const filtered = await runToolContract(searchAirportsTool, args);
  expect(filtered.structuredContent).toMatchObject({ closedMatchCount: 1, totalCount: 1 });
  expect(JSON.stringify(filtered.content)).toContain('1 closed airport');
  const other = await runToolContract(searchAirportsTool, { ...args, frequency_mhz: 118.255 });
  expect(other.structuredContent).not.toHaveProperty('closedMatchCount');
});
