---
name: ourairports-guide
description: Use the ourairports_* tools to resolve ambiguous airport and navaid codes, follow airport associations, or compile a runway inventory from the OurAirports snapshot.
license: Apache-2.0
metadata:
  author: "cyanheads"
  version: "1.5"
---

## Identifiers

- Use the selected airport’s `ident` for follow-up calls. IATA, ICAO, GPS and local codes can resolve to another airport. Pass the ident as `code` for detail, `distance_from` for a second airport, or `airport_code` for a center or navaid association. In `ourairports_find_navaids`, `ident` means a navaid code.
- A navaid's `associatedAirport`, when present, is an airport `ident` you can pass to `ourairports_get_airport`. A navaid's own `ident` may identify several facilities.
- Get country and region filter codes from `ourairports_list_countries`. Request regions within the country when you know it.

## Gates

- Before using a code lookup result, check the airport name, country, and `resolutionNote` against the request. The note says when a shared code selected a closed airport. When it lists the intended airport as another holder, look up that airport by its `ident`.
- Keep the query unchanged when following `nextOffset`, and compare each page's `dataAsOf` with the first page's. When it changes, the data was refreshed between calls: restart from the first page. Read through the final page before claiming a complete inventory or a unique match in the filtered snapshot.
- Read `scheduledService` and the `scheduled_service` filter as the community-recorded fact that an airport has airline service, not as a current schedule, route, or carrier. Before telling someone they can fly to or from an airport, confirm the service with a current schedule source.
- Use runway dimensions and runway-end coordinates as reference data. End coordinates mark the centers of the runway ends, with displacement recorded separately. Length covers the full runway surface. Use current official sources for declared distances, threshold positions, and operational suitability.
- Report `likelyMhz` as a probable channel beside the recorded `frequencyMhz`. Confirm it in a current official source before anyone tunes it.
- `lastUpdated` dates the airport record alone, not its runways or frequencies. Link `sourceUrl` to check or correct a record.

## Workflows

- **Airport by name or code.** Use `ourairports_get_airport` for an explicit code. A retired code such as `TXL` or `KBSM` returns `unknown_code` and names the airports that list it in their keywords. Pass the ident of the one you want. For a name, use `ourairports_search_airports` and check the returned municipality and region. A suffix such as `OR` in `Portland, OR` can also occur in the airport text. Use `region: "US-OR"` to restrict results. The word airport is optional, so `Ramstein airport` finds Ramstein Air Base, but `field` and `air base` must be in the record. Check `closedMatchCount` before settling on an open namesake. A query made of common words or punctuation can have no searchable terms, but `THE` and `AND` alone match exact codes.
- **Two airports.** To measure from Seattle to Narita, call `ourairports_get_airport` with `{"code":"NRT","distance_from":"SEA"}`. Check the destination and the origin in `distanceFrom` independently. Use `ourairports_find_airports` with `airport_code` for alternatives around a field. An airport at 0 km can be the center itself.
- **Radio identification.** Start with a location and `frequency_mhz` in `ourairports_find_airports`, or a region and frequency in `ourairports_search_airports`. Read every role in `matchedFrequencies` and check the alias notice. Search the published channel, not the digits of a wrongly scaled record. To identify a beacon or VOR, use `ourairports_find_navaids` with `frequency_khz`, plus coordinates or a region for a shared channel. A shared frequency can identify several candidates. An empty search cannot establish that a frequency is unused.
- **Navaid by name, ident or airport.** A name such as `Battle Ground` can identify an aid without an airport association. Search `name` first, then use exact ident mode in `ourairports_find_navaids` for a navaid code. Compare type, country, and coordinates before selecting among holders. For aids serving an airport, use airport mode with the resolved airport's `ident`, or add `navaids` to `include` in `ourairports_get_airport` to read runways, radios and navaids in one call. Airport mode's distance and bearing run from the airport reference point, and a navaid far from the field can be a mis-recorded association. Add a radius in airport mode to find only associated aids within that distance. Use coordinate mode for nearby aids regardless of association. If locating a separate DME transmitter, read the DME coordinates and elevation independently. For an associated DME, a missing component uses the corresponding main-site value under the OurAirports convention.
- **Navaids by area.** For beacons serving Washington airports, use `{"region":"US-WA","type":"NDB"}`. A region follows the airport association. A country follows the navaid itself, so adding `country` can drop cross-border matches. For aids near a point regardless of airport association, use coordinates and omit `region`. Check the omissions notice before describing regional coverage.
- **Runway inventory.** Resolve geographic facets, then page through `ourairports_search_runways`. To find the longest recorded runway in the filtered area, use `sort: "length_desc"` with `limit: 1`. Read `airportCount` for distinct airports and `totalCount` for runways. To find gravel, `surface_class: "gravel"` includes `GRVL` and `GVL`. `GRE` indicates graded earth. Check the original `surface` for mixed materials and use `unclassified` to inspect gaps. A metric runway is recorded in converted feet: 59 (18 m), 98 (30 m), 147 or 148 (45 m), 196 or 197 (60 m). Set `min_width_ft` to 59, 98, 147 or 196 to include them with runways of a nominal 60, 100, 150 or 200 ft. Use `airport_code` to center a radius search and interpret distance as distance to the airport reference coordinates. Use `min_elevation_ft` and `max_elevation_ft` for the field elevation. Either bound leaves out airports with unknown elevations. For the elevation at a specific runway end, read `leElevationFt` or `heElevationFt`.
