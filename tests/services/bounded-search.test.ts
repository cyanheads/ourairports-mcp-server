/**
 * @fileoverview Stable bounded selection and runway retention regressions.
 * @module tests/services/bounded-search.test
 */

import { appendFile, cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { AirportDataService } from '@/services/airport-data/airport-data-service.js';
import { forEachRow } from '@/services/airport-data/csv.js';
import { nearest } from '@/services/airport-data/geo.js';
import type { Airport } from '@/services/airport-data/types.js';
import { FIXTURE_DATA_DIR, loadFixtureService } from '../fixtures/load.js';

const svc = await loadFixtureService();

describe('bounded search selection', () => {
  it('applies class and substring filters together before counting airports and paging', () => {
    const filters = {
      includeClosedAirports: false,
      includeClosedRunways: false,
      surface: ['on', 'sp'],
      surfaceClass: ['asphalt', 'concrete'],
      region: 'US-WA',
      limit: 1,
    } as const;
    for (const ordering of [{}, { sort: 'length_desc' }] as const) {
      for (const offset of [0, 1, 2, 3, 99]) {
        const result = svc.searchRunways({ ...filters, ...ordering, offset });
        expect(result).toMatchObject({ totalMatched: 3, airportCount: 2 });
        const ids = 'sort' in ordering ? [244323, 700100, 244324] : [244323, 244324, 700100];
        expect(result.matches.map(({ runway }) => runway.id)).toEqual(
          ids.slice(offset, offset + 1),
        );
      }
    }
    expect(svc.searchRunways({ ...filters, surfaceClass: ['grass'] })).toEqual({
      matches: [],
      totalMatched: 0,
      airportCount: 0,
    });
    expect(svc.searchRunways({ ...filters, surfaceClass: ['concrete'] })).toMatchObject({
      matches: [{ runway: { surface: 'CON', surfaceClasses: ['concrete'] } }],
      totalMatched: 1,
      airportCount: 1,
    });
  });

  it('breaks equal runway lengths by the default order before slicing the page', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ourairports-runway-ties-'));
    try {
      await cp(FIXTURE_DATA_DIR, dir, { recursive: true });
      await appendFile(join(dir, 'runways.csv'), '\n990001,800001,KBFI,11901,100,CON,1,0\n');
      const service = new AirportDataService(dir);
      await service.load();
      const filters = {
        region: 'US-WA',
        minLengthFt: 11901,
        includeClosedAirports: false,
        includeClosedRunways: false,
        sort: 'length_desc',
        limit: 1,
      } as const;
      const spatial = { latitude: 47.529999, longitude: -122.302002, radiusKm: 20 };
      for (const [offset, expectedDefault, expectedSpatial] of [
        [0, 244323, 990001],
        [1, 990001, 244323],
      ] as const) {
        expect(service.searchRunways({ ...filters, offset })).toMatchObject({
          matches: [{ runway: { id: expectedDefault } }],
          totalMatched: 2,
        });
        expect(service.searchRunways({ ...filters, spatial, offset })).toMatchObject({
          matches: [{ runway: { id: expectedSpatial } }],
          totalMatched: 2,
        });
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('keeps the first dataset row for exact-name/score ties straddling the cap', () => {
    for (const query of [undefined, 'tied']) {
      const result = svc.search({
        ...(query && { query }),
        type: 'closed',
        country: 'FR',
        includeClosed: true,
        limit: 1,
      });
      expect(result.airports.map((a) => a.ident)).toEqual(['TIE-A']);
      expect(result.totalMatched).toBe(2);
    }
  });
  it('matches an independent stable full sort through multiple heap levels and repeated caps', async () => {
    const fresh = await loadFixtureService();
    const rows: Airport[] = [];
    forEachRow(await readFile(join(FIXTURE_DATA_DIR, 'airports.csv'), 'utf-8'), (r) => {
      rows.push(fresh.resolveByCode(r.get('ident'))!.airport);
    });
    const queryIds = new Set(
      fresh
        .search({ query: 'airport', includeClosed: true, limit: rows.length })
        .airports.map((a) => a.id),
    );
    const ranks: Record<string, number> = {
      large_airport: 6,
      medium_airport: 5,
      small_airport: 4,
      seaplane_base: 3,
      heliport: 2,
      balloonport: 1,
      closed: 0,
    };
    // The name boost reads the names indexed at load; the trials below rename rows
    // only to vary the alphabetical tie-break.
    const nameBoost = new Map(
      rows.map((a) => {
        const words = a.name
          .toLowerCase()
          .split(/[^a-z0-9]+/)
          .filter(Boolean);
        if (words.length === 1 && words[0] === 'airport') return [a.id, 30];
        return [a.id, words.some((word) => word.startsWith('airport')) ? 10 : 0];
      }),
    );
    const score = (a: Airport, query: string | undefined) => {
      let n = (ranks[a.type] ?? 0) * 10 + (a.scheduledService ? 5 : 0);
      if (query) {
        if (a.iataCode?.toUpperCase() === 'AIRPORT') n += 50;
        n += nameBoost.get(a.id) ?? 0;
      }
      return n;
    };
    let seed = 20261018;
    for (let trial = 0; trial < 32; trial++) {
      for (const row of rows) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        row.name = ['Same Name', 'á', 'a\u0301', 'Airport', 'Zulu Airport', 'Alpha'][
          seed % 6
        ] as string;
      }
      for (const query of [undefined, 'airport']) {
        const expected = rows
          .filter((a) => !query || queryIds.has(a.id))
          .toSorted((a, b) => score(b, query) - score(a, query) || a.name.localeCompare(b.name));
        for (const limit of [1, 2, 3, 7, 16, 100]) {
          const actual = fresh.search({ ...(query && { query }), includeClosed: true, limit });
          expect(actual.airports.map((a) => a.id)).toEqual(
            expected.slice(0, limit).map((a) => a.id),
          );
          expect(actual.totalMatched).toBe(expected.length);
        }
      }
    }
  });
  it('sorts only the retained airport candidates in both search branches', () => {
    for (const query of [undefined, 'airport']) {
      const sizes: number[] = [];
      const original = Array.prototype.sort;
      const spy = vi.spyOn(Array.prototype, 'sort').mockImplementation(function (
        this: unknown[],
        compare,
      ) {
        sizes.push(this.length);
        return original.call(this, compare);
      });
      try {
        const result = svc.search({ ...(query && { query }), includeClosed: false, limit: 3 });
        expect(result.totalMatched).toBeGreaterThan(3);
        expect(Math.max(...sizes)).toBeLessThanOrEqual(3);
      } finally {
        spy.mockRestore();
      }
    }
  });
  it('stores only first-N runway rows while counting every match', () => {
    let stored = 0;
    const original = Array.prototype.push;
    Array.prototype.push = function (...items) {
      for (const item of items)
        if (item && typeof item === 'object' && 'airport' in item && 'runway' in item) stored++;
      return original.apply(this, items);
    };
    try {
      const result = svc.searchRunways({
        includeClosedAirports: false,
        includeClosedRunways: false,
        limit: 1,
      });
      Array.prototype.push = original;
      expect(result.totalMatched).toBeGreaterThan(1);
      expect(stored).toBe(1);
    } finally {
      Array.prototype.push = original;
    }
  });

  it('pages one-word code tiers through the early reject in full-page order', () => {
    for (const query of ['faro', 'palu', 'del', 'gago', 'HBE']) {
      const full = svc.search({ query, includeClosed: false, limit: 100 });
      const paged = Array.from({ length: full.totalMatched + 1 }, (_, offset) =>
        svc.search({ query, includeClosed: false, limit: 1, offset }).airports.map((a) => a.ident),
      ).flat();
      expect(full.totalMatched).toBeGreaterThan(1);
      expect(paged).toEqual(full.airports.map((a) => a.ident));
    }
  });

  it('pages ranked search through exact ties and keeps the count past the end', () => {
    const search = (offset: number) =>
      svc.search({ query: 'tied', includeClosed: true, country: 'FR', limit: 1, offset });
    expect(search(0)).toMatchObject({ airports: [{ ident: 'TIE-A' }], totalMatched: 2 });
    expect(search(1)).toMatchObject({ airports: [{ ident: 'TIE-B' }], totalMatched: 2 });
    expect(search(2)).toEqual({ airports: [], totalMatched: 2 });
    expect(search(Number.MAX_SAFE_INTEGER)).toEqual({ airports: [], totalMatched: 2 });
  });

  it('retains only the requested prefix for distance pages while counting the full globe', () => {
    const coordinates = new Float64Array([0, 4, 0, 3, 0, -2, 0, 2, 0, 1, 0, 0, 0, 180]);
    const sort = vi.spyOn(Array.prototype, 'sort');
    try {
      const result = nearest(coordinates, 0, 0, 20016, 1, () => true, 2);
      expect(result.hits.map((hit) => hit.index)).toEqual([2]);
      expect(result.total).toBe(7);
      expect(sort.mock.contexts.map((context) => (context as unknown[]).length)).toEqual([3]);
    } finally {
      sort.mockRestore();
    }
    expect(nearest(coordinates, 0, 0, 20016, 1, () => true, 3).hits[0]?.index).toBe(3);
    expect(nearest(coordinates, 0, 0, 20016, 1, () => true, 7)).toEqual({ hits: [], total: 7 });
  });

  it('pages spatial runway rows by airport distance, retaining traversal ties and full totals', () => {
    const filters = {
      includeClosedAirports: false,
      includeClosedRunways: false,
      limit: 1,
      spatial: { latitude: 47.529999, longitude: -122.302002, radiusKm: 10 },
      surface: ['cOn', 'AsP'],
    };
    const search = (offset: number) => svc.searchRunways({ ...filters, offset });
    expect(search(0)).toMatchObject({
      matches: [{ runway: { id: 700100 }, distanceKm: 0 }],
      totalMatched: 3,
    });
    expect(search(1)).toMatchObject({ matches: [{ runway: { id: 244323 } }], totalMatched: 3 });
    expect(search(2)).toMatchObject({ matches: [{ runway: { id: 244324 } }], totalMatched: 3 });
    expect(search(1).matches[0]?.distanceKm).toBeCloseTo(9.02, 1);
    expect(search(1).matches[0]?.bearingDeg).toBeCloseTo(183.34, 0);
    expect(search(2).matches[0]?.distanceKm).toBe(search(1).matches[0]?.distanceKm);
    expect(search(3)).toEqual({ matches: [], totalMatched: 3, airportCount: 2 });
    expect(
      svc.searchRunways({ ...filters, spatial: { ...filters.spatial, radiusKm: 9 } }),
    ).toMatchObject({
      matches: [{ runway: { id: 700100 } }],
      totalMatched: 1,
    });
    const { spatial: _, ...unrankedFilters } = filters;
    const unranked = svc.searchRunways({ ...unrankedFilters, offset: 1 });
    expect(unranked).toMatchObject({
      matches: [{ runway: { id: 244324 }, distanceKm: null, bearingDeg: null }],
      totalMatched: 7,
    });
  });
});
