/**
 * @fileoverview Country and region code shapes for source CSVs and tool inputs.
 * @module src/services/airport-data/facet-codes
 */

const COUNTRY_CODE = '[A-Za-z]{2}';
const REGION_CODE = `${COUNTRY_CODE}(-[A-Za-z0-9]{1,3}){1,2}`;

/** Two-letter source country codes, including OurAirports-specific entries. */
export const COUNTRY_CODE_PATTERN = new RegExp(`^${COUNTRY_CODE}$`);

/** One or two source region segments; membership comes from regions.csv. */
export const REGION_CODE_PATTERN = new RegExp(`^${REGION_CODE}$`);

/** Advertise the same whitespace padding that country inputs trim. */
export const COUNTRY_INPUT_PATTERN = new RegExp(`^\\s*${COUNTRY_CODE}\\s*$`);

/** Advertise the same whitespace padding that region inputs trim. */
export const REGION_INPUT_PATTERN = new RegExp(`^\\s*${REGION_CODE}\\s*$`);
