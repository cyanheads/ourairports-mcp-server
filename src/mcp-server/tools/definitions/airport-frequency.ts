/**
 * @fileoverview Airport communication channel selection for search and proximity results.
 * @module mcp-server/tools/definitions/airport-frequency
 */

import { z } from '@cyanheads/mcp-ts-core';
import type { AirportDataService } from '@/services/airport-data/airport-data-service.js';
import { escapeMarkdown, FrequencySchema, numOrDash, textOrDash, toFrequency } from './_schemas.js';

/** Compare the round trip in MHz. Multiplying a valid decimal by 1000 can leave a fraction. */
export const frequencyMhz = z
  .number()
  .positive()
  .refine((value) => {
    const khz = Math.round(value * 1000);
    return Number.isSafeInteger(khz) && khz / 1000 === value;
  }, 'Supply a positive frequency in MHz with at most three decimal places.')
  .optional()
  .describe(
    'Recorded airport radio frequency in MHz at whole-kHz precision. Within 118–136.975 MHz, a two-decimal value ending in 2 or 7 also matches the 25 kHz channel 5 kHz above it, and vice versa.',
  );

/** One result per airport, even when several services share the channel. */
export const matchedFrequencies = z
  .array(FrequencySchema)
  .optional()
  .describe(
    'All matching radio records in source order, with their original MHz values. Present only with frequency_mhz.',
  );

/** Match both display forms without rewriting the recorded value or rounding nearby channels. */
export function airportFrequency(service: AirportDataService, mhz: number | undefined) {
  if (mhz === undefined) return;
  const khz = Math.round(mhz * 1000);
  const suffix = khz % 50;
  const expanded = khz >= 118000 && khz <= 136975 && (suffix === 20 || suffix === 25);
  const lower = khz - suffix + 20;
  const channels = expanded ? [lower / 1000, (lower + 5) / 1000] : [mhz];
  const matches = service.matchingFrequencies(channels);
  return {
    matches,
    forAirport(id: number) {
      const rows = matches.get(id);
      if (!rows) throw new Error('Airport passed the radio filter without matching frequencies.');
      return rows.map(toFrequency);
    },
    notice: expanded
      ? `Searched both ${channels[0]} and ${channels[1]} MHz as alternative channel displays. Results retain the recorded values.`
      : undefined,
  };
}

/** Missing records are common and cannot establish that a channel is unused. */
export function missingFrequencyNotice(mhz: number) {
  return `The ${mhz} MHz filter checks recorded channels only. Many airports have no recorded frequencies. Omit frequency_mhz to search regardless of radio coverage.`;
}

/** The same recorded id, role, value and description appear in detail and search. */
export function renderFrequency(f: z.infer<typeof FrequencySchema>): string {
  return `- **${escapeMarkdown(f.type)}** (id ${f.id}) — ${numOrDash(f.frequencyMhz)} MHz — ${textOrDash(f.description)}`;
}
