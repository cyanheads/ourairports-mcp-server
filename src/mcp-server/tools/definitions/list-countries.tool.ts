/**
 * @fileoverview ourairports_list_countries — the lookup table for valid
 * country/region filter values used by airport, runway and navaid searches. Lists the
 * countries present in the bundled dataset with ISO codes and airport counts,
 * optionally filtered by country and continent with regions nested.
 * @module src/mcp-server/tools/definitions/list-countries.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { getAirportDataService } from '@/services/airport-data/airport-data-service.js';
import { CONTINENTS } from '@/services/airport-data/types.js';
import { CountryCodeSchema, DataAsOfSchema, escapeMarkdown } from './_schemas.js';

const RegionSchema = z
  .object({
    code: z.string().describe('ISO 3166-2 region code (e.g. US-WA).'),
    name: z.string().describe('Region name.'),
    airportCount: z.number().describe('Number of non-closed airports in the region.'),
  })
  .describe('A region within a country, with its non-closed airport count.');

const CountrySchema = z
  .object({
    code: z
      .string()
      .describe(
        'Country code to pass as country to ourairports_search_airports, ourairports_search_runways or ourairports_find_navaids.',
      ),
    name: z.string().describe('Country name.'),
    continent: z
      .string()
      .nullable()
      .describe('Two-letter continent code (AF, AN, AS, EU, NA, OC, SA), or null.'),
    airportCount: z.number().describe('Number of non-closed airports in the country.'),
    regions: z
      .array(RegionSchema)
      .optional()
      .describe(
        'Regions within the country with airport counts. Present only when include_regions is true.',
      ),
  })
  .describe('A country present in the dataset, with its non-closed airport count and ISO code.');

export const listCountriesTool = tool('ourairports_list_countries', {
  title: 'List Countries',
  description:
    "List countries and valid country/region filter codes for ourairports_search_airports, ourairports_search_runways and ourairports_find_navaids, with airport counts excluding closed airports. Restrict to country for one country's regions; country and continent combine as AND. include_regions without a scope returns the entire region table, so prefer country for a one-country lookup. Unscoped and continent-only requests remain available.",
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },

  errors: [
    {
      reason: 'unknown_country',
      code: JsonRpcErrorCode.NotFound,
      when: 'The country code is absent from the bundled country table.',
      recovery:
        'Call ourairports_list_countries without country to discover valid country codes, then retry.',
    },
  ],

  input: z.object({
    country: CountryCodeSchema,
    continent: z
      .enum(CONTINENTS)
      .optional()
      .describe(
        'Restrict to one continent: AF (Africa), AN (Antarctica), AS (Asia), EU (Europe), NA (North America), OC (Oceania), SA (South America).',
      ),
    include_regions: z
      .boolean()
      .default(false)
      .describe(
        "When true, nest each country's ISO 3166-2 regions (with airport counts) under it. Off by default to keep the response compact.",
      ),
  }),

  output: z.object({
    countries: z.array(CountrySchema).describe('Countries present in the dataset, sorted by name.'),
  }),

  enrichment: {
    totalCount: z.number().describe('Number of countries returned.'),
    notice: z
      .string()
      .optional()
      .describe('Guidance when the country and/or continent filters matched no countries.'),
    dataAsOf: DataAsOfSchema,
  },

  handler(input, ctx) {
    const svc = getAirportDataService();
    if (input.country && !svc.country(input.country))
      throw ctx.fail('unknown_country', `Unknown country code "${input.country}".`);
    const countries = svc.listCountries(input.continent, input.include_regions, input.country);
    ctx.enrich.total(countries.length);
    if (countries.length === 0) {
      ctx.enrich.notice(
        `No countries found${input.country ? ` for country "${input.country}"` : ''}${input.continent ? ` in continent "${input.continent}"` : ''}. Call ourairports_list_countries without filters to see all available continents and countries.`,
      );
    }
    ctx.enrich({ dataAsOf: svc.dataAsOf });
    return {
      countries: countries.map((c) => ({
        code: c.code,
        name: c.name,
        continent: c.continent ?? null,
        airportCount: c.airportCount,
        ...(c.regions && {
          regions: c.regions.map((r) => ({
            code: r.code,
            name: r.name,
            airportCount: r.airportCount,
          })),
        }),
      })),
    };
  },

  format: (result) => {
    const lines = [`## Countries (${result.countries.length})`];
    for (const c of result.countries) {
      lines.push(
        `- **${escapeMarkdown(c.code)}** ${escapeMarkdown(c.name)}${c.continent ? ` (${escapeMarkdown(c.continent)})` : ''} — ${c.airportCount} airports`,
      );
      if (c.regions) {
        for (const r of c.regions) {
          // The region code opens the list item, so block markers are escaped too.
          lines.push(
            `  - ${escapeMarkdown(r.code, 'line-start')} ${escapeMarkdown(r.name)} — ${r.airportCount} airports`,
          );
        }
      }
    }
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
