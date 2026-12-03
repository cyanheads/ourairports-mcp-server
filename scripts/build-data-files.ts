/**
 * @fileoverview OurAirports CSV files and minimum bundle sizes.
 * @module scripts/build-data-files
 */

/** Size floors reject truncated downloads and incomplete bundles. */
export const BUNDLE_FILES: readonly { name: string; minBytes: number }[] = [
  { name: 'airports.csv', minBytes: 8_000_000 },
  { name: 'runways.csv', minBytes: 2_000_000 },
  { name: 'navaids.csv', minBytes: 800_000 },
  { name: 'airport-frequencies.csv', minBytes: 700_000 },
  { name: 'countries.csv', minBytes: 10_000 },
  { name: 'regions.csv', minBytes: 200_000 },
];
