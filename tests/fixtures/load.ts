/**
 * @fileoverview Test helper — constructs and loads an AirportDataService from
 * the bundled fixture CSV slice (a handful of airports/runways/navaids), so the
 * suite runs entirely offline with no network and no full data drop.
 * @module tests/fixtures/load
 */

import { appendFile, cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AirportDataService } from '@/services/airport-data/airport-data-service.js';

export const FIXTURE_DATA_DIR = join(dirname(fileURLToPath(import.meta.url)), 'data');

/** Build a fresh service over the fixture data and await its index load. */
export async function loadFixtureService(): Promise<AirportDataService> {
  const svc = new AirportDataService(FIXTURE_DATA_DIR);
  await svc.load();
  return svc;
}

/** Load a private fixture extension, leaving shared airport counts intact. */
export async function loadExtendedAirportFixture(rows: readonly string[]) {
  const dir = await mkdtemp(join(tmpdir(), 'ourairports-extra-airports-'));
  const cleanup = () => rm(dir, { recursive: true, force: true });
  try {
    await cp(FIXTURE_DATA_DIR, dir, { recursive: true });
    await appendFile(join(dir, 'airports.csv'), `${rows.join('\n')}\n`);
    const service = new AirportDataService(dir);
    await service.load();
    return { service, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
