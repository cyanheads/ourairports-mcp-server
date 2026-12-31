<div align="center">
  <h1>@cyanheads/ourairports-mcp-server</h1>
  <p><b>Resolve airport codes (IATA/ICAO/GPS/local), search airports, find the nearest by coordinate, and look up runways, navaids, and radio frequencies from the bundled public-domain OurAirports dataset via MCP. STDIO or Streamable HTTP.</b>
  <div>6 Tools • 1 Airport Resource • 1 Skill</div>
  </p>
</div>

<div align="center">

[![Version](https://img.shields.io/badge/Version-0.3.5-blue.svg?style=flat-square)](./CHANGELOG.md) [![License](https://img.shields.io/badge/License-Apache%202.0-orange.svg?style=flat-square)](./LICENSE) [![Docker](https://img.shields.io/badge/Docker-ghcr.io-2496ED?style=flat-square&logo=docker&logoColor=white)](https://github.com/users/cyanheads/packages/container/package/ourairports-mcp-server) [![MCP SDK](https://img.shields.io/badge/MCP%20SDK-^2.6.0-green.svg?style=flat-square)](https://modelcontextprotocol.io/) [![npm](https://img.shields.io/npm/v/@cyanheads/ourairports-mcp-server?style=flat-square&logo=npm&logoColor=white)](https://www.npmjs.com/package/@cyanheads/ourairports-mcp-server) [![TypeScript](https://img.shields.io/badge/TypeScript-^7.1.2-3178C6.svg?style=flat-square)](https://www.typescriptlang.org/) [![Bun](https://img.shields.io/badge/Bun-v1.5.0%2B-blueviolet.svg?style=flat-square)](https://bun.sh/)

</div>

<div align="center">

[![Install in Claude Desktop](https://img.shields.io/badge/Install_in-Claude_Desktop-D97757?style=for-the-badge&logo=anthropic&logoColor=white)](https://github.com/cyanheads/ourairports-mcp-server/releases/latest/download/ourairports-mcp-server.mcpb) [![Install in Codex](https://img.shields.io/badge/Install_in-Codex-000000?style=for-the-badge&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyByb2xlPSJpbWciIHZpZXdCb3g9IjAgMCAyNCAyNCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48dGl0bGU%2BT3BlbkFJPC90aXRsZT48cGF0aCBmaWxsPSJ3aGl0ZSIgZD0iTTIyLjI4MTkgOS44MjExYTUuOTg0NyA1Ljk4NDcgMCAwIDAtLjUxNTctNC45MTA4IDYuMDQ2MiA2LjA0NjIgMCAwIDAtNi41MDk4LTIuOUE2LjA2NTEgNi4wNjUxIDAgMCAwIDQuOTgwNyA0LjE4MThhNS45ODQ3IDUuOTg0NyAwIDAgMC0zLjk5NzcgMi45IDYuMDQ2MiA2LjA0NjIgMCAwIDAgLjc0MjcgNy4wOTY2IDUuOTggNS45OCAwIDAgMCAuNTExIDQuOTEwNyA2LjA1MSA2LjA1MSAwIDAgMCA2LjUxNDYgMi45MDAxQTUuOTg0NyA1Ljk4NDcgMCAwIDAgMTMuMjU5OSAyNGE2LjA1NTcgNi4wNTU3IDAgMCAwIDUuNzcxOC00LjIwNTggNS45ODk0IDUuOTg5NCAwIDAgMCAzLjk5NzctMi45MDAxIDYuMDU1NyA2LjA1NTcgMCAwIDAtLjc0NzUtNy4wNzI5em0tOS4wMjIgMTIuNjA4MWE0LjQ3NTUgNC40NzU1IDAgMCAxLTIuODc2NC0xLjA0MDhsLjE0MTktLjA4MDQgNC43NzgzLTIuNzU4MmEuNzk0OC43OTQ4IDAgMCAwIC4zOTI3LS42ODEzdi02LjczNjlsMi4wMiAxLjE2ODZhLjA3MS4wNzEgMCAwIDEgLjAzOC4wNTJ2NS41ODI2YTQuNTA0IDQuNTA0IDAgMCAxLTQuNDk0NSA0LjQ5NDR6bS05LjY2MDctNC4xMjU0YTQuNDcwOCA0LjQ3MDggMCAwIDEtLjUzNDYtMy4wMTM3bC4xNDIuMDg1MiA0Ljc4MyAyLjc1ODJhLjc3MTIuNzcxMiAwIDAgMCAuNzgwNiAwbDUuODQyOC0zLjM2ODV2Mi4zMzI0YS4wODA0LjA4MDQgMCAwIDEtLjAzMzIuMDYxNUw5Ljc0IDE5Ljk1MDJhNC40OTkyIDQuNDk5MiAwIDAgMS02LjE0MDgtMS42NDY0ek0yLjM0MDggNy44OTU2YTQuNDg1IDQuNDg1IDAgMCAxIDIuMzY1NS0xLjk3MjhWMTEuNmEuNzY2NC43NjY0IDAgMCAwIC4zODc5LjY3NjVsNS44MTQ0IDMuMzU0My0yLjAyMDEgMS4xNjg1YS4wNzU3LjA3NTcgMCAwIDEtLjA3MSAwbC00LjgzMDMtMi43ODY1QTQuNTA0IDQuNTA0IDAgMCAxIDIuMzQwOCA3Ljg3MnptMTYuNTk2MyAzLjg1NThMMTMuMTAzOCA4LjM2NCAxNS4xMTkyIDcuMmEuMDc1Ny4wNzU3IDAgMCAxIC4wNzEgMGw0LjgzMDMgMi43OTEzYTQuNDk0NCA0LjQ5NDQgMCAwIDEtLjY3NjUgOC4xMDQydi01LjY3NzJhLjc5Ljc5IDAgMCAwLS40MDctLjY2N3ptMi4wMTA3LTMuMDIzMWwtLjE0Mi0uMDg1Mi00Ljc3MzUtMi43ODE4YS43NzU5Ljc3NTkgMCAwIDAtLjc4NTQgMEw5LjQwOSA5LjIyOTdWNi44OTc0YS4wNjYyLjA2NjIgMCAwIDEgLjAyODQtLjA2MTVsNC44MzAzLTIuNzg2NmE0LjQ5OTIgNC40OTkyIDAgMCAxIDYuNjgwMiA0LjY2ek04LjMwNjUgMTIuODYzbC0yLjAyLTEuMTYzOGEuMDgwNC4wODA0IDAgMCAxLS4wMzgtLjA1NjdWNi4wNzQyYTQuNDk5MiA0LjQ5OTIgMCAwIDEgNy4zNzU3LTMuNDUzN2wtLjE0Mi4wODA1TDguNzA0IDUuNDU5YS43OTQ4Ljc5NDggMCAwIDAtLjM5MjcuNjgxM3ptMS4wOTc2LTIuMzY1NGwyLjYwMi0xLjQ5OTggMi42MDY5IDEuNDk5OHYyLjk5OTRsLTIuNTk3NCAxLjQ5OTctMi42MDY3LTEuNDk5N1oiLz48L3N2Zz4%3D)](https://developers.openai.com/codex/mcp) [![Install in GitHub Copilot](https://img.shields.io/badge/Install_in-GitHub_Copilot-000000?style=for-the-badge&logo=githubcopilot&logoColor=white)](https://vscode.dev/redirect?url=vscode:mcp/install?%7B%22name%22%3A%22ourairports-mcp-server%22%2C%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40cyanheads%2Fourairports-mcp-server%22%5D%7D)

</div>

<div align="center">

[![Framework](https://img.shields.io/badge/Built%20on-@cyanheads/mcp--ts--core-67E8F9?style=flat-square)](https://www.npmjs.com/package/@cyanheads/mcp-ts-core)

</div>

<div align="center">

**Public Hosted Server:** [https://ourairports.caseyjhand.com/mcp](https://ourairports.caseyjhand.com/mcp)

</div>

---

## Overview

Search the public-domain [OurAirports](https://ourairports.com/) snapshot offline. Look up an airport by code, compare nearby airfields, search runway inventories, or find the airport or navaid behind a radio call.

### Tools

| Tool | Description |
|:---|:---|
| `ourairports_search_airports` | Search by exact code, name, place, radio frequency or facets. Closed airports are excluded by default. |
| `ourairports_search_runways` | Filter by runway surface, dimensions, lighting and airport facets. Count runways and distinct airports, with optional nearest-first or longest-first ordering. |
| `ourairports_get_airport` | Look up one airport with its runways and frequencies, and its navaids on request. Optionally measure distance and true bearing from another airport. |
| `ourairports_find_airports` | Find the nearest airports to a coordinate or airport code, optionally filtering by radio frequency. |
| `ourairports_find_navaids` | Find navigation aids by name, coordinates, airport, exact navaid ident, frequency, country, or associated airport region. |
| `ourairports_list_countries` | Countries with airport counts and optional nested regions, filtered by country and/or continent. The lookup table for valid `country`/`region` filters in airport, runway, and navaid searches. |

### Resources

| Resource | Description |
|:---|:---|
| `airport://{code}` | Single airport record by any code (IATA/ICAO/GPS/local/ident), with runways and frequencies inline. |

All data is also reachable via `ourairports_get_airport` — tool-only clients lose nothing. Not exposed as a resource list (enumerating 85k airports is a dump, not a discovery aid); discovery is `ourairports_search_airports`.

The [OurAirports guide](./skills/ourairports-guide/SKILL.md) covers ambiguous codes and multi-tool airport, navaid, and runway queries. Plugin installs include it; MCP clients can read `skill://ourairports-guide/SKILL.md`.

## Capability reference

Every tool result carries `dataAsOf`: when the bundled OurAirports data was published (ISO 8601 UTC), or `null` when the data directory has no snapshot record. It changes only when the data is refreshed. `airport://{code}` carries it too.

The four search/find tools accept `offset` (default 0). When more rows remain, pass `nextOffset` as the next request's `offset`, keeping the query unchanged; if `dataAsOf` differs from the first page's, the data was refreshed, so restart from offset 0. `totalCount` counts all filtered matches; `truncated`, `shown`, and `cap` describe a page with more results after it. A past-end page is empty but retains its total.

Page ceilings are 100 rows for search and 50 for find. Explicit positive integer limits above the ceiling clamp with a notice, request log, and counter increment. Set `OURAIRPORTS_CLAMP_LIMITS=false` to restore strict rejection. Omitted limits use `OURAIRPORTS_DEFAULT_SEARCH_LIMIT` (20), bounded by the tool's ceiling.

The four search and find tools accept one `type` or a nonempty list. Any listed type qualifies. For airports, a type selection overrides the closed-airport flag. For example, `["large_airport","medium_airport"]` selects just those two types. Include `closed` in the list to select closed airports too. Runway closure is a separate filter.

A literal `""` in an optional selection such as `type`, `sort` or `continent` acts like omission. Whitespace-only selections, empty list members and an empty required airport code fail validation.

**Radio lookup.** Both airport searches accept a positive `frequency_mhz` in steps of 0.5 kHz. A filtered row includes all `matchedFrequencies` for that airport with their recorded values and roles. Within 118–136.975 and 225–399.975 MHz, two-decimal displays ending in 2 or 7 also match the channel 5 kHz higher, in either direction. The notice lists both values. For example, `118.27` matches `118.275`, while `118.25` and `118.255` stay distinct. Outside the VHF airband, many source records hold a tenth of the published number without its unit. `likelyMhz` gives the probable channel beside the recorded value, and the filter matches either one: `372.2` also finds airports recorded at `37.22`. The notice says when a match on the page came through `likelyMhz`. Confirm it before use. Many airports have no recorded frequencies. Use `ourairports_find_navaids` for navigation aids. Below 118 MHz, a notice gives that tool's `frequency_khz` call when a navaid is recorded on the frequency.

### `ourairports_search_airports` <sub>tool</sub>

- Search recorded names, municipalities, and keywords in their original scripts. Mixed-script queries require every meaningful term, except the airport words below. Search accepts straight and curly apostrophes, the modifier letter apostrophe, the ʻokina, and the grave and spacing acute accents. `Kahoʻolawe`, `Kaho'olawe`, `Kahoolawe`, and `Kaho olawe` find the same helipads. `Ohare Chicago` and `O Hare Chicago` find O’Hare. In `Xi'an`, both parts must match unless the joined form matches. `Duesseldorf` and `Tromsoe` also match Düsseldorf and Tromsø. Initials match typed together or apart, so `OR Tambo` and `O.R. Tambo` both find FAOR.
- `airport`, its everyday word in other languages (`aeropuerto`, `aéroport`, `Flughafen`, `аэропорт`) and `international` are optional beside another term, along with a `de` or `d'` after them and an article after that. A name that opens with such a word keeps it, so `airport Del Rio` finds Del Rio, Texas. `Ramstein airport` finds Ramstein Air Base, `Aeropuerto de Barajas` finds LEMD and `Munich international airport` finds EDDM. `international` stays required as the first word unless an airport word follows it. `field` and `air base` stay required. A heliport or balloonport matches only when its record has the typed words.
- A trailing region or country can qualify a name. Try `Portland, OR, USA`, `London UK`, `Washington, D.C.`, `Shenzhen, Guangdong` or `Prague, Czechia`. Codes can be dotted, and names can drop their administrative word or be an alternate name OurAirports records. These readings add to literal text matches. Use `country` and `region` for strict filtering.
- Exact codes match across IATA, ICAO, GPS, local code, and ident; hyphenated codes match whole. A query that is one exact code leads with its holders and the airports whose municipality contains that word as a whole word; airports that only carry it in their name rank after them. Name tokens also accept `intl`, `rgnl`, `muni`, `fld`, `mem`, `ft`, and `mt` alongside their full spellings, and `st`/`saint` and `ste`/`sainte` in both directions; the typed form keeps matching too. Letters such as ł, ø, and ß fold to ASCII, so `lodz` finds Łódź. A single common word that exactly matches a code (`THE`, `AND`) returns only its holders. Other stopword-only and punctuation-only queries report no searchable terms. Use `ourairports_get_airport` to resolve one explicit code.
- Faceted filters: `continent` (AF, AN, AS, EU, NA, OC, SA), `country` (two letters), `region` (two letters followed by one or two hyphen-separated segments of 1–3 letters/digits), `type`, and `scheduled_service`. Codes are case-insensitive with surrounding whitespace ignored; literal `""` is unset, whitespace-only is invalid. Malformed codes fail argument validation; codes absent from the bundled tables raise `unknown_country` / `unknown_region` with discovery guidance. Valid codes with no matching airports remain empty successes
- `continent` reads the airport's own record, which can differ from its country's (Hawaii is `OC`), so totals can differ from `ourairports_list_countries`. `{"continent":"AF","scheduled_service":true}` lists African airports with airline service.
- `min_elevation_ft` and `max_elevation_ft` are inclusive bounds on airport field elevation in feet above mean sea level. Either bound excludes airports with unknown elevations. Use negative values for elevations below sea level. The minimum cannot exceed the maximum.
- `scheduled_service` keeps airports with (`true`) or without (`false`) scheduled airline service; omit it for both. OurAirports records airline service at the field, not current schedules or routes
- When a nonblank query hides closed airports, `closedMatchCount` reports how many match all the other filters, even on an empty page. Set `include_closed: true` to include them. With an explicit `type` filter the count is omitted.
- An empty result's notice names the filters set and suggests only changes that could add rows. When no airport is in all the chosen places, such as `US` with `CA-ON` or a country with no airports, it says which filter to drop.
- Results carry the full code set, coordinates, and recorded keywords for chaining into `ourairports_get_airport`. After the one-word code matches, large and medium airports with scheduled service lead when their name, municipality or keywords carry the query's words in a row, and so do airports typed by their full name. Ranking also weighs airport type, scheduled service, an IATA match and the words in the name, and a municipality that begins with the query wins a tie. A code beside `airport`, as in `BUD airport`, leads with its holder when that is a large or medium airport with scheduled service, unless another one is called by the word (`Kos airport` is the one on Kos) or a larger one carries it (`RAS airport` is Ras Al Khaimah)

---

### `ourairports_search_runways` <sub>tool</sub>

- Airport facets (`continent`, `country`, `region`, `type`, `scheduled_service`, `min_elevation_ft`, `max_elevation_ft`) narrow the airports first; runway facets (`surface`, `surface_class`, `min_length_ft`, `min_width_ft`, `lighted`) then filter their runways
- Elevation bounds use the airport's field elevation, even when the runway ends have different elevations. For example, `{"scheduled_service":true,"min_elevation_ft":7000,"sort":"length_desc"}` ranks runways at airports with scheduled service at or above 7,000 ft.
- Country/region facets follow the same shape, empty-string, normalization, and bundled-membership rules as `ourairports_search_airports`; valid empty selections remain successful. `continent` also works as it does there.
- `min_width_ft` is exact. Metric runways are recorded in converted feet: 59 (18 m), 98 (30 m), 147 or 148 (45 m), 196 or 197 (60 m). Use 59, 98, 147 or 196 to include them with runways of a nominal 60, 100, 150 or 200 ft.
- `surface` accepts a substring, ignoring case and accents, or a nonempty array of substrings matched with OR. Raw values have no controlled vocabulary: `asp` matches ASP, ASPH, and Asphalt; `con` and `pem` cover other recorded surfaces
- `surface_class` accepts one category or a nonempty list matched with OR. Choose `asphalt`, `concrete`, `gravel`, `grass`, `dirt`, `water`, `snow_ice` or `unclassified`. Both surface filters apply when supplied together. Each runway keeps the source text and its `surfaceClasses`. For example, `TURF-GRVL` matches grass and gravel. The words compared include ones in other languages and recorded misspellings, without accents, so `Piçarra` is gravel and `Asfalt` is asphalt. Unclassified rows have an empty list.
- Give `airport_code` (alias `airportIdent`) or both `latitude` and `longitude` to rank by distance to the parent airport. Supply only one center. `radius_km` (1–20,016, default 100) requires a center. Shared airport codes return a `resolutionNote`.
- Each row pairs an `airport` with a `runway`, `distanceKm` and `bearingDeg`. Without a center, distance and bearing are `null` and default order follows the dataset. `totalCount` counts qualifying runways and `airportCount` counts distinct airports before paging.
- `lengthFt` and `min_length_ft` are the full runway surface as OurAirports records it, including displaced thresholds and overruns — not usable takeoff or landing distance; each runway also carries `leDisplacedThresholdFt` / `heDisplacedThresholdFt` (`null` when none is recorded)
- Pass `sort: "length_desc"` to rank all matching runways by recorded length before paging. Unknown lengths come last. Ties keep the default order, including nearest-airport order for radius searches.
- Nonpositive dimensions are unknown (`null`). Any minimum, including zero, excludes runways missing that measurement.
- Closed airports and closed runways are both excluded unless `include_closed_airports` / `include_closed_runways` is set; `type: closed` selects runways at closed airports without the airport flag, while closed runways still need theirs
- An empty result's notice names the filters set, `surface` included, and suggests only changes that could add rows. Place filters that exclude each other are handled as in airport search.
- Each runway also carries its end-center coordinates and elevation above mean sea level, distinct from displaced thresholds

---

### `ourairports_get_airport` <sub>tool</sub>

- Resolves a single `code` case-insensitively across all five identifier spaces (priority: ident → ICAO → IATA → GPS → local); surrounding whitespace is ignored
- The advertised key is `code`. Calls also accept `ident`, `airport_code`, or `airportIdent` in its place. Send only one key. All four use the same resolution priority.
- Runways and radio frequencies inline by default. Add `navaids` to `include` for the associated navaids, with the rows, order, distance and bearing of `ourairports_find_navaids` in airport mode, as in `{"code":"CYYR","include":["runways","frequencies","navaids"]}`. `included` distinguishes a relation left out by `include` from one that has no records.
- Pass `{"code":"NRT","distance_from":"SEA"}` to get `distanceFrom` with the resolved origin, its own resolution note, great-circle distance and initial true bearing to the destination. This measures between reference points. Actual flight paths vary. Bearing is null at a polar origin or for coincident or antipodal points. Without an origin, `distanceFrom` is null.
- `frequencyMhz` is as recorded, and nonpositive values are unknown. `likelyMhz` is the probable channel when the recorded value is at the wrong scale (`11.33` for a recorded `1133`), or `null` when it reads normally or can't be settled. The record retains its role and description. Runways include the same surface classes as runway search.
- Echoes the airport's complete code set plus a `resolvedVia` / `resolutionNote`. When other airports carry the same code, the note names the selected airport and says when it is closed, lists each other holder (name, ident, country, closure, code spaces), and says whether resolution priority or dataset row order picked this airport. Pass another holder's ident to fetch it.
- Runways carry full-surface `lengthFt`, per-end displaced thresholds, and each end center's latitude, longitude, and elevation in feet above mean sea level
- Airport detail includes recorded keywords, `wikipediaLink`, and `homeLink`; valid web links are clickable in text output, and malformed recorded values remain visible as text
- `lastUpdated` is when the airport record was last edited on OurAirports, or `null` when unknown. Runway and frequency edits may not change it. `sourceUrl` is the airport's OurAirports page, where the record can be checked or corrected.
- Absent codes reported as `null`; closed airports always resolve
- `unknown_code` error with a recovery hint when no identifier space matches. When airports list the code in their keywords, as with the retired `TXL`, the message and `keywordMatches` in the error data name them, and the hint asks for an ident. Every airport-code input does this, `airport_code` and `distance_from` included.

---

### `ourairports_find_airports` <sub>tool</sub>

- Great-circle (haversine) ranking, nearest-first, each result with `distanceKm` and `bearingDeg` (degrees true) from the query point
- `radius_km` ranges from 1 to 20,016 and defaults to 100. Filter by `type`, `scheduled_service`, `frequency_mhz` and `include_closed`.
- Supply `airport_code` (alias `airportIdent`) or a complete `latitude` and `longitude` pair. Shared codes return a `resolutionNote`. The center can appear at 0 km if it qualifies. The legacy numeric bearing at identical coordinates is a placeholder. Resolve place names to coordinates first.
- `totalCount` is the filtered in-radius count before paging; `nextOffset` reaches farther results
- Empty-radius guidance names the filters set and suggests only changes that could add rows: a wider radius below the global ceiling, dropping a filter, or the closed opt-in for an untyped search

---

### `ourairports_find_navaids` <sub>tool</sub>

- **Coordinate mode:** `latitude` + `longitude` (+ optional `radius_km`, 1–20,016, default 100) ranks navaids nearest-first with distance and bearing
- **Airport mode:** `airport_code` (alias `airportIdent`) returns the navaids serving that airport in dataset order, with distance and bearing from the airport reference point. An explicit `radius_km` filters those associations before counting and paging. Omit it to skip the distance filter
- **Ident mode:** `ident` matches an exact navaid code, case-insensitively after trimming, and returns all holders in dataset order, including navaids without an associated airport. `type` can narrow shared idents. When no ident matches as typed, type words are ignored, so `SEA VORTAC` finds SEA and `OLM NDB` puts the NDB first
- **Name mode** matches every word by prefix, ignoring case and Latin accents. Whole names come first, with dataset order within each group. Try `{"name":"Battle Ground"}` for a beacon without an associated airport. When no name matches as typed, type words such as VOR, VORTAC, TACAN, DME, NDB, locator and beacon are ignored, and aids of that type come first within whole names and within other matches, so `{"name":"Homer VOR"}` starts with the VOR-DME. A notice names the ignored words. Only `type` filters by type.
- **Geography mode** lists navaids in dataset order when `country` or `region` is supplied without another selector.
- **Frequency mode:** `frequency_khz` alone or with `type` lists every navaid on that frequency in dataset order. It also filters every other mode. It matches `frequencyKhz` or `dmeFrequencyKhz`, takes whole kHz and is never converted: an NDB on 281 kHz is `281` and 112.3 MHz is `112300`. For values from 108 to 136 a notice says they were read as kHz.
- Every mode except coordinate and airport reports when it ignores `radius_km`.
- In every mode, `country` selects the navaid's recorded country. `region` selects the region of its associated airport. These filters can cross borders. For example, `{"country":"CA","region":"US-MI"}` finds Windsor YQG, which serves KDET. Use `ourairports_list_countries` for codes.
- A region filter excludes aids without a known airport region. A notice counts such aids in the selected country, or the region's country when `country` is omitted, after applying the other filters.
- Exactly one complete mode required — overlapping modes, no mode, or incomplete coordinates raise `mode_conflict`; incomplete-coordinate messages name the missing counterpart
- `frequencyKhz` is the stored value for every type (a VOR on 114.5 MHz reads 114500); `frequencyMhz` carries the VHF frequency of a VOR or VOR-DME and the paired VHF frequency of a DME, TACAN, or VORTAC, and is `null` for NDB and NDB-DME, which tune in kHz; an upstream `-1` placeholder reads as `null`
- `dmeLatitudeDeg`, `dmeLongitudeDeg`, and `dmeElevationFt` preserve each recorded DME transmitter component or return `null` when absent. Distances use the main navaid position.
- Each navaid carries its service-volume metadata as recorded upstream: `usageType` (HI, LO, BOTH, TERMINAL, RNAV), `power`, `magneticVariationDeg` (actual, positive east), `slavedVariationDeg` (the variation built into the radials), and `dmeFrequencyKhz` (the DME's paired VHF frequency) — `null` where the dataset has no value
- `totalCount` is the match count before paging in every mode. Ident, name, geography and frequency results have null distance and bearing; `airportIdent` is populated only in airport mode
- An empty result names each filter whose removal alone would match, with the count, such as `Drop type to match 25 navaids.`
- Airport mode distinguishes "airport not found" (`unknown_code` error) from "airport found but has no associated navaids" (empty list with a note)
- Airport mode adds a `resolutionNote` when `airport_code` is also a code of other airports, naming the selected airport and the others — the same note `ourairports_get_airport` returns

---

### `ourairports_list_countries` <sub>tool</sub>

- Optional `country` and `continent` (AF, AN, AS, EU, NA, OC, SA) filters combine as AND; optional `include_regions` nests regions by their recorded country association (so `KS-U-A` belongs to `XK`)
- Use `{ "country": "US", "include_regions": true }` for one country's regions. Unscoped `include_regions` returns the entire region table; unscoped and continent-only requests remain accepted
- `country` uses the search tools' shape, normalization, and membership rules; `""` is unset, whitespace-only is invalid, and an absent code raises `unknown_country`
- Airport counts exclude closed airports
- Countries sorted by name; the lookup table for valid `country` / `region` filters used by `ourairports_search_airports`, `ourairports_search_runways`, and `ourairports_find_navaids`
- A country/continent mismatch returns an empty success with a notice naming both filters; `totalCount` counts returned countries

---

### `airport://{code}` <sub>resource</sub>

- Mirrors a single `ourairports_get_airport` lookup with all runways and frequencies and the same `resolutionNote`. The resource has no `include` selection or origin for a distance measurement.
- `code` resolves case-insensitively across all five identifier spaces (priority: ident → ICAO → IATA → GPS → local)
- `unknown_code` error with a recovery hint when no identifier space matches, with the same `keywordMatches` as the tool

## Features

Built on [`@cyanheads/mcp-ts-core`](https://github.com/cyanheads/mcp-ts-core): stdio and Streamable HTTP transports, pluggable auth (`none` / `jwt` / `oauth`), swappable storage (`in-memory`, `filesystem`, `Supabase`, `Cloudflare KV/R2/D1`), structured logging with optional OpenTelemetry tracing.

OurAirports-specific:

- Bundled public-domain dataset in the package and Docker image. Airport lookups run offline without an API key or rate limit.
- In-memory indices built once at startup: id maps, a priority-ordered unified code index, a keyword index for codes no airport field carries, airport-ref joins for runways and frequencies, navaid indices for associated airports and exact idents, a flat `Float64Array` of coordinates, country/region maps, and a tokenized text-search index
- Brute-force haversine nearest-neighbour over the coordinate array — a few milliseconds across 85k airports, no spatial-index dependency
- CSV columns are read by name. Startup reports the filename and missing structural columns if a custom data drop lacks the headers needed to build its indices. A header-only file represents an empty table.
- Ranked queries retain at most `offset + limit` candidates; unranked queries skip to the requested window. Both count every match

Agent-friendly output:

- Honest sparsity — absent upstream fields (no IATA, no elevation, null runway dimensions) surface as `null`, never fabricated
- Airport detail includes `resolvedVia` and a `resolutionNote` identifying other holders of a shared code.
- Text output that matches the structured output — coordinates render at full precision, and upstream text is Markdown-escaped in `content` only, so names like `GRASS&amp;GRAVEL` display as recorded
- Truncation and empty-result disclosure — total counts, applied caps, and recovery guidance so callers can broaden, narrow, or re-query without parsing prose

## Getting started

Connect to the hosted server from Claude Code:

```sh
claude mcp add --transport http ourairports-mcp-server https://ourairports.caseyjhand.com/mcp
```

To run locally:

```sh
claude mcp add ourairports-mcp-server -- npx -y @cyanheads/ourairports-mcp-server
```

For other clients, add this to the MCP configuration file:

```json
{
  "mcpServers": {
    "ourairports-mcp-server": {
      "command": "npx",
      "args": ["-y", "@cyanheads/ourairports-mcp-server"]
    }
  }
}
```

The package and Docker image include the dataset. For Docker or a source build, see [Running the server](#running-the-server).

## Configuration

| Variable | Description | Default |
|:---|:---|:---|
| `OURAIRPORTS_DATA_DIR` | Directory holding the six OurAirports CSV files, `airport-edits.csv` and `snapshot.json`. Overridable to point at a fresher local data drop. Without `snapshot.json`, results report `dataAsOf: null`, and without `airport-edits.csv`, `lastUpdated: null`. | Bundled `data/` |
| `OURAIRPORTS_DEFAULT_SEARCH_LIMIT` | Default result cap for the search/find tools when the caller omits `limit` (1–100). | `20` |
| `OURAIRPORTS_CLAMP_LIMITS` | Clamp explicit limits above each tool's page ceiling; `false` restores strict rejection. | `true` |
| `MCP_TRANSPORT_TYPE` | Transport: `stdio` or `http`. | `stdio` |
| `MCP_HTTP_PORT` | Port for the HTTP server. | `3010` |
| `MCP_HTTP_ENDPOINT_PATH` | HTTP endpoint path where the server is mounted. | `/mcp` |
| `MCP_AUTH_MODE` | Auth mode: `none`, `jwt`, or `oauth`. | `none` |
| `MCP_SESSION_MODE` | HTTP session mode: `stateful`, `stateless`, or `auto`. This server uses stateless mode because no tool requests follow-up input. | `stateless` |
| `MCP_LOG_LEVEL` | Log level (RFC 5424). | `info` |
| `LOGS_DIR` | Directory for log files (Node.js only). Relative paths resolve from the server's package directory. | `<server-package>/logs` |
| `STORAGE_PROVIDER_TYPE` | Storage backend (unused on the data path — the index is in-memory). | `in-memory` |
| `OTEL_ENABLED` | Enable [OpenTelemetry instrumentation](https://github.com/cyanheads/mcp-ts-core/tree/main/docs/telemetry). | `false` |
| `MCP_USAGE_REPORTING` | Set to `true` to opt in to daily usage reports. Respects `DO_NOT_TRACK`. See [Usage reports](#usage-reports). | unset (off) |

See [`.env.example`](./.env.example) for the full list of optional overrides.

### Usage reports

Usage reports are **off by default**. Set `MCP_USAGE_REPORTING=true` to opt in. Any `DO_NOT_TRACK` value other than `0`, `false`, `no`, or `off` keeps reports off.

When enabled, the server sends a summary to `https://telemetry.cyanheads.com/v1/reports` once a day and at shutdown. The report contains tool-call counts, failure types, latency, server and runtime versions, OS, and CPU architecture. It identifies the install by a keyed hash of a random ID. Reports never include argument values, results, error messages, environment values, or hostnames. Set `MCP_USAGE_REPORTING_ENDPOINT` to send reports to your own receiver. [Full report format](https://github.com/cyanheads/mcp-ts-core/blob/main/framework-skills/api-telemetry/SKILL.md#usage-reports).

## Running the server

### Local development

Source builds require [Bun v1.5.0](https://bun.sh/) or newer. The installed package also runs on Node.js v24 or newer.

- **Clone and install:**

  ```sh
  git clone https://github.com/cyanheads/ourairports-mcp-server.git
  cd ourairports-mcp-server && bun install
  ```

- **Build and run:**

  ```sh
  # One-time data fetch + build
  bun run build:data
  bun run rebuild

  # Run the built server
  bun run start:stdio
  # or
  bun run start:http
  ```

- **Run checks and tests:**

  ```sh
  bun run devcheck   # Lint, format, typecheck, security
  bun run test       # Vitest test suite
  bun run lint:mcp   # Validate MCP definitions against spec
  ```

### Docker

```sh
docker run --rm -p 127.0.0.1:3010:3010 ghcr.io/cyanheads/ourairports-mcp-server:latest
```

The image serves stateless HTTP at `http://localhost:3010/mcp` and logs to `/var/log/ourairports-mcp-server`. For a stdio client, use `"command": "docker"` with `"args": ["run", "-i", "--rm", "-e", "MCP_TRANSPORT_TYPE=stdio", "ghcr.io/cyanheads/ourairports-mcp-server:latest"]`. To build locally, run `docker build -t ourairports-mcp-server .`. Use `--build-arg OTEL_ENABLED=false` to omit OpenTelemetry peers.

### Refreshing the data

Run `bun run build:data` and rebuild to pick up the latest daily CSV snapshot. The build validates country and region codes and airport references, then writes the bundle with `data/snapshot.json`, which records the mirror's publication time (`sourceLastModified`, served as `dataAsOf`) and the fetch time (`fetchedAt`). A fetch whose files' publication times span more than ten minutes mixed two mirror deploys and is refused; run it again. The build also downloads the airport file from ourairports.com, the source of edit dates, and bundles them as `data/airport-edits.csv`. It keeps a date only when the airport's row is the same in both files. All downloads share a two-minute limit, and a failed download writes nothing. Use `bun run build:data --check` to validate an existing bundle, `snapshot.json` included (publishing runs it), or set `OURAIRPORTS_DATA_DIR` to use a local data drop without rebuilding.

## Project structure

| Directory | Purpose |
|:---|:---|
| `src/index.ts` | `createApp()` entry point — registers tools/resources and loads the bundled index at `setup()`. |
| `src/config` | Server-specific environment variable parsing and validation with Zod. |
| `src/mcp-server/tools` | Tool definitions (`*.tool.ts`). Six read-only airport/runway/navaid tools. |
| `src/mcp-server/resources` | Resource definitions. The `airport://{code}` record. |
| `src/services/airport-data` | The bundled-data service — CSV parsing, in-memory indices, code resolution, search, and the haversine geo scan. |
| `scripts/build-data.ts` | Build-time fetcher that bundles the six OurAirports CSVs and the airport edit dates into `data/`. |
| `framework-skills/` | Project development skills synced from `@cyanheads/mcp-ts-core`. |
| `tests/` | Unit and integration tests mirroring `src/`. |

## Development guide

See [`CLAUDE.md`/`AGENTS.md`](./CLAUDE.md) for development guidelines and architectural rules. The short version:

- Handlers throw, framework catches — no `try/catch` in tool logic
- Use `ctx.log` for request-scoped logging, `ctx.state` for tenant-scoped storage
- Register new tools and resources via the barrels in `src/mcp-server/*/definitions/index.ts`
- Surface upstream data as-is: report absent fields as `null`, never fabricate missing values

## Attribution

Airport, runway, navaid, and frequency data from [OurAirports](https://ourairports.com/), dedicated to the public domain. Attribution is a courtesy, not a requirement. Source CSVs are published daily at [davidmegginson.github.io/ourairports-data](https://davidmegginson.github.io/ourairports-data/); airport edit dates come from [ourairports.com/airports.csv](https://ourairports.com/airports.csv).

OurAirports is community-edited; the data is surfaced as-is and is not authoritative for real flight operations — treat it the way you would any crowd-sourced reference.

## Contributing

Issues are welcome. Run checks and tests before submitting:

```sh
bun run devcheck
bun run test
```

## License

Apache-2.0 — see [LICENSE](./LICENSE) for details.
