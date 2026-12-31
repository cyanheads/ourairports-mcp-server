/**
 * @fileoverview ourairports_search_runways — cross-airport runway search. Filters
 * the bundled runway corpus by airport facets (continent / country / region / type /
 * field elevation / scheduled service) and runway facets (surface / min length /
 * min width / lighting), joined back to airport summaries. Returns flat
 * { airport, runway } rows, one per matching runway — the counterpart to
 * ourairports_get_airport's per-airport runway list.
 * @module src/mcp-server/tools/definitions/search-runways.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { getAirportDataService } from '@/services/airport-data/airport-data-service.js';
import { MAX_RADIUS_KM } from '@/services/airport-data/geo.js';
import { SURFACE_CLASSES } from '@/services/airport-data/runway-surface.js';
import { AIRPORT_TYPES } from '@/services/airport-data/types.js';
import { pageLimit } from '../page-limit.js';
import {
  AirportContinentSchema,
  AirportSummarySchema,
  CountryCodeSchema,
  DataAsOfSchema,
  numOrDash,
  RegionCodeSchema,
  RunwaySchema,
  renderAirportLines,
  renderNotice,
  renderRunwayEnds,
  renderRunwayName,
  renderRunwaySpec,
  toAirportSummary,
  toRunway,
  unknownCode,
} from './_schemas.js';
import { elevationFilters, fieldElevation } from './field-elevation.js';
import { orList, placeRemedy } from './place-filter.js';
import { originFields, originResolutionNote, searchOrigin } from './search-origin.js';
import { airportTypeRemedy, typeFilter, typeLabel } from './type-filter.js';

const runwayPageLimit = pageLimit(100);
const surfaceFragment = z.string().trim().min(1);
const surfaceChoices = [...SURFACE_CLASSES, 'unclassified'] as const;

export const searchRunwaysTool = tool('ourairports_search_runways', {
  title: 'Search Runways',
  description:
    'Search the bundled OurAirports corpus by airport attributes (continent, country, region, type, field elevation, scheduled service) and runway attributes. Returns one row per matching runway and counts distinct airports before paging. Elevation bounds use the parent airport field elevation. Supply latitude and longitude together or airport_code to filter by radius and rank by distance to each parent airport. The code only sets the search point. Use sort length_desc for the longest qualifying runways first, with unknown lengths last. Use surface for substrings, ignoring case and accents, surface_class for whole words and abbreviations, or both to narrow the search. Lengths describe the full runway surface, including displaced thresholds and overruns. Minimum length and width filters exclude runways missing the corresponding measurement. Closed airports and runways are excluded unless their respective flags are set; type closed selects runways at closed airports without the airport flag. Use nextOffset to continue the same query and ourairports_list_countries to find valid country and region codes. OurAirports is community-edited. Consult official sources for flight operations.',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },

  errors: [
    {
      reason: 'incomplete_coordinates',
      code: JsonRpcErrorCode.ValidationError,
      when: 'Only one coordinate is supplied, or radius_km has no search point.',
      recovery:
        'Supply both latitude and longitude, use airport_code instead, or omit the origin and radius_km.',
    },
    {
      reason: 'mode_conflict',
      code: JsonRpcErrorCode.ValidationError,
      when: 'An airport_code was combined with coordinates.',
      recovery: 'Supply airport_code alone or both latitude and longitude.',
    },
    {
      reason: 'unknown_code',
      code: JsonRpcErrorCode.NotFound,
      when: 'No airport matched airport_code in any identifier space.',
      recovery:
        'Try ourairports_search_airports with a partial name or municipality to discover the correct code.',
    },
    {
      reason: 'unknown_country',
      code: JsonRpcErrorCode.NotFound,
      when: 'The country code is absent from the bundled country table.',
      recovery: 'Call ourairports_list_countries to discover valid country codes, then retry.',
    },
    {
      reason: 'unknown_region',
      code: JsonRpcErrorCode.NotFound,
      when: 'The region code is absent from the bundled region table.',
      recovery:
        'Call ourairports_list_countries with include_regions and optionally country to discover valid region codes, then retry.',
    },
  ],

  inputAliases: { airportIdent: 'airport_code' },
  input: fieldElevation.safeExtend({
    continent: AirportContinentSchema,
    country: CountryCodeSchema,
    region: RegionCodeSchema,
    ...originFields,
    radius_km: z
      .number()
      .min(1)
      .max(MAX_RADIUS_KM)
      .optional()
      .describe(
        `Search radius in kilometers (1–${MAX_RADIUS_KM}). Defaults to 100 with airport_code or coordinates. Omit without an origin.`,
      ),
    type: typeFilter(AIRPORT_TYPES).describe(
      'One airport type or a nonempty list. Match any selected type. When supplied, only a selection containing closed includes closed airports, regardless of include_closed_airports.',
    ),
    scheduled_service: z
      .boolean()
      .optional()
      .describe(
        'Filter by scheduled airline service at the parent airport: true for runways at airports with it, false for runways at airports without. Omit to include both. OurAirports records whether an airport has airline service, not current schedules or routes.',
      ),
    min_length_ft: z
      .number()
      .min(0)
      .optional()
      .describe(
        'Minimum length of the full runway surface in feet (inclusive), matched against lengthFt — which includes displaced thresholds and overruns, so this is not a usable-distance filter. Runways with an unknown length are excluded when this is set, never assumed to pass.',
      ),
    min_width_ft: z
      .number()
      .min(0)
      .optional()
      .describe(
        'Minimum runway width in feet (inclusive). Metric runways are recorded in converted feet: 59 (18 m), 98 (30 m), 147 or 148 (45 m), 196 or 197 (60 m). Use 59, 98, 147 or 196 to include them with runways of a nominal 60, 100, 150 or 200 ft. Runways with an unknown width are excluded when this is set, never assumed to pass.',
      ),
    surface: z
      .union([
        surfaceFragment.describe('One surface fragment.'),
        z.array(surfaceFragment).min(1).describe('Surface fragments combined with OR.'),
      ])
      .optional()
      .describe(
        'One fragment or a non-empty array of fragments. A runway qualifies when any fragment is a substring of its recorded surface, ignoring case and accents. For example, ["asp", "con", "pem"] matches records such as ASP, ASPH, CON, or PEM.',
      ),
    surface_class: typeFilter(surfaceChoices).describe(
      'One category or a nonempty list. Match any selected category using whole words and codes (e.g. grass includes TURF, gravel includes Piçarra, PEM counts as asphalt and concrete). Use unclassified for missing or unrecognized surfaces. When both surface and surface_class are set, both must match.',
    ),
    lighted: z
      .boolean()
      .optional()
      .describe(
        'Filter by runway lighting: true for lighted runways only, false for unlighted only. Omit to include both.',
      ),
    include_closed_airports: z
      .boolean()
      .default(false)
      .describe(
        'Include runways at airports of type "closed" alongside the other types. Off by default. type "closed" returns them without this flag.',
      ),
    include_closed_runways: z
      .boolean()
      .default(false)
      .describe('Include runways flagged closed. Off by default.'),
    sort: z
      .literal('length_desc')
      .optional()
      .describe(
        'Order by recorded full-surface length descending. Ties retain the default order: nearest airport first with a search point, dataset order otherwise. Unknown lengths come last.',
      ),
    limit: runwayPageLimit.schema,
    offset: z
      .number()
      .int()
      .min(0)
      .default(0)
      .describe('Matching runway rows to skip. Defaults to 0. Use nextOffset to continue.'),
  }),

  output: z.object({
    runways: z
      .array(
        z
          .object({
            airport: AirportSummarySchema.describe(
              'The airport this runway belongs to. Codes the airport lacks are null.',
            ),
            runway: RunwaySchema.describe(
              'The matching runway — full-surface dimensions, surface, lighting, and per-end designators, headings, and displaced thresholds.',
            ),
            distanceKm: z
              .number()
              .nullable()
              .describe(
                'Great-circle distance to the parent airport in kilometers, or null without a query point.',
              ),
            bearingDeg: z
              .number()
              .nullable()
              .describe(
                'Initial bearing to the parent airport in degrees true, or null without a query point. At identical coordinates, 0° is a placeholder.',
              ),
          })
          .describe('A runway paired with its airport (one row per matching runway).'),
      )
      .describe(
        'Matching runways, each paired with its airport. One row per runway — an airport with N matching runways contributes N rows.',
      ),
  }),

  enrichment: {
    resolutionNote: originResolutionNote,
    totalCount: z.number().describe('Total matching runways before offset and limit.'),
    airportCount: z
      .number()
      .describe('Distinct airports with at least one matching runway before offset and limit.'),
    truncated: z
      .boolean()
      .optional()
      .describe('Present and true only when matches remain after this page.'),
    shown: z
      .number()
      .optional()
      .describe('Number of runway rows returned. Present only when results were truncated.'),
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

  enrichmentTrailer: {
    airportCount: { label: 'Distinct airports' },
    resolutionNote: { label: 'Resolution' },
    notice: { render: renderNotice },
  },

  handler(input, ctx) {
    const { radius_km, offset } = input;
    const svc = getAirportDataService();
    const origin = searchOrigin(svc, input);
    if (origin.kind === 'unknown')
      throw ctx.fail('unknown_code', ...unknownCode(svc, 'airport_code', origin.code));
    if (origin.kind === 'mixed') throw ctx.fail('mode_conflict');
    if (origin.kind === 'partial' || (origin.kind === 'none' && radius_km !== undefined))
      throw ctx.fail('incomplete_coordinates');
    if (origin.kind === 'point' && origin.resolutionNote)
      ctx.enrich({ resolutionNote: origin.resolutionNote });
    const spatial =
      origin.kind === 'point'
        ? { latitude: origin.latitude, longitude: origin.longitude, radiusKm: radius_km ?? 100 }
        : undefined;
    if (input.country && !svc.country(input.country))
      throw ctx.fail('unknown_country', `Unknown country code "${input.country}".`);
    if (input.region && !svc.region(input.region))
      throw ctx.fail('unknown_region', `Unknown region code "${input.region}".`);
    const { limit, notice: clampNotice } = runwayPageLimit.resolve(input.limit, ctx);
    const surfaceClass =
      typeof input.surface_class === 'string' ? [input.surface_class] : input.surface_class;
    const result = svc.searchRunways({
      ...(input.continent && { continent: input.continent }),
      ...(input.country && { country: input.country }),
      ...(input.region && { region: input.region }),
      ...(input.type && { type: input.type }),
      ...(input.scheduled_service !== undefined && { scheduledService: input.scheduled_service }),
      ...elevationFilters(input),
      ...(input.surface && { surface: input.surface }),
      ...(surfaceClass && { surfaceClass }),
      ...(input.min_length_ft !== undefined && { minLengthFt: input.min_length_ft }),
      ...(input.min_width_ft !== undefined && { minWidthFt: input.min_width_ft }),
      ...(input.lighted !== undefined && { lighted: input.lighted }),
      includeClosedAirports: input.include_closed_airports,
      includeClosedRunways: input.include_closed_runways,
      ...(spatial && { spatial }),
      ...(input.sort && { sort: input.sort }),
      limit,
      offset,
    });

    ctx.enrich.total(result.totalMatched);
    ctx.enrich({ airportCount: result.airportCount });
    const notices = clampNotice ? [clampNotice] : [];
    const shown = result.matches.length;
    const nextOffset = offset + shown;
    if (nextOffset < result.totalMatched) {
      ctx.enrich.truncated({ shown, cap: limit });
      ctx.enrich({ nextOffset });
      notices.push('Use nextOffset as offset with the same query to continue.');
    } else if (result.totalMatched === 0) {
      const surfaces = typeof input.surface === 'string' ? [input.surface] : input.surface;
      const facets = [
        input.continent ? `continent=${input.continent}` : null,
        input.country ? `country=${input.country}` : null,
        input.region ? `region=${input.region}` : null,
        input.min_elevation_ft !== undefined ? `min_elevation_ft=${input.min_elevation_ft}` : null,
        input.max_elevation_ft !== undefined ? `max_elevation_ft=${input.max_elevation_ft}` : null,
        input.type ? `type=${typeLabel(input.type)}` : null,
        input.scheduled_service !== undefined
          ? `scheduled_service=${input.scheduled_service}`
          : null,
        input.min_length_ft !== undefined ? `min_length_ft=${input.min_length_ft}` : null,
        input.min_width_ft !== undefined ? `min_width_ft=${input.min_width_ft}` : null,
        surfaces ? `surface=${surfaces.join(' or ')}` : null,
        surfaceClass ? `surface_class=${surfaceClass.join(' or ')}` : null,
        input.lighted !== undefined ? `lighted=${input.lighted}` : null,
        spatial
          ? `within ${spatial.radiusKm} km of ${spatial.latitude}, ${spatial.longitude}`
          : null,
      ]
        .filter(Boolean)
        .join(', ');
      // Only remedies that could add rows: a typed search already decides closed airports.
      const remedy = airportTypeRemedy(input.type);
      const place = placeRemedy(svc, input, 'runways');
      const canShorten = surfaces?.some((fragment) => [...fragment].length > 1);
      const minimums = [
        input.min_length_ft ? 'min_length_ft' : null,
        input.min_width_ft ? 'min_width_ft' : null,
      ].filter((name) => name !== null);
      const dropped = [
        surfaces && !canShorten ? 'surface' : null,
        surfaceClass && surfaceClass.length < surfaceChoices.length ? 'surface_class' : null,
        input.min_length_ft === 0 ? 'min_length_ft' : null,
        input.min_width_ft === 0 ? 'min_width_ft' : null,
        input.min_elevation_ft !== undefined ? 'min_elevation_ft' : null,
        input.max_elevation_ft !== undefined ? 'max_elevation_ft' : null,
        input.lighted !== undefined ? 'lighted' : null,
        remedy === 'drop' ? 'type' : null,
        input.scheduled_service !== undefined ? 'scheduled_service' : null,
        ...place.drop,
      ].filter((name) => name !== null);
      const closed = [
        input.type || input.include_closed_airports ? null : 'airports',
        input.include_closed_runways ? null : 'runways',
      ].filter((kind) => kind !== null);
      const remedies = place.only
        ? `dropping ${orList.format(place.drop)}`
        : orList.format(
            [
              canShorten ? 'shortening surface fragments' : null,
              remedy === 'add-closed' ? 'adding closed to type' : null,
              minimums.length > 0 ? `lowering ${orList.format(minimums)}` : null,
              dropped.length > 0 ? `dropping ${orList.format(dropped)}` : null,
              spatial && spatial.radiusKm < MAX_RADIUS_KM
                ? `widening radius_km (max ${MAX_RADIUS_KM})`
                : null,
              closed.length > 0 ? `opting in to closed ${orList.format(closed)}` : null,
            ].filter((remedy) => remedy !== null),
          );
      notices.push(
        `No runways matched${facets ? ` ${facets}` : ''}.${remedies ? ` Relax filters by ${remedies}.` : ''}`,
      );
    } else if (shown === 0) {
      notices.push(
        `The requested offset ${offset} is past the ${result.totalMatched} matching runway${result.totalMatched === 1 ? '' : 's'}. Use a smaller offset to see results.`,
      );
    }
    if (notices.length > 0) ctx.enrich.notice(notices.join(' '));
    ctx.enrich({ dataAsOf: svc.dataAsOf });

    return {
      runways: result.matches.map((m) => ({
        airport: toAirportSummary(
          m.airport,
          svc.country(m.airport.isoCountry)?.name,
          svc.region(m.airport.isoRegion)?.name,
        ),
        runway: toRunway(m.runway),
        distanceKm: m.distanceKm === null ? null : Math.round(m.distanceKm * 100) / 100,
        bearingDeg: m.bearingDeg === null ? null : Math.round(m.bearingDeg * 10) / 10,
      })),
    };
  },

  format: (result) => {
    const lines = [`## Runway Search — ${result.runways.length} shown`];
    for (const { airport, runway: r, distanceKm, bearingDeg } of result.runways) {
      lines.push('');
      lines.push(...renderAirportLines(airport));
      lines.push(`  **Runway ${renderRunwayName(r)}** ${renderRunwaySpec(r)}`);
      lines.push(`  ${renderRunwayEnds(r)}`);
      lines.push(
        `  **Distance:** ${numOrDash(distanceKm)} km at bearing ${numOrDash(bearingDeg)}°`,
      );
    }
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
