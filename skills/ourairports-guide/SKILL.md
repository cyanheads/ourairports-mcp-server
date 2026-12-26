---
name: ourairports-guide
description: Use the ourairports_* tools to resolve ambiguous airport and navaid codes, follow airport associations, or compile a runway inventory from the OurAirports snapshot.
license: Apache-2.0
metadata:
  author: "cyanheads"
  version: "1.3"
---

## Identifiers

- Use the selected airport's `ident` from an airport search, a runway result, or `ourairports_get_airport` for follow-up calls. A shared IATA, ICAO, GPS, or local code can resolve to another airport. Pass it as `code` to `ourairports_get_airport` or `airport_code` to `ourairports_find_navaids`. The latter reserves `ident` for a navaid.
- A navaid's `associatedAirport`, when present, is an airport `ident` you can pass to `ourairports_get_airport`. A navaid's own `ident` may identify several facilities.
- Get country and region filter codes from `ourairports_list_countries`. Request regions within the country when you know it.

## Gates

- Before using a code lookup result, check the airport name, country, and `resolutionNote` against the request. When the note identifies the intended airport as another holder, look up that airport by its `ident`.
- Keep the query unchanged when following `nextOffset`, and compare each page's `dataAsOf` with the first page's. When it changes, the data was refreshed between calls: restart from the first page. Read through the final page before claiming a complete inventory or a unique match in the filtered snapshot.
- Read `scheduledService` and the `scheduled_service` filter as the community-recorded fact that an airport has airline service, not as a current schedule, route, or carrier. Before telling someone they can fly to or from an airport, confirm the service with a current schedule source.
- Use runway dimensions and runway-end coordinates as reference data. End coordinates mark the centers of the runway ends, with displacement recorded separately. Length covers the full runway surface. Use current official sources for declared distances, threshold positions, and operational suitability.

## Workflows

- **Airport by name or code.** Use `ourairports_get_airport` when you have an explicit code. For a name or municipality, use `ourairports_search_airports`, select the intended airport, then fetch details by its `ident`. When searching by code to compare candidates, inspect their returned code fields because text matches can also appear. If search reports no searchable terms for punctuation or stopwords, supply meaningful text or omit the query to browse by facets.
- **Navaid by ident or airport.** Use exact ident mode in `ourairports_find_navaids` for a navaid code. Compare type, country, and coordinates before selecting among holders. For aids serving an airport, use airport mode with the resolved airport's `ident`; its distance and bearing run from the airport reference point, and a navaid far from the field can be a mis-recorded association. Add a radius in airport mode to find only associated aids within that distance. Use coordinate mode for nearby aids regardless of association. If locating a separate DME transmitter, read the DME coordinates and elevation independently. For an associated DME, a missing component uses the corresponding main-site value under the OurAirports convention.
- **Navaids by area.** For beacons serving Washington airports, use `{"region":"US-WA","type":"NDB"}`. A region follows the airport association. A country follows the navaid itself, so adding `country` can drop cross-border matches. For aids near a point regardless of airport association, use coordinates and omit `region`. Check the omissions notice before describing regional coverage.
- **Runway inventory.** Resolve geographic facets, then page through `ourairports_search_runways`. To find the longest recorded runway in the filtered area, use `sort: "length_desc"` with `limit: 1`. Count distinct `airport.ident` values for an airport total because each result is a runway. In a radius search, interpret distance as distance to the airport reference coordinates. Use `min_elevation_ft` and `max_elevation_ft` for the field elevation. Either bound leaves out airports with unknown elevations. For the elevation at a specific runway end, read `leElevationFt` or `heElevationFt`.
