/**
 * @fileoverview Airport communication channel selection for search and proximity results.
 * @module mcp-server/tools/definitions/airport-frequency
 */

import { z } from '@cyanheads/mcp-ts-core';
import type { AirportDataService } from '@/services/airport-data/airport-data-service.js';
import type { Frequency } from '@/services/airport-data/types.js';
import { escapeMarkdown, FrequencySchema, numOrDash, textOrDash, toFrequency } from './_schemas.js';

/**
 * Accepts half-kHz steps because `likelyMhz` can return one (5.4475). Compare the round
 * trip in MHz: multiplying a valid decimal can leave a fraction.
 */
export const frequencyMhz = z
  .number()
  .positive()
  .refine((value) => {
    const halfKhz = Math.round(value * 2000);
    return Number.isSafeInteger(halfKhz) && halfKhz / 2000 === value;
  }, 'Supply a positive frequency in MHz in steps of 0.5 kHz, such as 118.275 or 5.4475.')
  .optional()
  .describe(
    'Airport radio frequency in MHz, in steps of 0.5 kHz. Matches the recorded value, or likelyMhz within 0.5 kHz. Within 118–136.975 and 225–399.975 MHz, a two-decimal value ending in 2 or 7 also matches the 25 kHz channel 5 kHz above it, and vice versa.',
  );

/** One result per airport, even when several services share the channel. */
export const matchedFrequencies = z
  .array(FrequencySchema)
  .optional()
  .describe(
    'All radio records that match frequency_mhz through frequencyMhz or likelyMhz, in source order. Present only with frequency_mhz.',
  );

/** The VHF and UHF airbands in kHz, whose 25 kHz channels are shown with two or three decimals. */
const AIRBANDS_KHZ = [
  [118_000, 136_975],
  [225_000, 399_975],
] as const;

/** Match both display forms without rewriting the recorded value or rounding nearby channels. */
export function airportFrequency(service: AirportDataService, mhz: number | undefined) {
  if (mhz === undefined) return;
  const khz = Math.round(mhz * 1000);
  const suffix = khz % 50;
  const expanded =
    AIRBANDS_KHZ.some(([first, last]) => khz >= first && khz <= last) &&
    (suffix === 20 || suffix === 25);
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
    /** Takes the airports on this page, since a probable match qualifies only the rows shown. */
    notices(shownIds: readonly number[], totalMatched: number): string[] {
      const notices: string[] = [];
      if (expanded)
        notices.push(
          `Searched both ${channels[0]} and ${channels[1]} MHz as alternative channel displays.${shownIds.length ? ' Results retain the recorded values.' : ''}`,
        );
      const isRecorded = (row: Frequency) => channels.some((mhz) => mhz === row.frequencyMhz);
      if (shownIds.some((id) => matches.get(id)?.some((row) => !isRecorded(row))))
        notices.push(
          'Some records matched through likelyMhz, the probable channel when a frequency was recorded at the wrong scale. Confirm it before use.',
        );
      if (totalMatched === 0) notices.push(missingFrequencyNotice(mhz));
      notices.push(...navaidFrequencyNotice(service, mhz));
      return notices;
    },
  };
}

/** Missing records are common and cannot establish that a channel is unused. */
function missingFrequencyNotice(mhz: number) {
  return `The ${mhz} MHz filter checks recorded channels only. Many airports have no recorded frequencies. Omit frequency_mhz to search regardless of radio coverage.`;
}

/**
 * Points an airport search on a navaid's frequency to the tool that lists it, with
 * or without matching airports, since some broadcast weather over a VOR. From 118 MHz
 * up only TACAN pairings share these values, and there they are ordinary tower channels.
 */
function navaidFrequencyNotice(service: AirportDataService, mhz: number) {
  if (mhz >= 118) return [];
  // Keep the half-kHz step frequency_mhz allows. No navaid is recorded on one, so none matches.
  const khz = Math.round(mhz * 2000) / 2;
  if (!service.filterNavaids({ frequencyKhz: khz }, 1).totalMatched) return [];
  return [
    `${mhz} MHz is a recorded navaid frequency. Call ourairports_find_navaids with frequency_khz ${khz} for the navaids on it.`,
  ];
}

/** The same id, role, recorded value, probable channel and description appear in detail and search. */
export function renderFrequency(f: z.infer<typeof FrequencySchema>): string {
  const likely = f.likelyMhz === null ? '' : ` (likely ${f.likelyMhz} MHz)`;
  return `- **${escapeMarkdown(f.type)}** (id ${f.id}) — ${numOrDash(f.frequencyMhz)} MHz${likely} — ${textOrDash(f.description)}`;
}
