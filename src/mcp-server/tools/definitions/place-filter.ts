/**
 * @fileoverview What an empty airport or runway search can say about its place filters.
 * @module mcp-server/tools/definitions/place-filter
 */

import type { AirportDataService } from '@/services/airport-data/airport-data-service.js';
import type { PlaceFilters } from '@/services/airport-data/airport-facets.js';

export const orList = new Intl.ListFormat('en', { type: 'disjunction' });

/**
 * Place filters to suggest dropping. `only` marks places no recorded airport is in
 * (US with CA-ON, or a country without airports), where no other remedy can add rows.
 * While airports match, country and region stay the caller's scope: a continent that
 * narrows open ones is listed, and so are combined filters that leave only closed ones.
 */
export function placeRemedy(
  svc: Pick<AirportDataService, 'placeOverlap'>,
  places: PlaceFilters,
  rows: 'airports' | 'runways',
): { drop: string[]; only: boolean } {
  if (!places.continent && !places.country && !places.region) return { drop: [], only: false };
  const { names, open, closed, wider } = svc.placeOverlap(places, rows);
  if (open) return { drop: wider.filter((name) => name === 'continent'), only: false };
  if (closed) return { drop: names.length > 1 || places.continent ? wider : [], only: false };
  if (wider.length) return { drop: wider, only: true };
  // Dropping any single filter still leaves no airport.
  const several =
    names.length === 2 ? `both ${names.join(' and ')}` : `more than one of ${orList.format(names)}`;
  return { drop: [several], only: true };
}
