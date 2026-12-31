/**
 * @fileoverview The likely-channel rule on recorded radio rows: what each band and role
 * reads as, and the genuine values each rule has to leave alone. Rows are taken from the
 * 2026-12-28 snapshot unless a comment says otherwise.
 * @module tests/services/likely-frequency.test
 */

import { describe, expect, it } from 'vitest';
import { likelyMhz } from '@/services/airport-data/likely-frequency.js';

/** Read one row at an airport with a single NDB, given as [kHz, distance in km]. */
const read = (
  type: string,
  description: string,
  frequencyMhz: number,
  [ndbKhz, km]: readonly [number, number] = [0, 0],
) =>
  likelyMhz({ description, frequencyMhz, type }, (khz) =>
    khz === ndbKhz ? km : Number.POSITIVE_INFINITY,
  );

describe('UHF channels stored at a tenth', () => {
  it.each([
    ['KBKF', 'PMSV', 'PMSV METRO', 22.845, 228.45],
    ['KBKF', 'PTD', 'PTD', 37.22, 372.2],
    ['KHLR', 'CLD', 'CLNC DEL', 22.54, 225.4],
    ['KGUS', 'PMSV', 'PMSV METRO', 34.46, 344.6],
    ['KNIP', 'ATIS', 'ATIS', 28.1, 281],
    // The third decimal the source cut comes back.
    ['EGDY', 'ATIS', 'ATIS', 28.392, 283.925],
    ['EGXT', 'CAC', 'LONDON MIL', 29.997, 299.975],
    // An air support squadron, not a weather station.
    ['EBCV', 'ATIS', 'ASOS 3', 37.162, 371.625],
    // The same digits as a VHF-FM channel, in a role that works on UHF.
    ['KNIP', 'PMSV', 'PMSV METRO', 34.35, 343.5],
  ])('%s %s %s %s MHz is %s MHz', (_ident, type, description, recorded, likely) => {
    expect(read(type, description, recorded)).toBe(likely);
  });

  it.each([
    ['KALO', 'OPS', 'ARNG OPS', 36.7],
    ['KHLR', 'INFO', 'RANGE CON', 30.45],
    ['KFCS', 'A/G', 'FLT FLW', 38.35],
    ['07AL', 'CTAF', '', 34.5],
    ['KFCT', 'ATIS', 'ATIS', 36.7],
    ['KFCT', 'RDO', 'RATTLESNAKE', 36.7],
    ['RKRP', 'TWR', 'PA JU TWR', 38],
    // Army Guard operations under a role that otherwise works on UHF.
    ['KOQU', 'POST', 'ARNG OPS', 38.95],
  ])('%s %s %s %s MHz can be a genuine VHF-FM channel', (_ident, type, description, recorded) => {
    expect(read(type, description, recorded)).toBeUndefined();
  });

  // Constructed rows: one kHz either side of each end of the band, off the VHF-FM steps.
  it.each([
    [22.499, undefined],
    [22.5, 225],
    [29.975, 299.75],
    [30, undefined],
    [30.002, 300.025],
    [39.997, 399.975],
    [40, undefined],
  ])('bounds the band at %s MHz', (recorded, likely) => {
    expect(read('TWR', 'TWR', recorded)).toBe(likely);
  });
});

describe('weather broadcasts on an NDB', () => {
  it.each([
    ['KETH', 'AWOS', 'AWOS 3', 32.6, 326, 0.326],
    ['PAFM', 'MISC', 'TWEB', 40.3, 403, 0.403],
    ['VTUD', 'ATIS', 'ATIS', 23.6, 236, 0.236],
    // Both are outside the band that reads as UHF.
    ['KFSE', 'AWOS', 'AWOS 3', 22.4, 224, 0.224],
    ['KGYL', 'AWOS', 'AWOS 3', 40.7, 407, 0.407],
  ])('%s %s %s %s MHz is the NDB on %s kHz', (_ident, type, description, recorded, ndb, likely) => {
    expect(read(type, description, recorded, [ndb, 11.6])).toBe(likely);
  });

  it('needs the NDB on that frequency within 12 km', () => {
    expect(read('AWOS', 'AWOS 3', 32.6, [326, 12])).toBe(0.326);
    expect(read('AWOS', 'AWOS 3', 32.6, [326, 12.01])).toBeUndefined();
    expect(read('AWOS', 'AWOS 3', 32.6, [327, 1])).toBeUndefined();
    expect(read('ASOS', 'ASOS', 28.2)).toBeUndefined();
    expect(read('MISC', 'TWEB', 24.5)).toBeUndefined();
  });

  it('reads an ATIS as UHF when no NDB is near, and never on the VHF-FM steps', () => {
    expect(read('ATIS', 'ATIS', 23.6, [236, 40])).toBe(236);
    expect(read('ATIS', 'ATIS', 35.2, [352, 40])).toBeUndefined();
  });

  it('ignores a coincident NDB for any other role (KGRI, NDB on 380 kHz at 10.5 km)', () => {
    expect(read('OPS', 'ARNG OPS', 38, [380, 10.5])).toBeUndefined();
    expect(read('PMSV', 'PMSV METRO', 22.845, [228.45, 1])).toBe(228.45);
  });
});

describe('HF channels stored at a tenth of their kHz', () => {
  it.each([
    ['PANC', 'MISC', 'SAN FRANCISCO ARINC', 1133, 11.33],
    ['SKBO', 'RDO', 'BOGOTA RDO', 348.8, 3.488],
    ['SKBO', 'OPS', 'MILGP RDO OPS', 1395, 13.95],
    ['VTUD', 'RDO', 'RDO', 659.5, 6.595],
    ['KNIP', 'MISC', 'ATCOM', 672.3, 6.723],
    // Half-kHz channels, outside every civil range.
    ['RPLL', 'FSS', 'MANILA RDO', 544.75, 5.4475],
    ['HEGN', 'RDO', 'RDO', 585.9, 5.859],
  ])('%s %s %s %s MHz is %s MHz', (_ident, type, description, recorded, likely) => {
    expect(read(type, description, recorded)).toBe(likely);
  });

  it.each([
    ['CYYR', 'PMSV', 'PMSV', 344.6, 'the role is not an HF station'],
    ['KGUS', 'PTD', 'PTD', 372.2, 'a UHF channel'],
    ['KMCC', 'INFO', 'USCG COMSTA SAN FRAN', 312.3, 'not a civil carrier'],
    ['TR-0041', 'PMR', 'PMR CH 16', 433, 'a handheld channel'],
    ['YKIU', 'UHF Ch 10', 'Kaiurro Aggregation Operational Frequency', 476.65, 'a CB channel'],
    ['DE-0908', 'INFO', 'Ahrenlohe Radio', 560, 'between two carriers'],
    ['VTCT', 'ATIS', 'ATIS', 927.7, 'a broadcast'],
    ['RJCH', 'ILS', 'ILS-DME 12 (IHL)', 991, 'a DME channel'],
    ['RJCH', 'DME', 'HWE', 1157, 'a DME channel'],
    ['RJCH', 'SBAS', 'MBAS', 1575.42, 'a satellite signal'],
  ])('%s %s %s %s MHz has no reading: %s', (_ident, type, description, recorded) => {
    expect(read(type, description, recorded)).toBeUndefined();
  });

  // The first and last carrier of every range in ITU Appendix 27, No. 27/18.
  it.each([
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
  ])('reads the carriers from %s to %s kHz and nothing between two of them', (first, last) => {
    const readKhz = (khz: number) => read('RDO', 'RDO', khz / 10);
    expect([first, first + 3, last].map(readKhz)).toEqual(
      [first, first + 3, last].map((khz) => khz / 1000),
    );
    expect([first + 1, first + 2, last - 1].map(readKhz)).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });

  // Constructed rows at the ends of the two bands.
  it.each([
    ['RDO', 499.9, undefined],
    ['RDO', 500, 5],
    ['TWR', 2199.9, 21.999],
    ['TWR', 2200, undefined],
  ])('bounds the band for %s at %s MHz', (type, recorded, likely) => {
    expect(read(type, '', recorded)).toBe(likely);
  });
});

describe('values that read normally', () => {
  it.each([
    ['TWR', 118.3],
    ['ATIS', 138.25],
    ['TWR', 257.6],
    ['OPS', 41.5],
    ['RDO', 8.984],
    ['RDO', 0.7],
  ])('%s %s MHz has no other reading', (type, recorded) => {
    expect(read(type, '', recorded)).toBeUndefined();
  });

  it('has none for a missing value', () => {
    expect(likelyMhz({ type: 'TWR' }, () => 0)).toBeUndefined();
  });
});
