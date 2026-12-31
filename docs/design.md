# ourairports-mcp-server — Design

Global aviation reference data (airports, runways, navaids, radio frequencies) from the public-domain OurAirports dataset, served offline from a bundled on-disk index. Zero runtime API dependency: no key, no rate limit, no upstream outage.

## MCP Surface

### Tools

| Name | Description | Key Inputs | Annotations |
|:-----|:------------|:-----------|:------------|
| `ourairports_search_airports` | Search exact airport codes, names, place qualifiers, keywords, and facets; return ranked summaries with recorded aliases. | `query`, `continent`, `country`, `region`, `type`, `frequency_mhz`, `scheduled_service`, `min_elevation_ft`, `max_elevation_ft`, `include_closed`, `limit` (ceiling 100), `offset` | `readOnlyHint: true`, `openWorldHint: false` |
| `ourairports_search_runways` | Cross-airport runway filters with optional longest-first ordering or proximity to airport coordinates. One row per runway and a distinct airport count. | Airport facets (`continent`, `country`, `region`, `type`, `scheduled_service`, `min_elevation_ft`, `max_elevation_ft`, `include_closed_airports`) and runway facets; optional `sort: "length_desc"`; `surface` substrings and `surface_class` categories, optional `airport_code` or `latitude` + `longitude` with `radius_km` (1–20,016, default 100); `limit` (ceiling 100), `offset` | `readOnlyHint: true`, `openWorldHint: false` |
| `ourairports_get_airport` | Full record for one airport resolved by any code (IATA / ICAO / GPS / local / OurAirports ident), with its runways and radio frequencies inline and its associated navaids on request. Optional distance and bearing from a second airport. | `code` (string, aliases `ident`, `airport_code`, `airportIdent`), `distance_from`, `include` (array of `runways`/`frequencies`/`navaids`, default runways and frequencies) | `readOnlyHint: true`, `openWorldHint: false` |
| `ourairports_find_airports` | Airports nearest a coordinate pair or airport, with filtered totals, distance, and true bearing. | `airport_code` or `latitude` + `longitude`, `frequency_mhz`, `radius_km` (1–20,016, default 100), `type`, `scheduled_service`, `include_closed`, `limit` (ceiling 50), `offset` | `readOnlyHint: true`, `openWorldHint: false` |
| `ourairports_find_navaids` | Navaids near a coordinate, serving an airport, matching a name or exact ident, or selected by geography or frequency. Frequencies, service-volume fields, and positions in every mode, with distance and bearing from the query point or airport reference point. | Coordinates, `airport_code` (alias `airportIdent`), `ident`, `name`, or geography or `frequency_khz` alone. `country`, `region` and `frequency_khz` can narrow any mode. Optional `radius_km` (1–20,016, defaults to 100 for coordinates, unrestricted for an airport, ignored with a notice in every other mode), `type`, `limit` (ceiling 50), `offset` | `readOnlyHint: true`, `openWorldHint: false` |
| `ourairports_list_countries` | Countries and optional nested regions with airport counts. The lookup table for valid country/region filters on airport, runway, and navaid searches. Country and continent combine as AND; unscoped regions remain accepted but return the entire table. | `country` (two letters, optional), `continent` (enum, optional), `include_regions` (bool, default false) | `readOnlyHint: true`, `openWorldHint: false` |

**Tool count: 6.** All read-only, all local queries against the bundled index. No write tools, no destructive operations, no auth.

### Resources

| URI Template | Description | Pagination |
|:-------------|:------------|:-----------|
| `airport://{code}` | Single airport record by any code (IATA / ICAO / GPS / local / ident), runways and frequencies inline. Stable-URI twin of `ourairports_get_airport` for clients that inject resource context. | None (single record) |
| `skill://ourairports-guide/SKILL.md` | Caller guide for ambiguous identifiers and airport, navaid, and runway workflows; listed by the MCP skills extension, with the `skill://{+path}` template. | None |

The resource is a convenience mirror of `ourairports_get_airport`; the full surface is reachable from tools alone (tool-only clients lose nothing). No `list()` — enumerating 85k airports as a resource list is an exhaustive dump, not a discovery aid; discovery is `ourairports_search_airports`.

### Prompts

None. This is a data/lookup server with no recurring multi-step interaction pattern worth templating.

## Overview

ourairports-mcp-server is the **static aviation reference layer** for the fleet's aviation cluster. The live servers — `aviation-weather-mcp-server` (METAR/TAF by ICAO), and prospective `opensky` (live positions) — answer *what is happening*; they don't carry *what exists*: the catalog of airports, their codes, runways, and radio frequencies. This server is that catalog, and the resolver the live servers ground against ("what's the ICAO for SEA?", "nearest airport to 47.6,-122.3?", "runway length at KJFK?").

It wraps no live API. The entire OurAirports dataset — every airport, runway, navaid, and frequency worldwide — is dedicated to the **public domain** and published as flat CSVs. Those CSVs are built into a bundled on-disk index at image-build time; at request time every tool is a local query. The result is the cleanest possible hostable server: no API key, no rate limit, no upstream dependency to inherit an outage from.

**Audience:** pilots and flight-sim users; aviation, logistics, and travel tooling; and agents resolving airport codes or grounding a coordinate in the nearest airport.

## Requirements

- **Offline / zero runtime API.** All data ships in the deployed artifact. No network calls on any tool path.
- **Code resolution across five identifier spaces.** Airports carry IATA (3-letter, ~9.1k of 86.4k have one), ICAO (4-letter, ~10.7k), GPS code (~44k), local code (~36k), and the OurAirports `ident` (universal PK-like string, often == ICAO or GPS). `ourairports_get_airport` accepts any and disambiguates; absence of a code (e.g. no IATA for a small field) is surfaced explicitly, never a 404.
- **Geospatial nearest-neighbour.** `ourairports_find_airports` and the coordinate mode of `ourairports_find_navaids` rank by great-circle (haversine) distance over bundled coordinates.
- **Data hygiene.** OurAirports is community-edited and includes `closed` airports (13,688 of 86,389 in the 2026-11-25 snapshot) and fine-grained `type` values (`large_airport` → `seaplane_base` → `balloonport`). Closed airports are filtered by default and opt-in via `include_closed`; `type` is an exposed filter, and `type: "closed"` selects closed airports without the opt-in.
- **Honest sparsity.** Missing upstream fields (no IATA, no elevation, null runway dimensions) are reported as unknown, never fabricated. Capped lists disclose truncation.
- **No auth, no rate limit, no secrets.** Single-tenant; `STORAGE_PROVIDER_TYPE` defaults to in-memory and is unused on the data path.
- **License.** Public domain (verified 2026-06-02 at ourairports.com/data: "All data is released to the Public Domain"). Bundling and redistribution unrestricted; attribution requested but not required. A `## Attribution` README line credits OurAirports as a courtesy.

## Services

| Service | Wraps | Used By |
|:--------|:------|:--------|
| `airport-data` | The bundled on-disk index built from the six OurAirports CSVs (airports, runways, navaids, airport-frequencies, countries, regions) and the airport edit dates. Owns load-on-`setup()`, the in-memory indices, code resolution, full-text search, runway search, and the haversine nearest-neighbour scan. | All six tools + the `airport://` resource |

Single service — this is a server-as-source-of-truth, not an external-API wrapper, so the resilience table (retry/backoff/parse-classification) does not apply. There is no upstream to retry at request time. The design questions are state-shape and load, covered in Design Decisions.

**Service internals (indices built once at `setup()`):**

| Index | Shape | Backs |
|:------|:------|:------|
| `airportsById` | `Map<number, Airport>` keyed on `id` | runway/frequency/navaid joins |
| `codeIndex` | `Map<string, number>` — uppercased IATA, ICAO, GPS, local, and ident → `id` (multiple keys per airport). Built in global priority passes: ident → icao_code → iata_code → gps_code → local_code; higher-priority codes are never overwritten. A parallel `sharedCodeHolders` map lists, for each code string carried by more than one airport, every other airport and the spaces it carries it in. See collision analysis in Design Decisions. | `ourairports_get_airport`, `airport://{code}`, `ourairports_find_navaids` airport mode |
| `keywordCodeIndex` | `Map<string, Airport[]>`: uppercased code-like keywords that no code field carries → every airport listing them, in dataset order. Entries split on commas and semicolons, as for ranking and place labels. Built after `codeIndex`. 7,574 keys on the 2026-12-31 snapshot, at most nine airports each (`NYC`). | the `unknown_code` error of every airport-code input |
| `runwaysByAirportRef` | `Map<number, Runway[]>` keyed on `airport_ref` (int, joins to airports.`id`) | inline runways |
| `frequenciesByAirportRef` | `Map<number, Frequency[]>` keyed on `airport_ref` (int, joins to airports.`id`). Note: frequency field is `frequency_mhz` (e.g., 122.9). `likelyMhz` is filled once at load, after the navaids. | detail and `frequency_mhz` searches |
| `navaidsByAirportIdent` | `Map<string, Navaid[]>` keyed on `associated_airport` (string, joins to airports.`ident`). Only populated for navaids where `associated_airport` is non-empty — roughly 67% of records. | navaids-by-airport mode, `get_airport` navaids |
| `navaidIdentIndex` | Uppercased navaid ident → all holders in CSV order. The airport association is not required. | navaid ident mode |
| `navaidNames` | Normalized words and whole names in source order, including unassociated aids. | navaid name mode |
| `airportCoords` / `navaidCoords` | Flat latitude and longitude pairs aligned with airport ids or navaid rows. | nearest-neighbour scans |
| `countriesByCode` / `regionsByCode` | `Map<string, …>`. countries.csv has no `iso_country` column — its PK `code` is the alpha-2 itself. regions.csv has an additional `local_code` column (short regional code, e.g. `WA` for `US-WA`) — index but don't surface in output. | `ourairports_list_countries`, region/country name enrichment |
| text search | Lowercased Unicode tokens from names, municipalities, and keywords, with Latin folding, alternative spellings, joined apostrophe words, joined initials and separate place labels. Ranking reads the ordered tokens of the name, the municipality and, for large and medium airports with scheduled service, each keyword entry. | `ourairports_search_airports` `query` |

## Config

| Env Var | Required | Description |
|:--------|:---------|:------------|
| `OURAIRPORTS_DATA_DIR` | No | Directory holding the six CSV files, `airport-edits.csv` and `snapshot.json`. Defaults to a bundled `data/` path inside the package. Overridable for a custom/newer data drop; a drop without `snapshot.json` reports `dataAsOf: null`, a malformed one fails startup, and a drop without `airport-edits.csv` reports `lastUpdated: null`. Each CSV must include its structural headers even when it has no data rows. |
| `OURAIRPORTS_DEFAULT_SEARCH_LIMIT` | No | Default result cap for `search`/`find` tools when the caller omits `limit`. Default 20. |
| `OURAIRPORTS_CLAMP_LIMITS` | No | Default true: explicit positive integer limits above a tool ceiling clamp with a notice, request log, and counter. False restores strict validation and advertises the ceiling. |

No API keys, base URLs, or auth config. The data path needs no runtime configuration in the common case.

## Implementation Order

1. **Config + server setup** — `src/config/server-config.ts`, `createApp({ name: 'ourairports-mcp-server', title: 'ourairports-mcp-server', … })`, ingest pipeline wired so `data/` exists before `setup()` (see Design Decisions: ingest).
2. **`airport-data` service** — CSV parse on `setup()`, build the indices table above, expose typed accessors: `resolveByCode`, `search`, `searchRunways`, `nearbyAirports`, `nearbyNavaids`, `navaidsForAirport`, `navaidsByIdent`, `navaidsByName`, `filterNavaids`, `listCountries`. Types in `services/airport-data/types.ts`.
3. **Read-only tools** — `ourairports_list_countries` → `ourairports_get_airport` → `ourairports_search_airports` → `ourairports_search_runways` → `ourairports_find_airports` → `ourairports_find_navaids`.
4. **Resource** — `airport://{code}`, delegating to the same service accessor as `ourairports_get_airport`.
5. **Prompts** — none.

Each step is independently testable: the service has unit tests over a fixture CSV slice; each tool tests against `createMockContext()` with the service initialized from the fixture.

## Domain Mapping

Six CSVs from `davidmegginson.github.io/ourairports-data/`, served as `text/csv` (verified live 2026-06-13). Row counts and file sizes in the tables below are the bundled 2026-11-25 snapshot (decimal MB). The join graph is the design's backbone.

| File | Data rows | Size | Primary key | Joins out |
|:-----|----------:|-----:|:------------|:----------|
| `airports.csv` | 86,389 | 12.8 MB | `id` (int) | — (the hub) |
| `runways.csv` | 48,449 | 3.98 MB | `id` | `airport_ref` → airports.`id`; `airport_ident` → airports.`ident` |
| `navaids.csv` | 11,008 | 1.5 MB | `id` | `associated_airport` → airports.`ident` (nullable) |
| `airport-frequencies.csv` | 30,403 | 1.3 MB | `id` | `airport_ref` → airports.`id`; `airport_ident` → airports.`ident` |
| `countries.csv` | 249 | 24.6 KB | `code` (alpha-2) | airports.`iso_country` → countries.`code` |
| `regions.csv` | 3,987 | 485 KB | `code` (e.g. `US-WA`) | airports.`iso_region` → regions.`code`; regions.`iso_country` → countries.`code` |

A seventh bundled file, `airport-edits.csv` (`id,last_updated`, 2.8 MB), is derived at build time from `https://ourairports.com/airports.csv` and joins to airports.`id`.

**Total: ~180k rows, ~20 MB raw CSV.** Built artifact (parsed objects + indices) is held in memory; estimated 60–120 MB resident, trivially within a container's footprint.

**airports.csv columns (verified against live CSV — column order matters for CSV parsers):** `id, ident, type, name, latitude_deg, longitude_deg, elevation_ft, continent, iso_country, iso_region, municipality, scheduled_service, icao_code, iata_code, gps_code, local_code, home_link, wikipedia_link, keywords`.

Note: the OurAirports data dictionary page lists gps_code before icao_code/iata_code, but the actual live CSV reverses that order (icao_code col 13, iata_code col 14, gps_code col 15). Always parse by column name (header row), not position.

**runways.csv columns:** `id, airport_ref, airport_ident, length_ft, width_ft, surface, lighted, closed, le_ident, le_latitude_deg, le_longitude_deg, le_elevation_ft, le_heading_degT, le_displaced_threshold_ft, he_ident, he_latitude_deg, he_longitude_deg, he_elevation_ft, he_heading_degT, he_displaced_threshold_ft`.

**navaids.csv columns:** `id, filename, ident, name, type, frequency_khz, latitude_deg, longitude_deg, elevation_ft, iso_country, dme_frequency_khz, dme_channel, dme_latitude_deg, dme_longitude_deg, dme_elevation_ft, slaved_variation_deg, magnetic_variation_deg, usageType, power, associated_airport`. Note `usageType` and `power` are camelCase (not snake_case). The `filename` column is an OurAirports internal slug — ignore in output.

**airport-frequencies.csv columns:** `id, airport_ref, airport_ident, type, description, frequency_mhz`. Frequency is in MHz (e.g., 122.9), not kHz.

**countries.csv columns:** `id, code, name, continent, wikipedia_link, keywords`. No `iso_country` column — the `code` field IS the alpha-2 country code (the PK). The `continent` column uses 2-letter codes (AF, AN, AS, EU, NA, OC, SA).

**regions.csv columns:** `id, code, local_code, name, continent, iso_country, wikipedia_link, keywords`. The `local_code` is a short regional identifier without country prefix (e.g., `WA` for `US-WA`). Index `local_code` only if needed for lookup; don't surface it in output where `code` (the ISO 3166-2 form) is unambiguous.

**Code-field population (drives resolution design):**

| Field | Populated | Note |
|:------|----------:|:-----|
| `ident` | 86,389 (all) | OurAirports internal id-string; the only universal key. Often == `icao_code` or `gps_code`. |
| `gps_code` | 44,461 | |
| `local_code` | 36,172 | National code (e.g. FAA `LID`). |
| `icao_code` | 10,743 | True 4-letter ICAO; many small fields lack one. |
| `iata_code` | 9,053 | 3-letter; rarest. Small fields/heliports usually have none. |

For a US small airport the row is `ident == gps_code == local_code` with empty ICAO and IATA (verified: `00AA`, `00AK`). This is why resolution must try all five fields and why "no IATA" is a reported attribute, not an error.

**Airport type enum (verified, all 7 values):** `small_airport` (42,787), `heliport` (23,296), `closed` (13,688), `medium_airport` (4,108), `seaplane_base` (1,274), `large_airport` (1,174), `balloonport` (62). Note `closed` is a `type` value, not a separate boolean column — without a `type` filter, `include_closed: false` drops rows where `type == "closed"`; `type: "closed"` selects them on its own.

**Navaid type enum (verified, all 7 values):** `NDB` (6,609), `VOR-DME` (2,601), `VORTAC` (744), `TACAN` (442), `VOR` (308), `DME` (167), `NDB-DME` (137). Both compound types (`VOR-DME`, `NDB-DME`) must be in the `type` filter enum — `VOR-DME` is the 2nd most common type.

**Nouns × operations:**

| Noun | Operations | Exposure |
|:-----|:-----------|:---------|
| Airport | search, get-by-code, find near coordinates or another airport | `search_airports`, `get_airport`, `find_airports` |
| Runway | get (per airport), search (across airports) | inline in `get_airport`; `search_runways` for cross-airport attribute search (see Design Decisions) |
| Frequency | List an airport’s channels or find airports that use a channel | `get_airport`, `search_airports`, `find_airports` |
| Navaid | find near a coordinate, list for one airport, find by name, ident or frequency, filter by country, associated airport region or frequency | `find_navaids` (six modes); inline in `get_airport` on request |
| Country / Region | list | `list_countries` |

## Workflow Analysis

All six tools query local indices. Two common paths are shown below.

`ourairports_get_airport` (code → full record):

| # | Step | Source |
|:--|:-----|:-------|
| 1 | Uppercase `code`, look up in `codeIndex` → `id` | in-memory map |
| 2 | Fetch `Airport` from `airportsById` | in-memory map |
| 3 | If `include` ⊇ runways: `runwaysByAirportRef.get(id)` | in-memory map |
| 4 | If `include` ⊇ frequencies: `frequenciesByAirportRef.get(id)` | in-memory map |
| 5 | If `include` ⊇ navaids: `navaidsByAirportIdent.get(ident)`, measured from the airport reference point | in-memory map |
| 6 | Enrich `iso_country`/`iso_region` with country/region names | in-memory maps |
| 7 | If `distance_from` is set, resolve the origin independently and measure from it to the destination | `codeIndex`, `geo.ts` |
| — | No match in `codeIndex` → `unknown_code` error, recovery hint: "Try `ourairports_search_airports` with a partial name or municipality". When `keywordCodeIndex` lists the code, the message and `keywordMatches` name the airports and the hint is "Pass the ident of the intended airport." | `keywordCodeIndex` |
| — | Runways, frequencies or navaids absent (small fields often have none) → return empty array, not an error. Never omit the field. | — |
| — | `include` omits a relation from the request → its array is still present but empty (per the row above); the response's `included` field lists which relations were actually requested, so callers can tell an omitted relation (not in `included`) from a genuinely empty one (in `included` with an empty array) | — |
| — | Code carried by more than one airport → `resolutionNote` names the selected airport, says when it is closed, names every other holder (name, ident, country, closure, code spaces) and says whether priority or dataset row order picked the result; the caller passes the intended airport's `ident`, which always resolves to itself | `sharedCodeHolders` |

`ourairports_find_airports` (search point → ranked airports)

| # | Step | Source |
|:--|:-----|:-------|
| 1 | Resolve an airport code or validate the coordinate pair | `searchOrigin`, input schema |
| 2 | Linear haversine scan over `airportCoords`, filter by the airport facets (`type`, `scheduled_service`, `frequency_mhz`, `include_closed`), keep within `radius_km` | `Float64Array` |
| 3 | Count all filtered hits; retain at most `offset + limit` ranked candidates and select the requested page | `RankedPage` |
| 4 | Hydrate page ids to summary records, attach `distanceKm` and `bearingDeg` | `airportsById` |
| — | Rows after this page → `nextOffset`, `truncated`/`shown`/`cap`, and continuation guidance for the same query | — |
| — | Empty within radius → empty result with a notice; suggest widening only below the global ceiling | — |
| — | Offset beyond a nonempty match set → empty page with its positive total and offset guidance | — |

Step 2's linear scan over 85k coordinate pairs takes a few milliseconds on a `Float64Array`; no spatial index needed (see Design Decisions: geospatial).

## Design Decisions

**Data source — the GitHub-published CSV mirror, not the live ourairports.com API.** OurAirports has no query API; the canonical distribution *is* the CSV set, published daily at `davidmegginson.github.io/ourairports-data/` (confirmed in the mirror README, "updated daily"). Six files, ~19.9 MB total (verified 2026-06-13). The data README explicitly asks for no PRs — edits flow through ourairports.com accounts into the daily dump — so the GitHub artifact is the authoritative download.

**License — public domain, bundling is clean.** Verified 2026-06-02 at ourairports.com/data: "All data is released to the Public Domain." No redistribution limit, no attribution obligation, no anti-AI/anti-redistribution clause (the page explicitly OKs building a competing site). Factual data (codes, coordinates) is largely uncopyrightable regardless. A README attribution line is a courtesy, not a requirement. This clears the trap that blocks bundling some other community datasets.

**Ingest — fetch-and-build at image-build time, bundled into the artifact; not fetched at runtime.** A build script (`scripts/build-data.ts`, run before `bun run build` / in the Docker build stage) downloads the six CSVs from the GitHub mirror and OurAirports' own airport file for its edit dates, parses and validates them, and writes a normalized `data/` payload into the package. The server loads that bundled payload on `setup()` — never the network. This keeps "zero runtime API" literally true and makes the image self-contained and reproducible. Each image build fetches the mirror's current snapshot, while the npm package and `.mcpb` bundle carry the `data/` bundled where the release was cut; nothing rebuilds on a schedule, so the data is as fresh as the last build. Staleness between builds is acceptable for reference data that changes slowly. `OURAIRPORTS_DATA_DIR` lets an operator point at a fresher local drop without rebuilding.

**Snapshot date — `dataAsOf` dates the content, not the build.** `scripts/build-data.ts` writes `data/snapshot.json` beside the CSVs: `sourceLastModified` (the latest of the six files' `Last-Modified`; one deploy stamps them within seconds of each other, and the mirror deploys once a day) and `fetchedAt` (the build clock), both ISO 8601 UTC. A fetch where a response lacks the header, or whose six values span more than ten minutes, fails before writing, so a bundle never mixes two mirror deploys. `--check` requires a valid record, and `prepublishOnly` runs it, so a package cannot publish undated data. The service reads the record at `setup()` and logs both timestamps; every tool result carries `sourceLastModified` as `dataAsOf` through its `enrichment` block, and `airport://{code}` adds it to its output. A data directory without the file reports `null`, never a guessed date; a malformed file fails startup. Decision: date the publication, not the fetch — every artifact built from one deploy reports the same value, rebuilding unchanged data signals no refresh, and a stalled mirror stays visible. File modification times change with every install or image build. The site's airport file sends no `Last-Modified`, so it takes no part in the date check.

**Edit dates: `lastUpdated` dates one version of a record.** The mirror omits `last_updated`, so `build:data` reads it from `https://ourairports.com/airports.csv` and bundles only `id,last_updated` (2.8 MB instead of 16 MB). The hosts publish separately and the site's copy can be a day old, so a date is kept only when the airport's row is equal in all 18 shared columns. A date taken from another version would look just as valid. Decision: a failed download fails the build, because an image that lost the field would be indistinguishable from unknown dates. More than 1% of airports without a date also fails it, which turns a format change upstream into an error. A single blank date does not. The date can miss runway and frequency edits.

**Backend — in-memory indices, NOT MirrorService/SQLite, NOT DataCanvas.** Three options weighed against the skill's "Mirror a bulk upstream" tiering:
- *DataCanvas* — rejected. This is a discovery/lookup surface (resolve a code → drill into one record, or rank by distance), not analytical rows an agent runs `GROUP BY`/`JOIN` SQL over. The skill gates canvas on *analytical shape, not size*; a categorical search/lookup surface doesn't qualify regardless of row count. Emitting a `canvas_id` would also require a paired `dataframe_query` tool that has no purpose here.
- *MirrorService (embedded SQLite + FTS5)* — rejected for this corpus. The skill's tiering puts ≲ tens of thousands of rows in the in-memory tier and 10⁴–10⁷ in the SQLite tier; airports (86.4k) sits just over that boundary, but MirrorService's reason for existing is a *large or slow upstream API queried far more than it changes, synced incrementally on a schedule* (cursor/checkpoint state machine, init-vs-refresh, live fallback while cold). None of that applies: there is no per-request API, the whole corpus is a 20 MB static download already rebuilt wholesale at image time, and SQLite on the data path is unavailable on Cloudflare Workers (which this server is otherwise portable to). The cursor/checkpoint machinery would be dead weight against a bulk file replace.
- *In-memory indices built once on `setup()`* — chosen. ~178k parsed rows fit comfortably in memory (~60–120 MB). Every access pattern is an O(1) map lookup or a single O(n) scan over 85k coordinates (a few milliseconds). It is the simplest backend that serves the surface, has zero extra dependency, and is the only one that stays Workers-portable. The dataset is replaced wholesale at build time, so there is nothing to sync incrementally — the entire premise of a mirror's state machine is absent.

**Geospatial — a coordinate scan with bounded page selection.** The scan counts every filtered match while `RankedPage` retains at most `offset + limit` candidates. Distance ties keep coordinate-index order, so pages are stable within a snapshot. The 20,016 km ceiling reaches the entire globe; the haversine intermediate is clamped to its mathematical domain to keep antipodal results finite. Spatial runway search uses parent-airport coordinates because runway-end geometry can be absent, and ties preserve runway traversal order.

The origin for airport and runway proximity is either a coordinate pair or an airport reference point. Only runway search can omit both. The same resolver handles `distance_from` in airport detail. Its independent resolution note disambiguates the origin even if the destination also has a shared code. Pair distances use the existing 6,371.0088 km sphere. Coincident or antipodal points and polar origins have no unique initial bearing, so `distanceFrom.bearingDeg` is null there.

**Offset continuation over an immutable snapshot.** Ranked queries retain only the needed prefix; unranked queries skip matching rows before the requested window. Totals always count the full filtered set. `nextOffset` advances by returned row count and is omitted on final and past-end pages. Narrowing a radius cannot recover omitted farther rows, so continuation keeps the query unchanged. Explicit over-cap positive integer limits clamp by default with one notice, request log, and `ourairports.limit.clamped` counter increment; `OURAIRPORTS_CLAMP_LIMITS=false` restores strict rejection.

**Airport text and code search remain additive.** The search index retains native-script letters and meaningful combining marks. Straight and curly single quotes, modifier letter apostrophes, ʻokina, grave and spacing acute marks within words support both joined and ordered split terms. The spacing acute must fold before NFKD because it decomposes to a space and combining mark. Full equality in the five code spaces qualifies code holders, including whole hyphenated codes. Text keeps token AND and forward prefixes, except for airport words (below). Name alternatives (`intl`, `rgnl`, `muni`, `fld`, `mem`, `ft`, `mt`, and two-way `st`/`saint` and `ste`/`sainte`) each add one exact indexed form beside the literal token, so existing matches remain reachable; `ft` and `mt` stay one-way because their reverse would add only a few corpus-wide matches, several of them unrelated `MT` abbreviations (Matera, Mato Grosso). The name boost compares tokens, not raw strings: the query's tokens appearing consecutively in the name (each may be its alternative, the last a forward prefix) earn +10, and the whole name +30, so a mid-word substring such as `port` in "Airport" earns nothing. Runs of two or more single capitals (`O.R.`, `V. C.`) also index as one word at the position of their letters. Decision: initials join on the data side only, and only capitals, because lowercase single letters are connecting words (`Norte e Sul`). Queries are never joined, so `D.C.` stays two letters as text and reads as the code only in last place. Tokenizing folds the Latin letters NFKD leaves whole (ł, ø, ı, đ, ð, þ, æ, œ, ß, ə, ᵫ, ŧ, ħ) to ASCII, so a word is never split at one: `lodz` reaches Łódź, and `st` no longer matches the fragment of Røst. Each distinct query token and code is matched once, so matching work per call grows with the distinct tokens and codes in the query; ranking still reads every token in query order.

Stopwords drop as standalone words. Inside a word such as `Xi'an` the split form needs both parts, because matching only `xi` admits unrelated names. A whole query like `THE` or `AND` can still be an exact code. Return just its holders. Other tokenless queries keep the no-searchable-terms notice. Indexing `ae`, `oe`, `ue` and `aa` variants beside the ordinary fold preserves their position in a name without changing what a plain query means.

**Place qualifiers.** A suffix may match a region, a country or both. Try the literal query as well, so `Mount Washington` can name a place in New Hampshire. Match the remaining terms against airport text and codes. Require at least one meaningful term and count each airport once across interpretations, at the best rank of the readings it matches. Explicit geographic facets still constrain every reading. A label is the recorded name, the name as its administrative words come off (`Guangdong Province`, `County Cork`), each side of "and", the text around and inside parentheses, or a keyword entry over two letters. Two- and three-letter codes also match dotted or spaced. Two-letter keywords are skipped because they are codes that belong to other places (`SC` is recorded for Sicily).

**Airport words are optional, kinds of field are not.** People say "airport" whatever the record says, so `airport-words.ts` lists it in several languages and the query is also read without it and a connector after it. `field` and `base` tell records apart, so they stay required. A heliport or balloonport does not match a shortened reading. "International" is optional too, except as the first word without an airport word after it (`International Falls`): on the 2026-12-28 snapshot, requiring it left `<city> international airport` with no result for 1,859 of the 3,085 cities with a large or medium airline airport. A record without the word is no worse a match, so Porto leads Porto Alegre, whose record has it. The word only breaks a tie: `Buenos Aires international` leads with Ezeiza International Airport and not Aeroparque Jorge Newbery. A connector can open a name instead: `airport Del Norte` leads with the airport of that name, and after an English word a town counts too (`airport De Kalb`), while after a Romance one it does not, because `aeropuerto de León` is not De Leon, Texas. An article after a connector is optional (`aeropuerto de la Ciudad de México`), but an airport found only without it ranks like one found only by a place.

**A one-word code query leads with its code holders and its city's airports.** When the whole query is one exact code, its code holders and the airports whose municipality contains it as whole tokens form a leading tier; airports that carry it only in their name stay outside. A reading with a place after the word (`HFD, US`) admits only the holders. Within the tier, only IATA equality adds +50, and a municipality holder wins a score tie against a code-only holder. Decision: municipality, not name, joins the tier, because name tokens include person names and generic words (Lech Wałęsa, Gago Coutinho) that would displace the code's own holder; the ICAO bonus is dropped because it kept small ICAO holders (`kobe`, `sylt`, `palu`) ahead of the city's airport, while the IATA bonus keeps every IATA holder leading its own code (`sea`, `del`, `man`).

**Code resolution — single `code` param, uppercased, tried across all five identifier spaces.** Rather than separate `iata`/`icao`/`gps` params, `ourairports_get_airport` and `airport://{code}` take one `code` and resolve it against a unified `codeIndex` (IATA ∪ ICAO ∪ GPS ∪ local ∪ ident, all uppercased). Agents rarely know *which kind* of code they hold ("SEA" vs "KSEA" vs "47A"); one param matches how the data is actually queried. Surrounding whitespace is trimmed at the schema boundary (`z.string().trim()`) before the length/presence check, so a padded code normalizes instead of resolving as an unrelated string and a whitespace-only code fails validation rather than falling through to `unknown_code`.

**Code aliases preserve the resolver.** `get_airport` accepts `ident`, `airport_code`, and `airportIdent` as aliases for `code`. `find_airports`, `search_runways` and `find_navaids` accept `airportIdent` for `airport_code`. Only `find_navaids` uses that code for an association and reserves `ident` for a navaid. A key such as `iata` would promise a code space the resolver cannot guarantee. For example, `NCL` resolves to the Virginia heliport whose ident takes priority over Newcastle's IATA code.

**Country/region facets — source shapes and bundled membership.** Airport, runway and navaid searches and `list_countries.country` accept literal `""` as unset before trimming; padded codes normalize, whitespace-only values fail. Country shape is two letters; region shape is two letters followed by one or two hyphen-separated segments of 1–3 letters/digits. Malformed values fail argument validation; well-formed values absent from the corresponding bundled lookup table raise `unknown_country` / `unknown_region` with `ourairports_list_countries` recovery. Membership comes from the source, preserving `XK`, `XP`, and `ZZ`; a region's country is its `iso_country`, never its prefix (`KS-U-A` belongs to `XK`). Build-time fetch and `--check` validate metadata shapes and airport references so a future bundle cannot make existing facets unreachable. Valid codes with zero results and conflicting valid facets remain empty successes.

**Country-scoped region discovery.** `list_countries` combines country and continent as AND and counts returned countries, not nested regions. A mismatch returns an empty success with both filters in its notice. Unscoped and continent-only region reads remain accepted; the description steers a one-country lookup toward `country` because unscoped nesting returns the full table.

**Bounded search selection.** Airport search retains at most `offset + limit` candidates in a worst-first heap, then sorts that prefix and returns the requested page. For ordinary searches one number holds the order that `airport-rank.ts` lists, then `name.localeCompare`, then dataset order; the heap's early reject uses the same comparison, so pages of one row return the order of a full page. Query and browse paths count every match. Runway search skips to the requested window in traversal order. Coordinate and longest-first searches use bounded ranking. With `sort: "length_desc"`, missing lengths follow recorded ones, and ties preserve the default ordering for that query.

**An airport with airline service that carries the phrase leads.** After the one-word code tier come large and medium airports with scheduled service whose name or municipality has the query's words in a row, each whole. A large airport's keywords count the same way, a medium one's only as a whole entry, because `Anderson` would otherwise lead with La Ceiba, which lists Guillermo Anderson International Airport. An airport of small size or more typed by its full name joins them. Among them, being in the whole city counts for nearly as much as carrying its name, so `New York` leads with JFK and LaGuardia and not Stewart in Newburgh. Each step outweighs all later ones together, so one number holds the order.

**A literal phrase precedes what only the place adds.** `Assis Brasil` is the airport of that name before a larger one named Assis in Brazil. An airport its text also finds keeps the leading step. A name typed in full keeps its literal rank when its last word before "airport" is also a place's name (`La Laguna Airport`).

**Without its airport word a query reads as a city or a code.** The municipality counts for more than the name, so `Las Vegas airport` leads with KLAS and not a strip in Guatemala with that name. A recorded alternate name typed in full counts only when it includes an airport word (`Zia International Airport` is Dhaka's, over the holder of the code ZIA), since a keyword without one is as often a city. An airport called by the word passes the holder of that code, so `Kos airport` is not Sihanoukville, whose code is KOS. Among airports that lead, carrying the typed airport word is worth 3 points and not a step of its own, because which records carry it is chance: `Aeropuerto` is a keyword of Miguel de la Madrid in Colima, not of Madrid. A name typed in full with its kind of field (`Houston Airpark`) leads the city. The points were chosen by comparing settings on the 2026-12-31 snapshot, where `<city> airport` leads with an airline airport of that city for 2,950 of 3,088 cities and `<city> international airport` for 3,044.

**Collision analysis (verified against the bundled 2026-06-13 data):** within its own space, each of `ident`, `icao_code`, `iata_code`, and `gps_code` is unique (0 duplicate strings); `local_code` is a national namespace that repeats (1,280 strings carried by more than one airport). Across spaces, 3,897 code strings belong to 2–6 airports (2,776 of them cross-country). 3,713 are decided by priority — the winner holds the string in a higher space than every other holder (e.g. `HBE` is Alexandria's IATA code and a local code in the US and Argentina) — and 184 by dataset row order, all ties within `local_code` (e.g. `HBI`). Priority also lets an ident shadow another airport's code: 27 IATA codes (`GIG`, `NCL`, …) and 43 ICAO codes resolve to a different airport whose ident is that string.

**codeIndex build order and collision handling:** The index is built after all airports load, in global priority passes — every `ident`, then every `icao_code`, `iata_code`, `gps_code`, and `local_code` — each pass insert-if-absent in CSV row order. Idents are unique, so an ident always resolves to its own airport and can never be pre-empted by an earlier row's national code (#2). When a later pass meets a string another airport already claimed, that airport and the space are recorded in `sharedCodeHolders`. The response's `resolutionNote` is built from those holders by one shared builder for detail, the resource, origins and navaid associations: a code on one airport reads `Resolved via <space>.`; a shared code names the selected airport and says when it is closed, names every other airport (name, ident, country, closure, code spaces; semicolons between them, because names contain commas), says whether priority or row order within the matched space picked this one, and tells the caller to pass the other airport's ident. The output always echoes the full code set, with absent codes as `null`, so "this field has no IATA" is first-class signal, not a 404.

Decision: keep ident-first priority even where an ident shadows a major airport's IATA code (`GIG` → a Canadian ranch strip, not Rio Galeão). 47 of the 70 shadowing airports have no other code that resolves to them (27 carry no other code at all), so ident-first is what keeps every airport reachable; the note names the IATA/ICAO owner instead of reordering resolution. The note also says when the selected airport is closed: 254 shared codes on the 2026-12-28 snapshot resolve to a closed airport that an open one also claims, and on a search center nothing else in the response shows it.

**Retired codes name candidates and never resolve.** Keywords hold retired codes such as `TXL`, but also city codes (`NYC`, `LON`), abbreviations and plain words, so a match is an `unknown_code` error that lists the airports. An entry of three or four letters, digits or hyphens counts as a code. From five to eight it needs a digit or hyphen, which leaves plain names to the search.

**Runway inventory.** Airport detail carries runways and frequencies inline, and associated navaids on request. A runway search pages flat rows so each result has an unambiguous length, parent and position. Count an airport on its first qualifying runway before selection. This keeps `airportCount` stable across page boundaries and both sort orders.

Keep raw `surface` substring search alongside `surface_class`. The source has no controlled vocabulary. Whole tokens support mixed surfaces and avoid reading condition letters as materials. `GRE` is graded earth, `GVL` is gravel, and `PEM` belongs to both paving categories. Leave `MAC` and bare macadam unclassified because neither establishes an asphalt binder. Unknown or missing text yields no classes. The vocabulary lists words the snapshot records, including other languages and misspellings. Matching stays whole-word, because prefixes would put condition letters and words like `GRAVELLY` into classes. `TER` and `ARG` are dirt as Brazil's ROTAER codes for earth and clay. `CORAL`, `CALICHE`, `HARDCORE`, `MURRAM`, `GROUND`, `PAD`, `COP`, `COM`, `PER` and single letters don't settle one class, so they stay out and `surface` still finds them. Both surface filters share one accent fold (`foldSurface`), so a fragment can't miss a surface that `surface_class` recognizes. Minimum dimensions exclude unknown values even at a zero threshold. `min_width_ft` stays exact: a tolerance would hide what the source says, so the description names the converted metric widths to use. Full surface length includes displaced thresholds and overruns. Calculating usable distance requires declared distances the data lacks.

**Airport radio.** Group channel matches by airport before applying the other facets, so a tower and approach service on one channel occupy one result. Keep original role, MHz value and order. Match a shortened display ending in 2 or 7 with its 25 kHz counterpart only in the airbands, 118–136.975 and 225–399.975 MHz. Applying that convention everywhere would also merge unrelated values such as 30.87 and 30.875. Accept half-kHz steps, because some HF channels are published on them, and reject anything finer. Nonpositive MHz and runway sizes become unknown at ingest. Signed elevations and coordinates retain their meaning. The airport searches point to `find_navaids` for a navaid frequency below 118 MHz only. Above it, 12 channels are TACAN pairings on ordinary tower and approach frequencies.

**Likely channels are a separate field, never a correction.** Outside the VHF airband the source often stores a tenth of the published number and drops the unit, which was MHz for UHF and kHz for HF and NDB broadcasts. The same digits can mean any of the three, so `likely-frequency.ts` separates them by value band, role and nearby NDBs, and gives no reading where they don't. `frequencyMhz` stays as recorded and `likelyMhz` sits beside it, so a wrong reading never replaces the source. Against the FAA's December 2026 frequency file, 265 of the 501 US readings are listed and none is contradicted. A recorded value on a VHF-FM step from 30 to 40 MHz stays unread when the description says Army National Guard, because the Guard uses both bands. The search notice is judged per page: a probable match qualifies the rows shown, and each row shows which value matched.

**`find_navaids` selects one of six modes.** Coordinate mode uses the distance scan; airport mode joins `associated_airport`; ident mode uses the exact, case-insensitive navaid index. Name mode matches every word by prefix and ranks normalized whole names ahead of other names, preserving source order within each group. Keep words such as `An` in `Hpa An` so the search distinguishes it from Hpapun. Shared idents return every holder in dataset order, including navaids without an associated airport. Coordinate mode reports distance and bearing from the query point; airport mode reports them from the resolved airport's reference point, rounded the same way (0.01 km, 0.1°), so a distance far beyond the field exposes a mis-recorded association; name, ident, geography and frequency modes have no origin, so both are null. An explicit airport radius filters associated aids by unrounded distance to the main site before counting and paging. Omitting it keeps all associations. Every mode except coordinate and airport discloses an ignored radius. Overlapping or absent modes raise `mode_conflict`, and incomplete-coordinate messages name the missing counterpart even when another mode is present.

**Geography follows two independent records.** With no other selector, a country or region selects geography mode in CSV order. Across all modes, `country` matches the aid's own country and `region` joins `associated_airport` to the airport ident. Windsor YQG serves KDET across the border, so requiring agreement would lose a real association. A region filter excludes unknown regions. Its notice counts affected aids in the selected country or the region's recorded country within the other filters, before paging. Without a region filter, unassociated aids remain eligible outside airport mode. An unknown airport code raises `unknown_code`. A known airport with no matching aids or an unmatched navaid ident returns an empty success with a specific notice.

**Frequency is matched as given.** `frequency_khz` compares against both recorded frequencies, since all 137 NDB-DMEs are tuned on one and pair on the other, and is never converted. 29 NDBs are tuned from 108 to 136 kHz, the numbers VORs use in MHz, so a guess would hide real rows. The notice gives the converted value instead. `type` alone selects no mode, because it would list thousands of rows.

**Type words are dropped only when nothing matches as typed**, before the filters apply, because recorded names such as Rotterdam Locator and Inner Beacon, and the ident TAC, hold type words themselves. The words rank and never filter: people call a VOR-DME a VOR, so filtering would hide the right aid.

**Empty navaid results count before they advise.** A filter is named only when the same query without it matches, and the count is stated. When no single filter does, they are named together. When nothing helps, the mode's general hint stays. An empty frequency search never suggests a query that only `type` would anchor.

**Navaid rows have one schema, mapper and renderer** (`_schemas.ts`), so `get_airport` returns exactly what airport mode returns. A navaid on the reference point reads 0 km at 0°, while `distanceFrom` uses null bearing for coincident points. `navaids` stays out of the `include` default because it adds several KB to calls that didn't ask. The "Not requested" line in the text output is how a text-only client learns the relation exists. The navaid accessors take one `NavaidFilter` (type, frequency, country, region, airport radius).

**Elevation is an airport facet.** Both searches compare inclusive bounds with the parent field elevation before counting or ranking. A bound excludes unknown elevations. Zero and below-sea-level values are valid. Runway end measurements describe different points and cannot fill in a missing field elevation.

**`continent` is the airport's own continent.** 754 open airports on the 2026-12-28 snapshot differ from their country's, mostly Asian Russia and Hawaii. Matching the country instead would file Hawaii under North America. `find_airports` searches a radius and takes no place filter, and navaid records have no continent.

**Place filters that exclude each other get their own remedy.** Continent, country and region are three separate fields on the airport. On an empty search, one extra pass over the airports says whether any airport is in all of them and which filter to drop. When none is, no other remedy can add rows, so none is offered. Runway search counts only airports with runways.

**Recorded detail fields preserve their meaning.** Airport summaries include nullable keywords; links belong on airport detail and its resource mirror. So do the edit date, returned as recorded, and the OurAirports page, built from the ident. Runway-end coordinates identify each end center, with elevation in feet above mean sea level, separately from displaced-threshold distance. Zero coordinates, elevations, headings and displaced thresholds survive projection. No runway gradient or usable landing distance is inferred. New multiline keyword and notice text uses literal Markdown encoding, including carriage returns; valid HTTP(S) links preserve the recorded label and destination, while malformed values remain literal text.

**Navaid type enum includes compound types.** The actual type values in the dataset are: `NDB` (6,609), `VOR-DME` (2,601), `VORTAC` (744), `TACAN` (442), `VOR` (308), `DME` (167), `NDB-DME` (137). The `type` filter enum must include `VOR-DME` and `NDB-DME` — omitting them would make those 2,738 records unfilterable. All frequencies are stored in `frequency_khz` regardless of navaid type (VOR 114.5 MHz → 114500 kHz); format output accordingly.

**Navaid MHz is keyed on type, not value range.** The OurAirports data dictionary defines `frequency_khz ÷ 1000` as a VHF frequency for VOR and VOR-DME and a paired VHF frequency for DME, TACAN, and VORTAC; NDB and NDB-DME are tuned in kHz directly. `frequencyMhz` follows that split and is `null` for NDB/NDB-DME. Decision: type, not a 108–118 MHz window — 26 TACANs on channels 1X–16X and 60X–69X carry paired frequencies of 133.3–135.5 MHz that a range check would wrongly drop. Four closed navaids store `-1` as an unknown frequency; the parser drops non-positive values, so both fields read `null`. `dmeFrequencyKhz` is the DME component's paired VHF frequency on every type (on NDB-DME it differs from `frequency_khz`), so the NDB rule never applies to it.

**Service-volume fields pass through verbatim.** `usageType`, `power`, `magneticVariationDeg`, `slavedVariationDeg`, and `dmeFrequencyKhz` are exposed as recorded, with empty cells as `null` and a stored `0` kept as `0`. Decision: no remapping or suitability score — `TERMINAL` is kept although the data dictionary spells it `TERM`, and `UNKNOWN` power stays distinct from an empty cell. `slavedVariationDeg` ships beside `magneticVariationDeg` because VOR radials are referenced to the slaved value, which differs from the actual variation by 1.7° on average. DME latitude, longitude, and elevation preserve individual recorded overrides. A missing component stays null so callers can distinguish an explicit value from the provider’s same-site convention.

**`content[]` text matches `structuredContent`.** Stored coordinates render at full precision. Existing name and code fields use the minimal `escapeMarkdown` helper in `_schemas.ts`, preserving readable raw text such as `Sahabat [Sahabat 16] Airport` and `AT&T` while escaping constructs that would change the value. Keywords and notices use `renderRecordedText` so multiline values and literal entities survive CommonMark parsing; escaping happens only at render time. Detail links use the recorded URL as both label and destination when valid, with malformed values kept as literal text.

**Airport and navaid types.** A scalar or nonempty list selects matching types before ranking, counting or paging. An airport type selection alone determines whether closed airports qualify. Otherwise they are excluded by default. For a nonblank airport query, count any hidden closed matches under the other filters and report them on every page. Treat explicit false like omission because form clients fill defaults. Runway closure is independent. Explicit airport lookup always resolves a known code. The framework treats empty optional strings as omitted on these read-only tools. Whitespace-only selectors and blank list members remain invalid.

**Repo keeps the OurAirports brand; tools use the `ourairports_` prefix.** Server display identity is the hyphenated machine name `ourairports-mcp-server` (`createApp` name/title and package metadata). Individual tool titles describe their actions: Search Airports, Search Runways, Get Airport, Find Airports, Find Navaids, and List Countries; the resource title is Airport Record. Machine names and `airport://{code}` stay stable. The `ourairports_` prefix keeps tool provenance visible.

## Known Limitations

- **Community-edited, not authoritative for flight ops.** OurAirports is crowd-sourced; codes, coordinates, and especially runway/frequency details can be stale or wrong. The server surfaces the data as-is and must not be a sole source for real flight operations — the same caveat the live aviation-weather server carries. Worth a one-line note in the server `instructions` and tool descriptions where relevant.
- **No route or schedule data.** OurAirports' `scheduled_service` flag (yes/no) is exposed on every airport summary and filterable as `scheduled_service` on the search and find tools; it records airline service at the field, not current schedules. Routes, airlines, schedules, and live status belong to other servers (the live aviation cluster) — out of scope here.
- **Data freshness is build-time, not live.** The bundled snapshot is as fresh as the last build that fetched it, and every result reports its publication time as `dataAsOf`. For a brand-new airport added to OurAirports yesterday, the server lags until the next rebuild. `OURAIRPORTS_DATA_DIR` is the escape hatch for a fresher manual drop.
- **No geocoding.** `find_airports` takes a coordinate pair or an airport code. Resolve a place name to coordinates before using it as a center.
