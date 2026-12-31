/**
 * @fileoverview OurAirports CSV files, their sources and minimum sizes.
 * Size floors reject truncated downloads and incomplete bundles.
 * @module scripts/build-data-files
 */

interface BundleFile {
  minBytes: number;
  name: string;
}

/** The files the GitHub mirror publishes together, bundled as downloaded. */
export const MIRROR_FILES: readonly BundleFile[] = [
  { name: 'airports.csv', minBytes: 8_000_000 },
  { name: 'runways.csv', minBytes: 2_000_000 },
  { name: 'navaids.csv', minBytes: 800_000 },
  { name: 'airport-frequencies.csv', minBytes: 700_000 },
  { name: 'countries.csv', minBytes: 10_000 },
  { name: 'regions.csv', minBytes: 200_000 },
];

/**
 * OurAirports' own airport file. It is the only one with `last_updated`, and the
 * build reads it for that column alone, so it is never bundled itself.
 */
export const SITE_AIRPORTS = {
  url: 'https://ourairports.com/airports.csv',
  minBytes: 10_000_000,
};

/** `id,last_updated`, derived from the site's file at build time. */
export const EDITS_FILE: BundleFile = { name: 'airport-edits.csv', minBytes: 2_000_000 };

/** Every CSV in `data/`. */
export const BUNDLE_FILES: readonly BundleFile[] = [...MIRROR_FILES, EDITS_FILE];
