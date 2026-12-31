/**
 * @fileoverview Navigation aids by coordinate, associated airport, exact ident, name, geography, or frequency.
 * Every mode reports filtered totals and stable offset continuation.
 * @module src/mcp-server/tools/definitions/find-navaids.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { getAirportDataService } from '@/services/airport-data/airport-data-service.js';
import { MAX_RADIUS_KM } from '@/services/airport-data/geo.js';
import { NAVAID_TYPES, type NavaidFilter, type NavaidPage } from '@/services/airport-data/types.js';
import { pageLimit } from '../page-limit.js';
import {
  buildResolutionNote,
  CountryCodeSchema,
  DataAsOfSchema,
  joinWords,
  NavaidSchema,
  RegionCodeSchema,
  renderNavaidLines,
  renderNotice,
  textOrDash,
  toAirportNavaid,
  toNavaid,
  unknownCode,
} from './_schemas.js';
import { orList } from './place-filter.js';
import { typeFilter, typeLabel } from './type-filter.js';

const limitPolicy = pageLimit(50);

/** The input behind each filter, in the order an empty result names them. */
const FILTER_INPUTS = {
  frequencyKhz: 'frequency_khz',
  type: 'type',
  country: 'country',
  region: 'region',
  area: 'radius_km',
} as const satisfies Record<keyof NavaidFilter, string>;

/**
 * What to drop from an empty query: each filter whose removal alone brings
 * matches, else all of them together. Undefined when that brings none either.
 */
function dropRemedy(
  filter: NavaidFilter,
  count: (filter: NavaidFilter) => number,
): string | undefined {
  const applied = (Object.keys(FILTER_INPUTS) as (keyof NavaidFilter)[]).filter(
    (key) => filter[key] !== undefined,
  );
  const without = (dropped: readonly (keyof NavaidFilter)[]): string[] => {
    const kept = { ...filter };
    for (const key of dropped) delete kept[key];
    const matches = count(kept);
    const inputs = joinWords(dropped.map((key) => FILTER_INPUTS[key]));
    return matches ? [`${inputs} to match ${matches} navaid${matches === 1 ? '' : 's'}`] : [];
  };
  const single = applied.flatMap((key) => without([key]));
  const remedies = single.length ? single : without(applied);
  return remedies.length ? `Drop ${orList.format(remedies)}.` : undefined;
}

export const findNavaidsTool = tool('ourairports_find_navaids', {
  title: 'Find Navaids',
  description:
    "Find navigation aids (VOR, VOR-DME, DME, NDB, NDB-DME, TACAN, VORTAC) in exactly one mode. Use latitude and longitude for proximity, airport_code for an associated airport, ident for every exact navaid-code holder, name for navaid word prefixes, or geography or frequency_khz alone. Filter any mode by frequency_khz, or by the navaid's country and the associated airport's region independently. One or both geography filters alone select geography mode, and frequency_khz alone selects frequency mode. Coordinate mode ranks nearest first. Name mode puts whole names first. Otherwise results follow dataset order. Coordinate and airport modes apply radius_km and report distance (km) and bearing (degrees true) from the query or airport reference point. Omit radius_km in airport mode for all associations. frequencyKhz covers every type. frequencyMhz gives the VHF or paired-VHF frequency and is null for NDB and NDB-DME. Each aid includes DME pairing and recorded transmitter position and elevation, usage, power, and magnetic variation. totalCount counts matches before paging. Pass nextOffset as offset with the same query to continue. No matches return an empty list. An unknown airport_code is an error. Shared airport codes carry a resolutionNote naming other holders. OurAirports is community-edited — not authoritative for flight operations.",
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },

  errors: [
    {
      reason: 'mode_conflict',
      code: JsonRpcErrorCode.ValidationError,
      when: 'Coordinates are incomplete, multiple query modes were supplied, or no query mode was supplied.',
      recovery:
        'Choose exactly one mode. Supply latitude and longitude, airport_code for associated navaids, ident for an exact navaid code, or name for navaid word prefixes. To list by geography alone, supply country, region, or both. To list by frequency alone, supply frequency_khz.',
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
        'Coordinate mode: query point latitude (−90 to 90). Provide with longitude; mutually exclusive with airport_code, ident, and name.',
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
        `Search radius in kilometers (1–${MAX_RADIUS_KM}). Coordinate mode defaults to 100 km. Airport mode filters from the airport reference point when supplied. Every other mode reports an ignored radius.`,
      ),
    airport_code: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe(
        'Airport mode: any airport code (IATA/ICAO/GPS/local/ident); returns the navaids serving that airport. Case-insensitive; surrounding whitespace is ignored. Mutually exclusive with latitude/longitude, ident, and name.',
      ),
    ident: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe(
        'Ident mode: exact navaid ident, case-insensitive with surrounding whitespace ignored. Returns all holders, including navaids with no associated airport. If nothing matches as typed, type words are ignored (SEA VORTAC finds SEA). Mutually exclusive with coordinates, airport_code, and name.',
      ),
    name: z
      .union([
        z.literal(''),
        z.string().trim().min(1).describe('A nonblank navaid name or prefix.'),
      ])
      .optional()
      .describe(
        'Name mode: every word must start a navaid name word, in any order. Ignores case and Latin accents. Whole normalized names rank first. If nothing matches as typed, type words are ignored (Canarsie VOR finds the Canarsie VOR-DME). Exclusive with coordinates, airport_code and ident. An empty string is unset. Whitespace alone is invalid.',
      ),
    frequency_khz: z
      .number()
      .int('Supply whole kHz. Multiply MHz by 1,000 (112.3 MHz is 112300).')
      .positive()
      .optional()
      .describe(
        'Recorded frequency in whole kHz, matched against frequencyKhz or dmeFrequencyKhz. An NDB on 281 kHz is 281. For a VOR, DME or TACAN multiply MHz by 1,000 (112.3 MHz is 112300). Filters any mode. Alone or with type it selects frequency mode.',
      ),
    type: typeFilter(NAVAID_TYPES).describe(
      'One navaid type or a nonempty list. Match any selected type.',
    ),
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
      .enum(['coordinate', 'airport', 'ident', 'name', 'geography', 'frequency'])
      .describe('Which query mode was used.'),
    airportIdent: z
      .string()
      .nullable()
      .describe('Resolved airport ident in airport mode, otherwise null.'),
    navaids: z
      .array(NavaidSchema)
      .describe(
        'Matching navaids. Nearest-first in coordinate mode, whole names first in name mode, dataset order otherwise. When type words were ignored, aids of that type come first, in name mode within whole names and within other matches.',
      ),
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
        'Radius handling, type words ignored in name or ident, geography exclusions, how a frequency_khz that could be MHz was read, limit clamping, continuation, past-end guidance, or an explanation of an empty match set.',
      ),
    resolutionNote: z
      .string()
      .optional()
      .describe(
        "Airport mode, present only when airport_code is also a code of other airports: the identifier space that matched, the selected airport and whether it is closed, why it won, and each other airport's name, ident, country, code spaces and whether it is closed.",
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
        `${supplied} was supplied without ${missing}.${hasAirport ? ' airport_code cannot be combined with coordinates.' : ''}${hasIdent ? ' ident cannot be combined with coordinates.' : ''}${input.name ? ' name cannot be combined with coordinates.' : ''}`,
      );
    }
    const modes = Number(hasAirport) + Number(hasCoord) + Number(hasIdent);
    if (input.name && modes) {
      throw ctx.fail(
        'mode_conflict',
        'name cannot be combined with coordinates, airport_code or ident.',
      );
    }
    const khz = input.frequency_khz;
    const canBrowse = input.country || input.region || khz !== undefined;
    if (modes > 1 || (!modes && !input.name && !canBrowse)) {
      throw ctx.fail(
        'mode_conflict',
        hasIdent
          ? 'ident cannot be combined with airport_code or latitude/longitude.'
          : hasAirport
            ? 'Both latitude/longitude and airport_code were supplied.'
            : 'Supply latitude/longitude, airport_code, ident, name, or frequency_khz. For geography mode, supply country or region or both.',
      );
    }

    const country = input.country?.toUpperCase();
    const region = svc.region(input.region);
    if (country && !svc.country(country))
      throw ctx.fail('unknown_country', `Unknown country code "${country}".`);
    if (input.region && !region)
      throw ctx.fail('unknown_region', `Unknown region code "${input.region}".`);
    const filter: NavaidFilter = {
      ...(khz !== undefined && { frequencyKhz: khz }),
      ...(input.type && { type: input.type }),
      ...(country && { country }),
      ...(region && { region }),
    };
    const geography = Boolean(country || region);
    const ofType = input.type ? ` of type ${typeLabel(input.type)}` : '';
    const qualifier = `${ofType}${khz === undefined ? '' : ` on ${khz} kHz`}`;
    const { limit, notice } = limitPolicy.resolve(input.limit, ctx);
    const finish = <T extends { navaids: unknown[] }>(
      result: T,
      page: NavaidPage<unknown>,
      emptyNotice: () => string,
      radiusNotice?: string,
    ): T => {
      const { totalMatched: total, missingRegionCount, missingCountryCount, ignoredWords } = page;
      const notices = notice ? [notice] : [];
      if (radiusNotice) notices.push(radiusNotice);
      if (ignoredWords) {
        const words = joinWords(ignoredWords.map((word) => `"${word}"`));
        notices.push(
          `Ignored ${words} in ${hasIdent ? 'ident' : 'name'} as ${ignoredWords.length === 1 ? 'a navaid type word' : 'navaid type words'}. Only the type input filters by type.`,
        );
      }
      if (missingCountryCount) {
        notices.push(
          `Excluded ${missingCountryCount} otherwise matching navaid${missingCountryCount === 1 ? '' : 's'} with no recorded country.`,
        );
      }
      if (missingRegionCount) {
        notices.push(
          `Excluded ${missingRegionCount} ${country || region?.isoCountry} navaid${missingRegionCount === 1 ? '' : 's'}${qualifier} matching the other filters without a known associated airport region.`,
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
          `The offset ${input.offset} is past the ${total} matching navaid${total === 1 ? '' : 's'}. Retry with offset 0 or a previous nextOffset.`,
        );
      }
      if (total === 0) notices.push(emptyNotice());
      // Recorded VHF values run from 108 to 135.5 MHz, and some NDBs are tuned to the
      // same numbers in kHz, so say how the value was read and never convert it.
      if (khz !== undefined && khz >= 108 && khz <= 136) {
        notices.push(
          `frequency_khz ${khz} means ${khz} kHz. A VOR, DME or TACAN on ${khz} MHz is ${khz * 1000}.`,
        );
      } else if (khz !== undefined && total === 0) {
        notices.push('frequency_khz is in kHz, such as 281 for an NDB or 112300 for 112.3 MHz.');
      }
      if (geography && !result.navaids.length) {
        const labels = [
          country && `country=${country}`,
          region && `region=${region.code}`,
          input.type && `type=${typeLabel(input.type)}`,
          khz !== undefined && `frequency_khz=${khz}`,
        ];
        notices.push(`Filters: ${labels.filter(Boolean).join(', ')}.`);
      }
      if (notices.length > 0) ctx.enrich.notice(notices.join(' '));
      ctx.enrich({ dataAsOf: svc.dataAsOf });
      return result;
    };

    const { latitude, longitude } = input;
    if (latitude !== undefined && longitude !== undefined) {
      const radiusKm = input.radius_km ?? 100;
      const page = svc.nearbyNavaids(latitude, longitude, radiusKm, limit, filter, input.offset);
      return finish(
        {
          mode: 'coordinate' as const,
          airportIdent: null,
          navaids: page.navaids.map((hit) => toNavaid(hit.navaid, hit)),
        },
        page,
        () => {
          const remedy = dropRemedy(
            filter,
            (kept) => svc.nearbyNavaids(latitude, longitude, radiusKm, 1, kept).totalMatched,
          );
          const hints = [
            radiusKm < MAX_RADIUS_KM && `Widen radius_km (max ${MAX_RADIUS_KM}) and retry.`,
            remedy,
          ]
            .filter(Boolean)
            .join(' ');
          return `No ${geography ? 'matching ' : ''}navaids within ${radiusKm} km of ${latitude}, ${longitude}${qualifier}. ${hints || 'The search already covers the globe.'}`;
        },
      );
    }

    if (input.airport_code === undefined) {
      const { ident, name } = input;
      const applied = `${qualifier}${geography ? ' with these filters' : ''}`;
      let mode: 'ident' | 'name' | 'geography' | 'frequency';
      let page: NavaidPage;
      let emptyNotice: () => string;
      if (ident) {
        mode = 'ident';
        page = svc.navaidsByIdent(ident, filter, limit, input.offset);
        emptyNotice = () => {
          const hints = [
            dropRemedy(filter, (kept) => svc.navaidsByIdent(ident, kept, 1).totalMatched),
            svc.navaidsByName(ident, filter, 1).totalMatched > 0 &&
              'Try name instead of ident with offset 0 to see matching navaid names.',
          ].filter(Boolean);
          return `No navaids matched ident "${ident}"${applied}. ${hints.join(' ') || 'Verify the navaid ident; use airport_code only for an airport identifier.'}`;
        };
      } else if (name) {
        mode = 'name';
        page = svc.navaidsByName(name, filter, limit, input.offset);
        emptyNotice = () => {
          const hints = [
            dropRemedy(filter, (kept) => svc.navaidsByName(name, kept, 1).totalMatched),
            svc.navaidsByIdent(name, filter, 1).totalMatched > 0 &&
              'Try ident instead of name with offset 0 to see the navaids with that ident.',
          ].filter(Boolean);
          return `No navaids matched name "${name}"${applied}. ${hints.join(' ') || 'Try a word or prefix from the navaid name.'}`;
        };
      } else {
        mode = geography ? 'geography' : 'frequency';
        page = svc.filterNavaids(filter, limit, input.offset);
        emptyNotice = () => {
          // Type alone selects no mode, so a remedy has to leave another filter in place.
          const remedy = dropRemedy(filter, (kept) =>
            kept.country || kept.region || kept.frequencyKhz !== undefined
              ? svc.filterNavaids(kept, 1).totalMatched
              : 0,
          );
          if (geography)
            return `No navaids matched these filters. ${remedy ?? 'Check the navaid country and associated airport region.'}`;
          return `No navaids${ofType} are recorded on ${khz} kHz.${remedy ? ` ${remedy}` : ''}`;
        };
      }
      return finish(
        {
          mode,
          airportIdent: null,
          navaids: page.navaids.map((navaid) => toNavaid(navaid)),
        },
        page,
        emptyNotice,
        input.radius_km === undefined
          ? undefined
          : `${mode.charAt(0).toUpperCase()}${mode.slice(1)} mode ignored radius_km.`,
      );
    }

    // Airport mode — resolve the code at the tool boundary so an unknown code
    // carries the declared unknown_code recovery hint (mirrors get_airport),
    // then look up associated navaids. "Found but no navaids" is an empty list.
    const code = input.airport_code;
    const resolution = svc.resolveByCode(code);
    if (!resolution) throw ctx.fail('unknown_code', ...unknownCode(svc, 'code', code));
    const { airport } = resolution;
    const ident = airport.ident;
    // A code shared with other airports resolves silently otherwise; the note
    // is its own field so notice-writing paths (last-wins) never overwrite it.
    if (resolution.sharedWith.length > 0) {
      ctx.enrich({ resolutionNote: buildResolutionNote(code, resolution) });
    }
    const { latitudeDeg: lat, longitudeDeg: lon } = airport;
    const radiusKm = input.radius_km;
    if (radiusKm !== undefined) filter.area = { latitudeDeg: lat, longitudeDeg: lon, radiusKm };
    const page = svc.navaidsForAirport(ident, filter, limit, input.offset);
    return finish(
      {
        mode: 'airport' as const,
        airportIdent: ident,
        navaids: page.navaids.map((navaid) => toAirportNavaid(airport, navaid)),
      },
      page,
      () => {
        // Undefined when the airport has no associated navaids at all.
        const remedy = dropRemedy(
          filter,
          (kept) => svc.navaidsForAirport(ident, kept, 1).totalMatched,
        );
        if (geography)
          return `No associated navaids matched these filters for ${ident}${radiusKm === undefined ? '' : ` within ${radiusKm} km of the airport reference point`}. ${remedy ?? 'Check the navaid country and associated airport region.'}`;
        if (radiusKm !== undefined)
          return `No associated navaids${qualifier} within ${radiusKm} km of the ${ident} reference point. ${remedy ? `${remedy} ` : ''}Try coordinate mode to include navaids without this association.`;
        const missing =
          remedy && khz !== undefined
            ? `No associated navaids${qualifier} for ${ident}.`
            : `Airport ${ident} was found but has no associated navaids${ofType} in the dataset.`;
        return `${missing} ${remedy ? `${remedy} Try` : 'Many small fields have none; try'} coordinate mode around ${lat}, ${lon} to find nearby enroute navaids.`;
      },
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
    for (const n of result.navaids) lines.push('', ...renderNavaidLines(n));
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
