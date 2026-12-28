/**
 * @fileoverview CSV header and per-row compatibility at the airport service's load boundary.
 * @module tests/services/csv-contract.test
 */

import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { AirportDataService } from '@/services/airport-data/airport-data-service.js';
import { FIXTURE_DATA_DIR } from '../fixtures/load.js';

const fixtureCopies: string[] = [];
afterEach(async () => {
  await Promise.all(fixtureCopies.splice(0).map((dir) => rm(dir, { recursive: true })));
});

async function copyFixture(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'ourairports-csv-contract-'));
  fixtureCopies.push(dir);
  await cp(FIXTURE_DATA_DIR, dir, { recursive: true });
  return dir;
}

it('loads reordered headers and sparse measurements while skipping a row with a blank join cell', async () => {
  const dir = await copyFixture();
  await writeFile(
    join(dir, 'runways.csv'),
    'airport_ident,airport_ref,id,le_ident\nKSEA,3577,244323,16L\nKSEA,,7,27',
  );

  const service = new AirportDataService(dir);
  await service.load();
  expect(service.resolveByCode('KSEA')?.airport.id).toBe(3577);
  expect(service.runwaysForAirport(3577)).toEqual([
    {
      id: 244323,
      airportRef: 3577,
      airportIdent: 'KSEA',
      leIdent: '16L',
      surfaceClasses: [],
      lighted: false,
      closed: false,
    },
  ]);
});

it('loads an empty runway inventory when its complete header has no rows or final newline', async () => {
  const dir = await copyFixture();
  await writeFile(join(dir, 'runways.csv'), 'id,airport_ref,airport_ident');

  const service = new AirportDataService(dir);
  await service.load();
  expect(service.resolveByCode('KSEA')?.airport.id).toBe(3577);
  expect(service.runwaysForAirport(3577)).toEqual([]);
});

it.each([
  ['countries.csv', 'code'],
  ['regions.csv', 'iso_country'],
  ['airports.csv', 'latitude_deg'],
  ['runways.csv', 'airport_ref'],
  ['airport-frequencies.csv', 'type'],
  ['navaids.csv', 'associated_airport'],
])('rejects %s whose %s column is missing', async (file, column) => {
  const dir = await copyFixture();
  const path = join(dir, file);
  const source = await readFile(path, 'utf8');
  const headerEnd = source.indexOf('\n');
  const header = source.slice(0, headerEnd);
  if (!header.includes(`"${column}"`)) throw new Error(`Fixture ${file} is missing ${column}.`);
  await writeFile(
    path,
    header.replace(`"${column}"`, '"renamed_column"') + source.slice(headerEnd),
  );

  await expect(new AirportDataService(dir).load()).rejects.toThrow(
    `Missing required CSV columns in ${file}: ${column}`,
  );
});

it.each(['id', ''])(
  'lists all absent columns in a runway file with no data rows (%j)',
  async (text) => {
    const dir = await copyFixture();
    await writeFile(join(dir, 'runways.csv'), text);
    const columns = text === 'id' ? 'airport_ref, airport_ident' : 'id, airport_ref, airport_ident';

    await expect(new AirportDataService(dir).load()).rejects.toThrow(
      `Missing required CSV columns in runways.csv: ${columns}`,
    );
  },
);
