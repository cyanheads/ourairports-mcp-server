/**
 * @fileoverview Build-time fetched data must preserve reachable facets, record the
 * mirror snapshot it came from, and date only the airports whose rows agree on both
 * hosts, all before anything is written; `--check` refuses a bundle without a valid
 * snapshot record or the edit dates.
 * @module tests/services/build-data.test
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runBuildData as runCli } from '../../scripts/build-data.js';
import { BUNDLE_FILES } from '../../scripts/build-data-files.js';

const io = vi.hoisted(() => ({
  writeFile: vi.fn(),
  mkdir: vi.fn(),
  readdir: vi.fn(),
  stat: vi.fn(),
  readFile: vi.fn(),
}));
vi.mock('node:fs/promises', () => io);

vi.mock(import('../../scripts/build-data-files.js'), async (importOriginal) => {
  const files = await importOriginal();
  const small = <T extends object>(file: T) => ({ ...file, minBytes: 16 });
  return {
    ...files,
    BUNDLE_FILES: files.BUNDLE_FILES.map(small),
    MIRROR_FILES: files.MIRROR_FILES.map(small),
    SITE_AIRPORTS: small(files.SITE_AIRPORTS),
  };
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const FILENAMES = BUNDLE_FILES.map(({ name }) => name);
const VALID_CSV: Record<string, string> = {
  'airport-frequencies.csv': 'id,airport_ref,type\n1,1,TWR\n',
  'countries.csv': 'id,code,name\n1,US,"United States, America"\n',
  'regions.csv': 'id,code,iso_country\n1,US-WA,US\n',
  'airports.csv': 'id,iso_country,iso_region\n1,US,US-WA\n',
  'navaids.csv': 'id,ident,name\n1,SEA,Seattle\n',
  'runways.csv': 'id,airport_ref\n1,1\n',
};
/** One GitHub Pages deploy time, as every mirror file reports it. */
const LAST_MODIFIED = 'Wed, 25 Nov 2026 02:53:49 GMT';
const SNAPSHOT = {
  source: 'https://davidmegginson.github.io/ourairports-data/',
  sourceLastModified: '2026-11-25T02:53:49.000Z',
  fetchedAt: '2026-11-26T01:04:17.000Z',
};

const SITE_URL = 'https://ourairports.com/airports.csv';
const EDITED = '2025-12-24T00:42:47+00:00';
const SHARED_COLUMNS = [
  'ident',
  'type',
  'name',
  'latitude_deg',
  'longitude_deg',
  'elevation_ft',
  'continent',
  'iso_country',
  'iso_region',
  'municipality',
  'scheduled_service',
  'icao_code',
  'iata_code',
  'gps_code',
  'local_code',
  'home_link',
  'wikipedia_link',
  'keywords',
];
const csvCell = (value: string) => `"${value.replaceAll('"', '""')}"`;
const csvOf = (columns: readonly string[], rows: readonly Record<string, string>[]) =>
  `${[columns.join(','), ...rows.map((row) => columns.map((c) => csvCell(row[c] ?? '')).join(','))].join('\n')}\n`;
/** The full file on ourairports.com, which names extra columns and dates every row. */
const siteCsv = (rows: readonly Record<string, string>[]) =>
  csvOf(['id', 'country_name', ...SHARED_COLUMNS, 'score', 'last_updated'], rows);
const mirrorCsv = (rows: readonly Record<string, string>[]) =>
  csvOf(['id', ...SHARED_COLUMNS], rows);
const US_WA = { id: '1', iso_country: 'US', iso_region: 'US-WA' };
const VALID_SITE = siteCsv([{ ...US_WA, last_updated: EDITED }]);

/**
 * Serve each mirror file with a per-file Last-Modified header (null omits it), and
 * the site's full airport file, which never carries one.
 */
function stubMirror(
  files: Record<string, string> = VALID_CSV,
  lastModified: (name: string) => string | null = () => LAST_MODIFIED,
  site = VALID_SITE,
): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url === SITE_URL) return new Response(site);
      const name = url.split('/').at(-1)!;
      const header = lastModified(name);
      return new Response(files[name], {
        headers: header === null ? {} : { 'last-modified': header },
      });
    }),
  );
}

/** Serve an already-bundled data/ directory to `--check`; `snapshot` null means absent. */
function stubBundle(snapshot: string | null): void {
  io.readdir.mockResolvedValue([...FILENAMES, ...(snapshot === null ? [] : ['snapshot.json'])]);
  io.stat.mockImplementation(async (path: string) => ({
    size: BUNDLE_FILES.find(({ name }) => name === path.split('/').at(-1))?.minBytes ?? 0,
  }));
  io.readFile.mockImplementation(async (path: string) => {
    const name = path.split('/').at(-1)!;
    if (name === 'snapshot.json') {
      if (snapshot === null)
        throw Object.assign(new Error(`ENOENT: no such file, open '${path}'`), { code: 'ENOENT' });
      return snapshot;
    }
    return VALID_CSV[name] ?? '';
  });
}

/** Exercise the CLI's selected operation and capture its exit status and output. */
async function runBuildData(argv: string[] = []) {
  const fail = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
  const stderr = vi.spyOn(console, 'error').mockImplementation(() => {});
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  // A repeated spyOn returns the live spy; drop the previous run's calls.
  for (const spy of [fail, stderr, log]) spy.mockClear();
  await runCli(argv);
  expect(
    fail.mock.calls.length > 0 ||
      log.mock.calls.some(([line]) => /Data bundle written|data files present/.test(String(line))),
  ).toBe(true);
  return { fail, stderr: JSON.stringify(stderr.mock.calls) };
}

/** The snapshot record the fetch wrote, parsed. */
function writtenSnapshot(): unknown {
  const call = io.writeFile.mock.calls.find(([path]) => String(path).endsWith('/snapshot.json'));
  return call ? JSON.parse(String(call[1])) : undefined;
}

/** The text the fetch wrote to a bundled file. */
const written = (name: string): unknown =>
  io.writeFile.mock.calls.find(([path]) => String(path).endsWith(`/${name}`))?.[1];

it('keeps the production byte floors', async () => {
  const { BUNDLE_FILES: productionFiles, SITE_AIRPORTS } = await vi.importActual<
    typeof import('../../scripts/build-data-files.js')
  >('../../scripts/build-data-files.js');
  expect(productionFiles).toEqual([
    { name: 'airports.csv', minBytes: 8_000_000 },
    { name: 'runways.csv', minBytes: 2_000_000 },
    { name: 'navaids.csv', minBytes: 800_000 },
    { name: 'airport-frequencies.csv', minBytes: 700_000 },
    { name: 'countries.csv', minBytes: 10_000 },
    { name: 'regions.csv', minBytes: 200_000 },
    { name: 'airport-edits.csv', minBytes: 2_000_000 },
  ]);
  expect(SITE_AIRPORTS).toEqual({ url: SITE_URL, minBytes: 10_000_000 });
});

it('rejects a valid CSV header below the byte floor before writing any file', async () => {
  stubMirror({ ...VALID_CSV, 'runways.csv': 'id,name\n' });
  const { fail, stderr } = await runBuildData();
  expect(fail).toHaveBeenCalledWith(1);
  expect(io.writeFile).not.toHaveBeenCalled();
  expect(stderr).toContain('Downloaded runways.csv is 8 bytes, below the 16-byte floor');
});

it('accepts a UTF-8 payload exactly at the byte floor', async () => {
  const csv = 'id,name\n1,é中\n';
  stubMirror({ ...VALID_CSV, 'runways.csv': csv });
  const { fail, stderr } = await runBuildData();
  expect(fail).not.toHaveBeenCalled();
  expect(stderr).toBe('[]');
  expect(io.writeFile).toHaveBeenCalledWith(expect.stringMatching(/runways\.csv$/), csv, 'utf-8');
});

it.each([
  ['countries.csv', 'id,code,name\n1,USA,Example\n', 'country'],
  ['regions.csv', 'id,code,iso_country\n1,US_WA,US\n', 'region'],
  ['regions.csv', 'id,code,iso_country\n1,US-WA,UK\n', 'country'],
  ['airports.csv', 'id,iso_country,iso_region\n1,UK,US-WA\n', 'country'],
  ['airports.csv', 'id,iso_country,iso_region\n1,US,US-ZZ\n', 'region'],
  ['airports.csv', 'id,iso_country,iso_region\n1,US,Washington\n', 'region'],
  [
    'airports.csv',
    'id,iso_country,iso_region,name\n1,US,US-WA,"An airport, with a\nquoted name"\n',
    'valid',
  ],
])(
  'rejects inaccessible %s metadata/references before writing any file',
  async (file, csv, field) => {
    const named = { ...US_WA, name: 'An airport, with a\nquoted name', last_updated: EDITED };
    stubMirror(
      { ...VALID_CSV, [file]: csv },
      undefined,
      field === 'valid' ? siteCsv([named]) : undefined,
    );
    const { fail, stderr } = await runBuildData();
    if (field === 'valid') {
      expect(fail).not.toHaveBeenCalled();
      expect(io.writeFile).toHaveBeenCalledTimes(8);
      expect(stderr).toBe('[]');
    } else {
      expect(fail).toHaveBeenCalledWith(1);
      expect(io.writeFile).not.toHaveBeenCalled();
      expect(stderr).toContain(field);
    }
  },
);

it('writes snapshot.json beside the CSVs from the mirror Last-Modified and the build clock', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(SNAPSHOT.fetchedAt));
  stubMirror();
  const { fail } = await runBuildData();
  expect(fail).not.toHaveBeenCalled();
  expect(io.writeFile.mock.calls.map(([path]) => String(path).split('/').at(-1)).sort()).toEqual(
    [...FILENAMES, 'snapshot.json'].sort(),
  );
  expect(writtenSnapshot()).toEqual(SNAPSHOT);
});

it('keeps sourceLastModified when unchanged data is rebuilt later; only fetchedAt moves', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  stubMirror();
  vi.setSystemTime(new Date('2026-11-26T01:04:17Z'));
  await runBuildData();
  const first = writtenSnapshot() as typeof SNAPSHOT;
  io.writeFile.mockClear();
  vi.setSystemTime(new Date('2026-11-27T09:30:00Z'));
  await runBuildData();
  const second = writtenSnapshot() as typeof SNAPSHOT;
  expect(second.sourceLastModified).toBe(first.sourceLastModified);
  expect(second.fetchedAt).toBe('2026-11-27T09:30:00.000Z');
  expect(second.fetchedAt).not.toBe(first.fetchedAt);
});

it.each([
  ['1 second', 'Wed, 25 Nov 2026 02:53:50 GMT', '2026-11-25T02:53:50.000Z'],
  ['10 minutes', 'Wed, 25 Nov 2026 03:03:49 GMT', '2026-11-25T03:03:49.000Z'],
])(
  'dates one deploy whose Last-Modified values span %s by the latest',
  async (_span, regions, expected) => {
    stubMirror(VALID_CSV, (name) => (name === 'regions.csv' ? regions : LAST_MODIFIED));
    const { fail, stderr } = await runBuildData();
    expect(fail).not.toHaveBeenCalled();
    expect(stderr).toBe('[]');
    expect((writtenSnapshot() as typeof SNAPSHOT).sourceLastModified).toBe(expected);
  },
);

it.each([
  ['lacks Last-Modified', (name: string) => (name === 'navaids.csv' ? null : LAST_MODIFIED)],
  [
    'disagrees on Last-Modified',
    (name: string) => (name === 'runways.csv' ? 'Thu, 26 Nov 2026 02:51:07 GMT' : LAST_MODIFIED),
  ],
  [
    'spans just over 10 minutes of Last-Modified',
    (name: string) => (name === 'airports.csv' ? 'Wed, 25 Nov 2026 03:03:50 GMT' : LAST_MODIFIED),
  ],
  [
    'sends an unparseable Last-Modified',
    (name: string) => (name === 'regions.csv' ? 'yesterday' : LAST_MODIFIED),
  ],
])('fails before writing any file when a response %s', async (_case, lastModified) => {
  stubMirror(VALID_CSV, lastModified);
  const { fail, stderr } = await runBuildData();
  expect(fail).toHaveBeenCalledWith(1);
  expect(io.writeFile).not.toHaveBeenCalled();
  expect(stderr).toContain('Last-Modified');
});

it('--check accepts a bundle with a valid snapshot.json', async () => {
  stubBundle(JSON.stringify(SNAPSHOT));
  const { fail, stderr } = await runBuildData(['--check']);
  expect(fail).not.toHaveBeenCalled();
  expect(stderr).toBe('[]');
});

// The malformed variants are tabled at readSnapshot (tests/services/snapshot.test.ts).
it.each([
  ['is missing', null, 'Missing snapshot.json'],
  [
    'has a non-ISO sourceLastModified',
    JSON.stringify({ ...SNAPSHOT, sourceLastModified: 'Wed, 25 Nov 2026 02:53:49 GMT' }),
    'snapshot.json is not a valid data snapshot record',
  ],
])('--check fails when snapshot.json %s, saying so', async (_case, snapshot, message) => {
  stubBundle(snapshot);
  const { fail, stderr } = await runBuildData(['--check']);
  expect(fail).toHaveBeenCalledWith(1);
  expect(stderr).toContain(message);
});

it.each([
  [
    'an HTTP error status',
    async () => new Response('unavailable', { status: 503, statusText: 'Service Unavailable' }),
    'navaids.csv: HTTP 503',
  ],
  [
    'a network failure',
    async (): Promise<Response> => {
      throw new TypeError('fetch failed');
    },
    'Failed to download https://davidmegginson.github.io/ourairports-data/navaids.csv',
  ],
])(
  'fails before writing any file, snapshot.json included, when one download meets %s',
  async (_case, failing, message) => {
    stubMirror();
    const mirror = globalThis.fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => (url.endsWith('/navaids.csv') ? failing() : mirror(url))),
    );
    const { fail, stderr } = await runBuildData();
    expect(fail).toHaveBeenCalledWith(1);
    expect(io.writeFile).not.toHaveBeenCalled();
    expect(stderr).toContain(message);
  },
);

describe('airport-edits.csv', () => {
  /** `count` airports the two hosts agree on, numbered from 1. */
  const agreed = (count: number) =>
    Array.from({ length: count }, (_, i) => ({
      ...US_WA,
      id: String(i + 1),
      ident: `ID-${i + 1}`,
      name: `Field ${i + 1}`,
      last_updated: EDITED,
    }));
  const build = async (
    mirror: readonly Record<string, string>[],
    site: readonly Record<string, string>[],
  ) => {
    stubMirror({ ...VALID_CSV, 'airports.csv': mirrorCsv(mirror) }, undefined, siteCsv(site));
    return runBuildData();
  };

  it('holds the id and the edit date as recorded, and nothing else', async () => {
    const rows = [
      { ...US_WA, id: '26', name: 'Café, "Old" Field', last_updated: '2008-06-13T14:30:04+00:00' },
      { ...US_WA, id: '3', last_updated: EDITED },
    ];
    const { fail, stderr } = await build(rows, [...rows].reverse());
    expect(fail).not.toHaveBeenCalled();
    expect(stderr).toBe('[]');
    expect(written('airport-edits.csv')).toBe(
      'id,last_updated\n26,2008-06-13T14:30:04+00:00\n3,2025-12-24T00:42:47+00:00\n',
    );
  });

  it('reads the hosts’ two scheduled_service spellings and cell padding as the same row', async () => {
    const rows = agreed(2);
    const { fail } = await build(
      rows.map((row, i) => ({
        ...row,
        name: `${row.name} `,
        scheduled_service: i ? 'no' : 'yes',
      })),
      rows.map((row, i) => ({ ...row, keywords: ' ', scheduled_service: i ? '0' : '1' })),
    );
    expect(fail).not.toHaveBeenCalled();
    expect(written('airport-edits.csv')).toBe(`id,last_updated\n1,${EDITED}\n2,${EDITED}\n`);
  });

  it('leaves out an airport whose rows differ in any of the 18 shared columns', async () => {
    const rows = agreed(1_800);
    const edited = rows.map((row, i) => {
      const column = SHARED_COLUMNS[i];
      return column ? { ...row, [column]: 'edited' } : row;
    });
    const { fail } = await build(rows, edited);
    expect(fail).not.toHaveBeenCalled();
    const ids = String(written('airport-edits.csv')).trimEnd().split('\n').slice(1);
    expect(ids).toHaveLength(1_782);
    expect(ids[0]).toBe(`19,${EDITED}`);
  });

  it.each([
    ['missing from the site', (rows: Record<string, string>[]) => rows.slice(1)],
    [
      'undated on the site',
      (rows: Record<string, string>[]) => [{ ...rows[0], last_updated: ' ' }, ...rows.slice(1)],
    ],
  ])('keeps the bundle when 1% of airports are %s, without a date for them', async (_case, cut) => {
    const rows = agreed(100);
    const { fail } = await build(rows, cut(rows) as Record<string, string>[]);
    expect(fail).not.toHaveBeenCalled();
    const lines = String(written('airport-edits.csv')).split('\n');
    expect(lines[1]).toBe(`2,${EDITED}`);
    expect(lines).toHaveLength(101);
  });

  const full = siteCsv(agreed(100));
  it.each([
    [
      'an HTTP error',
      () => new Response('no', { status: 403, statusText: 'Forbidden' }),
      `${SITE_URL}: HTTP 403 Forbidden`,
    ],
    [
      'a network failure',
      () => Promise.reject(new TypeError('fetch failed')),
      `Failed to download ${SITE_URL}: the request did not complete.`,
    ],
    [
      'a dropped connection',
      () =>
        new Response(
          new ReadableStream({ start: (stream) => stream.error(new TypeError('terminated')) }),
        ),
      `Failed to download ${SITE_URL}: the response ended early.`,
    ],
    [
      'an HTML page',
      () => new Response('<!doctype html><title>Checking your browser</title>'),
      'Downloaded ourairports.com/airports.csv does not start with a CSV header row',
    ],
    [
      'a file below the byte floor',
      () => new Response('id,name\n'),
      'Downloaded ourairports.com/airports.csv is 8 bytes, below the 16-byte floor',
    ],
    [
      'a file cut inside its last row',
      () => new Response(full.slice(0, -4)),
      'Downloaded ourairports.com/airports.csv does not end with a line break',
    ],
    [
      'no last_updated column',
      () => new Response(full.replace('last_updated', 'modified')),
      'Missing required CSV columns in ourairports.com/airports.csv: last_updated',
    ],
    [
      'a renamed shared column',
      () => new Response(full.replace('gps_code', 'gps')),
      'Missing required CSV columns in ourairports.com/airports.csv: gps_code',
    ],
    ...['yesterday', '2025-12-24', '2025-12-24T00:42:47', '2025-13-24T00:42:47+00:00'].map(
      (date): [string, () => Response, string] => [
        `the edit date ${date}`,
        () =>
          new Response(siteCsv([{ ...agreed(1)[0], last_updated: date }, ...agreed(100).slice(1)])),
        `Invalid last_updated for airport 1 in ourairports.com/airports.csv: \\"${date}\\"`,
      ],
    ),
    [
      'more than 1% of airports undated',
      () => new Response(siteCsv(agreed(98))),
      'ourairports.com/airports.csv dates only 98 of 100 airports',
    ],
  ] as [string, () => Response | Promise<Response>, string][])(
    'fails before writing any file when the site serves %s',
    async (_case, respond, message) => {
      stubMirror({ ...VALID_CSV, 'airports.csv': mirrorCsv(agreed(100)) });
      const hosts = globalThis.fetch;
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string) => (url === SITE_URL ? respond() : hosts(url))),
      );
      const { fail, stderr } = await runBuildData();
      expect(fail).toHaveBeenCalledWith(1);
      expect(io.writeFile).not.toHaveBeenCalled();
      expect(stderr).toContain(message);
    },
  );

  it('--check requires the bundled file', async () => {
    stubBundle(JSON.stringify(SNAPSHOT));
    io.readdir.mockResolvedValue(
      [...FILENAMES, 'snapshot.json'].filter((name) => name !== 'airport-edits.csv'),
    );
    const { fail, stderr } = await runBuildData(['--check']);
    expect(fail).toHaveBeenCalledWith(1);
    expect(stderr).toContain('Missing data files: airport-edits.csv');
  });
});

describe('download timeout', () => {
  it.each([
    ['never answers', false],
    ['stalls in the body', true],
  ])('stops a file that %s after two minutes, writing nothing', async (_case, answers) => {
    const deadline = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
    const onAbort = (signal: AbortSignal, reject: (reason: unknown) => void) =>
      signal.addEventListener('abort', () => reject(signal.reason));
    stubMirror();
    const hosts = globalThis.fetch;
    const fetchSpy = vi.fn(async (url: string, init: { signal: AbortSignal }) => {
      if (!url.endsWith('/runways.csv')) return hosts(url);
      queueMicrotask(() => deadline.abort(new DOMException('timed out', 'TimeoutError')));
      if (!answers) return new Promise<Response>((_, reject) => onAbort(init.signal, reject));
      return new Response(
        new ReadableStream({ start: (body) => onAbort(init.signal, (e) => body.error(e)) }),
      );
    });
    vi.stubGlobal('fetch', fetchSpy);
    const { fail, stderr } = await runBuildData();
    expect(fail).toHaveBeenCalledWith(1);
    expect(io.writeFile).not.toHaveBeenCalled();
    expect(stderr).toContain(
      'Failed to download https://davidmegginson.github.io/ourairports-data/runways.csv: timed out after 120 seconds.',
    );
    expect(timeout).toHaveBeenCalledExactlyOnceWith(120_000);
    expect(fetchSpy.mock.calls.map(([, init]) => init.signal)).toEqual(
      Array(7).fill(deadline.signal),
    );
  });
});

// prepublishOnly runs `build:data --check` at publish time, so it must work offline.
it.each([
  ['a valid snapshot.json', JSON.stringify(SNAPSHOT), false],
  ['no snapshot.json', null, true],
])(
  '--check reads only the bundled files, never the network, with %s',
  async (_case, snapshot, fails) => {
    const fetchSpy = vi.fn(async (): Promise<Response> => {
      throw new Error('--check must not fetch');
    });
    vi.stubGlobal('fetch', fetchSpy);
    stubBundle(snapshot);
    const { fail } = await runBuildData(['--check']);
    expect(fetchSpy).not.toHaveBeenCalled();
    if (fails) expect(fail).toHaveBeenCalledWith(1);
    else expect(fail).not.toHaveBeenCalled();
  },
);
