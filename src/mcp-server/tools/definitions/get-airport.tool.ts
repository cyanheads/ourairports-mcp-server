/**
 * @fileoverview ourairports_get_airport — the detail tool. Resolves one airport
 * by any code (IATA / ICAO / GPS / local / OurAirports ident) and returns its
 * full record with runways and radio frequencies inline, and its associated
 * navaids on request. One call returns everything the common case needs.
 * @module src/mcp-server/tools/definitions/get-airport.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { getAirportDataService } from '@/services/airport-data/airport-data-service.js';
import { referencePointDistance } from '@/services/airport-data/geo.js';
import {
  AirportDetailSchema,
  buildResolutionNote,
  DataAsOfSchema,
  escapeMarkdown,
  FrequencySchema,
  NavaidSchema,
  RunwaySchema,
  renderAirportLines,
  renderAirportLink,
  renderNavaidLines,
  renderRecordedText,
  renderRunwayEnds,
  renderRunwayName,
  renderRunwaySpec,
  textOrDash,
  toAirportDetail,
  toAirportNavaid,
  toFrequency,
  toRunway,
  unknownCode,
} from './_schemas.js';
import { renderFrequency } from './airport-frequency.js';

/** Related-record sets in the order `included` echoes them. */
const RELATIONS = ['runways', 'frequencies', 'navaids'] as const;

export const getAirportTool = tool('ourairports_get_airport', {
  title: 'Get Airport',
  description:
    "Fetch one airport by code with runways and radio frequencies. Add navaids to include for the navaids associated with the airport. Supply distance_from for great-circle distance and true initial bearing from another airport's reference point to this one. This measures between reference points, not along a flown route. Both codes resolve case-insensitively in priority order (ident, ICAO, IATA, GPS, local), even for closed airports. Each resolution note names other holders and explains why this airport won. To choose another holder, pass its ident. Missing codes are null. Runway lengths cover the full surface including displaced thresholds and overruns. They do not specify usable takeoff or landing distance. OurAirports is community-edited — not authoritative for flight operations.",
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },

  errors: [
    {
      reason: 'unknown_code',
      code: JsonRpcErrorCode.NotFound,
      when: 'No airport matched code or distance_from in any identifier space.',
      recovery:
        'Try ourairports_search_airports with a partial name or municipality to discover the correct code.',
    },
  ],

  inputAliases: { ident: 'code', airport_code: 'code', airportIdent: 'code' },
  input: z.object({
    code: z
      .string()
      .trim()
      .min(1)
      .describe(
        'Any airport code: IATA (SEA), ICAO (KSEA), GPS code, national/local code, or the OurAirports ident. Case-insensitive; surrounding whitespace is ignored.',
      ),
    distance_from: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe(
        'Origin airport code in any of the same five code spaces, e.g. SEA for distance to NRT.',
      ),
    include: z
      .array(z.enum(RELATIONS))
      .default(['runways', 'frequencies'])
      .describe(
        'Which related records to include inline. Defaults to runways and frequencies. Add navaids for the associated navigation aids, or pass a subset to trim the response.',
      ),
  }),

  output: z.object({
    airport: AirportDetailSchema,
    distanceFrom: z
      .object({
        ident: z.string().describe('Resolved origin airport ident.'),
        name: z.string().describe('Origin airport name.'),
        resolutionNote: z
          .string()
          .describe(
            'How distance_from resolved, with the same details as the note for code. For a shared code it says when the origin is closed.',
          ),
        distanceKm: z
          .number()
          .describe('Great-circle distance between airport reference points, rounded to 0.01 km.'),
        bearingDeg: z
          .number()
          .nullable()
          .describe(
            'Initial bearing from the origin in degrees true, rounded to 0.1°. Null at a polar origin or for coincident or antipodal points.',
          ),
      })
      .nullable()
      .describe(
        'Origin and measurements to the returned airport. Null when distance_from is omitted.',
      ),
    resolvedVia: z
      .string()
      .describe(
        'Which identifier space the code matched: ident, icao_code, iata_code, gps_code, or local_code.',
      ),
    resolutionNote: z
      .string()
      .describe(
        "How the code resolved, starting with the identifier space that matched. When other airports carry the same code, it names the selected airport and says if it is closed, explains why it won (resolution priority or dataset row order), and gives each other airport's name, ident, country, code spaces and whether it is closed. Pass that ident to fetch it.",
      ),
    included: z
      .array(z.enum(RELATIONS))
      .describe(
        'Which related-record sets this response carries, echoing the effective `include` selection. A relation NOT listed here was omitted by `include` (its array is empty for that reason); a listed relation with an empty array genuinely has no records.',
      ),
    runways: z
      .array(RunwaySchema)
      .describe(
        'Runways for the airport. Empty when the airport has none OR when `runways` was not in `include` — check `included` to tell which.',
      ),
    frequencies: z
      .array(FrequencySchema)
      .describe(
        'Radio frequencies in MHz. Empty when the airport has none OR when `frequencies` was not in `include` — check `included` to tell which.',
      ),
    navaids: z
      .array(NavaidSchema)
      .describe(
        'Navaids associated with the airport, measured from its reference point, as ourairports_find_navaids returns them in airport mode. Empty when the airport has none or when `navaids` was not in `include`. Check `included` to tell which.',
      ),
  }),

  enrichment: {
    dataAsOf: DataAsOfSchema,
  },

  handler(input, ctx) {
    const svc = getAirportDataService();
    const resolution = svc.resolveByCode(input.code);
    if (!resolution) throw ctx.fail('unknown_code', ...unknownCode(svc, 'code', input.code));

    const { airport, resolvedVia } = resolution;
    let distanceFrom = null;
    if (input.distance_from !== undefined) {
      const origin = svc.resolveByCode(input.distance_from);
      if (!origin) {
        throw ctx.fail('unknown_code', ...unknownCode(svc, 'distance_from', input.distance_from));
      }
      distanceFrom = {
        ident: origin.airport.ident,
        name: origin.airport.name,
        resolutionNote: buildResolutionNote(input.distance_from, origin),
        ...referencePointDistance(origin.airport, airport),
      };
    }
    const included = RELATIONS.filter((relation) => input.include.includes(relation));

    const country = svc.country(airport.isoCountry);
    const region = svc.region(airport.isoRegion);
    const resolutionNote = buildResolutionNote(input.code, resolution);

    ctx.log.info('Resolved airport', { code: input.code, ident: airport.ident, resolvedVia });

    ctx.enrich({ dataAsOf: svc.dataAsOf });
    return {
      airport: toAirportDetail(airport, country?.name, region?.name),
      distanceFrom,
      resolvedVia,
      resolutionNote,
      included,
      runways: included.includes('runways') ? svc.runwaysForAirport(airport.id).map(toRunway) : [],
      frequencies: included.includes('frequencies')
        ? svc.frequenciesForAirport(airport.id).map(toFrequency)
        : [],
      navaids: included.includes('navaids')
        ? svc
            .navaidsForAirport(airport.ident)
            .navaids.map((navaid) => toAirportNavaid(airport, navaid))
        : [],
    };
  },

  format: (result) => {
    const lines = [
      `## ${escapeMarkdown(result.airport.name)}`,
      ...renderAirportLines(result.airport),
      `**Wikipedia:** ${renderAirportLink(result.airport.wikipediaLink)}`,
      `**Website:** ${renderAirportLink(result.airport.homeLink)}`,
      `**Airport record last edited:** ${textOrDash(result.airport.lastUpdated)}`,
      `**OurAirports page:** ${renderAirportLink(result.airport.sourceUrl)}`,
    ];
    lines.push(`**Resolved via:** ${escapeMarkdown(result.resolvedVia)}`);
    lines.push(`**Resolution:** ${escapeMarkdown(result.resolutionNote)}`);
    if (result.distanceFrom) {
      const origin = result.distanceFrom;
      const bearing =
        origin.bearingDeg === null
          ? 'bearing undefined'
          : `initial bearing ${origin.bearingDeg}° true`;
      lines.push(
        `**Distance from:** ${renderRecordedText(origin.name)} (${renderRecordedText(origin.ident)}) — ${origin.distanceKm} km, ${bearing}`,
      );
      lines.push(`**Origin resolution:** ${renderRecordedText(origin.resolutionNote)}`);
    }
    lines.push(`**Included:** ${result.included.length > 0 ? result.included.join(', ') : 'none'}`);

    // The item loops never gate on `included` — format-parity walks a synthetic
    // value with every array populated, so every loop must always run. Only the
    // header count and empty-state line branch on the selection: an omitted
    // relation reads "not requested" (never "None recorded"), so text-only
    // clients can distinguish omission from genuine absence.
    const heading = (title: string, relation: (typeof RELATIONS)[number]) => {
      const requested = result.included.includes(relation);
      const count = result[relation].length;
      lines.push(requested ? `\n### ${title} (${count})` : `\n### ${title}`);
      if (count > 0) return;
      lines.push(
        requested
          ? '_None recorded._'
          : `_Not requested — add "${relation}" to \`include\` to fetch._`,
      );
    };

    heading('Runways', 'runways');
    for (const r of result.runways) {
      lines.push(`- **${renderRunwayName(r)}** ${renderRunwaySpec(r)}`);
      lines.push(`  - ${renderRunwayEnds(r)}`);
    }

    heading('Frequencies', 'frequencies');
    for (const f of result.frequencies) lines.push(renderFrequency(f));

    heading('Navaids', 'navaids');
    for (const n of result.navaids) lines.push('', ...renderNavaidLines(n));

    return [{ type: 'text', text: lines.join('\n') }];
  },
});
