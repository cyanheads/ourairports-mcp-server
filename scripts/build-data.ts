/**
 * @fileoverview Build-time data fetcher. Downloads the six OurAirports CSVs from
 * the daily-updated GitHub mirror and writes them into the package's `data/`
 * directory, which the server loads at setup(), together with `snapshot.json`:
 * the mirror's deploy time (`sourceLastModified`, which the server reports as
 * `dataAsOf`) and this fetch's build clock (`fetchedAt`). The mirror omits when
 * each airport was last edited, so that one column comes from OurAirports' own
 * airport file and is bundled as `airport-edits.csv`. Run this before
 * `bun run build`; the Docker build stage runs it, so each image build bundles
 * the snapshot current at that moment, and the server never touches the network
 * at runtime.
 *
 * The OurAirports data is dedicated to the public domain; bundling and
 * redistribution are unrestricted (attribution is a courtesy, see README).
 *
 * @example
 * // Fetch and bundle the latest CSVs:
 * // bun run scripts/build-data.ts
 *
 * // Verify already-bundled files, snapshot.json included, without downloading
 * // (publishing runs this through prepublishOnly):
 * // bun run scripts/build-data.ts --check
 */

import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { type CsvRow, forEachRow, reqInt, reqStr, str } from '../src/services/airport-data/csv.js';
import {
  COUNTRY_CODE_PATTERN,
  REGION_CODE_PATTERN,
} from '../src/services/airport-data/facet-codes.js';
import {
  readSnapshot,
  SNAPSHOT_FILE,
  type Snapshot,
} from '../src/services/airport-data/snapshot.js';
import { BUNDLE_FILES, EDITS_FILE, MIRROR_FILES, SITE_AIRPORTS } from './build-data-files.js';

const ROOT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = join(ROOT_DIR, 'data');

/** The daily-updated mirror — the canonical bulk distribution (ourairports.com has no query API). */
const MIRROR_BASE = 'https://davidmegginson.github.io/ourairports-data';

/** How messages name the site's file, which shares its basename with the mirror's. */
const SITE_FILE = 'ourairports.com/airports.csv';

/** One deadline for all the downloads, so a stalled host fails the build instead of hanging it. */
const DOWNLOAD_TIMEOUT_SECONDS = 120;

const HEADER_SNIFF = /^(?:"?id"?,)/;

/** Refuse a bundle whose metadata or airport facets cannot be selected by callers. */
function validateFacets(files: ReadonlyMap<string, string>): void {
  const countries = new Set<string>();
  const regions = new Set<string>();
  const countryCode = (value: string, field: string): string => {
    const code = reqStr(value, field);
    if (!COUNTRY_CODE_PATTERN.test(code))
      throw new Error(`Invalid country code in ${field}: "${code}".`);
    return code.toUpperCase();
  };
  const regionCode = (value: string, field: string): string => {
    const code = reqStr(value, field);
    if (!REGION_CODE_PATTERN.test(code))
      throw new Error(`Invalid region code in ${field}: "${code}".`);
    return code.toUpperCase();
  };
  forEachRow(files.get('countries.csv') as string, (row) =>
    countries.add(countryCode(row.get('code'), 'countries.code')),
  );
  forEachRow(files.get('regions.csv') as string, (row) => {
    regions.add(regionCode(row.get('code'), 'regions.code'));
    const country = countryCode(row.get('iso_country'), 'regions.iso_country');
    if (!countries.has(country))
      throw new Error(`Unknown country reference in regions.iso_country: "${country}".`);
  });
  forEachRow(files.get('airports.csv') as string, (row) => {
    if (str(row.get('iso_country'))) {
      const country = countryCode(row.get('iso_country'), 'airports.iso_country');
      if (!countries.has(country))
        throw new Error(`Unknown country reference in airports.iso_country: "${country}".`);
    }
    if (str(row.get('iso_region'))) {
      const region = regionCode(row.get('iso_region'), 'airports.iso_region');
      if (!regions.has(region))
        throw new Error(`Unknown region reference in airports.iso_region: "${region}".`);
    }
  });
}

/** Every shared column of an airport row. Both hosts publish them under the same names. */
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
] as const;

/** The site writes `scheduled_service` as 1 or 0, the mirror as yes or no. */
const YES_NO = new Map([
  ['1', 'yes'],
  ['0', 'no'],
]);

const EditDateSchema = z.iso.datetime({ offset: true });

/** Above this share of undated airports, the two files no longer describe the same data. */
const MAX_UNDATED_SHARE = 0.01;

/**
 * Build `airport-edits.csv` from the site's `last_updated` column. The hosts publish
 * separately and the site's file can be a day old, so an airport is dated only when
 * its row is the same on both. Otherwise the date may belong to another version of
 * the record, and nothing about the date would show it.
 */
function airportEdits(mirror: string, site: string) {
  if (!site.endsWith('\n')) {
    throw new Error(
      `Downloaded ${SITE_FILE} does not end with a line break, so it was cut off. Nothing was written.`,
    );
  }
  const versionOf = (row: CsvRow) =>
    JSON.stringify(
      SHARED_COLUMNS.map((column) => {
        const cell = row.get(column).trim();
        return column === 'scheduled_service' ? (YES_NO.get(cell) ?? cell) : cell;
      }),
    );
  const dated = new Map<number, { lastUpdated: string; version: string }>();
  const requiredColumns = ['id', ...SHARED_COLUMNS, 'last_updated'];
  forEachRow({ file: SITE_FILE, requiredColumns, text: site }, (row) => {
    const id = reqInt(row.get('id'), `${SITE_FILE} id`);
    const lastUpdated = str(row.get('last_updated'));
    if (lastUpdated === undefined) return;
    if (!EditDateSchema.safeParse(lastUpdated).success) {
      throw new Error(
        `Invalid last_updated for airport ${id} in ${SITE_FILE}: "${lastUpdated}". Expected an ISO 8601 time with an offset. Nothing was written.`,
      );
    }
    dated.set(id, { lastUpdated, version: versionOf(row) });
  });

  const lines = ['id,last_updated'];
  let airports = 0;
  forEachRow(mirror, (row) => {
    airports++;
    const id = reqInt(row.get('id'), 'airports.id');
    const edit = dated.get(id);
    if (edit?.version === versionOf(row)) lines.push(`${id},${edit.lastUpdated}`);
  });
  const matched = lines.length - 1;
  const undated = airports - matched;
  if (undated > airports * MAX_UNDATED_SHARE) {
    throw new Error(
      `${SITE_FILE} dates only ${matched} of ${airports} airports. The other rows are missing there, undated, or differ from the mirror's airports.csv, and at most ${MAX_UNDATED_SHARE * 100}% may. Nothing was written.`,
    );
  }
  return { text: `${lines.join('\n')}\n`, undated };
}

/** Download one CSV. `file` names it in messages. */
async function fetchCsv(url: string, file: string, minBytes: number, signal: AbortSignal) {
  const failed = (reason: string) => (err: unknown) => {
    throw new Error(
      `Failed to download ${url}: ${signal.aborted ? `timed out after ${DOWNLOAD_TIMEOUT_SECONDS} seconds` : reason}.`,
      { cause: err },
    );
  };
  const res = await fetch(url, {
    headers: { 'user-agent': 'ourairports-mcp-server-build' },
    signal,
  }).catch(failed('the request did not complete'));
  if (!res.ok) {
    throw new Error(`Failed to download ${url}: HTTP ${res.status} ${res.statusText}`);
  }
  const text = await res.text().catch(failed('the response ended early'));
  // Guard against an HTML error page returned with HTTP 200.
  if (!HEADER_SNIFF.test(text)) {
    throw new Error(`Downloaded ${file} does not start with a CSV header row — refusing to write.`);
  }
  const bytes = Buffer.byteLength(text, 'utf-8');
  if (bytes < minBytes) {
    throw new Error(
      `Downloaded ${file} is ${bytes} bytes, below the ${minBytes}-byte floor — likely truncated.`,
    );
  }
  return { bytes, text, lastModified: res.headers.get('last-modified') };
}

/**
 * One mirror deploy stamps its six files within seconds of each other, and the
 * mirror deploys once a day, so values further apart than this mixed two deploys.
 */
const DEPLOY_WINDOW_MS = 10 * 60 * 1000;

/**
 * The mirror's deploy time as ISO 8601 UTC: the latest `Last-Modified` of the
 * six files. A missing or unparseable header means the bundle cannot be dated,
 * and values spanning more than `DEPLOY_WINDOW_MS` mean it mixes two deploys (a
 * CDN edge can serve a pre-deploy copy for minutes after one) — refuse either.
 */
function mirrorDeployTime(
  results: readonly { name: string; lastModified: string | null }[],
): string {
  const missing: string[] = [];
  const times: number[] = [];
  for (const { name, lastModified } of results) {
    if (lastModified === null) {
      missing.push(name);
      continue;
    }
    const time = Date.parse(lastModified);
    if (Number.isNaN(time)) {
      throw new Error(
        `Unparseable Last-Modified "${lastModified}" on ${name} — refusing to write.`,
      );
    }
    times.push(time);
  }
  if (missing.length > 0) {
    throw new Error(
      `No Last-Modified header on ${missing.join(', ')}, so the snapshot cannot be dated — refusing to write.`,
    );
  }
  const latest = Math.max(...times);
  if (latest - Math.min(...times) > DEPLOY_WINDOW_MS) {
    throw new Error(
      `The mirror files' Last-Modified values span more than ${DEPLOY_WINDOW_MS / 60_000} minutes (${results.map((r) => `${r.name}: ${r.lastModified}`).join('; ')}), so the fetch mixed two mirror deploys — refusing to write. Run build:data again.`,
    );
  }
  return new Date(latest).toISOString();
}

async function download(): Promise<void> {
  await mkdir(DATA_DIR, { recursive: true });
  console.log(`Downloading ${MIRROR_FILES.length + 1} OurAirports CSVs → ${DATA_DIR}`);

  const signal = AbortSignal.timeout(DOWNLOAD_TIMEOUT_SECONDS * 1000);
  const [results, site] = await Promise.all([
    Promise.all(
      MIRROR_FILES.map(async ({ name, minBytes }) => ({
        name,
        ...(await fetchCsv(`${MIRROR_BASE}/${name}`, name, minBytes, signal)),
      })),
    ),
    fetchCsv(SITE_AIRPORTS.url, SITE_FILE, SITE_AIRPORTS.minBytes, signal),
  ]);
  const snapshot: Snapshot = {
    source: `${MIRROR_BASE}/`,
    sourceLastModified: mirrorDeployTime(results),
    fetchedAt: new Date().toISOString(),
  };

  const mirror = new Map(results.map(({ name, text }) => [name, text]));
  validateFacets(mirror);
  const edits = airportEdits(mirror.get('airports.csv') as string, site.text);
  await Promise.all([
    ...results.map(({ name, text }) => writeFile(join(DATA_DIR, name), text, 'utf-8')),
    writeFile(join(DATA_DIR, EDITS_FILE.name), edits.text, 'utf-8'),
    writeFile(join(DATA_DIR, SNAPSHOT_FILE), `${JSON.stringify(snapshot, null, 2)}\n`, 'utf-8'),
  ]);

  const megabytes = (bytes: number) => `${(bytes / 1_048_576).toFixed(2)} MB`;
  for (const { name, bytes } of results) console.log(`  ✓ ${name} (${megabytes(bytes)})`);
  console.log(
    `  ✓ ${EDITS_FILE.name} (${megabytes(edits.text.length)}, ${edits.undated} airports without a date)`,
  );
  console.log(`  ✓ ${SNAPSHOT_FILE} (data as of ${snapshot.sourceLastModified})`);
  console.log('Data bundle written.');
}

async function check(): Promise<void> {
  let present: string[];
  try {
    present = await readdir(DATA_DIR);
  } catch {
    throw new Error(
      `Data directory ${DATA_DIR} does not exist. Run: bun run scripts/build-data.ts`,
    );
  }
  const missing: string[] = [];
  for (const { name, minBytes } of BUNDLE_FILES) {
    if (!present.includes(name)) {
      missing.push(name);
      continue;
    }
    const s = await stat(join(DATA_DIR, name));
    if (s.size < minBytes) {
      throw new Error(`${name} is ${s.size} bytes, below the ${minBytes}-byte floor.`);
    }
  }
  if (missing.length > 0) {
    throw new Error(
      `Missing data files: ${missing.join(', ')}. Run: bun run scripts/build-data.ts`,
    );
  }
  validateFacets(
    new Map(
      await Promise.all(
        ['countries.csv', 'regions.csv', 'airports.csv'].map(
          async (name) => [name, await readFile(join(DATA_DIR, name), 'utf-8')] as const,
        ),
      ),
    ),
  );
  const snapshot = await readSnapshot(DATA_DIR);
  if (!snapshot) {
    throw new Error(
      `Missing ${SNAPSHOT_FILE} in ${DATA_DIR}, so the bundle cannot be dated. Run: bun run scripts/build-data.ts`,
    );
  }
  console.log(
    `All ${BUNDLE_FILES.length} data files present and above size floor; data as of ${snapshot.sourceLastModified}.`,
  );
}

/** Run the bundle CLI and exit with status 1 if the selected operation fails. */
export async function runBuildData(args: readonly string[]): Promise<void> {
  try {
    if (args.includes('--check')) {
      await check();
    } else {
      await download();
    }
  } catch (err) {
    console.error('build-data failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  }
}

if (import.meta.main) await runBuildData(process.argv.slice(2));
