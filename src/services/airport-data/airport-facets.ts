/**
 * @fileoverview Type selection and airport filters shared across scans.
 * @module services/airport-data/airport-facets
 */

import type { Airport, AirportFacets, SearchFilters, TypeSelection } from './types.js';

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
  if (facets.continent && airport.continent !== facets.continent) return false;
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

const PLACE_FILTERS = ['continent', 'country', 'region'] as const;

/** Each filter reads its own field on the airport, so two of them can exclude every airport. */
export type PlaceFilters = {
  [K in (typeof PLACE_FILTERS)[number]]?: SearchFilters[K] | undefined;
};

/**
 * How the place filters set on a search (`names`) meet in the data. `open` and
 * `closed` say whether any such airport is in all of them. `wider` holds each
 * filter that is alone in keeping some airport out, so dropping it reaches more.
 */
export function placeOverlap(airports: Iterable<Airport>, places: PlaceFilters) {
  const { continent } = places;
  const country = places.country?.toUpperCase();
  const region = places.region?.toUpperCase();
  const lone = { continent: false, country: false, region: false };
  let open = false;
  let closed = false;
  for (const airport of airports) {
    const inContinent = !continent || airport.continent === continent;
    const inCountry = !country || airport.isoCountry?.toUpperCase() === country;
    const inRegion = !region || airport.isoRegion?.toUpperCase() === region;
    if (inContinent && inCountry && inRegion) {
      if (airport.type === 'closed') closed = true;
      else open = true;
    } else if (inCountry && inRegion) lone.continent = true;
    else if (inContinent && inRegion) lone.country = true;
    else if (inContinent && inCountry) lone.region = true;
  }
  return {
    names: PLACE_FILTERS.filter((name) => places[name]),
    open,
    closed,
    wider: PLACE_FILTERS.filter((name) => lone[name]),
  };
}
