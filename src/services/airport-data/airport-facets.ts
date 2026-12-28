/**
 * @fileoverview Type selection and airport filters shared across scans.
 * @module services/airport-data/airport-facets
 */

import type { Airport, AirportFacets, TypeSelection } from './types.js';

/** A list matches any of its members. */
export function matchesType(value: string, selection: TypeSelection): boolean {
  return typeof selection === 'string' ? value === selection : selection.includes(value);
}

/**
 * The airport-level facets every airport scan applies. `closed` is a type, so a
 * `type` facet decides closed airports on its own and `includeClosed` widens
 * only an untyped scan. Reads fields only: nothing is allocated per airport.
 */
export function passesAirportFacets(airport: Airport, facets: AirportFacets): boolean {
  const { type, scheduledService, minElevationFt, maxElevationFt } = facets;
  if (type ? !matchesType(airport.type, type) : !facets.includeClosed && airport.type === 'closed')
    return false;
  if (scheduledService !== undefined && airport.scheduledService !== scheduledService) return false;
  if (facets.frequencyMatches && !facets.frequencyMatches.has(airport.id)) return false;
  const { elevationFt } = airport;
  if (elevationFt === undefined)
    return minElevationFt === undefined && maxElevationFt === undefined;
  return (
    (minElevationFt === undefined || elevationFt >= minElevationFt) &&
    (maxElevationFt === undefined || elevationFt <= maxElevationFt)
  );
}
