# Changelog

All notable changes to this project. Each entry links to its full per-version file in [changelog/](changelog/).

## [0.3.5](changelog/0.3.x/0.3.5.md) — 2026-12-31

City, code and spelling searches lead with the right airport, radio records show the probable channel, and navaids can be found by frequency.

## [0.3.4](changelog/0.3.x/0.3.4.md) — 2026-12-27

Search airports by radio frequency, find runways near an airport code and look up navaids by name.

## [0.3.3](changelog/0.3.x/0.3.3.md) — 2026-12-26

Airport search matches ʻokina and apostrophe spellings. Filter airports and runways by field elevation and navaids by country or associated airport region.

## [0.3.2](changelog/0.3.x/0.3.2.md) — 2026-12-03

Search airport names in their original scripts, rank runways by recorded length, and filter airport navaids by radius or read their recorded DME positions.

## [0.3.1](changelog/0.3.x/0.3.1.md) — 2026-11-25 · 🛡️ Security

Filter airports by scheduled airline service, read the data snapshot date as dataAsOf on every result, and fix closed-airport selection, name ranking, and one-word city queries.

## [0.3.0](changelog/0.3.x/0.3.0.md) — 2026-11-10

Page through search results, look up airports by code and navaids by ident, and find runways near a coordinate.

## [0.2.6](changelog/0.2.x/0.2.6.md) — 2026-10-18

Airport filters and bounded search

## [0.2.5](changelog/0.2.x/0.2.5.md) — 2026-10-08

Tool arguments sent as a numeric or boolean string, a lone string for `include`, `null` for an optional field, or an integer for `code` are repaired before validation, tool errors carry a request ID, and the Docker image installs its dependencies on the build platform (`@cyanheads/mcp-ts-core` ^0.13.6 → ^0.13.14).

## [0.2.4](changelog/0.2.x/0.2.4.md) — 2026-09-23

Find tools report pre-limit totals, navaids and runways gain upstream fields, and shared-code resolution notes and text output are corrected.

## [0.2.3](changelog/0.2.x/0.2.3.md) — 2026-09-19 · ⚠️ Breaking

HTTP starts stateless by default, core improves tool input and error guidance, and development skills move to framework-skills/.

## [0.2.2](changelog/0.2.x/0.2.2.md) — 2026-08-24

Adopts mcp-ts-core ^0.12.3 and SDK v2 with current and legacy client compatibility, strict advertised inputs, structured errors, public cache hints, explicit stateless HTTP sessions, refreshed tooling, and contributor metadata.

## [0.2.1](changelog/0.2.x/0.2.1.md) — 2026-07-18

Streams the `setup()` CSV parse one row at a time into a reused cell buffer and loads the six source files one at a time — cutting the setup-time RSS peak ~40% (~871 → ~525 MiB) and lowering startup OOM risk on memory-constrained (sub-1 GiB) deployments, with steady-state footprint unchanged (#9).

## [0.2.0](changelog/0.2.x/0.2.0.md) — 2026-07-18

Adds `ourairports_search_runways` — cross-airport runway-attribute search over the bundled corpus by airport facets (country/region/type) and runway facets (surface, min length/width, lighting), one flat airport-plus-runway row per match (#8).

## [0.1.5](changelog/0.1.x/0.1.5.md) — 2026-07-18

Definition fixes: get_airport gains an `included` field to disambiguate omitted vs empty relations (#5), find_navaids resolves unknown_code at the tool boundary with its recovery hint (#6), and code/facet inputs trim whitespace at the schema boundary (#7). Adopts mcp-ts-core ^0.10.14 with supply-chain install guards.

## [0.1.4](changelog/0.1.x/0.1.4.md) — 2026-06-30 · 🛡️ Security

Search and lookup fixes: forward-only token-prefix matching, an ident-priority code index, and a distinct no-searchable-terms notice; find_airports and find_navaids now honor OURAIRPORTS_DEFAULT_SEARCH_LIMIT clamped to 50. Clears a medium-severity transitive js-yaml DoS advisory and refreshes framework + dev-deps.

## [0.1.3](changelog/0.1.x/0.1.3.md) — 2026-06-20

mcp-ts-core ^0.10.6 → ^0.10.9 maintenance — adopts the check-dependency-specifiers and plugin-manifest devcheck guards, re-syncs framework skills + scripts, refreshes dev-deps. No server behavior change.

## [0.1.2](changelog/0.1.x/0.1.2.md) — 2026-06-15

Add public hosted endpoint at https://ourairports.caseyjhand.com/mcp.

## [0.1.1](changelog/0.1.x/0.1.1.md) — 2026-06-14

Metadata fixes: scope the README title to the published npm name and add the MCPB manifest repository link.

## [0.1.0](changelog/0.1.x/0.1.0.md) — 2026-06-13

Initial release: offline OurAirports reference — 5 tools, airport:// resource, bundled on-disk index with code resolution and haversine nearest-airport geo.
