/**
 * @fileoverview Airports nearest to a coordinate pair or an airport reference point.
 * @module src/mcp-server/tools/definitions/find-airports.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { pageLimit } from '@/mcp-server/tools/page-limit.js';
import { getAirportDataService } from '@/services/airport-data/airport-data-service.js';
import { MAX_RADIUS_KM } from '@/services/airport-data/geo.js';
import { AIRPORT_TYPES } from '@/services/airport-data/types.js';
import {
  AirportSummarySchema,
  DataAsOfSchema,
  renderAirportLines,
  toAirportSummary,
} from './_schemas.js';
import {
  airportFrequency,
  frequencyMhz,
  matchedFrequencies,
  missingFrequencyNotice,
  renderFrequency,
} from './airport-frequency.js';
import { originFields, originResolutionNote, searchOrigin } from './search-origin.js';
import { airportTypeRemedy, typeFilter, typeLabel } from './type-filter.js';

const airportPageLimit = pageLimit(50);

export const findAirportsTool = tool('ourairports_find_airports', {
  title: 'Find Airports',
  description:
    'Find airports within a radius of a latitude/longitude pair or airport_code, ranked nearest-first by great-circle distance. An airport code only sets the search point. A matching center appears at 0 km. Use frequency_mhz to identify airports with a recorded radio channel. Each result includes distance in kilometers and bearing in degrees true from the query point. Resolve place names to coordinates before calling. Use nextOffset to continue the same query. OurAirports is community-edited — not authoritative for flight operations.',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },

  errors: [
    {
      reason: 'mode_conflict',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The search needs exactly one origin, either airport_code or a complete coordinate pair.',
      recovery: 'Supply airport_code alone or both latitude and longitude.',
    },
    {
      reason: 'unknown_code',
      code: JsonRpcErrorCode.NotFound,
      when: 'No airport matched airport_code in any identifier space.',
      recovery:
        'Try ourairports_search_airports with a partial name or municipality to discover the correct code.',
    },
  ],

  inputAliases: { airportIdent: 'airport_code' },
  input: z.object({
    ...originFields,
    radius_km: z
      .number()
      .min(1)
      .max(MAX_RADIUS_KM)
      .default(100)
      .describe(`Search radius in kilometers (1–${MAX_RADIUS_KM}). Defaults to 100.`),
    type: typeFilter(AIRPORT_TYPES).describe(
      'Match any selected airport type. A single value or a nonempty list overrides include_closed, so list closed to include closed airports.',
    ),
    frequency_mhz: frequencyMhz,
    include_closed: z
      .boolean()
      .default(false)
      .describe(
        'Include airports of type "closed" alongside the other types. Off by default. type "closed" returns closed airports without this flag.',
      ),
    scheduled_service: z
      .boolean()
      .optional()
      .describe(
        'Filter by scheduled airline service: true for airports with it, false for airports without. Omit to include both. OurAirports records whether an airport has airline service, not current schedules or routes.',
      ),
    limit: airportPageLimit.schema,
    offset: z
      .number()
      .int()
      .min(0)
      .default(0)
      .describe('Matching airports to skip. Defaults to 0. Use nextOffset to continue.'),
  }),

  output: z.object({
    airports: z
      .array(
        z
          .object({
            matchedFrequencies,
            airport: AirportSummarySchema.describe(
              'The airport record. Codes the airport lacks are null.',
            ),
            distanceKm: z
              .number()
              .describe('Great-circle distance from the query point in kilometers.'),
            bearingDeg: z
              .number()
              .describe(
                'Initial bearing from the query point in degrees true (0–360, clockwise from north). At identical coordinates, 0° is a placeholder.',
              ),
          })
          .describe('An airport with its great-circle distance and bearing from the query point.'),
      )
      .describe('Airports within the radius, nearest-first.'),
  }),

  enrichment: {
    resolutionNote: originResolutionNote,
    totalCount: z
      .number()
      .describe(
        'Airports within the radius that pass the type, scheduled_service, include_closed and frequency_mhz filters, counted before offset and limit.',
      ),
    truncated: z
      .boolean()
      .optional()
      .describe('Present and true only when matches remain after this page.'),
    shown: z
      .number()
      .optional()
      .describe('Number of airports returned. Present only when results were truncated.'),
    cap: z
      .number()
      .optional()
      .describe('The limit that was applied. Present only when results were truncated.'),
    nextOffset: z
      .number()
      .int()
      .optional()
      .describe('Offset for the next page with the same query.'),
    notice: z
      .string()
      .optional()
      .describe('Guidance for an empty page, continuation, or a clamped limit.'),
    dataAsOf: DataAsOfSchema,
  },

  enrichmentTrailer: { resolutionNote: { label: 'Resolution' } },

  handler(input, ctx) {
    const svc = getAirportDataService();
    const origin = searchOrigin(svc, input);
    if (origin.kind === 'unknown') {
      throw ctx.fail('unknown_code', `No airport found for airport_code "${origin.code}".`, {
        code: origin.code,
      });
    }
    if (origin.kind !== 'point') throw ctx.fail('mode_conflict');
    if (origin.resolutionNote) ctx.enrich({ resolutionNote: origin.resolutionNote });
    const { limit, notice: clampNotice } = airportPageLimit.resolve(input.limit, ctx);
    const radio = airportFrequency(svc, input.frequency_mhz);
    const { airports: hits, totalMatched } = svc.nearbyAirports(
      origin.latitude,
      origin.longitude,
      input.radius_km,
      limit,
      {
        ...(radio && { frequencyMatches: radio.matches }),
        ...(input.type && { type: input.type }),
        ...(input.scheduled_service !== undefined && { scheduledService: input.scheduled_service }),
        includeClosed: input.include_closed,
      },
      input.offset,
    );

    ctx.enrich.total(totalMatched);
    const notices = clampNotice ? [clampNotice] : [];
    const nextOffset = input.offset + hits.length;
    if (nextOffset < totalMatched) {
      ctx.enrich.truncated({ shown: hits.length, cap: limit });
      ctx.enrich({ nextOffset });
      notices.push('Use nextOffset as offset with the same query to continue.');
    } else if (totalMatched === 0) {
      const scheduled = input.scheduled_service;
      notices.push(
        `No airports within ${input.radius_km} km of ${origin.latitude}, ${origin.longitude}${input.type ? ` of type ${typeLabel(input.type)}` : ''}${scheduled === undefined ? '' : ` with scheduled_service=${scheduled}`}.`,
      );
      if (input.radius_km < MAX_RADIUS_KM) notices.push(`Widen radius_km (max ${MAX_RADIUS_KM}).`);
      const remedy = airportTypeRemedy(input.type);
      if (remedy === 'drop') notices.push('Drop the type filter.');
      if (remedy === 'add-closed') notices.push('Add closed to type.');
      if (scheduled !== undefined) notices.push('Drop the scheduled_service filter.');
      // A typed search already decides closed airports; the opt-in only widens an untyped one.
      if (!input.type && !input.include_closed)
        notices.push('Set include_closed to include closed airports.');
    } else if (hits.length === 0) {
      notices.push(
        `Offset ${input.offset} is past the ${totalMatched} matching airports. Use a smaller offset to see results.`,
      );
    }
    if (radio?.notice) notices.push(radio.notice);
    if (input.frequency_mhz !== undefined && totalMatched === 0) {
      notices.push(missingFrequencyNotice(input.frequency_mhz));
    }
    if (notices.length > 0) ctx.enrich.notice(notices.join(' '));
    ctx.enrich({ dataAsOf: svc.dataAsOf });

    return {
      airports: hits.map((h) => ({
        airport: toAirportSummary(
          h.airport,
          svc.country(h.airport.isoCountry)?.name,
          svc.region(h.airport.isoRegion)?.name,
        ),
        ...(radio && { matchedFrequencies: radio.forAirport(h.airport.id) }),
        distanceKm: Math.round(h.distanceKm * 100) / 100,
        bearingDeg: Math.round(h.bearingDeg * 10) / 10,
      })),
    };
  },

  format: (result) => {
    const lines = [`## Nearest Airports — ${result.airports.length} shown`];
    for (const h of result.airports) {
      lines.push('');
      lines.push(`**${h.distanceKm} km** at bearing ${h.bearingDeg}°`);
      lines.push(...renderAirportLines(h.airport));
      for (const frequency of h.matchedFrequencies ?? []) lines.push(renderFrequency(frequency));
    }
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
