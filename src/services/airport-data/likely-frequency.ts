/**
 * @fileoverview The probable channel behind an airport radio record whose value is at
 * the wrong scale.
 *
 * Outside the VHF airband, OurAirports often stores a tenth of the published number
 * without its unit. The published number is in MHz for a UHF channel (372.2 is stored
 * as 37.22) and in kHz for an HF channel (11,330 as 1133) or a broadcast on an NDB
 * (326 as 32.6). The same digits can therefore mean three things, and nothing in the
 * record says which. The value's band, the record's role and the NDBs near the airport
 * separate them. Where they don't, there is no reading: a wrong one is worse than none.
 * @module src/services/airport-data/likely-frequency
 */

import type { Frequency } from './types.js';

/** Automated weather observations, which some airports broadcast on an NDB. */
const isWeather = ({ description, role }: Candidate) =>
  role === 'AWOS' || role === 'ASOS' || /\bTWEB\b/i.test(description);

/**
 * How far an NDB may be from the airport it broadcasts for. Every weather broadcast in
 * the 2026-12-28 snapshot that carries an NDB's number has that NDB within 11.6 km.
 */
const MAX_NDB_KM = 12;

/**
 * Tactical VHF-FM radios tune from 30 MHz up in 25 kHz steps. A value on such a step can
 * be a genuine channel, as US Army fields and Korean and German army towers use.
 */
const FM_STEP_KHZ = 25;

/**
 * Radar, approach, clearance and military weather roles, which work on UHF. Of the US
 * records with these roles on a VHF-FM step, the FAA frequency file lists ten times the
 * value for 30 and the value itself for none. Every other role is mixed there: 10 against
 * 11.
 */
const UHF_ROLES: ReadonlySet<string> = new Set([
  'APP',
  'DEP',
  'A/D',
  'ARR',
  'DIR',
  'RDR',
  'ARSA',
  'CAC',
  'CLD',
  'GCA',
  'SFA',
  'PMSV',
  'POST',
  'ACP',
]);

/** Stations that work long-range HF. Other roles from 285 to 500 MHz are genuine UHF channels. */
const HF_STATION_ROLES: ReadonlySet<string> = new Set(['RDO', 'A/G', 'INFO', 'FSS', 'AFIS']);

/** Equipment that really transmits above 500 MHz, and ATIS, which isn't broadcast on HF. */
const NEVER_HF_ROLES: ReadonlySet<string> = new Set(['ILS', 'DME', 'SBAS', 'TELEMETRY', 'ATIS']);

/**
 * First and last carrier, in kHz, of each range allotted to civil aviation on HF. Carriers
 * run every 3 kHz from the first. From ITU Radio Regulations Appendix 27, No. 27/18:
 * https://itu.int/en/ITU-R/terrestrial/fmd/Documents/fxm-ap27.pdf
 */
const HF_CARRIER_RANGES: readonly (readonly [first: number, last: number])[] = [
  [2851, 3019],
  [3401, 3497],
  [4651, 4696],
  [5451, 5475],
  [5481, 5676],
  [6526, 6682],
  [8816, 8960],
  [10006, 10096],
  [11276, 11396],
  [13261, 13357],
  [17901, 17967],
  [21925, 21997],
];
const HF_CARRIER_STEP_KHZ = 3;

/** Whether an HF channel is a listed carrier, falls between two of them, or is in no range. */
function carrierFit(khz: number): 'carrier' | 'between' | 'outside' {
  const range = HF_CARRIER_RANGES.find(([first, last]) => khz >= first && khz <= last);
  if (!range) return 'outside';
  return (khz - range[0]) % HF_CARRIER_STEP_KHZ === 0 ? 'carrier' : 'between';
}

interface Candidate {
  description: string;
  /** The recorded value in kHz. The source keeps three decimals of a MHz, so this is whole. */
  khz: number;
  /** Distance from the airport to the nearest NDB on a frequency in kHz. */
  nearestNdbKm: (khz: number) => number;
  role: string;
}

/** The published number was in kHz. Dividing whole kHz keeps 544.75 at exactly 5.4475. */
const fromKhz = ({ khz }: Candidate) => khz / 100_000;

/**
 * The published number was in MHz. UHF channels are 25 kHz apart, and a stored tenth drops
 * the last digit of a third decimal: 283.925 is stored as 28.392 and reads back 283.92.
 */
function fromMhz({ khz }: Candidate): number {
  const channelKhz = khz * 10;
  return (channelKhz % 25 === 20 ? channelKhz + 5 : channelKhz) / 1000;
}

/** Bands of the recorded value in MHz. The first rule that holds decides, and none means no reading. */
const RULES: readonly {
  below: number;
  from: number;
  read?: (record: Candidate) => number;
  when: (record: Candidate) => boolean;
}[] = [
  // NDBs broadcast from 190 to 535 kHz. The shared number alone proves nothing: KGRI's
  // Army operations channel, 38 MHz, has an NDB on 380 kHz 10.5 km away.
  {
    from: 19,
    below: 53.6,
    when: (r) => (isWeather(r) || r.role === 'ATIS') && r.nearestNdbKm(r.khz / 100) <= MAX_NDB_KM,
    read: fromKhz,
  },
  // The FAA file lists none of these observations on UHF, so without the NDB they stay unread.
  { from: 19, below: 53.6, when: isWeather },
  // Army National Guard operations use both VHF-FM and UHF, whatever role the record gives
  // them. KOQU files its own under POST.
  {
    from: 30,
    below: 40,
    when: (r) =>
      r.khz % FM_STEP_KHZ === 0 && (!UHF_ROLES.has(r.role) || /\bARNG\b/i.test(r.description)),
  },
  // A tenth of the UHF airband, 225 to 400 MHz.
  { from: 22.5, below: 40, when: () => true, read: fromMhz },
  // From the lowest civil HF band. The number has to be a carrier here, because genuine UHF
  // channels share these values.
  {
    from: 285,
    below: 500,
    when: (r) => HF_STATION_ROLES.has(r.role) && carrierFit(r.khz / 100) === 'carrier',
    read: fromKhz,
  },
  // No airport voice channel is above 500 MHz, so HF is the only reading left. Many HF
  // channels are outside the civil ranges, but one inside a range has to be on a carrier.
  {
    from: 500,
    below: 2200,
    when: (r) => !NEVER_HF_ROLES.has(r.role) && carrierFit(r.khz / 100) !== 'between',
    read: fromKhz,
  },
];

/**
 * The probable frequency in MHz, or undefined when the recorded value reads normally or its
 * scale can't be established. `nearestNdbKm` returns Infinity when no NDB is on that kHz.
 */
export function likelyMhz(
  row: Pick<Frequency, 'description' | 'frequencyMhz' | 'type'>,
  nearestNdbKm: (khz: number) => number,
): number | undefined {
  const { description = '', frequencyMhz, type } = row;
  if (frequencyMhz === undefined) return;
  const record: Candidate = {
    description,
    khz: Math.round(frequencyMhz * 1000),
    nearestNdbKm,
    role: type.toUpperCase(),
  };
  const rule = RULES.find(
    ({ below, from, when }) => frequencyMhz >= from && frequencyMhz < below && when(record),
  );
  return rule?.read?.(record);
}
