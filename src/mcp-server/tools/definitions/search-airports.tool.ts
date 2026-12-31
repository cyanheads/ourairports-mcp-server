/**
 * @fileoverview ourairports_search_airports — the 80% entry point. Full-text
 * and faceted search over the bundled airport corpus by name, municipality,
 * continent, country, region, type, field elevation, or scheduled service. Returns ranked summaries with
 * codes and coordinates for chaining into ourairports_get_airport. Closed
 * airports excluded unless include_closed is set or type is closed.
 * @module src/mcp-server/tools/definitions/search-airports.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { pageLimit } from '@/mcp-server/tools/page-limit.js';
import { getAirportDataService } from '@/services/airport-data/airport-data-service.js';
import { AIRPORT_TYPES } from '@/services/airport-data/types.js';
import {
  AirportContinentSchema,
  AirportSummarySchema,
  CountryCodeSchema,
  DataAsOfSchema,
  RegionCodeSchema,
  renderAirportLines,
  renderNotice,
  toAirportSummary,
} from './_schemas.js';
import {
  airportFrequency,
  frequencyMhz,
  matchedFrequencies,
  renderFrequency,
} from './airport-frequency.js';
import { elevationFilters, fieldElevation } from './field-elevation.js';
import { orList, placeRemedy } from './place-filter.js';
import { airportTypeRemedy, typeFilter, typeLabel } from './type-filter.js';

const airportPageLimit = pageLimit(100);

export const searchAirportsTool = tool('ourairports_search_airports', {
  title: 'Search Airports',
  description:
    'Search the bundled OurAirports corpus by exact airport code, free text (name, municipality, keywords), and/or facets (continent, country, region, type, field elevation, scheduled service, radio frequency). Every query term must match, except a word for airport (airport, aeropuerto, Flughafen) and international, which a record may lack. Text supports forward prefixes, joined and split apostrophe and ʻokina spellings, initials typed together (OR Tambo), and common abbreviations such as intl. A single exact code leads with its holders and whole-word municipality matches. Codes that are common words (THE, AND) return only their holders. Other queries lead with large and medium airports that have airline service and carry the words in a row, and with airports typed by their full name, then larger airports. Use ourairports_get_airport for full records by code, ourairports_list_countries for valid country and region codes, and ourairports_find_airports for nearest airports. OurAirports is community-edited — not authoritative for flight operations.',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },

  errors: [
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

  input: fieldElevation.safeExtend({
    query: z
      .string()
      .optional()
      .describe(
        'Exact IATA, ICAO, GPS, local code or ident, or text from a name, municipality or keywords. Accepts spellings like Duesseldorf and Tromsoe. A trailing region or country adds matches alongside literal text, by name, short name or code, dotted or not (Seattle WA USA, Shenzhen Guangdong, Washington, D.C.). Use facets for strict filtering. Omit to browse by facets.',
      ),
    continent: AirportContinentSchema,
    country: CountryCodeSchema,
    region: RegionCodeSchema,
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
        AirportSummarySchema.extend({ matchedFrequencies }).describe(
          'Airport summary with matching radio records when filtered by frequency.',
        ),
      )
      .describe('Matching airports, ranked best-first. Codes the airport lacks are null.'),
  }),

  enrichment: {
    closedMatchCount: z
      .number()
      .int()
      .positive()
      .optional()
      .describe(
        'Closed airports matching the query and facets across all pages. Present only when the default closed filter hides matches for a nonblank query.',
      ),
    totalCount: z.number().describe('Total matching airports before offset and limit.'),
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
      .describe(
        'Guidance for an empty page, continuation, hidden closed airports or a clamped limit, or how frequency_mhz was matched.',
      ),
    dataAsOf: DataAsOfSchema,
  },

  enrichmentTrailer: {
    notice: { render: renderNotice },
  },

  handler(input, ctx) {
    const svc = getAirportDataService();
    if (input.country && !svc.country(input.country))
      throw ctx.fail('unknown_country', `Unknown country code "${input.country}".`);
    if (input.region && !svc.region(input.region))
      throw ctx.fail('unknown_region', `Unknown region code "${input.region}".`);
    const { limit, notice: clampNotice } = airportPageLimit.resolve(input.limit, ctx);
    const radio = airportFrequency(svc, input.frequency_mhz);
    const result = svc.search({
      ...(input.query && { query: input.query }),
      ...(input.continent && { continent: input.continent }),
      ...(input.country && { country: input.country }),
      ...(input.region && { region: input.region }),
      ...(radio && { frequencyMatches: radio.matches }),
      ...(input.type && { type: input.type }),
      ...(input.scheduled_service !== undefined && { scheduledService: input.scheduled_service }),
      ...elevationFilters(input),
      includeClosed: input.include_closed,
      limit,
      offset: input.offset,
    });

    ctx.enrich.total(result.totalMatched);
    const notices = clampNotice ? [clampNotice] : [];
    const shown = result.airports.length;
    const nextOffset = input.offset + shown;
    if (nextOffset < result.totalMatched) {
      ctx.enrich.truncated({ shown, cap: limit });
      ctx.enrich({ nextOffset });
      notices.push('Use nextOffset as offset with the same query to continue.');
    }
    if (result.totalMatched === 0) {
      const filters = [
        input.continent ? `continent=${input.continent}` : null,
        input.country ? `country=${input.country}` : null,
        input.region ? `region=${input.region}` : null,
        input.min_elevation_ft !== undefined ? `min_elevation_ft=${input.min_elevation_ft}` : null,
        input.max_elevation_ft !== undefined ? `max_elevation_ft=${input.max_elevation_ft}` : null,
        input.type ? `type=${typeLabel(input.type)}` : null,
        input.scheduled_service !== undefined
          ? `scheduled_service=${input.scheduled_service}`
          : null,
      ].filter(Boolean);
      const facets = filters.join(', ');
      if (result.noSearchableTerms) {
        notices.push(
          `The query "${input.query}" contains no searchable terms — only common words (the, of, and) or punctuation, which the index drops. Provide a distinctive word from the airport name or municipality, or omit query and filter by continent/country/region/type.`,
        );
        if (facets) notices.push(`Filters: ${facets}.`);
      } else {
        // Only remedies that could add rows: the closed opt-in can't widen a typed search.
        const remedy = airportTypeRemedy(input.type);
        const otherFacets = filters.length > (input.type ? 1 : 0);
        const place = placeRemedy(svc, input, 'airports');
        const verifyCodes =
          input.country || input.region
            ? 'verify country/region codes with ourairports_list_countries'
            : null;
        const remedies = orList.format(
          (place.only
            ? [`drop ${orList.format(place.drop)}`, verifyCodes]
            : [
                input.query ? 'broaden the query' : null,
                otherFacets || remedy === 'drop' ? 'relax facets' : null,
                remedy === 'add-closed' ? 'add closed to type' : null,
                verifyCodes,
                input.type || input.include_closed || input.query?.trim()
                  ? null
                  : 'set include_closed if you expect a closed field',
              ]
          ).filter((remedy) => remedy !== null),
        );
        notices.push(
          `No ${result.closedMatchCount ? 'open ' : ''}airports matched${input.query ? ` "${input.query}"` : ''}${facets ? ` with ${facets}` : ''}.`,
        );
        if (remedies) notices.push(`${remedies.charAt(0).toUpperCase()}${remedies.slice(1)}.`);
        if (input.query) notices.push('If you have an airport code, try ourairports_get_airport.');
      }
    } else if (shown === 0) {
      notices.push(
        `Offset ${input.offset} is past the ${result.totalMatched} matching airport${result.totalMatched === 1 ? '' : 's'}. Use a smaller offset to see results.`,
      );
    }
    if (result.closedMatchCount) {
      const { closedMatchCount } = result;
      ctx.enrich({ closedMatchCount });
      const matches = closedMatchCount === 1 ? 'airport also matches' : 'airports also match';
      notices.push(
        `${closedMatchCount} closed ${matches}. Set include_closed to true to include ${closedMatchCount === 1 ? 'it' : 'them'}.`,
      );
    }
    if (radio) {
      const shownIds = result.airports.map(({ id }) => id);
      notices.push(...radio.notices(shownIds, result.totalMatched));
    }
    if (notices.length > 0) ctx.enrich.notice(notices.join(' '));
    ctx.enrich({ dataAsOf: svc.dataAsOf });

    return {
      airports: result.airports.map((a) => ({
        ...toAirportSummary(a, svc.country(a.isoCountry)?.name, svc.region(a.isoRegion)?.name),
        ...(radio && { matchedFrequencies: radio.forAirport(a.id) }),
      })),
    };
  },

  format: (result) => {
    const lines = [`## Airport Search — ${result.airports.length} shown`];
    for (const a of result.airports) {
      lines.push('');
      lines.push(...renderAirportLines(a));
      for (const frequency of a.matchedFrequencies ?? []) lines.push(renderFrequency(frequency));
    }
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
