/**
 * @fileoverview Navigation aids by coordinate, associated airport, exact ident, or geography.
 * Every mode reports filtered totals and stable offset continuation.
 * @module src/mcp-server/tools/definitions/find-navaids.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { getAirportDataService } from '@/services/airport-data/airport-data-service.js';
import { bearingDeg, haversineKm, MAX_RADIUS_KM } from '@/services/airport-data/geo.js';
import { NAVAID_TYPES, type NavaidPage } from '@/services/airport-data/types.js';
import { pageLimit } from '../page-limit.js';
import {
  buildResolutionNote,
  CountryCodeSchema,
  DataAsOfSchema,
  escapeMarkdown,
  NavaidSchema,
  numOrDash,
  RegionCodeSchema,
  renderNavaidFrequency,
  renderNotice,
  textOrDash,
  toNavaid,
} from './_schemas.js';

const limitPolicy = pageLimit(50);

/** Distance and bearing rounded to 0.01 km and 0.1°, the same in coordinate and airport modes. */
const located = (distanceKm: number, bearing: number) => ({
  distanceKm: Math.round(distanceKm * 100) / 100,
  bearingDeg: Math.round(bearing * 10) / 10,
});

export const findNavaidsTool = tool('ourairports_find_navaids', {
  title: 'Find Navaids',
  description:
    "Find navigation aids (VOR, VOR-DME, DME, NDB, NDB-DME, TACAN, VORTAC) in exactly one mode. Use latitude and longitude for proximity, airport_code for an associated airport, ident for every exact navaid-code holder, or geography alone. Filter any mode by the navaid's country and the associated airport's region independently, or use one or both filters alone for geography mode. Coordinate mode ranks nearest first. Other modes use dataset order. Coordinate and airport modes apply radius_km and report distance (km) and bearing (degrees true) from the query or airport reference point. Omit radius_km in airport mode for all associations. frequencyKhz covers every type. frequencyMhz gives the VHF or paired-VHF frequency and is null for NDB and NDB-DME. Each aid includes DME pairing and recorded transmitter position and elevation, usage, power, and magnetic variation. totalCount counts matches before paging. Pass nextOffset as offset with the same query to continue. No matches return an empty list. An unknown airport_code is an error. Shared airport codes carry a resolutionNote naming other holders. OurAirports is community-edited — not authoritative for flight operations.",
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },

  errors: [
    {
      reason: 'mode_conflict',
      code: JsonRpcErrorCode.ValidationError,
      when: 'Coordinates are incomplete, multiple query modes were supplied, or no query mode was supplied.',
      recovery:
        'Choose exactly one mode. Supply latitude and longitude, airport_code for associated navaids, or ident for an exact navaid code. To list by geography alone, supply country, region, or both.',
    },
    {
      reason: 'unknown_code',
      code: JsonRpcErrorCode.NotFound,
      when: 'airport_code did not match any airport in any identifier space.',
      recovery:
        'Verify the code with ourairports_search_airports or ourairports_get_airport, then retry airport mode.',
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
        'Call ourairports_list_countries with include_regions to discover valid region codes, then retry.',
    },
  ],

  inputAliases: { airportIdent: 'airport_code' },
  input: z.object({
    country: CountryCodeSchema.describe(
      `Navaid country, including unassociated aids. ${CountryCodeSchema.description}`,
    ),
    region: RegionCodeSchema.describe(
      `Region of the airport linked by exact ident. Omitted aids without a known region are counted for the supplied country or the region's country. ${RegionCodeSchema.description}`,
    ),
    latitude: z
      .number()
      .min(-90)
      .max(90)
      .optional()
      .describe(
        'Coordinate mode: query point latitude (−90 to 90). Provide with longitude; mutually exclusive with airport_code and ident.',
      ),
    longitude: z
      .number()
      .min(-180)
      .max(180)
      .optional()
      .describe('Coordinate mode: query point longitude (−180 to 180). Provide with latitude.'),
    radius_km: z
      .number()
      .min(1)
      .max(MAX_RADIUS_KM)
      .optional()
      .describe(
        `Search radius in kilometers (1–${MAX_RADIUS_KM}). Coordinate mode defaults to 100 km. Airport mode filters from the airport reference point when supplied. Ident and geography modes report an ignored radius.`,
      ),
    airport_code: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe(
        'Airport mode: any airport code (IATA/ICAO/GPS/local/ident); returns the navaids serving that airport. Case-insensitive; surrounding whitespace is ignored. Mutually exclusive with latitude/longitude and ident.',
      ),
    ident: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe(
        'Ident mode: exact navaid ident, case-insensitive with surrounding whitespace ignored. Returns all holders, including navaids with no associated airport. Mutually exclusive with coordinates and airport_code.',
      ),
    type: z
      .enum(NAVAID_TYPES)
      .optional()
      .describe('Restrict to one navaid type: NDB, VOR-DME, VORTAC, TACAN, VOR, DME, or NDB-DME.'),
    limit: limitPolicy.schema,
    offset: z
      .number()
      .int()
      .min(0)
      .default(0)
      .describe(
        'Number of matching navaids to skip in the same query and data snapshot. Use nextOffset to continue.',
      ),
  }),

  output: z.object({
    mode: z
      .enum(['coordinate', 'airport', 'ident', 'geography'])
      .describe('Which query mode was used.'),
    airportIdent: z
      .string()
      .nullable()
      .describe('Resolved airport ident in airport mode, otherwise null.'),
    navaids: z
      .array(
        NavaidSchema.extend({
          distanceKm: z
            .number()
            .nullable()
            .describe(
              'Great-circle distance in km from the query point or airport reference point, null in ident and geography modes.',
            ),
          bearingDeg: z
            .number()
            .nullable()
            .describe(
              'Initial bearing in degrees true from the query point or airport reference point, null in ident and geography modes.',
            ),
        }).describe(
          'A navaid with its frequency (kHz, plus MHz where the type has a VHF frequency), type, position, DME pairing and recorded transmitter position, service volume, power, magnetic variation, and — in coordinate and airport modes — distance and bearing from the query point or airport reference point.',
        ),
      )
      .describe('Matching navaids. Nearest-first in coordinate mode, dataset order otherwise.'),
  }),

  enrichment: {
    totalCount: z
      .number()
      .describe('Navaids matching the selected mode and its filters before offset and limit.'),
    truncated: z
      .boolean()
      .optional()
      .describe('Present and true only when matching navaids remain after this page.'),
    shown: z
      .number()
      .optional()
      .describe('Number of navaids returned. Present only when results were truncated.'),
    cap: z
      .number()
      .optional()
      .describe('The limit that was applied. Present only when results were truncated.'),
    nextOffset: z
      .number()
      .int()
      .optional()
      .describe(
        'Offset for the next page using the same query. Absent on final and past-end pages.',
      ),
    notice: z
      .string()
      .optional()
      .describe(
        'Radius handling, unknown-region exclusions, limit clamping, continuation, past-end guidance, or an explanation of an empty match set.',
      ),
    resolutionNote: z
      .string()
      .optional()
      .describe(
        "Airport mode, present only when airport_code is also a code of other airports: the identifier space that matched, why this airport won, and each other airport's ident, country, and code space.",
      ),
    dataAsOf: DataAsOfSchema,
  },

  enrichmentTrailer: {
    resolutionNote: { label: 'Resolution' },
    notice: { render: renderNotice },
  },

  handler(input, ctx) {
    const svc = getAirportDataService();

    const hasCoord = input.latitude !== undefined && input.longitude !== undefined;
    const hasPartialCoord = input.latitude !== undefined || input.longitude !== undefined;
    // Schema trims and rejects blank airport_code, so presence alone selects
    // airport mode — whitespace can no longer fall through to mode_conflict (#7).
    const hasAirport = input.airport_code !== undefined;
    const hasIdent = input.ident !== undefined;

    // Exactly one mode. A lone latitude or longitude is also a conflict.
    if (hasPartialCoord && !hasCoord) {
      const supplied = input.latitude !== undefined ? 'latitude' : 'longitude';
      const missing = input.latitude !== undefined ? 'longitude' : 'latitude';
      throw ctx.fail(
        'mode_conflict',
        `${supplied} was supplied without ${missing}.${hasAirport ? ' airport_code cannot be combined with coordinates.' : ''}${hasIdent ? ' ident cannot be combined with coordinates.' : ''}`,
      );
    }
    const modes = Number(hasAirport) + Number(hasCoord) + Number(hasIdent);
    if (modes > 1 || (!modes && !input.country && !input.region)) {
      throw ctx.fail(
        'mode_conflict',
        hasIdent
          ? 'ident cannot be combined with airport_code or latitude/longitude.'
          : hasAirport
            ? 'Both latitude/longitude and airport_code were supplied.'
            : 'Supply latitude/longitude, airport_code, or ident. For geography mode, supply country or region or both.',
      );
    }

    const country = input.country?.toUpperCase();
    const region = svc.region(input.region);
    if (country && !svc.country(country))
      throw ctx.fail('unknown_country', `Unknown country code "${country}".`);
    if (input.region && !region)
      throw ctx.fail('unknown_region', `Unknown region code "${input.region}".`);
    const facets = { ...(country && { country }), ...(region && { region }) };
    const geography = country || region ? facets : undefined;
    const { limit, notice } = limitPolicy.resolve(input.limit, ctx);
    const finish = <T extends { navaids: unknown[] }>(
      result: T,
      { totalMatched: total, missingRegionCount, missingCountryCount }: NavaidPage<unknown>,
      emptyNotice: string,
      radiusNotice?: string,
    ): T => {
      const notices = notice ? [notice] : [];
      if (radiusNotice) notices.push(radiusNotice);
      if (missingCountryCount) {
        notices.push(
          `Excluded ${missingCountryCount} otherwise matching navaid${missingCountryCount === 1 ? '' : 's'} with no recorded country.`,
        );
      }
      if (missingRegionCount) {
        notices.push(
          `Excluded ${missingRegionCount} ${country || region?.isoCountry} navaid${missingRegionCount === 1 ? '' : 's'} matching the other filters without a known associated airport region.`,
        );
      }
      ctx.enrich.total(total);
      const nextOffset = input.offset + result.navaids.length;
      if (nextOffset < total) {
        ctx.enrich({ nextOffset });
        ctx.enrich.truncated({ shown: result.navaids.length, cap: limit });
        notices.push(
          `Continue with offset ${nextOffset} (nextOffset) and the same query to read more navaids.`,
        );
      } else if (total > 0 && result.navaids.length === 0) {
        notices.push(
          `The offset ${input.offset} is past the ${total} matching navaids. Retry with offset 0 or a previous nextOffset.`,
        );
      }
      if (total === 0) notices.push(emptyNotice);
      if (geography && !result.navaids.length) {
        const labels = [
          country && `country=${country}`,
          region && `region=${region.code}`,
          input.type && `type=${input.type}`,
        ];
        notices.push(`Filters: ${labels.filter(Boolean).join(', ')}.`);
      }
      if (notices.length > 0) ctx.enrich.notice(notices.join(' '));
      ctx.enrich({ dataAsOf: svc.dataAsOf });
      return result;
    };

    if (input.latitude !== undefined && input.longitude !== undefined) {
      const radiusKm = input.radius_km ?? 100;
      const page = svc.nearbyNavaids(
        input.latitude,
        input.longitude,
        radiusKm,
        limit,
        input.type,
        input.offset,
        geography,
      );
      const recovery = [
        radiusKm < MAX_RADIUS_KM ? `Widen radius_km (max ${MAX_RADIUS_KM})` : null,
        input.type ? 'drop the type filter' : null,
        geography ? 'check country and region' : null,
      ]
        .filter(Boolean)
        .join(' or ');
      return finish(
        {
          mode: 'coordinate' as const,
          airportIdent: null,
          navaids: page.navaids.map((h) => ({
            ...toNavaid(h.navaid),
            ...located(h.distanceKm, h.bearingDeg),
          })),
        },
        page,
        `No ${geography ? 'matching ' : ''}navaids within ${radiusKm} km of ${input.latitude}, ${input.longitude}${input.type ? ` of type ${input.type}` : ''}.${recovery ? ` ${recovery} and retry.` : ' The search already covers the globe.'}`,
      );
    }

    if (input.airport_code === undefined) {
      const page = input.ident
        ? svc.navaidsByIdent(input.ident, input.type, limit, input.offset, geography)
        : svc.navaidsByGeography(facets, input.type, limit, input.offset);
      return finish(
        {
          mode: input.ident ? ('ident' as const) : ('geography' as const),
          airportIdent: null,
          navaids: page.navaids.map((n) => ({
            ...toNavaid(n),
            distanceKm: null,
            bearingDeg: null,
          })),
        },
        page,
        input.ident
          ? `No navaids matched ident "${input.ident}"${input.type ? ` of type ${input.type}` : ''}${geography ? ' with these filters' : ''}. Verify the navaid ident${input.type ? ' or drop the type filter' : ''}; use airport_code only for an airport identifier.`
          : 'No navaids matched these filters. Check the navaid country and associated airport region.',
        input.radius_km === undefined
          ? undefined
          : `${input.ident ? 'Ident' : 'Geography'} mode ignored radius_km.`,
      );
    }

    // Airport mode — resolve the code at the tool boundary so an unknown code
    // carries the declared unknown_code recovery hint (mirrors get_airport),
    // then look up associated navaids. "Found but no navaids" is an empty list.
    const code = input.airport_code;
    const resolution = svc.resolveByCode(code);
    if (!resolution) {
      throw ctx.fail('unknown_code', `No airport found for code "${code}".`, { code });
    }
    const { airport } = resolution;
    const ident = airport.ident;
    // A code shared with other airports resolves silently otherwise; the note
    // is its own field so notice-writing paths (last-wins) never overwrite it.
    if (resolution.sharedWith.length > 0) {
      ctx.enrich({ resolutionNote: buildResolutionNote(code, resolution) });
    }
    const { latitudeDeg: lat, longitudeDeg: lon } = airport;
    const radiusKm = input.radius_km;
    const area =
      radiusKm === undefined ? undefined : { latitudeDeg: lat, longitudeDeg: lon, radiusKm };
    const page = svc.navaidsForAirport(ident, input.type, limit, input.offset, area, geography);
    const typeLabel = input.type ? ` of type ${input.type}` : '';
    return finish(
      {
        mode: 'airport' as const,
        airportIdent: ident,
        navaids: page.navaids.map((n) => ({
          ...toNavaid(n),
          ...located(
            haversineKm(lat, lon, n.latitudeDeg, n.longitudeDeg),
            bearingDeg(lat, lon, n.latitudeDeg, n.longitudeDeg),
          ),
        })),
      },
      page,
      geography
        ? `No associated navaids matched these filters for ${ident}${radiusKm === undefined ? '' : ` within ${radiusKm} km of the airport reference point`}. Check the navaid country and associated airport region.`
        : radiusKm === undefined
          ? `Airport ${ident} was found but has no associated navaids${typeLabel} in the dataset. Many small fields have none; try coordinate mode around ${lat}, ${lon} to find nearby enroute navaids.`
          : `No associated navaids${typeLabel} within ${radiusKm} km of the ${ident} reference point. Widen or omit radius_km, or try coordinate mode to include navaids without this association.`,
      radiusKm !== undefined && page.totalMatched > 0
        ? `Filtered to within ${radiusKm} km of the ${ident} reference point.`
        : undefined,
    );
  },

  format: (result) => {
    const lines = [
      `## Navaids — ${result.navaids.length} shown`,
      `**Mode:** ${result.mode} | **Airport:** ${textOrDash(result.airportIdent)}`,
    ];
    for (const n of result.navaids) {
      lines.push('');
      lines.push(
        `**${escapeMarkdown(n.ident)} — ${escapeMarkdown(n.name)}** [${escapeMarkdown(n.type)}] (id ${n.id})`,
      );
      lines.push(`**Frequency:** ${renderNavaidFrequency(n)}`);
      lines.push(
        `**Usage:** ${textOrDash(n.usageType)} | **Power:** ${textOrDash(n.power)} | **Magnetic variation:** ${numOrDash(n.magneticVariationDeg)}° actual, ${numOrDash(n.slavedVariationDeg)}° slaved`,
      );
      lines.push(
        `**Position:** ${n.latitudeDeg}, ${n.longitudeDeg} · elevation ${numOrDash(n.elevationFt)} ft`,
      );
      lines.push(`**Distance:** ${numOrDash(n.distanceKm)} km at ${numOrDash(n.bearingDeg)}°`);
      lines.push(
        `**DME channel:** ${textOrDash(n.dmeChannel)} · paired VHF ${numOrDash(n.dmeFrequencyKhz)} kHz | **Serves:** ${textOrDash(n.associatedAirport)} | **Country:** ${textOrDash(n.isoCountry)}`,
      );
      lines.push(
        `**DME position:** ${numOrDash(n.dmeLatitudeDeg)}, ${numOrDash(n.dmeLongitudeDeg)} · elevation ${numOrDash(n.dmeElevationFt)} ft`,
      );
    }
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
