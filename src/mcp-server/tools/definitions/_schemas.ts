/**
 * @fileoverview Shared Zod output schemas, domain→output mappers, and
 * content[] renderers for the OurAirports tool surface. Centralizes the
 * airport / runway / frequency / navaid output shapes, the shared-code
 * resolution note, the unknown-code error, and the Markdown escaping of upstream text so
 * `get_airport`, the `airport://` resource, and the search/find tools render
 * the same fields the same way.
 *
 * Sparsity is first-class: absent upstream fields map to `null` (codes,
 * elevation) so "this airport has no IATA" is explicit signal, never fabricated.
 * @module src/mcp-server/tools/definitions/_schemas
 */

import { z } from '@cyanheads/mcp-ts-core';
import { escapeMarkdownInline, markdownLink } from '@cyanheads/mcp-ts-core/utils';
import type { AirportDataService } from '@/services/airport-data/airport-data-service.js';
import {
  COUNTRY_INPUT_PATTERN,
  REGION_INPUT_PATTERN,
} from '@/services/airport-data/facet-codes.js';
import { bearingDeg, haversineKm } from '@/services/airport-data/geo.js';
import { SURFACE_CLASSES } from '@/services/airport-data/runway-surface.js';
import {
  type Airport,
  CONTINENTS,
  type CodeResolution,
  type Frequency,
  type Navaid,
  type ResolvedVia,
  type Runway,
} from '@/services/airport-data/types.js';

/** Literal empty optional facets are unset; whitespace-only values remain invalid. */
export const CountryCodeSchema = z
  .union([
    z.literal(''),
    z
      .string()
      .trim()
      .regex(COUNTRY_INPUT_PATTERN, 'Expected country format: two letters (e.g. US).')
      .describe('Two-letter country code.'),
  ])
  .optional()
  .describe(
    'Country code from ourairports_list_countries (e.g. US). Case-insensitive; surrounding whitespace is ignored. Literal empty string is unset; whitespace-only is invalid.',
  );

/** Accept the source region shape without assuming its country association. */
export const RegionCodeSchema = z
  .union([
    z.literal(''),
    z
      .string()
      .trim()
      .regex(
        REGION_INPUT_PATTERN,
        'Expected region format: two letters followed by one or two hyphen-separated segments of 1–3 letters/digits (e.g. US-WA, KS-U-A).',
      )
      .describe('Region code with one or two segments.'),
  ])
  .optional()
  .describe(
    'Region code from ourairports_list_countries with include_regions (e.g. US-WA or KS-U-A). Case-insensitive; surrounding whitespace is ignored. Literal empty string is unset; whitespace-only is invalid.',
  );

/** The seven continent codes. The country list reads a country's continent, a search the airport's own. */
export const ContinentSchema = z
  .enum(CONTINENTS)
  .optional()
  .describe(
    'AF (Africa), AN (Antarctica), AS (Asia), EU (Europe), NA (North America), OC (Oceania), SA (South America).',
  );

export const AirportContinentSchema = ContinentSchema.describe(
  `Airports recorded in one continent: ${ContinentSchema.description} This is the airport's own continent, which can differ from its country's (Hawaii is OC), so totals can differ from ourairports_list_countries, which groups by country.`,
);

/** Nullable code set echoed on every airport record (drives "no IATA" signal). */
export const AirportSummarySchema = z
  .object({
    id: z
      .number()
      .describe('OurAirports internal integer id (the join key for runways/frequencies).'),
    ident: z
      .string()
      .describe(
        'OurAirports universal identifier — globally unique; often equals the ICAO or GPS code.',
      ),
    type: z
      .string()
      .describe(
        'Airport type: large_airport, medium_airport, small_airport, heliport, seaplane_base, balloonport, or closed.',
      ),
    name: z.string().describe('Airport name.'),
    latitudeDeg: z.number().describe('Latitude in decimal degrees (WGS84).'),
    longitudeDeg: z.number().describe('Longitude in decimal degrees (WGS84).'),
    elevationFt: z.number().nullable().describe('Field elevation in feet, or null when unknown.'),
    continent: z
      .string()
      .nullable()
      .describe('Two-letter continent code (AF, AN, AS, EU, NA, OC, SA), or null.'),
    isoCountry: z.string().nullable().describe('ISO 3166-1 alpha-2 country code, or null.'),
    countryName: z
      .string()
      .nullable()
      .describe('Resolved country name, or null when the country code is unknown.'),
    isoRegion: z.string().nullable().describe('ISO 3166-2 region code (e.g. US-WA), or null.'),
    regionName: z
      .string()
      .nullable()
      .describe('Resolved region name, or null when the region code is unknown.'),
    municipality: z.string().nullable().describe('Served municipality, or null.'),
    scheduledService: z.boolean().describe('True when the airport has scheduled airline service.'),
    icaoCode: z
      .string()
      .nullable()
      .describe('4-letter ICAO code, or null when the airport has none (~88% of fields).'),
    iataCode: z
      .string()
      .nullable()
      .describe('3-letter IATA code, or null when the airport has none (~89% of fields).'),
    gpsCode: z.string().nullable().describe('GPS code, or null.'),
    localCode: z.string().nullable().describe('National/local code (e.g. FAA LID), or null.'),
    keywords: z
      .string()
      .nullable()
      .describe('Recorded aliases and other search keywords, or null.'),
  })
  .describe('An airport summary with its full (sparse) code set and coordinates.');

/** Airport details shared by the detail tool and the airport resource. */
export const AirportDetailSchema = AirportSummarySchema.extend({
  wikipediaLink: z.string().nullable().describe('Recorded Wikipedia link, or null.'),
  homeLink: z.string().nullable().describe('Recorded airport website link, or null.'),
  lastUpdated: z
    .string()
    .nullable()
    .describe(
      'When this airport record was last edited on OurAirports, as recorded (ISO 8601). It covers the airport record alone, and runway and frequency edits may not change it. Null when unknown.',
    ),
  sourceUrl: z
    .string()
    .describe("The airport's OurAirports page, where the record can be checked or corrected."),
}).describe('The resolved airport record, including its recorded links. Missing fields are null.');

export const RunwaySchema = z
  .object({
    id: z.number().describe('OurAirports runway id.'),
    lengthFt: z
      .number()
      .nullable()
      .describe(
        'Length of the full runway surface in feet, including displaced thresholds and overrun areas — not the usable takeoff or landing distance. Null for missing or nonpositive measurements.',
      ),
    widthFt: z
      .number()
      .nullable()
      .describe('Runway width in feet, or null for missing or nonpositive measurements.'),
    surface: z
      .string()
      .nullable()
      .describe('Surface material as recorded upstream (free text, e.g. ASP, CON, GRS), or null.'),
    surfaceClasses: z
      .array(z.enum(SURFACE_CLASSES))
      .describe(
        'Search categories from whole words and codes in the recorded surface. Mixed surfaces may have several. Empty for missing or unrecognized surfaces.',
      ),
    lighted: z.boolean().describe('True when the runway is lighted.'),
    closed: z.boolean().describe('True when the runway is closed.'),
    leIdent: z.string().nullable().describe('Low-end runway designator (e.g. 16L), or null.'),
    leLatitudeDeg: z
      .number()
      .nullable()
      .describe('Latitude at the low-end center in decimal degrees (WGS84), or null.'),
    leLongitudeDeg: z
      .number()
      .nullable()
      .describe('Longitude at the low-end center in decimal degrees (WGS84), or null.'),
    leElevationFt: z
      .number()
      .nullable()
      .describe('Elevation at the low-end center in feet above mean sea level, or null.'),
    leHeadingDegT: z.number().nullable().describe('Low-end true heading in degrees, or null.'),
    leDisplacedThresholdFt: z
      .number()
      .nullable()
      .describe(
        'Length of the displaced threshold at the low end (leIdent) in feet — part of lengthFt. Null when none is recorded.',
      ),
    heIdent: z.string().nullable().describe('High-end runway designator (e.g. 34R), or null.'),
    heLatitudeDeg: z
      .number()
      .nullable()
      .describe('Latitude at the high-end center in decimal degrees (WGS84), or null.'),
    heLongitudeDeg: z
      .number()
      .nullable()
      .describe('Longitude at the high-end center in decimal degrees (WGS84), or null.'),
    heElevationFt: z
      .number()
      .nullable()
      .describe('Elevation at the high-end center in feet above mean sea level, or null.'),
    heHeadingDegT: z.number().nullable().describe('High-end true heading in degrees, or null.'),
    heDisplacedThresholdFt: z
      .number()
      .nullable()
      .describe(
        'Length of the displaced threshold at the high end (heIdent) in feet — part of lengthFt. Null when none is recorded.',
      ),
  })
  .describe(
    'A runway with full-surface dimensions, surface, lighting, and per-end designators, center positions and elevations, headings, and displaced thresholds.',
  );

export const FrequencySchema = z
  .object({
    id: z.number().describe('OurAirports frequency id.'),
    type: z
      .string()
      .describe('Frequency type/role (e.g. TWR, GND, ATIS, APP) as recorded upstream.'),
    description: z.string().nullable().describe('Human-readable description, or null.'),
    frequencyMhz: z
      .number()
      .nullable()
      .describe(
        'Radio frequency in MHz as recorded (e.g. 122.9), or null for missing or nonpositive measurements. Outside the VHF airband some are recorded at a tenth of the published number. See likelyMhz.',
      ),
    likelyMhz: z
      .number()
      .nullable()
      .describe(
        'Probable channel in MHz when frequencyMhz looks recorded at the wrong scale (372.2 for a recorded 37.22, 11.33 for 1133). Confirm it before use. Null when the recorded value reads normally or its scale cannot be established.',
      ),
  })
  .describe('An airport radio frequency (tower, ground, ATIS, etc.) in MHz.');

export const NavaidSchema = z
  .object({
    id: z.number().describe('OurAirports navaid id.'),
    ident: z.string().describe('Navaid identifier (e.g. SEA).'),
    name: z.string().describe('Navaid name.'),
    type: z.string().describe('Navaid type: NDB, VOR-DME, VORTAC, TACAN, VOR, DME, or NDB-DME.'),
    frequencyKhz: z
      .number()
      .nullable()
      .describe(
        'Frequency in kHz as stored upstream for every type. NDB and NDB-DME are tuned on this value directly; VOR and VOR-DME carry their VHF frequency and DME, TACAN, and VORTAC their paired VHF frequency (VOR 114.5 MHz is stored as 114500). Null when unknown.',
      ),
    frequencyMhz: z
      .number()
      .nullable()
      .describe(
        'frequencyKhz / 1000 for VOR and VOR-DME (the VHF frequency) and for DME, TACAN, and VORTAC (the paired VHF frequency, which for some TACAN channels lies above 118 MHz). Null for NDB and NDB-DME, which are tuned in kHz, and when the frequency is unknown.',
      ),
    latitudeDeg: z.number().describe('Latitude in decimal degrees (WGS84).'),
    longitudeDeg: z.number().describe('Longitude in decimal degrees (WGS84).'),
    elevationFt: z.number().nullable().describe('Elevation in feet, or null when unknown.'),
    isoCountry: z.string().nullable().describe('ISO 3166-1 alpha-2 country code, or null.'),
    dmeChannel: z.string().nullable().describe('DME channel (e.g. 115X), or null.'),
    dmeFrequencyKhz: z
      .number()
      .nullable()
      .describe(
        'Paired VHF frequency of the DME or TACAN component in kHz (divide by 1000 for MHz), on every type that has one — including NDB-DME, where it differs from frequencyKhz. Null when the navaid has no DME component recorded.',
      ),
    dmeLatitudeDeg: z
      .number()
      .nullable()
      .describe('Recorded DME transmitter latitude in decimal degrees (WGS84), or null if absent.'),
    dmeLongitudeDeg: z
      .number()
      .nullable()
      .describe(
        'Recorded DME transmitter longitude in decimal degrees (WGS84), or null if absent.',
      ),
    dmeElevationFt: z
      .number()
      .nullable()
      .describe(
        'Recorded DME transmitter elevation above mean sea level in feet, or null if absent.',
      ),
    usageType: z
      .string()
      .nullable()
      .describe(
        'Service-volume class as recorded upstream: HI, LO, BOTH, TERMINAL, or RNAV. Null when not recorded.',
      ),
    power: z
      .string()
      .nullable()
      .describe(
        'Transmitter power class as recorded upstream: HIGH, MEDIUM, LOW, or UNKNOWN. Null when not recorded.',
      ),
    magneticVariationDeg: z
      .number()
      .nullable()
      .describe(
        'Actual magnetic variation at the navaid site in degrees, positive east. Null when not recorded.',
      ),
    slavedVariationDeg: z
      .number()
      .nullable()
      .describe(
        'Magnetic variation built into the radials of a VOR, VOR-DME, VORTAC, or TACAN in degrees, positive east — the reference radials are measured from, which can differ from magneticVariationDeg. Null when not recorded.',
      ),
    associatedAirport: z
      .string()
      .nullable()
      .describe('Ident of the airport this navaid serves, or null for standalone enroute navaids.'),
    distanceKm: z
      .number()
      .nullable()
      .describe(
        'Great-circle distance in km from the query point or airport reference point. Null when the query has no origin.',
      ),
    bearingDeg: z
      .number()
      .nullable()
      .describe(
        'Initial bearing in degrees true from the query point or airport reference point. Null when the query has no origin.',
      ),
  })
  .describe(
    'A navaid with its frequency (kHz, plus MHz where the type has a VHF frequency), type, position, DME pairing and recorded transmitter position, service volume, power, magnetic variation, and distance and bearing from the query point or airport reference point.',
  );

/**
 * The snapshot date every tool returns through its `enrichment` block and the
 * `airport://` resource returns in its output. Required: each handler writes it
 * once on the path every success result takes.
 */
export const DataAsOfSchema = z
  .string()
  .nullable()
  .describe(
    'When the OurAirports data behind this result was published (ISO 8601 UTC). It changes only when the data is refreshed; if it differs between pages of one query, restart from offset 0. Null when the snapshot date is unknown.',
  );

// ---- domain → output mappers ----------------------------------------------

/** Map a domain Airport to the summary output shape, resolving country/region names. */
export function toAirportSummary(
  a: Airport,
  countryName: string | undefined,
  regionName: string | undefined,
): z.infer<typeof AirportSummarySchema> {
  return {
    id: a.id,
    ident: a.ident,
    type: a.type,
    name: a.name,
    latitudeDeg: a.latitudeDeg,
    longitudeDeg: a.longitudeDeg,
    elevationFt: a.elevationFt ?? null,
    continent: a.continent ?? null,
    isoCountry: a.isoCountry ?? null,
    countryName: countryName ?? null,
    isoRegion: a.isoRegion ?? null,
    regionName: regionName ?? null,
    municipality: a.municipality ?? null,
    scheduledService: a.scheduledService,
    icaoCode: a.icaoCode ?? null,
    iataCode: a.iataCode ?? null,
    gpsCode: a.gpsCode ?? null,
    localCode: a.localCode ?? null,
    keywords: a.keywords ?? null,
  };
}

/** Add the recorded links, edit date and source page to the shared airport summary. */
export function toAirportDetail(
  airport: Airport,
  countryName: string | undefined,
  regionName: string | undefined,
): z.infer<typeof AirportDetailSchema> {
  return {
    ...toAirportSummary(airport, countryName, regionName),
    wikipediaLink: airport.wikipediaLink ?? null,
    homeLink: airport.homeLink ?? null,
    lastUpdated: airport.lastUpdated ?? null,
    sourceUrl: `https://ourairports.com/airports/${encodeURIComponent(airport.ident)}/`,
  };
}

export function toRunway(r: Runway): z.infer<typeof RunwaySchema> {
  return {
    id: r.id,
    lengthFt: r.lengthFt ?? null,
    widthFt: r.widthFt ?? null,
    surface: r.surface ?? null,
    surfaceClasses: [...r.surfaceClasses],
    lighted: r.lighted,
    closed: r.closed,
    leIdent: r.leIdent ?? null,
    leLatitudeDeg: r.leLatitudeDeg ?? null,
    leLongitudeDeg: r.leLongitudeDeg ?? null,
    leElevationFt: r.leElevationFt ?? null,
    leHeadingDegT: r.leHeadingDegT ?? null,
    leDisplacedThresholdFt: r.leDisplacedThresholdFt ?? null,
    heIdent: r.heIdent ?? null,
    heLatitudeDeg: r.heLatitudeDeg ?? null,
    heLongitudeDeg: r.heLongitudeDeg ?? null,
    heElevationFt: r.heElevationFt ?? null,
    heHeadingDegT: r.heHeadingDegT ?? null,
    heDisplacedThresholdFt: r.heDisplacedThresholdFt ?? null,
  };
}

export function toFrequency(f: Frequency): z.infer<typeof FrequencySchema> {
  return {
    id: f.id,
    type: f.type,
    description: f.description ?? null,
    frequencyMhz: f.frequencyMhz ?? null,
    likelyMhz: f.likelyMhz ?? null,
  };
}

/** Navaid types whose stored kHz value is a VHF frequency (MHz = kHz / 1000). */
const VHF_NAVAID_TYPES: ReadonlySet<string> = new Set(['VOR', 'VOR-DME']);
/** UHF navaid types whose stored kHz value is the paired VHF frequency. */
const PAIRED_VHF_NAVAID_TYPES: ReadonlySet<string> = new Set(['DME', 'TACAN', 'VORTAC']);

/** Map a navaid row, with its distance rounded to 0.01 km and bearing to 0.1° when the query has an origin. */
export function toNavaid(
  n: Navaid,
  fromOrigin?: { distanceKm: number; bearingDeg: number },
): z.infer<typeof NavaidSchema> {
  const hasVhf = VHF_NAVAID_TYPES.has(n.type) || PAIRED_VHF_NAVAID_TYPES.has(n.type);
  return {
    id: n.id,
    ident: n.ident,
    name: n.name,
    type: n.type,
    frequencyKhz: n.frequencyKhz ?? null,
    frequencyMhz: hasVhf && n.frequencyKhz !== undefined ? n.frequencyKhz / 1000 : null,
    latitudeDeg: n.latitudeDeg,
    longitudeDeg: n.longitudeDeg,
    elevationFt: n.elevationFt ?? null,
    isoCountry: n.isoCountry ?? null,
    dmeChannel: n.dmeChannel ?? null,
    dmeFrequencyKhz: n.dmeFrequencyKhz ?? null,
    dmeLatitudeDeg: n.dmeLatitudeDeg ?? null,
    dmeLongitudeDeg: n.dmeLongitudeDeg ?? null,
    dmeElevationFt: n.dmeElevationFt ?? null,
    usageType: n.usageType ?? null,
    power: n.power ?? null,
    magneticVariationDeg: n.magneticVariationDeg ?? null,
    slavedVariationDeg: n.slavedVariationDeg ?? null,
    associatedAirport: n.associatedAirport ?? null,
    distanceKm: fromOrigin ? Math.round(fromOrigin.distanceKm * 100) / 100 : null,
    bearingDeg: fromOrigin ? Math.round(fromOrigin.bearingDeg * 10) / 10 : null,
  };
}

/** Map a navaid measured from an airport's reference point. A coincident aid reads 0 km at 0°. */
export function toAirportNavaid(airport: Airport, n: Navaid): z.infer<typeof NavaidSchema> {
  const { latitudeDeg: lat, longitudeDeg: lon } = airport;
  return toNavaid(n, {
    distanceKm: haversineKm(lat, lon, n.latitudeDeg, n.longitudeDeg),
    bearingDeg: bearingDeg(lat, lon, n.latitudeDeg, n.longitudeDeg),
  });
}

// ---- content[] rendering ---------------------------------------------------

const MARKDOWN_METACHAR = /[\\`*~_<\]&#\r\n]/;
/** A letter or digit starting the slice, including astral code points. */
const WORD_CHAR = /^[\p{L}\p{N}]/u;
/** A CommonMark entity or numeric character reference starting at `lastIndex` (bounded length). */
const ENTITY_REFERENCE = /&(?:#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{0,31});/y;
/** A block marker that would open a list, quote, heading, task box, or footnote at a line start. */
const LEADING_BLOCK_MARKER =
  /^(?:[-+](?=[ \t]|$)|>|#{1,6}(?=[ \t]|$)|\d{1,9}[.)](?=[ \t]|$)|\[(?:[ xX]\](?=[ \t]|$)|\^[^\]]*\]:))/;

/** True when the `_` at index `i` sits between two letters/digits (intraword). */
const isIntraword = (s: string, i: number): boolean =>
  WORD_CHAR.test([...s.slice(Math.max(0, i - 2), i)].at(-1) ?? '') &&
  WORD_CHAR.test(s.slice(i + 1, i + 3));

/**
 * Escape upstream text for interpolation into content[] Markdown, so it renders
 * as the literal value. `structuredContent` always carries the raw value — call
 * this at the render boundary only.
 *
 * Escapes only what can open or close a construct where the value lands:
 * `\`, backtick, `*`, `~`; `_` unless between two letters/digits; `<` before a
 * letter, `/`, `!`, or `?`, or ending the value (template text follows it);
 * `]` before `(` or `[`; `&` (as `&amp;`) starting an
 * entity reference; the first `#` of a trailing `#` run. CR/LF fold to a space.
 * Everything else passes through, so ordinary names (`AT&T`, `snake_case`,
 * `Sahabat [Sahabat 16] Airport`) stay byte-identical.
 *
 * `position: 'line-start'` is for a value that opens a line or list-item
 * content, where a leading `-`, `+`, `>`, `#`, `1.`, or `[x]` would start a
 * block; it additionally escapes that marker. One pass, linear in the length.
 *
 * Known limit: GFM treats a bare `www.`/`http://` URL as an autolink and ignores
 * escapes inside it, so an escaped character in such a URL shows its backslash.
 */
export function escapeMarkdown(
  value: string,
  position: 'inline' | 'line-start' = 'inline',
): string {
  const inline = escapeInline(value);
  if (position === 'inline' || inline.startsWith('\\')) return inline;
  const marker = LEADING_BLOCK_MARKER.exec(inline)?.[0];
  if (marker === undefined) return inline;
  // An ordered-list marker is neutralized at its delimiter; every other marker at its first character.
  return /^\d/.test(marker)
    ? `${marker.slice(0, -1)}\\${inline.slice(marker.length - 1)}`
    : `\\${inline}`;
}

function escapeInline(value: string): string {
  if (!MARKDOWN_METACHAR.test(value)) return value;
  const s = value.replace(/[\r\n]+/g, ' ');
  const out: string[] = [];
  for (let i = 0; i < s.length; i++) {
    const c = s[i] as string;
    const next = s[i + 1];
    switch (c) {
      case '\\':
      case '`':
      case '*':
      case '~':
        out.push('\\', c);
        break;
      case '_':
        out.push(isIntraword(s, i) ? c : '\\_');
        break;
      case '<':
        // At the end of the value the next character is template text (e.g. the
        // `/` between runway ends), so a trailing `<` is escaped too.
        out.push(next === undefined || /[A-Za-z/!?]/.test(next) ? '\\<' : c);
        break;
      case ']':
        out.push(next === '(' || next === '[' ? '\\]' : c);
        break;
      case '&':
        ENTITY_REFERENCE.lastIndex = i;
        out.push(ENTITY_REFERENCE.test(s) ? '&amp;' : c);
        break;
      default:
        out.push(c);
    }
  }
  // A trailing `#` run after a space (or the whole value) closes an ATX
  // heading; escaping its first `#` keeps the run literal. Each `#` pushed one
  // element, so the run is the last `runLength` entries of `out`.
  let runStart = s.length;
  while (runStart > 0 && s[runStart - 1] === '#') runStart--;
  const runLength = s.length - runStart;
  if (runLength > 0 && (runStart === 0 || s[runStart - 1] === ' ' || s[runStart - 1] === '\t')) {
    out[out.length - runLength] = '\\#';
  }
  return out.join('');
}

/** Render a number, or a dash when null — keeps every field present for format-parity. */
export const numOrDash = (v: number | null): string => (v == null ? '—' : String(v));

/** Render upstream text escaped for Markdown, or a dash when null. */
export const textOrDash = (v: string | null): string => (v == null ? '—' : escapeMarkdown(v));

/** Escape the literal value, preserving carriage returns that CommonMark normalizes in source. */
export function renderRecordedText(value: string): string {
  return value.split('\r').map(escapeMarkdownInline).join('&#13;');
}

/** Keep every escaped line of a notice inside its Markdown block quote. */
export function renderNotice(value: string): string {
  return `> ${renderRecordedText(value).replaceAll('\n', '\n> ')}`;
}

/** Use the recorded URL as the visible label and destination when it is a usable web URL. */
export function renderAirportLink(value: string | null): string {
  if (value === null) return '—';
  if (!/^https?:\/\/[^/]/i.test(value) || /[\s\\<>]/u.test(value) || !URL.canParse(value)) {
    return renderRecordedText(value);
  }
  return markdownLink(value, value);
}

/**
 * Shared markdown renderer for an airport summary block. Renders EVERY field of
 * AirportSummarySchema (format-parity is lint-enforced — each output field must
 * appear in the rendered text), showing a dash for absent values. Coordinates
 * render as the exact `structuredContent` numbers.
 */
export function renderAirportLines(a: z.infer<typeof AirportSummarySchema>): string[] {
  return [
    `**${escapeMarkdown(a.name)}** (ident ${escapeMarkdown(a.ident)}, id ${a.id})`,
    `**Type:** ${escapeMarkdown(a.type)} | **Scheduled service:** ${a.scheduledService ? 'yes' : 'no'}`,
    `**Codes:** IATA ${textOrDash(a.iataCode)} · ICAO ${textOrDash(a.icaoCode)} · GPS ${textOrDash(a.gpsCode)} · Local ${textOrDash(a.localCode)}`,
    `**Location:** ${a.latitudeDeg}, ${a.longitudeDeg} · elevation ${numOrDash(a.elevationFt)} ft · continent ${textOrDash(a.continent)}`,
    `**Place:** ${textOrDash(a.municipality)}, region ${textOrDash(a.regionName)} (${textOrDash(a.isoRegion)}), country ${textOrDash(a.countryName)} (${textOrDash(a.isoCountry)})`,
    `**Keywords:** ${a.keywords === null ? '—' : renderRecordedText(a.keywords)}`,
  ];
}

type RunwayOutput = z.infer<typeof RunwaySchema>;

/** The runway's end designators (`16L/34R`), escaped, or `unnamed`. */
export function renderRunwayName(r: Pick<RunwayOutput, 'leIdent' | 'heIdent'>): string {
  const ends = [r.leIdent, r.heIdent].filter((e): e is string => Boolean(e));
  return ends.length > 0 ? ends.map((e) => escapeMarkdown(e)).join('/') : 'unnamed';
}

/** `(id …) — length … × width … | surface … | lighted … | closed …` for one runway. */
export function renderRunwaySpec(r: RunwayOutput): string {
  return `(id ${r.id}) — length ${numOrDash(r.lengthFt)} ft × width ${numOrDash(r.widthFt)} ft | surface: ${textOrDash(r.surface)} | lighted: ${r.lighted ? 'yes' : 'no'} | closed: ${r.closed ? 'yes' : 'no'}`;
}

/** Runway-end measurements followed by the surface categories for this runway. */
export function renderRunwayEnds(r: RunwayOutput): string {
  const feet = (ft: number | null) => (ft == null ? '—' : `${ft} ft`);
  const degrees = (deg: number | null) => (deg == null ? '—' : `${deg}°`);
  const le = textOrDash(r.leIdent);
  const he = textOrDash(r.heIdent);
  return `headings (true): ${le} ${numOrDash(r.leHeadingDegT)}° / ${he} ${numOrDash(r.heHeadingDegT)}° | displaced threshold: ${le} ${feet(r.leDisplacedThresholdFt)} / ${he} ${feet(r.heDisplacedThresholdFt)} | end centers (lat, lon, elevation MSL): ${le} ${degrees(r.leLatitudeDeg)}, ${degrees(r.leLongitudeDeg)}, ${feet(r.leElevationFt)} / ${he} ${degrees(r.heLatitudeDeg)}, ${degrees(r.heLongitudeDeg)}, ${feet(r.heElevationFt)} | surface classes: ${r.surfaceClasses.join(', ') || 'unclassified'}`;
}

type NavaidOutput = z.infer<typeof NavaidSchema>;

/**
 * `116800 kHz (paired VHF 116.8 MHz)` for DME/TACAN/VORTAC, `115300 kHz (115.3 MHz)`
 * for VOR/VOR-DME, `414 kHz` for NDB/NDB-DME (no MHz figure), `—` when unknown.
 */
function renderNavaidFrequency(n: NavaidOutput): string {
  if (n.frequencyKhz == null) return '—';
  if (n.frequencyMhz == null) return `${n.frequencyKhz} kHz`;
  const label = PAIRED_VHF_NAVAID_TYPES.has(n.type) ? 'paired VHF ' : '';
  return `${n.frequencyKhz} kHz (${label}${n.frequencyMhz} MHz)`;
}

/** Every field of one navaid, the same in the navaid search and in airport detail. */
export function renderNavaidLines(n: NavaidOutput): string[] {
  return [
    `**${escapeMarkdown(n.ident)} — ${escapeMarkdown(n.name)}** [${escapeMarkdown(n.type)}] (id ${n.id})`,
    `**Frequency:** ${renderNavaidFrequency(n)}`,
    `**Usage:** ${textOrDash(n.usageType)} | **Power:** ${textOrDash(n.power)} | **Magnetic variation:** ${numOrDash(n.magneticVariationDeg)}° actual, ${numOrDash(n.slavedVariationDeg)}° slaved`,
    `**Position:** ${n.latitudeDeg}, ${n.longitudeDeg} · elevation ${numOrDash(n.elevationFt)} ft`,
    `**Distance:** ${numOrDash(n.distanceKm)} km at ${numOrDash(n.bearingDeg)}°`,
    `**DME channel:** ${textOrDash(n.dmeChannel)} · paired VHF ${numOrDash(n.dmeFrequencyKhz)} kHz | **Serves:** ${textOrDash(n.associatedAirport)} | **Country:** ${textOrDash(n.isoCountry)}`,
    `**DME position:** ${numOrDash(n.dmeLatitudeDeg)}, ${numOrDash(n.dmeLongitudeDeg)} · elevation ${numOrDash(n.dmeElevationFt)} ft`,
  ];
}

// ---- resolution note -------------------------------------------------------

const PRIORITY: readonly ResolvedVia[] = [
  'ident',
  'icao_code',
  'iata_code',
  'gps_code',
  'local_code',
];

/** `a`, `a and b`, `a, b, and c`. */
export const joinWords = (words: readonly string[]): string =>
  words.length <= 2 ? words.join(' and ') : `${words.slice(0, -1).join(', ')}, and ${words.at(-1)}`;

/** `Name (IDENT, CC, …)`. Names can hold commas, so lists of labels join with semicolons. */
const airportLabel = (airport: Airport, ...details: string[]): string =>
  `${airport.name} (${[airport.ident, airport.isoCountry ?? 'no country', ...details].join(', ')})`;

const closure = (airport: Airport): string[] => (airport.type === 'closed' ? ['closed'] : []);

/**
 * The human-readable note on how `code` resolved, shared by every tool and the
 * resource that takes an airport code. A code on one airport reads
 * `Resolved via <space>.`; a shared code names the selected airport and says when
 * it is closed, names every other airport carrying the code (closure, code
 * spaces), says whether resolution priority or dataset row order (a tie within
 * the matched space) picked this one, and points at the other airport's ident —
 * every ident resolves to itself.
 */
export function buildResolutionNote(code: string, resolution: CodeResolution): string {
  const { airport, resolvedVia, sharedWith } = resolution;
  if (sharedWith.length === 0) return `Resolved via ${resolvedVia}.`;

  const count = sharedWith.length;
  const holders = sharedWith
    .map((h) => airportLabel(h.airport, ...closure(h.airport), joinWords(h.spaces)))
    .join('; ');
  const sentences = [
    `Resolved via ${resolvedVia} to ${airportLabel(airport)}${airport.type === 'closed' ? ', which is closed' : ''}.`,
    `"${code.trim().toUpperCase()}" is also a code of ${count} other airport${count === 1 ? '' : 's'}: ${holders}.`,
  ];

  // Spaces of holders that lost on priority alone (a holder sharing the matched space lost on row order).
  const outranked = PRIORITY.filter((space) =>
    sharedWith.some((h) => !h.spaces.includes(resolvedVia) && h.spaces.includes(space)),
  );
  if (outranked.length > 0) {
    sentences.push(
      `${resolvedVia} outranks ${joinWords(outranked)} (resolution priority: ${PRIORITY.join(', ')}).`,
    );
  }
  if (sharedWith.some((h) => h.spaces.includes(resolvedVia))) {
    sentences.push(
      `Among airports carrying it as ${resolvedVia}, dataset row order selected this one.`,
    );
  }
  sentences.push(
    count === 1
      ? 'To fetch that airport, pass its ident.'
      : 'To fetch one of them, pass its ident.',
  );
  return sentences.join(' ');
}

/**
 * Message and data for an `unknown_code` error. Airports that list the code in
 * their keywords are named instead of resolved, and the hint asks for an ident.
 * Without one, the declared recovery applies. Names stay raw because the
 * framework escapes error text.
 */
export function unknownCode(
  svc: Pick<AirportDataService, 'keywordHolders'>,
  parameter: 'airport_code' | 'code' | 'distance_from',
  code: string,
): [message: string, data: Record<string, unknown>] {
  const message = `No airport found for ${parameter} "${code}".`;
  const data = { [parameter === 'distance_from' ? parameter : 'code']: code };
  const holders = svc.keywordHolders(code);
  if (holders.length === 0) return [message, data];
  const labels = holders.map((airport) => airportLabel(airport, ...closure(airport))).join('; ');
  return [
    `${message} It is listed in the keywords of ${holders.length === 1 ? '' : `${holders.length} airports: `}${labels}.`,
    {
      ...data,
      keywordMatches: holders.map(({ ident, name, isoCountry, type }) => ({
        ident,
        name,
        isoCountry: isoCountry ?? null,
        type,
      })),
      recovery: { hint: 'Pass the ident of the intended airport.' },
    },
  ];
}
