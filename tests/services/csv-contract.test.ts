/**
 * @fileoverview CSV header and per-row compatibility at the airport service's load boundary.
 * @module tests/services/csv-contract.test
 */

import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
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

describe('airport-edits.csv', () => {
  const edited = async (text: string | undefined) => {
    const dir = await copyFixture();
    const path = join(dir, 'airport-edits.csv');
    if (text === undefined) await rm(path);
    else await writeFile(path, text);
    const service = new AirportDataService(dir);
    await service.load();
    return (ident: string) => service.resolveByCode(ident)?.airport;
  };

  it('dates airports by id in any row order, keeping the recorded text', async () => {
    const airport = await edited(
      'last_updated,id\n2008-06-13T14:30:04+00:00, 5906\n 2026-12-30T16:20:11.5-08:00 ,3577\n2020-01-01T00:00:00Z,1\n',
    );
    expect(airport('SBGL')?.lastUpdated).toBe('2008-06-13T14:30:04+00:00');
    expect(airport('KSEA')?.lastUpdated).toBe('2026-12-30T16:20:11.5-08:00');
    expect(airport('KJFK')).not.toHaveProperty('lastUpdated');
  });

  it('is optional: a data directory without it loads every airport undated', async () => {
    const airport = await edited(undefined);
    expect(airport('KSEA')?.name).toBe('Seattle Tacoma International Airport');
    expect(airport('KSEA')).not.toHaveProperty('lastUpdated');
  });

  it.each([
    [
      'id,modified\n3577,2024-04-03T14:19:11+00:00\n',
      'Missing required CSV columns in airport-edits.csv: last_updated',
    ],
    ['id,last_updated\n3577,\n', 'Missing required CSV field: airport-edits.last_updated'],
  ])('fails to load a file it cannot read dates from (%j)', async (text, message) => {
    await expect(edited(text)).rejects.toThrow(message);
  });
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
