/**
 * @fileoverview The airport-data service — the server's source of truth.
 *
 * Loads the bundled OurAirports CSVs once at `setup()`, parses them by
 * header name (not column position), and builds in-memory indices: id→airport
 * maps, a priority-ordered unified code index, airport-ref join maps for
 * runways/frequencies, an ident-keyed navaid map, a flat coordinate array for
 * haversine scans, country/region maps, and a tokenized text-search index.
 *
 * Request-time queries use map lookups and corpus scans; airport search retains
 * a bounded top-N heap. No network, SQLite, or per-request parsing. The corpus
 * is replaced wholesale at image-build time, so there is nothing to sync.
 * @module src/services/airport-data/airport-data-service
 */

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AppConfig } from '@cyanheads/mcp-ts-core/config';
import { logger, requestContextService } from '@cyanheads/mcp-ts-core/utils';
import { getServerConfig } from '@/config/server-config.js';
import {
  matchesType,
  type PlaceFilters,
  passesAirportFacets,
  placeOverlap,
} from './airport-facets.js';
import { AirportSearch } from './airport-search.js';
import { keywordEntries, tokenizeSearchText } from './airport-search-text.js';
import { bool, compact, forEachRow, int, num, positiveInt, reqInt, reqStr, str } from './csv.js';
import { resolveBundledDataDir } from './data-dir.js';
import { bearingDeg, haversineKm, nearest } from './geo.js';
import { likelyMhz } from './likely-frequency.js';
import { splitTypeWords } from './navaid-type-words.js';
import { RankedPage } from './ranked-page.js';
import { classifySurface, foldSurface } from './runway-surface.js';
import { readSnapshot, type Snapshot } from './snapshot.js';
import type {
  Airport,
  AirportFacets,
  CodeHolder,
  CodeResolution,
  Country,
  CountrySummary,
  Frequency,
  Navaid,
  NavaidFilter,
  NavaidPage,
  NavaidWithDistance,
  NearbyAirportsResult,
  Region,
  RegionSummary,
  ResolvedVia,
  Runway,
  RunwayMatch,
  RunwaySearchFilters,
  RunwaySearchResult,
  SearchFilters,
  SearchResult,
} from './types.js';

const CSV_FILES = {
  airports: {
    file: 'airports.csv',
    requiredColumns: [
      'id',
      'ident',
      'type',
      'name',
      'latitude_deg',
      'longitude_deg',
      'iso_country',
      'iso_region',
    ],
  },
  runways: { file: 'runways.csv', requiredColumns: ['id', 'airport_ref', 'airport_ident'] },
  navaids: {
    file: 'navaids.csv',
    requiredColumns: [
      'id',
      'ident',
      'name',
      'type',
      'latitude_deg',
      'longitude_deg',
      'associated_airport',
    ],
  },
  frequencies: {
    file: 'airport-frequencies.csv',
    requiredColumns: ['id', 'airport_ref', 'airport_ident', 'type'],
  },
  countries: { file: 'countries.csv', requiredColumns: ['code', 'name'] },
  regions: { file: 'regions.csv', requiredColumns: ['code', 'name', 'iso_country'] },
  /** Optional: only `build:data` writes it, so a hand-made data directory may lack it. */
  edits: { file: 'airport-edits.csv', requiredColumns: ['id', 'last_updated'] },
} as const;

/** Append a value to a map of arrays, creating the array on first insertion. */
function pushToMap<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/** When each airport record was last edited, by airport id. */
function editDates(csv: string): ReadonlyMap<number, string> {
  const edits = new Map<number, string>();
  forEachRow({ text: csv, ...CSV_FILES.edits }, (r) => {
    edits.set(
      reqInt(r.get('id'), 'airport-edits.id'),
      reqStr(r.get('last_updated'), 'airport-edits.last_updated'),
    );
  });
  return edits;
}

/** Code spaces in descending resolution priority — drives codeIndex insertion order. */
const CODE_PRIORITY: readonly { via: ResolvedVia; key: keyof Airport }[] = [
  { via: 'ident', key: 'ident' },
  { via: 'icao_code', key: 'icaoCode' },
  { via: 'iata_code', key: 'iataCode' },
  { via: 'gps_code', key: 'gpsCode' },
  { via: 'local_code', key: 'localCode' },
] as const;

/** How the source labels a code inside keywords: `Formerly KFCA`, `IATA: YIC`, `ICAO ZYYL`. */
const KEYWORD_CODE_LABEL = /^(?:FORMERLY|IATA|ICAO)[\s:]+/;
/** 3–8 letters, digits or hyphens in any script. From 5 up a digit or hyphen separates codes from names. */
const KEYWORD_CODE = /^(?:[\p{L}\p{N}-]{3,4}|(?=\p{L}*[\p{N}-])[\p{L}\p{N}-]{5,8})$/u;

/**
 * Force a full GC so the transient parse garbage (raw file strings, unread
 * cells) is returned to the OS at the end of `load()` rather than reclaimed
 * lazily ~a minute later. Bun-only: `Bun.gc` is absent under Node and other
 * runtimes, where this is a no-op — the streaming parser is the portable win.
 */
function releaseTransientParseMemory(): void {
  (globalThis as { Bun?: { gc?: (force: boolean) => void } }).Bun?.gc?.(true);
}

export class AirportDataService {
  private readonly airportsById = new Map<number, Airport>();
  /** Uppercased code string → airport id. Built in priority order, insert-if-absent. */
  private readonly codeIndex = new Map<string, number>();
  /** Which code space each codeIndex entry came from — for the resolution note. */
  private readonly codeVia = new Map<string, ResolvedVia>();
  /**
   * Code strings carried by more than one airport → every airport OTHER than
   * the codeIndex winner, with the spaces it carries the string in. Only shared
   * codes get an entry (~3.9k of ~111k keys).
   */
  private readonly sharedCodeHolders = new Map<string, CodeHolder[]>();
  /**
   * Code-like keywords that no code field carries → the airports listing them.
   * Most are retired codes (TXL), but keywords also hold city codes and plain
   * words, so a match names candidates and never resolves.
   */
  private readonly keywordCodeIndex = new Map<string, Airport[]>();
  private readonly runwaysByAirportRef = new Map<number, Runway[]>();
  private readonly frequenciesByAirportRef = new Map<number, Frequency[]>();
  private readonly navaidsByAirportIdent = new Map<string, Navaid[]>();
  private readonly navaidIdentIndex = new Map<string, Navaid[]>();
  private readonly navaidNames: { navaid: Navaid; whole: string; words: string[] }[] = [];
  private readonly countriesByCode = new Map<string, Country>();
  private readonly regionsByCode = new Map<string, Region>();
  /** alpha-2 country code → airport count (excludes closed). */
  private readonly airportCountByCountry = new Map<string, number>();
  /** ISO 3166-2 region code → airport count (excludes closed). */
  private readonly airportCountByRegion = new Map<string, number>();

  /** Flat [lat, lon, …] for airports, with a parallel id array (hot-loop friendly). */
  private airportCoords = new Float64Array(0);
  private airportCoordIds: number[] = [];
  /** Flat [lat, lon, …] for navaids, with a parallel index into `navaidList`. */
  private navaidCoords = new Float64Array(0);
  private navaidList: Navaid[] = [];

  private readonly airportSearch = new AirportSearch(this.codeIndex, this.sharedCodeHolders);

  /** The bundle's snapshot.json record; undefined for a data drop without one. */
  private snapshot: Snapshot | undefined;
  private loaded = false;

  constructor(private readonly dataDir: string) {}

  /**
   * Read the snapshot record, then parse every CSV and build every index.
   * Idempotent. Throws naming `snapshot.json` when it is present but malformed.
   */
  async load(): Promise<void> {
    if (this.loaded) return;
    const started = performance.now();
    // First, so a malformed record fails startup before the CSV parse.
    this.snapshot = await readSnapshot(this.dataDir);

    // Read → parse → drop one file at a time: each raw string is a temporary
    // that dies before the next read, and the awaits are GC yield points — so
    // the resident high-water mark is one file's parse, not every raw string
    // plus every file's transient parse garbage held live at once.
    const read = (file: string) => readFile(join(this.dataDir, file), 'utf-8');
    this.loadCountries(await read(CSV_FILES.countries.file));
    this.loadRegions(await read(CSV_FILES.regions.file));
    this.loadAirports(
      await read(CSV_FILES.airports.file),
      await read(CSV_FILES.edits.file).then(editDates, (err: NodeJS.ErrnoException): undefined => {
        if (err.code === 'ENOENT') return;
        throw err;
      }),
    );
    this.loadRunways(await read(CSV_FILES.runways.file));
    this.loadFrequencies(await read(CSV_FILES.frequencies.file));
    this.loadNavaids(await read(CSV_FILES.navaids.file));
    this.readLikelyFrequencies();

    // Return the transient parse pages to the OS now, not ~a minute later.
    releaseTransientParseMemory();

    this.loaded = true;
    logger.info(
      'airport-data indices built',
      requestContextService.createRequestContext({
        operation: 'AirportDataLoad',
        additionalContext: {
          dataDir: this.dataDir,
          dataAsOf: this.dataAsOf,
          fetchedAt: this.snapshot?.fetchedAt ?? null,
          airports: this.airportsById.size,
          airportsWithRunways: this.runwaysByAirportRef.size,
          navaids: this.navaidList.length,
          countries: this.countriesByCode.size,
          regions: this.regionsByCode.size,
          codeKeys: this.codeIndex.size,
          durationMs: Math.round(performance.now() - started),
        },
      }),
    );
  }

  // ---- CSV → index builders -------------------------------------------------

  private loadCountries(csv: string): void {
    forEachRow({ text: csv, ...CSV_FILES.countries }, (r) => {
      const code = str(r.get('code'));
      if (!code) return;
      const country: Country = {
        code,
        name: reqStr(r.get('name'), 'countries.name'),
        ...compact({
          continent: str(r.get('continent')),
          wikipediaLink: str(r.get('wikipedia_link')),
          keywords: str(r.get('keywords')),
        }),
      };
      this.countriesByCode.set(code.toUpperCase(), country);
      this.airportSearch.places.addCountry(country);
    });
  }

  private loadRegions(csv: string): void {
    forEachRow({ text: csv, ...CSV_FILES.regions }, (r) => {
      const code = str(r.get('code'));
      if (!code) return;
      const region: Region = {
        code,
        name: reqStr(r.get('name'), 'regions.name'),
        ...compact({
          localCode: str(r.get('local_code')),
          continent: str(r.get('continent')),
          isoCountry: str(r.get('iso_country')),
          wikipediaLink: str(r.get('wikipedia_link')),
          keywords: str(r.get('keywords')),
        }),
      };
      this.regionsByCode.set(code.toUpperCase(), region);
      this.airportSearch.places.addRegion(region);
    });
  }

  private loadAirports(csv: string, edits: ReadonlyMap<number, string> | undefined): void {
    const lats: number[] = [];
    const lons: number[] = [];

    forEachRow({ text: csv, ...CSV_FILES.airports }, (r) => {
      const lat = num(r.get('latitude_deg'));
      const lon = num(r.get('longitude_deg'));
      // Coordinates are guaranteed in this dataset; skip the rare malformed row
      // rather than poison the coordinate array with NaN.
      if (lat === undefined || lon === undefined) return;

      const id = reqInt(r.get('id'), 'airports.id');
      const airport: Airport = {
        id,
        ident: reqStr(r.get('ident'), 'airports.ident'),
        type: reqStr(r.get('type'), 'airports.type'),
        name: reqStr(r.get('name'), 'airports.name'),
        latitudeDeg: lat,
        longitudeDeg: lon,
        scheduledService: bool(r.get('scheduled_service')),
        ...compact({
          elevationFt: int(r.get('elevation_ft')),
          continent: str(r.get('continent')),
          isoCountry: str(r.get('iso_country')),
          isoRegion: str(r.get('iso_region')),
          municipality: str(r.get('municipality')),
          icaoCode: str(r.get('icao_code')),
          iataCode: str(r.get('iata_code')),
          gpsCode: str(r.get('gps_code')),
          localCode: str(r.get('local_code')),
          homeLink: str(r.get('home_link')),
          wikipediaLink: str(r.get('wikipedia_link')),
          keywords: str(r.get('keywords')),
          lastUpdated: edits?.get(id),
        }),
      };

      this.airportsById.set(airport.id, airport);
      lats.push(lat);
      lons.push(lon);
      this.airportCoordIds.push(airport.id);

      this.airportSearch.indexTokens(airport);

      if (airport.type !== 'closed') {
        if (airport.isoCountry) {
          this.airportCountByCountry.set(
            airport.isoCountry.toUpperCase(),
            (this.airportCountByCountry.get(airport.isoCountry.toUpperCase()) ?? 0) + 1,
          );
        }
        if (airport.isoRegion) {
          this.airportCountByRegion.set(
            airport.isoRegion.toUpperCase(),
            (this.airportCountByRegion.get(airport.isoRegion.toUpperCase()) ?? 0) + 1,
          );
        }
      }
    });

    // Code index is built AFTER all airports are loaded, in global priority
    // passes — so a unique ident is never shadowed by an earlier row's national
    // code (#2).
    this.buildCodeIndex();
    this.buildKeywordCodeIndex();

    // Pack coordinates into a single Float64Array, parallel to airportCoordIds.
    const coords = new Float64Array(lats.length * 2);
    for (let i = 0; i < lats.length; i++) {
      coords[i * 2] = lats[i] as number;
      coords[i * 2 + 1] = lons[i] as number;
    }
    this.airportCoords = coords;
  }

  /**
   * Build the unified code index in GLOBAL priority passes: register every
   * airport's `ident`, then every `icao_code`, then `iata_code`, `gps_code`,
   * and `local_code` — each pass insert-if-absent over airports in CSV row
   * order. Idents are globally unique, so pass 1 is collision-free and a unique
   * ident can never be shadowed by an earlier-row airport's national (gps/local)
   * code (#2).
   *
   * A string already claimed by a *different* airport records that airport as
   * a holder of the shared code, with the space it carries it in — so the
   * resolution note can name every other airport and say whether priority or
   * row order (a tie within the winner's own space) decided the match.
   */
  private buildCodeIndex(): void {
    for (const { via, key } of CODE_PRIORITY) {
      for (const airport of this.airportsById.values()) {
        const raw = airport[key];
        if (typeof raw !== 'string' || raw.length === 0) continue;
        const upper = raw.toUpperCase();
        const claimedBy = this.codeIndex.get(upper);
        if (claimedBy === undefined) {
          this.codeIndex.set(upper, airport.id);
          this.codeVia.set(upper, via);
        } else if (claimedBy !== airport.id) {
          this.addSharedHolder(upper, airport, via);
        }
      }
    }
  }

  /** Record `airport` as carrying the shared code `upper` in space `via`. */
  private addSharedHolder(upper: string, airport: Airport, via: ResolvedVia): void {
    const holders = this.sharedCodeHolders.get(upper);
    if (!holders) {
      this.sharedCodeHolders.set(upper, [{ airport, spaces: [via] }]);
      return;
    }
    const existing = holders.find((h) => h.airport.id === airport.id);
    if (existing) existing.spaces.push(via);
    else holders.push({ airport, spaces: [via] });
  }

  /** Runs after `buildCodeIndex`, which decides what already resolves. */
  private buildKeywordCodeIndex(): void {
    for (const airport of this.airportsById.values()) {
      for (const entry of keywordEntries(airport.keywords)) {
        const code = entry.toUpperCase().replace(KEYWORD_CODE_LABEL, '');
        if (!KEYWORD_CODE.test(code) || this.codeIndex.has(code)) continue;
        if (this.keywordCodeIndex.get(code)?.at(-1) !== airport)
          pushToMap(this.keywordCodeIndex, code, airport);
      }
    }
  }

  private loadRunways(csv: string): void {
    forEachRow({ text: csv, ...CSV_FILES.runways }, (r) => {
      const airportRef = int(r.get('airport_ref'));
      if (airportRef === undefined) return;
      const surface = str(r.get('surface'));
      const runway: Runway = {
        id: reqInt(r.get('id'), 'runways.id'),
        airportRef,
        airportIdent: reqStr(r.get('airport_ident'), 'runways.airport_ident'),
        lighted: bool(r.get('lighted')),
        closed: bool(r.get('closed')),
        surfaceClasses: classifySurface(surface),
        ...compact({
          lengthFt: positiveInt(r.get('length_ft')),
          widthFt: positiveInt(r.get('width_ft')),
          surface,
          leIdent: str(r.get('le_ident')),
          leLatitudeDeg: num(r.get('le_latitude_deg')),
          leLongitudeDeg: num(r.get('le_longitude_deg')),
          leElevationFt: int(r.get('le_elevation_ft')),
          leHeadingDegT: num(r.get('le_heading_degT')),
          leDisplacedThresholdFt: int(r.get('le_displaced_threshold_ft')),
          heIdent: str(r.get('he_ident')),
          heLatitudeDeg: num(r.get('he_latitude_deg')),
          heLongitudeDeg: num(r.get('he_longitude_deg')),
          heElevationFt: int(r.get('he_elevation_ft')),
          heHeadingDegT: num(r.get('he_heading_degT')),
          heDisplacedThresholdFt: int(r.get('he_displaced_threshold_ft')),
        }),
      };
      pushToMap(this.runwaysByAirportRef, airportRef, runway);
    });
  }

  private loadFrequencies(csv: string): void {
    forEachRow({ text: csv, ...CSV_FILES.frequencies }, (r) => {
      const airportRef = int(r.get('airport_ref'));
      if (airportRef === undefined) return;
      const frequencyMhz = num(r.get('frequency_mhz'));
      const freq: Frequency = {
        id: reqInt(r.get('id'), 'airport-frequencies.id'),
        airportRef,
        airportIdent: reqStr(r.get('airport_ident'), 'airport-frequencies.airport_ident'),
        type: reqStr(r.get('type'), 'airport-frequencies.type'),
        ...compact({
          description: str(r.get('description')),
          frequencyMhz: frequencyMhz !== undefined && frequencyMhz > 0 ? frequencyMhz : undefined,
        }),
      };
      pushToMap(this.frequenciesByAirportRef, airportRef, freq);
    });
  }

  /** Runs after the navaids load, because some readings depend on the NDBs near the airport. */
  private readLikelyFrequencies(): void {
    const ndbsByKhz = new Map<number, Navaid[]>();
    for (const navaid of this.navaidList) {
      if (navaid.frequencyKhz !== undefined && matchesType(navaid.type, ['NDB', 'NDB-DME']))
        pushToMap(ndbsByKhz, navaid.frequencyKhz, navaid);
    }
    for (const [airportId, rows] of this.frequenciesByAirportRef) {
      const airport = this.airportsById.get(airportId);
      if (!airport) continue;
      const nearestNdbKm = (khz: number) =>
        Math.min(
          ...(ndbsByKhz.get(khz) ?? []).map((ndb) =>
            haversineKm(
              airport.latitudeDeg,
              airport.longitudeDeg,
              ndb.latitudeDeg,
              ndb.longitudeDeg,
            ),
          ),
        );
      for (const row of rows) {
        const likely = likelyMhz(row, nearestNdbKm);
        if (likely !== undefined) row.likelyMhz = likely;
      }
    }
  }

  private loadNavaids(csv: string): void {
    const lats: number[] = [];
    const lons: number[] = [];

    forEachRow({ text: csv, ...CSV_FILES.navaids }, (r) => {
      const lat = num(r.get('latitude_deg'));
      const lon = num(r.get('longitude_deg'));
      if (lat === undefined || lon === undefined) return;

      const navaid: Navaid = {
        id: reqInt(r.get('id'), 'navaids.id'),
        ident: reqStr(r.get('ident'), 'navaids.ident'),
        name: reqStr(r.get('name'), 'navaids.name'),
        type: reqStr(r.get('type'), 'navaids.type'),
        latitudeDeg: lat,
        longitudeDeg: lon,
        ...compact({
          // Upstream writes -1 for an unknown frequency (closed navaids).
          frequencyKhz: positiveInt(r.get('frequency_khz')),
          elevationFt: int(r.get('elevation_ft')),
          isoCountry: str(r.get('iso_country')),
          dmeFrequencyKhz: positiveInt(r.get('dme_frequency_khz')),
          dmeChannel: str(r.get('dme_channel')),
          dmeLatitudeDeg: num(r.get('dme_latitude_deg')),
          dmeLongitudeDeg: num(r.get('dme_longitude_deg')),
          dmeElevationFt: int(r.get('dme_elevation_ft')),
          slavedVariationDeg: num(r.get('slaved_variation_deg')),
          magneticVariationDeg: num(r.get('magnetic_variation_deg')),
          usageType: str(r.get('usageType')),
          power: str(r.get('power')),
          associatedAirport: str(r.get('associated_airport')),
        }),
      };

      // navaidList index == coordinate index (both arrays grow in lockstep).
      this.navaidList.push(navaid);
      pushToMap(this.navaidIdentIndex, navaid.ident.toUpperCase(), navaid);
      const { split, joined } = tokenizeSearchText(navaid.name, { keepStopwords: true });
      this.navaidNames.push({
        navaid,
        whole: split.join(' '),
        words: joined.length ? split.concat(joined.map(({ token }) => token)) : split,
      });
      lats.push(lat);
      lons.push(lon);

      if (navaid.associatedAirport) {
        const key = navaid.associatedAirport.toUpperCase();
        pushToMap(this.navaidsByAirportIdent, key, navaid);
        // An orphaned ident can still be another airport's IATA or local code.
        const airportId = this.codeIndex.get(key);
        if (airportId !== undefined && this.codeVia.get(key) === 'ident') {
          const airport = this.airportsById.get(airportId);
          const region = this.region(airport?.isoRegion);
          if (region) navaid.airportRegion = region.code;
        }
      }
    });

    const coords = new Float64Array(lats.length * 2);
    for (let i = 0; i < lats.length; i++) {
      coords[i * 2] = lats[i] as number;
      coords[i * 2 + 1] = lons[i] as number;
    }
    this.navaidCoords = coords;
  }

  // ---- Accessors ------------------------------------------------------------

  /**
   * When the bundled OurAirports data was published (ISO 8601 UTC): the mirror's
   * `Last-Modified`, so rebuilding unchanged data keeps it. Null when the data
   * directory has no snapshot.json.
   */
  get dataAsOf(): string | null {
    return this.snapshot?.sourceLastModified ?? null;
  }

  /**
   * Resolve a code (any of IATA/ICAO/GPS/local/ident, case-insensitive) to its
   * airport. Returns the match, which code space hit, and every other airport
   * carrying the same string in any space. Returns `undefined` when no code
   * matches (the tool turns that into `unknown_code`).
   */
  resolveByCode(code: string): CodeResolution | undefined {
    const upper = code.trim().toUpperCase();
    if (upper.length === 0) return;
    const id = this.codeIndex.get(upper);
    if (id === undefined) return;
    const airport = this.airportsById.get(id);
    if (!airport) return;
    return {
      airport,
      resolvedVia: this.codeVia.get(upper) ?? 'ident',
      sharedWith: this.sharedCodeHolders.get(upper) ?? [],
    };
  }

  /**
   * Airports that list `code` in their keywords, in dataset order. Empty when
   * none does or when the code already resolves through `resolveByCode`.
   */
  keywordHolders(code: string): readonly Airport[] {
    return this.keywordCodeIndex.get(code.trim().toUpperCase()) ?? [];
  }

  /** Runways for an airport (by its integer id), or `[]` when it has none. */
  runwaysForAirport(id: number): Runway[] {
    return this.runwaysByAirportRef.get(id) ?? [];
  }

  /** Frequencies for an airport (by its integer id), or `[]` when it has none. */
  frequenciesForAirport(id: number): Frequency[] {
    return this.frequenciesByAirportRef.get(id) ?? [];
  }

  /**
   * Records on any of the channels, by the recorded value or by `likelyMhz` within 0.5 kHz,
   * since some HF channels are half-kHz. Matching roles are grouped before airport selection
   * so multiple roles never duplicate an airport.
   */
  matchingFrequencies(channelsMhz: readonly number[]): ReadonlyMap<number, readonly Frequency[]> {
    const matches = new Map<number, Frequency[]>();
    for (const [id, rows] of this.frequenciesByAirportRef) {
      for (const row of rows) {
        const matched = channelsMhz.some(
          (mhz) =>
            row.frequencyMhz === mhz ||
            // Counted in whole 10 Hz, so 5.4475 and 5.448 are exactly 50 apart.
            (row.likelyMhz !== undefined &&
              Math.abs(Math.round((row.likelyMhz - mhz) * 100_000)) <= 50),
        );
        if (matched) pushToMap(matches, id, row);
      }
    }
    return matches;
  }

  /** Look up a country by alpha-2 code (case-insensitive). */
  country(code: string | undefined): Country | undefined {
    if (!code) return;
    return this.countriesByCode.get(code.toUpperCase());
  }

  /** Look up a region by ISO 3166-2 code (case-insensitive). */
  region(code: string | undefined): Region | undefined {
    if (!code) return;
    return this.regionsByCode.get(code.toUpperCase());
  }

  /**
   * Full-text + faceted airport search. Filters the complete corpus (not a
   * page): AND across terms with exact code matches and forward text prefixes.
   * Applies the country/region facets and the shared `AirportFacets`.
   */
  search(filters: SearchFilters): SearchResult {
    return this.airportSearch.search(filters, this.airportsById.values());
  }

  /**
   * Runway-attribute search across the whole corpus, joined back to airports.
   * Mirrors `search()`'s airport-first filter order: airport-level facets
   * (country/region and the shared `AirportFacets`) narrow the airport set
   * first, then each surviving airport's runways are filtered by
   * surface (substring and class), min length/width, lighting, and the
   * closed-runway flag. Returns one row per runway in traversal order, or
   * nearest-airport order for spatial queries. Longest-first ranking uses
   * that same order to break ties.
   *
   * Sparse thresholds exclude: when `minLengthFt`/`minWidthFt` is set, a runway
   * with an unknown value for that field is dropped, never assumed to pass — the
   * server can't claim a runway meets a threshold it has no data for.
   */
  searchRunways(filters: RunwaySearchFilters): RunwaySearchResult {
    const country = filters.country?.toUpperCase();
    const region = filters.region?.toUpperCase();
    const surfaces = typeof filters.surface === 'string' ? [filters.surface] : filters.surface;
    const fragments = surfaces?.map(foldSurface).filter(Boolean);
    /** Whether each recorded surface qualifies. Runways share a few hundred of them. */
    const surfaceFits = new Map<string, boolean>();
    const classes = filters.surfaceClass && new Set(filters.surfaceClass);
    const { spatial } = filters;
    const airportFacets: AirportFacets = {
      ...filters,
      includeClosed: filters.includeClosedAirports,
    };
    const offset = filters.offset ?? 0;
    const matches: RunwayMatch[] = [];
    type Candidate = { airport: Airport; runway: Runway; distanceKm: number | null; order: number };
    const longestFirst = filters.sort === 'length_desc';
    const page =
      spatial || longestFirst
        ? new RankedPage<Candidate>(filters.limit, offset, (a, b) => {
            if (longestFirst && a.runway.lengthFt !== b.runway.lengthFt) {
              if (a.runway.lengthFt === undefined) return 1;
              if (b.runway.lengthFt === undefined) return -1;
              return b.runway.lengthFt - a.runway.lengthFt;
            }
            return (a.distanceKm ?? 0) - (b.distanceKm ?? 0) || a.order - b.order;
          })
        : undefined;
    let totalMatched = 0;
    let airportCount = 0;

    for (const airport of this.airportsById.values()) {
      if (!passesAirportFacets(airport, airportFacets)) continue;
      if (country && airport.isoCountry?.toUpperCase() !== country) continue;
      if (region && airport.isoRegion?.toUpperCase() !== region) continue;

      const runways = this.runwaysByAirportRef.get(airport.id);
      if (!runways) continue;
      let distanceKm: number | null = null;
      if (spatial) {
        distanceKm = haversineKm(
          spatial.latitude,
          spatial.longitude,
          airport.latitudeDeg,
          airport.longitudeDeg,
        );
        if (distanceKm > spatial.radiusKm) continue;
      }

      const before = totalMatched;
      for (const runway of runways) {
        if (!filters.includeClosedRunways && runway.closed) continue;
        if (filters.lighted !== undefined && runway.lighted !== filters.lighted) continue;
        if (
          filters.minLengthFt !== undefined &&
          (runway.lengthFt === undefined || runway.lengthFt < filters.minLengthFt)
        )
          continue;
        if (
          filters.minWidthFt !== undefined &&
          (runway.widthFt === undefined || runway.widthFt < filters.minWidthFt)
        )
          continue;
        if (classes) {
          const tags = runway.surfaceClasses;
          if (tags.length ? !tags.some((tag) => classes.has(tag)) : !classes.has('unclassified'))
            continue;
        }
        if (fragments) {
          const { surface } = runway;
          if (surface === undefined) continue;
          let fits = surfaceFits.get(surface);
          if (fits === undefined) {
            const folded = foldSurface(surface);
            fits = fragments.some((fragment) => folded.includes(fragment));
            surfaceFits.set(surface, fits);
          }
          if (!fits) continue;
        }
        const order = totalMatched++;
        if (page) page.offer({ airport, runway, distanceKm, order });
        else if (order >= offset && matches.length < filters.limit)
          matches.push({ airport, runway, distanceKm: null, bearingDeg: null });
      }
      if (totalMatched > before) airportCount++;
    }

    if (page) {
      return {
        airportCount,
        matches: page.rows().map(({ airport, runway, distanceKm }) => ({
          airport,
          runway,
          distanceKm,
          bearingDeg: spatial
            ? bearingDeg(
                spatial.latitude,
                spatial.longitude,
                airport.latitudeDeg,
                airport.longitudeDeg,
              )
            : null,
        })),
        totalMatched,
      };
    }
    return { matches, totalMatched, airportCount };
  }

  /** How the place filters of an empty search meet. A runway search counts only airports with runways. */
  placeOverlap(places: PlaceFilters, rows: 'airports' | 'runways') {
    const airports = this.airportsById.values();
    return placeOverlap(
      rows === 'airports'
        ? airports
        : airports.filter((airport) => this.runwaysByAirportRef.has(airport.id)),
      places,
    );
  }

  /**
   * Airports within `radiusKm` of a coordinate, nearest-first by great-circle
   * distance, filtered by the airport facets, capped at `limit`. Each carries
   * its distance and bearing from the query point; `totalMatched` counts every
   * filtered in-radius airport before the cap.
   */
  nearbyAirports(
    lat: number,
    lon: number,
    radiusKm: number,
    limit: number,
    facets: AirportFacets,
    offset = 0,
  ): NearbyAirportsResult {
    const accept = (i: number): boolean => {
      const id = this.airportCoordIds[i];
      if (id === undefined) return false;
      const airport = this.airportsById.get(id);
      return airport !== undefined && passesAirportFacets(airport, facets);
    };
    const { hits, total } = nearest(this.airportCoords, lat, lon, radiusKm, limit, accept, offset);
    return {
      airports: hits.map((h) => {
        const airport = this.airportsById.get(this.airportCoordIds[h.index] as number) as Airport;
        return {
          airport,
          distanceKm: h.distanceKm,
          bearingDeg: bearingDeg(lat, lon, airport.latitudeDeg, airport.longitudeDeg),
        };
      }),
      totalMatched: total,
    };
  }

  /** Navaids within `radiusKm` of a coordinate, nearest-first. */
  nearbyNavaids(
    lat: number,
    lon: number,
    radiusKm: number,
    limit: number,
    filter: Omit<NavaidFilter, 'area'>,
    offset = 0,
  ): NavaidPage<NavaidWithDistance> {
    const geography = navaidGeography(filter);
    const { hits, total } = nearest(
      this.navaidCoords,
      lat,
      lon,
      radiusKm,
      limit,
      (i) => passesNavaidFacets(this.navaidList[i] as Navaid, filter),
      offset,
      geography && ((i) => geography.accept(this.navaidList[i] as Navaid)),
    );
    return {
      ...geography?.omissions,
      navaids: hits.map((h) => {
        const navaid = this.navaidList[h.index] as Navaid;
        return {
          navaid,
          distanceKm: h.distanceKm,
          bearingDeg: bearingDeg(lat, lon, navaid.latitudeDeg, navaid.longitudeDeg),
        };
      }),
      totalMatched: total,
    };
  }

  /** Navaids associated with an airport ident in dataset order. Omit `limit` for all of them. */
  navaidsForAirport(
    ident: string,
    filter: NavaidFilter = {},
    limit = Number.POSITIVE_INFINITY,
    offset = 0,
  ): NavaidPage {
    return navaidPage(
      this.navaidsByAirportIdent.get(ident.toUpperCase()) ?? [],
      filter,
      limit,
      offset,
    );
  }

  /** Page through the exact ident's holders, in dataset order when it matches as typed. */
  navaidsByIdent(ident: string, filter: NavaidFilter, limit: number, offset = 0): NavaidPage {
    const match = (text: string) => [this.navaidIdentIndex.get(text.trim().toUpperCase()) ?? []];
    return typedNavaidPage(ident, match, filter, limit, offset);
  }

  /** Require every word prefix, whole names first, preserving source order within each match tier. */
  navaidsByName(name: string, filter: NavaidFilter, limit: number, offset = 0): NavaidPage {
    const match = (text: string) => {
      const { split } = tokenizeSearchText(text, { keepStopwords: true });
      if (!split.length) return [];
      const whole = split.join(' ');
      const terms = [...new Set(split)];
      const exact: Navaid[] = [];
      const partial: Navaid[] = [];
      for (const entry of this.navaidNames) {
        if (entry.whole === whole) exact.push(entry.navaid);
        else if (terms.every((term) => entry.words.some((word) => word.startsWith(term))))
          partial.push(entry.navaid);
      }
      return [exact, partial];
    };
    return typedNavaidPage(name, match, filter, limit, offset);
  }

  /** Page through the whole dataset in source order when the filter is the only anchor. */
  filterNavaids(filter: NavaidFilter, limit: number, offset = 0): NavaidPage {
    return navaidPage(this.navaidList, filter, limit, offset);
  }

  /**
   * List countries present in the dataset (with airport counts), optionally
   * filtered by country and continent together, optionally with their regions nested.
   */
  listCountries(
    continent: string | undefined,
    includeRegions: boolean,
    countryCode?: string,
  ): CountrySummary[] {
    const cont = continent?.toUpperCase();
    const out: CountrySummary[] = [];

    for (const country of this.countriesByCode.values()) {
      if (countryCode && country.code.toUpperCase() !== countryCode.toUpperCase()) continue;
      if (cont && country.continent?.toUpperCase() !== cont) continue;
      const summary: CountrySummary = {
        code: country.code,
        name: country.name,
        ...(country.continent && { continent: country.continent }),
        airportCount: this.airportCountByCountry.get(country.code.toUpperCase()) ?? 0,
      };
      if (includeRegions) summary.regions = this.regionsForCountry(country.code);
      out.push(summary);
    }

    out.sort((a, b) => a.name.localeCompare(b.name));
    return out;
  }

  private regionsForCountry(countryCode: string): RegionSummary[] {
    const cc = countryCode.toUpperCase();
    const regions: RegionSummary[] = [];
    for (const region of this.regionsByCode.values()) {
      if (region.isoCountry?.toUpperCase() !== cc) continue;
      regions.push({
        code: region.code,
        name: region.name,
        airportCount: this.airportCountByRegion.get(region.code.toUpperCase()) ?? 0,
      });
    }
    regions.sort((a, b) => a.name.localeCompare(b.name));
    return regions;
  }
}

/** Checked before geography, whose omission counts cover only aids that pass here. */
function passesNavaidFacets(navaid: Navaid, { type, frequencyKhz }: NavaidFilter): boolean {
  if (type && !matchesType(navaid.type, type)) return false;
  return (
    frequencyKhz === undefined ||
    navaid.frequencyKhz === frequencyKhz ||
    navaid.dmeFrequencyKhz === frequencyKhz
  );
}

/** Count only in-scope records of unknown region, never known non-matches. */
function navaidGeography({ country, region }: NavaidFilter) {
  if (!country && !region) return;
  const omissionCountry = country ?? region?.isoCountry?.toUpperCase();
  const omissions = { missingRegionCount: 0, missingCountryCount: 0 };
  return {
    omissions,
    accept(navaid: Navaid) {
      const code = navaid.isoCountry?.toUpperCase();
      if (country && code !== country) {
        if (!code && (!region || navaid.airportRegion === region.code))
          omissions.missingCountryCount++;
        return false;
      }
      if (!region) return true;
      if (!navaid.airportRegion && omissionCountry && code === omissionCountry)
        omissions.missingRegionCount++;
      return navaid.airportRegion === region.code;
    },
  };
}

/** Filter in the given order, counting every match and keeping one page. */
function navaidPage(
  all: readonly Navaid[],
  filter: NavaidFilter,
  limit: number,
  offset: number,
): NavaidPage {
  const { area } = filter;
  const geography = navaidGeography(filter);
  const navaids: Navaid[] = [];
  let totalMatched = 0;
  for (const navaid of all) {
    if (!passesNavaidFacets(navaid, filter)) continue;
    if (
      area &&
      haversineKm(area.latitudeDeg, area.longitudeDeg, navaid.latitudeDeg, navaid.longitudeDeg) >
        area.radiusKm
    )
      continue;
    if (geography && !geography.accept(navaid)) continue;
    const order = totalMatched++;
    if (order >= offset && navaids.length < limit) navaids.push(navaid);
  }
  return { navaids, totalMatched, ...geography?.omissions };
}

/**
 * Page through the tiers `match` finds for a name or ident as typed. When it finds
 * none, match again without the type words and put the types they name first in each tier.
 */
function typedNavaidPage(
  text: string,
  match: (text: string) => readonly (readonly Navaid[])[],
  filter: NavaidFilter,
  limit: number,
  offset: number,
): NavaidPage {
  const typed = match(text).flat();
  const query = typed.length ? undefined : splitTypeWords(text);
  if (!query) return navaidPage(typed, filter, limit, offset);
  const named = ({ type }: Navaid) => Number(query.types.has(type));
  const tiers = match(query.rest).map((tier) => tier.toSorted((a, b) => named(b) - named(a)));
  return { ...navaidPage(tiers.flat(), filter, limit, offset), ignoredWords: query.ignored };
}

// --- Init/accessor pattern ---

let _service: AirportDataService | undefined;

/**
 * Construct the service (resolving the data dir from config or the bundled
 * default). Call `load()` on the returned instance during `setup()`.
 */
export function initAirportDataService(_config: AppConfig): AirportDataService {
  const dataDir = getServerConfig().dataDir ?? resolveBundledDataDir();
  _service = new AirportDataService(dataDir);
  return _service;
}

export function getAirportDataService(): AirportDataService {
  if (!_service) {
    throw new Error(
      'AirportDataService not initialized — call initAirportDataService() in setup()',
    );
  }
  return _service;
}
