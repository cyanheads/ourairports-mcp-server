/**
 * @fileoverview Resolve the search center independently of airport and runway filters.
 * @module src/mcp-server/tools/definitions/search-origin
 */
import { z } from '@cyanheads/mcp-ts-core';
import type { AirportDataService } from '@/services/airport-data/airport-data-service.js';
import { buildResolutionNote } from './_schemas.js';

/** Supply a complete point or a code. Only runway searches may omit both. */
export const originFields = {
  airport_code: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe(
      'Search around this airport instead of supplying coordinates. Matches ident, ICAO, IATA, GPS or local code in that order, ignoring case and surrounding whitespace.',
    ),
  latitude: z
    .number()
    .min(-90)
    .max(90)
    .optional()
    .describe('Query latitude in decimal degrees (WGS84), −90 to 90. Supply with longitude.'),
  longitude: z
    .number()
    .min(-180)
    .max(180)
    .optional()
    .describe('Query longitude in decimal degrees (WGS84), −180 to 180. Supply with latitude.'),
};

/** Shared-code notes are separate from paging and empty-result notices. */
export const originResolutionNote = z
  .string()
  .optional()
  .describe(
    'Present when airport_code has multiple holders. Names the airport used as the search center, says if it is closed, explains why it won, and identifies the other holders.',
  );

/** Reject incompatible selectors before looking up a code. */
export function searchOrigin(
  svc: AirportDataService,
  { airport_code, latitude, longitude }: z.infer<z.ZodObject<typeof originFields>>,
) {
  if (airport_code !== undefined) {
    if (latitude !== undefined || longitude !== undefined) return { kind: 'mixed' } as const;
    const match = svc.resolveByCode(airport_code);
    if (!match) return { kind: 'unknown', code: airport_code } as const;
    return {
      kind: 'point',
      latitude: match.airport.latitudeDeg,
      longitude: match.airport.longitudeDeg,
      resolutionNote: match.sharedWith.length
        ? buildResolutionNote(airport_code, match)
        : undefined,
    } as const;
  }
  if (latitude !== undefined && longitude !== undefined) {
    return { kind: 'point', latitude, longitude, resolutionNote: undefined } as const;
  }
  return { kind: latitude === undefined && longitude === undefined ? 'none' : 'partial' } as const;
}
