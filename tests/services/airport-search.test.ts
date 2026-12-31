/**
 * @fileoverview Airport text search over real records: what each query finds and
 * leads with, the words it may leave out, and the text and place forms behind it.
 * @module tests/services/airport-search.test
 */

import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AirportDataService } from '@/services/airport-data/airport-data-service.js';
import {
  indexSearchText,
  keywordEntries,
  matchPhrase,
  PHRASE,
  tokenizeSearchText,
} from '@/services/airport-data/airport-search-text.js';
import { withoutAirportWords } from '@/services/airport-data/airport-words.js';
import { PlaceSuffixes } from '@/services/airport-data/place-suffixes.js';
import { FIXTURE_DATA_DIR } from '../fixtures/load.js';

const large = 'large_airport';
const medium = 'medium_airport';
const small = 'small_airport';

type AirportRow = [
  ident: string,
  type: string,
  name: string,
  municipality: string,
  region: string,
  scheduled: 'yes' | 'no',
  iata?: string,
  keywords?: string,
];

/** Records from the 2026-12-28 snapshot, trimmed to the fields search reads. */
const AIRPORTS: AirportRow[] = [
  [
    'SBGR',
    large,
    'São Paulo/Guarulhos–Governor André Franco Montoro International Airport',
    'São Paulo',
    'BR-SP',
    'yes',
    'GRU',
    'Cumbica',
  ],
  ['BR-0017', 'heliport', 'Guarulhos - Sao Paulo Airport Marriott Heliport', '', 'BR-SP', 'no'],
  [
    'KFLL',
    large,
    'Fort Lauderdale Hollywood International Airport',
    'Fort Lauderdale',
    'US-FL',
    'yes',
    'FLL',
    'MFW, South Florida',
  ],
  [
    'US-4989',
    'heliport',
    'Baycare South Florida Baptist Hospital Heliport',
    'Plant City',
    'US-FL',
    'no',
  ],
  ['KHIE', small, 'Mount Washington Regional Airport', 'Whitefield', 'US-NH', 'no', 'HIE'],
  ['US-7725', 'heliport', 'New Mexico State Government Heliport', 'Santa Fe', 'US-NM', 'no'],
  ['MM64', small, 'Constitutionalist New Airport', 'Cuatro Cienegas', 'MX-COA', 'no'],
  [
    'KDCA',
    large,
    'Ronald Reagan Washington National Airport',
    'Washington',
    'US-DC',
    'yes',
    'DCA',
    'WAS',
  ],
  ['KDCY', small, 'Daviess County Airport', 'Washington', 'US-IN', 'no'],
  ['KMIA', large, 'Miami International Airport', 'Miami', 'US-FL', 'yes', 'MIA'],
  [
    'US-5101',
    'heliport',
    'US Coast Guard Miami Communication Station Heliport',
    'Miami',
    'US-FL',
    'no',
  ],
  ['KSTL', large, 'St. Louis Lambert International Airport', 'St Louis', 'US-MO', 'yes', 'STL'],
  [
    'LIRF',
    large,
    'Rome–Fiumicino Leonardo da Vinci International Airport',
    'Rome',
    'IT-62',
    'yes',
    'FCO',
    'ROM',
  ],
  [
    'MSLP',
    large,
    'El Salvador International Airport Saint Óscar Arnulfo Romero y Galdámez',
    'San Salvador (San Luis Talpa)',
    'SV-PA',
    'yes',
    'SAL',
  ],
  ['KSFO', large, 'San Francisco International Airport', 'San Francisco', 'US-CA', 'yes', 'SFO'],
  ['KOAK', large, 'Oakland San Francisco Bay Airport', 'Oakland', 'US-CA', 'yes', 'OAK'],
  [
    'KMBS',
    medium,
    'MBS International Airport',
    'Freeland',
    'US-MI',
    'yes',
    'MBS',
    'Tri City Airport, Midland, Bay City, Saginaw',
  ],
  ['KBYY', small, 'Bay City Regional Airport', 'Bay City', 'US-TX', 'no', 'BBC'],
  [
    'TJRV',
    medium,
    'José Aponte de la Torre Airport',
    'Ceiba',
    'PR-U-A',
    'yes',
    'NRR',
    'Ceiba International Airport',
  ],
  [
    'MHLC',
    medium,
    'Golosón International Airport',
    'La Ceiba',
    'HN-AT',
    'yes',
    'LCE',
    'Hector C. Moncada Air Base, Guillermo Anderson International Airport',
  ],
  ['KAND', medium, 'Anderson Regional Airport', 'Anderson', 'US-SC', 'no', 'AND'],
  ['PMDY', medium, 'Henderson Field', 'Sand Island', 'UM-71', 'no', 'MDY'],
  [
    'AGGH',
    large,
    'Honiara International Airport',
    'Honiara',
    'SB-GU',
    'yes',
    'HIR',
    'Henderson Field',
  ],
  ['EGKK', large, 'London Gatwick Airport', 'London', 'GB-ENG', 'yes', 'LGW', 'LON, Crawley'],
  ['MX-1418', small, 'San Juan Bautista Londó Airstrip', 'Loreto', 'MX-COA', 'no'],
  ['EVLA', medium, 'Liepāja International Airport', 'Liepāja', 'LV-111', 'yes', 'LPX'],
  ['LV-0099', 'balloonport', 'Liepāja', 'Liepāja', 'LV-111', 'no'],
  ['ZGSZ', large, "Shenzhen Bao'an International Airport", 'Shenzhen', 'CN-44', 'yes', 'SZX'],
  ['LKPR', large, 'Václav Havel Airport Prague', 'Prague', 'CZ-PR', 'yes', 'PRG'],
  ['CYYR', medium, 'Goose Bay Airport', 'Goose Bay', 'CA-NL', 'yes', 'YYR'],
  ['WIMM', large, 'Kualanamu International Airport', 'Beringin', 'ID-SU', 'yes', 'KNO', 'Medan'],
  ['EICK', large, 'Cork International Airport', 'Cork', 'IE-CO', 'yes', 'ORK'],
  ['UWKD', large, 'Kazan International Airport', 'Kazan', 'RU-TA', 'yes', 'KZN'],
  ['BR-1699', small, 'Assis Brasil Airport', 'Assis Brasil', 'BR-AC', 'no'],
  ['SBJF', medium, 'Francisco de Assis Airport', 'Juiz de Fora', 'BR-MG', 'yes', 'JDF'],
  ['ETAR', medium, 'Ramstein Air Base', 'Ramstein-Miesenbach', 'DE-RP', 'no', 'RMS'],
  ['DE-0099', 'heliport', 'Ramstein Clinic Heliport', 'Ramstein-Miesenbach', 'DE-RP', 'no'],
  ['DE-0098', 'balloonport', 'Ramstein Meadow', 'Ramstein-Miesenbach', 'DE-RP', 'no'],
  ['KDAL', large, 'Dallas Love Field', 'Dallas', 'US-TX', 'yes', 'DAL'],
  [
    'KDFW',
    large,
    'Dallas Fort Worth International Airport',
    'Dallas-Fort Worth',
    'US-TX',
    'yes',
    'DFW',
  ],
  ['YDAL', small, 'Dallas Airport', '', 'AU-NSW', 'no'],
  ['EGSU', small, 'Duxford Aerodrome', 'Duxford, Cambridgeshire', 'GB-ENG', 'no'],
  [
    'LEMD',
    large,
    'Adolfo Suárez Madrid–Barajas Airport',
    'Madrid',
    'ES-MD',
    'yes',
    'MAD',
    'Leganés, Madrid Barajas International Airport',
  ],
  ['LFMN', large, "Nice-Côte d'Azur Airport", 'Nice, Alpes-Maritimes', 'FR-PAC', 'yes', 'NCE'],
  ['LFPO', large, 'Paris-Orly Airport', 'Paris (Orly, Val-de-Marne)', 'FR-IDF', 'yes', 'ORY'],
  [
    'LFPG',
    large,
    'Charles de Gaulle International Airport',
    'Paris (Roissy-en-France)',
    'FR-IDF',
    'yes',
    'CDG',
  ],
  ['KLAS', large, 'Harry Reid International Airport', 'Las Vegas', 'US-NV', 'yes', 'LAS'],
  ['MGRD', small, 'Las Vegas Airport', 'Rio Dulce', 'GT-IZ', 'no'],
  [
    'VABB',
    large,
    'Chhatrapati Shivaji Maharaj International Airport',
    'Mumbai',
    'IN-MM',
    'yes',
    'BOM',
  ],
  ['IN-0276', large, 'Navi Mumbai International Airport', 'Navi Mumbai', 'IN-MM', 'yes', 'NMI'],
  ['43KS', small, 'Smith Airport', 'Manhattan', 'US-KS', 'no'],
  ['KMEM', large, 'Frederick W. Smith International Airport', 'Memphis', 'US-TN', 'yes', 'MEM'],
  ['LHBP', large, 'Budapest Liszt Ferenc International Airport', 'Budapest', 'HU-BU', 'yes', 'BUD'],
  [
    'KSUX',
    medium,
    'Sioux Gateway Airport / Brigadier General Bud Day Field',
    'Sioux City',
    'US-IA',
    'yes',
    'SUX',
  ],
  ['MUGT', medium, 'Leeward Point Field', 'Guantánamo', 'CU-14', 'no', 'GAO'],
  ['GAGO', medium, 'Gao Airport', 'Gao', 'ML-7', 'yes', 'GAQ'],
  ['FAOR', large, 'O.R. Tambo International Airport', 'Johannesburg', 'ZA-GT', 'yes', 'JNB'],
  [
    'KPVD',
    large,
    'Rhode Island T. F. Green International Airport',
    'Providence/Warwick',
    'US-RI',
    'yes',
    'PVD',
  ],
  ['TTCP', large, 'A.N.R. Robinson International Airport', 'Scarborough', 'TT-TOB', 'yes', 'TAB'],
  ['KJFK', large, 'John F. Kennedy International Airport', 'New York', 'US-NY', 'yes', 'JFK'],
  ['KPDX', large, 'Portland International Airport', 'Portland', 'US-OR', 'yes', 'PDX'],
  ['KPWM', large, 'Portland International Jetport', 'Portland', 'US-ME', 'yes', 'PWM'],
  [
    'YSSY',
    large,
    'Sydney Kingsford Smith International Airport',
    'Sydney (Mascot)',
    'AU-NSW',
    'yes',
    'SYD',
  ],
  [
    'AU-0539',
    large,
    'Western Sydney International (Nancy-Bird Walton) Airport',
    'Sydney',
    'AU-NSW',
    'yes',
    'WSI',
  ],
  ['KMDW', large, 'Chicago Midway International Airport', 'Chicago', 'US-IL', 'yes', 'MDW'],
  ['KGYY', medium, 'Gary/Chicago International Airport', 'Gary', 'US-IN', 'yes', 'GYY'],
  [
    'MMIA',
    medium,
    'Licenciado Miguel de la Madrid International Airport',
    'Colima',
    'MX-COL',
    'yes',
    'CLQ',
  ],
  ['LIRN', large, 'Naples International Airport', 'Napoli', 'IT-72', 'yes', 'NAP'],
  ['KAPF', medium, 'Naples Municipal Airport', 'Naples', 'US-FL', 'yes', 'APF'],
  ['MHNJ', medium, 'La Laguna Airport', 'Guanaja', 'HN-IB', 'yes', 'GJA'],
  ['GCXO', large, 'Tenerife Norte-Ciudad de La Laguna Airport', 'Tenerife', 'ES-CN', 'yes', 'TFN'],
  ['LPPR', large, 'Francisco de Sá Carneiro Airport', 'Porto', 'PT-13', 'yes', 'OPO'],
  [
    'SBPA',
    large,
    'Porto Alegre-Salgado Filho International Airport',
    'Porto Alegre',
    'BR-RS',
    'yes',
    'POA',
  ],
  ['KMWH', medium, 'Grant County International Airport', 'Moses Lake', 'US-WA', 'no', 'MWH'],
  ['KSVC', medium, 'Grant County Airport', 'Silver City', 'US-NM', 'yes', 'SVC'],
  ['KMDH', medium, 'Southern Illinois Airport', 'Murphysboro', 'US-IL', 'no', 'MDH'],
  ['KMWA', medium, 'Veterans Airport of Southern Illinois', 'Marion', 'US-IL', 'yes', 'MWA'],
  [
    'VGHS',
    large,
    'Hazrat Shahjalal International Airport',
    'Dhaka',
    'BD-13',
    'yes',
    'DAC',
    'Zia International Airport, Tejgaon Airport',
  ],
  ['UUBW', large, 'Zhukovsky International Airport', 'Moscow', 'RU-MOS', 'yes', 'ZIA'],
  [
    'CYHM',
    large,
    'John C. Munro Hamilton International Airport',
    'Hamilton',
    'CA-ON',
    'yes',
    'YHM',
    'Tri City Airport',
  ],
  ['K3G6', small, 'Tri-City Airport', 'Sebring', 'US-OH', 'no'],
  ['EDDM', large, 'Munich Airport', 'Munich', 'DE-BY', 'yes', 'MUC'],
  ['XX-OLD', 'closed', 'Old Ramstein Airstrip', 'Ramstein', 'DE-RP', 'no'],
  // From the 2026-12-31 snapshot.
  ['MMAN', medium, 'Del Norte International Airport', 'Monterrey', 'MX-NLE', 'no', 'NTR'],
  [
    'SBSG',
    large,
    'Rio Grande do Norte/São Gonçalo do Amarante–Governador Aluízio Alves International Airport',
    'Natal',
    'BR-RN',
    'yes',
    'NAT',
  ],
  ['KDRT', medium, 'Del Rio International Airport', 'Del Rio', 'US-TX', 'no', 'DRT'],
  ['54XS', small, 'Bar C Ranch Airport', 'Del Rio', 'US-TX', 'no'],
  ['LPAZ', medium, 'Santa Maria Airport', 'Vila do Porto', 'PT-20', 'yes', 'SMA'],
  [
    'MMMX',
    large,
    'Mexico City Benito Juárez International Airport',
    'Mexico City',
    'MX-DIF',
    'yes',
    'MEX',
    'AICM, Ciudad de México',
  ],
  [
    'MM41',
    small,
    'Base Nº7 de la Fuerza Aérea Mexicana (Gustavo G. León González)',
    'Ciudad de Acapulco',
    'MX-GRO',
    'no',
  ],
  ['LFOH', medium, 'Le Havre-Octeville Airport', 'Le Havre', 'FR-NOR', 'no', 'LEH'],
  ['KHVR', medium, 'Havre City County Airport', 'Havre', 'US-MT', 'yes', 'HVR'],
  [
    'KPRC',
    medium,
    'Prescott Regional Airport - Ernest A. Love Field',
    'Prescott',
    'US-AZ',
    'yes',
    'PRC',
  ],
  ['KERI', medium, 'Erie International Tom Ridge Field', 'Erie', 'US-PA', 'yes', 'ERI'],
  ['KPCW', medium, 'Erie-Ottawa International Airport', 'Port Clinton', 'US-OH', 'yes'],
  ['VDSV', large, 'Sihanouk International Airport', 'Preah Sihanouk', 'KH-18', 'yes', 'KOS'],
  ['LGKO', large, 'Kos International Airport "Ippokratis"', 'Kos Island', 'GR-L', 'yes', 'KGS'],
  ['LIMJ', large, 'Genoa Cristoforo Colombo Airport', 'Genova (GE)', 'IT-42', 'yes', 'GOA'],
  [
    'VOGO',
    large,
    'Goa Dabolim International Airport',
    'Vasco da Gama',
    'IN-GA',
    'yes',
    'GOI',
    'Goa Airport, Dabolim Navy Airbase',
  ],
  ['KILM', medium, 'Wilmington International Airport', 'Wilmington', 'US-NC', 'yes', 'ILM'],
  ['KILG', medium, 'Wilmington Airport', 'Wilmington', 'US-DE', 'yes', 'ILG', 'New Castle'],
  ['KADS', small, 'Addison Airport', 'Dallas', 'US-TX', 'no', 'ADS'],
  ['2A8', small, 'Addison Municipal Airport', 'Addison', 'US-AL', 'no'],
  ['XX-PARK', small, 'Dallas Airpark', 'Plano', 'US-TX', 'no'],
  ['NZKI', small, 'Kaikoura Airport', '', 'NZ-CAN', 'no', 'KBZ'],
  ['NZKD', small, 'Motu Kaikoura Island Aerodrome', 'Kaikoura Island', 'NZ-AUK', 'no'],
  ['KSWF', large, 'New York Stewart International Airport', 'Newburgh', 'US-NY', 'yes', 'SWF'],
  ['EPWR', large, 'Copernicus Wrocław Airport', 'Wrocław', 'PL-DS', 'yes', 'WRO', 'Breslau'],
  ['CYKF', medium, 'Region of Waterloo Airport', 'Breslau', 'CA-ON', 'yes', 'YKF'],
  ['HTAR', medium, 'Arusha Airport', 'Arusha', 'TZ-01', 'yes', 'ARK'],
  ['HTKJ', large, 'Kilimanjaro International Airport', 'Arusha', 'TZ-01', 'yes', 'JRO'],
  ['SABE', large, 'Aeroparque Jorge Newbery', 'Buenos Aires', 'AR-C', 'yes', 'AEP'],
  [
    'SAEZ',
    large,
    'Ezeiza International Airport - Ministro Pistarini',
    'Buenos Aires (Ezeiza)',
    'AR-B',
    'yes',
    'EZE',
    'BUE, Ezeiza International Airport',
  ],
];

/** Code, name, and keywords where the source has any that matter here. */
const REGIONS: [code: string, name: string, keywords?: string][] = [
  ['BR-SP', 'São Paulo'],
  ['BR-AC', 'Acre'],
  ['BR-MG', 'Minas Gerais'],
  ['US-FL', 'Florida'],
  ['US-NH', 'New Hampshire'],
  ['US-NM', 'New Mexico'],
  ['US-WA', 'Washington'],
  ['US-DC', 'District of Columbia', 'Airports in the District of Columbia'],
  ['US-IN', 'Indiana'],
  ['US-IL', 'Illinois'],
  ['US-MO', 'Missouri'],
  ['US-CA', 'California', 'Californian airports'],
  ['US-MI', 'Michigan'],
  ['US-TX', 'Texas'],
  ['US-SC', 'South Carolina'],
  ['US-NV', 'Nevada'],
  ['US-KS', 'Kansas'],
  ['US-TN', 'Tennessee'],
  ['US-IA', 'Iowa'],
  ['US-RI', 'Rhode Island'],
  ['US-NY', 'New York'],
  ['US-OR', 'Oregon'],
  ['US-ME', 'Maine'],
  ['MX-COA', 'Coahuila'],
  ['IT-62', 'Lazio', 'LZ'],
  ['IT-82', 'Sicily', 'SC, Sicilia'],
  ['CN-44', 'Guangdong Province', 'Canton Province, Kwangtung Province'],
  ['CZ-PR', 'Praha (Prague) (capital city)', 'Praha, hlavní město'],
  ['CA-NL', 'Newfoundland and Labrador'],
  ['ID-SU', 'Sumatera Utara (North Sumatra)'],
  ['IE-CO', 'County Cork'],
  ['RU-TA', 'Republic of Tatarstan'],
  ['DE-RP', 'Rhineland-Palatinate', 'Rheinland-Pfalz'],
  ['HU-BU', 'Budapest (capital city)'],
  ['ZA-GT', 'Gauteng'],
  ['PH-LAG', 'Laguna'],
  ['PT-13', 'Oporto District', 'Porto'],
];

const COUNTRIES: [code: string, name: string, keywords?: string][] = [
  ['US', 'United States', 'American airports'],
  ['BR', 'Brazil', 'Brasil, Brasilian, Aeroportos do Brasil'],
  ['CZ', 'Czech Republic', 'Letiště České republiky, Czechia'],
  ['CN', 'China'],
  ['CA', 'Canada'],
  ['DE', 'Germany'],
  ['FR', 'France'],
  ['MX', 'Mexico'],
  ['GB', 'United Kingdom', 'Great Britain'],
  ['AE', 'United Arab Emirates'],
];

let dataDir: string;
let svc: AirportDataService;

const cell = (value: string) => `"${value.replaceAll('"', '""')}"`;

async function writeCsv(file: string, header: string[], rows: string[][]) {
  const lines = [header, ...rows].map((row) => row.map(cell).join(','));
  await writeFile(join(dataDir, file), `${lines.join('\n')}\n`);
}

beforeAll(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'ourairports-airport-search-'));
  await cp(FIXTURE_DATA_DIR, dataDir, { recursive: true });
  await writeCsv(
    'airports.csv',
    [
      'id',
      'ident',
      'type',
      'name',
      'latitude_deg',
      'longitude_deg',
      'municipality',
      'iso_region',
      'iso_country',
      'scheduled_service',
      'iata_code',
      'keywords',
    ],
    AIRPORTS.map(([ident, type, name, municipality, region, scheduled, iata, keywords], i) => [
      String(i + 1),
      ident,
      type,
      name,
      '10',
      '10',
      municipality,
      region,
      region.slice(0, 2),
      scheduled,
      iata ?? '',
      keywords ?? '',
    ]),
  );
  await writeCsv(
    'regions.csv',
    ['code', 'local_code', 'name', 'iso_country', 'keywords'],
    REGIONS.map(([code, name, keywords]) => [
      code,
      code.slice(3),
      name,
      code.slice(0, 2),
      keywords ?? '',
    ]),
  );
  await writeCsv(
    'countries.csv',
    ['code', 'name', 'keywords'],
    COUNTRIES.map(([code, name, keywords]) => [code, name, keywords ?? '']),
  );
  svc = new AirportDataService(dataDir);
  await svc.load();
});

afterAll(() => rm(dataDir, { recursive: true, force: true }));

const search = (query: string, page: { limit?: number; offset?: number } = {}) =>
  svc.search({ query, includeClosed: false, limit: 100, ...page });
const idents = (query: string) => search(query).airports.map((a) => a.ident);

describe('airport search order', () => {
  it.each([
    // A served airport that carries the phrase precedes a heliport that does (#68).
    ['Guarulhos Sao Paulo', ['SBGR', 'BR-0017']],
    ['South Florida', ['KFLL', 'US-4989']],
    // A literal name still precedes what only the place adds (#54, #71).
    ['New Mexico', ['US-7725', 'MM64']],
    ['Assis Brasil', ['BR-1699', 'SBJF']],
    // The whole word leads a longer word that begins with it (#70).
    ['Rome', ['LIRF', 'MSLP']],
    // The city's own airport leads the one that names it in passing.
    ['San Francisco', ['KSFO', 'KOAK']],
    // A municipality that begins with the word leads one that contains it.
    ['Ceiba', ['TJRV', 'MHLC']],
    // The whole city counts for nearly as much as the name of an airport outside it.
    ['New York', ['KJFK', 'KSWF']],
    ['New York, NY', ['KJFK', 'KSWF']],
    ['Mumbai', ['VABB', 'IN-0276']],
    // But not for a size when that is another name for the larger airport's city.
    ['Breslau', ['EPWR', 'CYKF']],
    // A medium airport's keyword counts as a whole entry, not as a word of one.
    ['Bay City', ['KMBS', 'KBYY', 'US-4989']],
    ['Anderson', ['KAND', 'MHLC']],
    // A field typed by its full name leads a hub that lists it as a keyword.
    ['Henderson Field', ['PMDY', 'AGGH']],
    // A small field that only contains the word gains no place by it.
    ['Londo', ['EGKK', 'MX-1418']],
    // Nor does a balloonport, even one of exactly that name.
    ['Liepaja', ['EVLA', 'LV-0099']],
    // A coded field called exactly that ties with one in a town of the name. Name order decides.
    ['Addison', ['KADS', '2A8']],
    // Its name stands in for a municipality that isn't recorded.
    ['Kaikoura', ['NZKI', 'NZKD']],
    // With international typed, the airport named so leads the one that is only in the city.
    ['Wilmington International', ['KILM', 'KILG']],
    ['Grant County International', ['KMWH', 'KSVC']],
  ])('ranks %j as %j', (query, expected) => {
    expect(idents(query)).toEqual(expected);
  });

  it('takes the best rank of the readings an airport matches', () => {
    // KSFO matches the words as text through "Ca..." only as San Francisco in California.
    expect(idents('San Francisco, CA')).toEqual(['KSFO', 'KOAK']);
    // KDCA carries the literal phrase in neither reading but serves the city in DC.
    expect(idents('Washington DC')[0]).toBe('KDCA');
  });

  it('returns the order of the full page and the same totals one row at a time', () => {
    for (const query of ['San', 'Dallas airport', 'Ramstein airport', 'Guarulhos Sao Paulo', 'a']) {
      const full = search(query);
      const pages = Array.from({ length: full.totalMatched + 1 }, (_, offset) =>
        search(query, { limit: 1, offset }),
      );
      expect(pages.flatMap((page) => page.airports)).toEqual(full.airports);
      for (const page of pages) {
        expect(page.totalMatched).toBe(full.totalMatched);
        expect(page.closedMatchCount).toBe(full.closedMatchCount);
      }
    }
  });
});

describe('trailing places', () => {
  it.each([
    // Dotted codes (#69).
    ['Washington, D.C.', 'KDCA'],
    ['Washington, D. C.', 'KDCA'],
    ['Miami, U.S.A.', 'KMIA'],
    ['London, U.K.', 'EGKK'],
    ['St. Louis, Missouri, U.S.A.', 'KSTL'],
    // Names without the kind of place, one side of "and", and alternate names (#71).
    ['Shenzhen, Guangdong', 'ZGSZ'],
    ['Shenzhen, Canton', 'ZGSZ'],
    ['Prague, Czechia', 'LKPR'],
    ['Goose Bay, Labrador', 'CYYR'],
    ['Medan, North Sumatra', 'WIMM'],
    ['Cork, Cork', 'EICK'],
    ['Kazan, Tatarstan', 'UWKD'],
  ])('leads %j with %s', (query, expected) => {
    expect(idents(query)[0]).toBe(expected);
  });

  it('never browses a region by its name or code alone', () => {
    expect(idents('Guangdong')).toEqual([]);
    expect(idents('Kwangtung')).toEqual([]);
    expect(idents('D.C.')).not.toContain('KDCA');
  });
});

describe('airport words the record does not carry (#72)', () => {
  it.each([
    ['Ramstein airport', 'ETAR'],
    ['Dallas Love airport', 'KDAL'],
    ['Duxford airport', 'EGSU'],
    ['Aeropuerto de Barajas', 'LEMD'],
    ['aéroport de Nice', 'LFMN'],
    ["l'aéroport de Nice", 'LFMN'],
    ['aéroport d’Orly', 'LFPO'],
    ['Flughafen Ramstein', 'ETAR'],
    // The name keeps a connector that belongs to it.
    ['aéroport de Gaulle', 'LFPG'],
    // With a place after the word, before it, and with no space at the comma.
    ['Ramstein airport Germany', 'ETAR'],
    ['Prague airport, Czechia', 'LKPR'],
    ['Washington, D.C. airport', 'KDCA'],
    ['San Francisco airport CA', 'KSFO'],
    ['Ramstein airport,Germany', 'ETAR'],
    ['Ramstein,airport', 'ETAR'],
    // International beside the word, in either order, or in its place.
    ['Munich international airport', 'EDDM'],
    ['Munich Intl Airport', 'EDDM'],
    ["Munich Int'l", 'EDDM'],
    ['Munich International, Germany', 'EDDM'],
    ['international airport Munich', 'EDDM'],
    ['Aeropuerto Internacional de Barajas', 'LEMD'],
    ['Internationaler Flughafen Ramstein', 'ETAR'],
    ['BUD international airport', 'LHBP'],
  ])('leads %j with %s', (query, expected) => {
    expect(idents(query)[0]).toBe(expected);
  });

  it.each([
    // The city's airport leads a strip named only for the word, wherever it is.
    // The airport word its record lacks costs Love Field the lead, but not its place before the strip.
    ['Dallas airport', ['KDFW', 'KDAL', 'YDAL', 'KADS', 'XX-PARK']],
    ['Las Vegas airport', ['KLAS', 'MGRD']],
    // The municipality that begins with the city leads the one that contains it.
    ['Mumbai airport', ['VABB', 'IN-0276']],
    // Text after a bracket is not the city's name, so neither has more of Sydney.
    ['Sydney airport', ['YSSY', 'AU-0539']],
    ['Sydney international airport', ['YSSY', 'AU-0539']],
    // The city's airport leads one that only says the words in a row.
    ['Chicago international airport', ['KMDW', 'KGYY']],
    ['Chicago intl', ['KMDW', 'KGYY']],
    ['Madrid international airport', ['LEMD', 'MMIA']],
    // A larger airport named for the city leads, though its municipality is spelled Napoli.
    ['Naples airport', ['LIRN', 'KAPF']],
    // Typed in full, a name whose last word is also a province stays literal.
    ['La Laguna Airport', ['MHNJ', 'GCXO']],
    ['Southern Illinois Airport', ['KMDH', 'KMWA']],
    ['Southern Illinois Airport, United States', ['KMDH', 'KMWA']],
    // A record without international is no worse a match, but a name typed in full leads.
    ['Porto international airport', ['LPPR', 'SBPA', 'LPAZ']],
    ['Grant County International Airport', ['KMWH', 'KSVC']],
    // Of two that are otherwise equal, the one whose record says international leads.
    ['Buenos Aires international', ['SAEZ', 'SABE']],
    ['Arusha international airport', ['HTKJ', 'HTAR']],
    // So does another name its record lists, here over the holder of the code ZIA.
    ['Zia International Airport', ['VGHS', 'UUBW']],
    // Which records say the airport word is chance, so it does not outweigh the city or a size.
    ['Erie airport', ['KERI', 'KPCW']],
    ['Love Field airport', ['KDAL', 'KPRC']],
    // The word is another airport's code, but this one is called by it.
    ['Kos airport', ['LGKO', 'VDSV']],
    ['Kos international airport', ['LGKO', 'VDSV']],
    ['Goa airport', ['VOGO', 'LIMJ']],
    ['Goa international airport', ['VOGO', 'LIMJ']],
    // A connector that opens a name or, after an English word, a town.
    ['airport Del Rio', ['KDRT', '54XS', 'SBSG', 'MGRD']],
    ['Aeropuerto Internacional Del Norte', ['MMAN', 'SBSG', 'GCXO']],
    // Not a town that only contains it, nor a name "do" in the region Porto.
    ['Aeroporto do Porto', ['LPPR', 'SBPA', 'LPAZ']],
    // An article can go too, but an airport that carries it comes first.
    ['Aeropuerto Internacional de la Ciudad de México', ['MMMX', 'MM41']],
    ['aéroport de Le Havre', ['LFOH', 'KHVR']],
    // Typed in full with its kind of field, a name is not another way to say the city.
    ['Dallas Airpark', ['XX-PARK', 'KDAL', 'KDFW', 'YDAL', 'KADS']],
    // A name in no such city keeps the field that is called exactly that.
    ['Smith airport', ['43KS', 'KMEM', 'YSSY']],
  ])('ranks %j as %j', (query, expected) => {
    expect(idents(query)).toEqual(expected);
  });

  it('leads a code beside the word with its holder when that has airline service', () => {
    expect(idents('BUD airport')).toEqual(['LHBP', 'KSUX']);
    // GAO is the code of a field without airline service, and the name of a city with one.
    expect(idents('Gao airport')).toEqual(['GAGO', 'MUGT']);
  });

  it('keeps heliports and balloonports to the literal word', () => {
    expect(idents('Ramstein')).toEqual(['ETAR', 'DE-0099', 'DE-0098']);
    expect(idents('Ramstein airport')).toEqual(['ETAR']);
    expect(idents('Ramstein heliport')).toEqual(['DE-0099']);
  });

  it('counts closed airports the word would have hidden', () => {
    expect(search('Ramstein airport')).toMatchObject({ totalMatched: 1, closedMatchCount: 1 });
  });

  it('keeps words that tell records apart', () => {
    expect(idents('Duxford field')).toEqual([]);
    expect(idents('Duxford air base')).toEqual([]);
    expect(idents('Ramstein base')).toEqual(['ETAR']);
  });

  it('drops the word only beside another searchable term', () => {
    const literal = AIRPORTS.filter(
      ([, type, name, , , , , keywords]) =>
        type !== 'closed' && /airport/i.test(`${name} ${keywords}`),
    );
    expect(search('airport').totalMatched).toBe(literal.length);
    expect(search('the airport').totalMatched).toBe(literal.length);
    expect(idents('aeropuerto')).toEqual([]);
    // Alone, international still has to be in the record.
    expect(idents('international airport')).not.toContain('EDDM');
    expect(idents('international')).not.toContain('EDDM');
    expect(new Set(idents('aeropuerto de'))).toEqual(
      new Set([
        ...['LFPG', 'SBJF', 'LFPO', 'TJRV', 'MMIA', 'GCXO', 'LPPR'],
        ...['MMAN', 'KDRT', '54XS', 'MMMX', 'MM41'],
      ]),
    );
  });
});

describe('joined initials (#73)', () => {
  it.each([
    ['OR Tambo', ['FAOR']],
    ['O.R. Tambo', ['FAOR']],
    ['O R Tambo', ['FAOR']],
    ['TF Green', ['KPVD']],
    // The first initial is a dropped stopword.
    ['ANR Robinson', ['TTCP']],
    ['TF Green, RI', ['KPVD']],
    ['OR Tambo airport', ['FAOR']],
    // One initial joins nothing.
    ['JF Kennedy', []],
    ['John F Kennedy', ['KJFK']],
  ])('finds %j as %j', (query, expected) => {
    expect(idents(query)).toEqual(expected);
  });

  it('keeps initials that spell a state code reading as the state', () => {
    // FAOR carries the joined word "or" too.
    expect(idents('Portland OR')).toEqual(['KPDX']);
    expect(idents('Portland, O.R.')).toEqual(['KPDX']);
  });
});

describe('withoutAirportWords', () => {
  it.each([
    ['Ramstein airport', ['Ramstein']],
    ['Aeropuerto de Barajas', ['de Barajas', 'Barajas']],
    ['aeropuerto del Norte', ['del Norte', 'Norte']],
    [
      'aeropuerto de la Ciudad de México',
      ['de la Ciudad de México', 'la Ciudad de México', 'Ciudad de México'],
    ],
    // Only right after a connector. Le Havre is a name.
    ['aéroport Le Havre', ['Le Havre']],
    ["aéroport d'Orly", ["d'Orly", 'Orly']],
    ['l’aéroport de Nice', ['de Nice', 'Nice']],
    ['Prague airport, Czechia', ['Prague Czechia']],
    ['Prague airport,Czechia', ['Prague Czechia']],
    ['AIRPORT/Prague', []],
    // Every spelling the list holds, folded the way recorded text is.
    ['letiště Praha', ['Praha']],
    ['repülőtér Budapest', ['Budapest']],
    ['İstanbul HAVALİMANI', ['İstanbul']],
    ['аэропорт Казань', ['Казань']],
    // Only a connector right after the word is optional.
    ['Rio de Janeiro airport', ['Rio de Janeiro']],
    ['airport Rio de Janeiro', ['Rio de Janeiro']],
    ['airport de-Gaulle', ['de-Gaulle']],
    ['airport', ['']],
    ['Munich International Airport', ['Munich']],
    ['Munich Intl.', ['Munich']],
    ["Munich Int'l Airport", ['Munich']],
    ['Aeropuerto Internacional de Barajas', ['de Barajas', 'Barajas']],
    ['Міжнародний аеропорт Львів', ['Львів']],
    ['Uluslararası Havalimanı İstanbul', ['İstanbul']],
    ['International Airport Geneva', ['Geneva']],
    ['International Airport', ['']],
    // As the first word it can open a name.
    ['International Falls', []],
    ['International Falls airport', ['International Falls']],
    ['international', []],
    ['Love Field', []],
    ['Airports', []],
  ])('reads %j as %j', (query, expected) => {
    expect(withoutAirportWords(query).queries).toEqual(expected);
  });
});

it.each([
  ['Ramstein airport', ['airport']],
  ['aéroport de Nice airport', ['aeroport', 'airport']],
  // International says nothing about what the record should carry.
  ['Munich International Airport', ['airport']],
  ['Munich International', []],
])('reports the airport words of %j as %j', (query, expected) => {
  expect(withoutAirportWords(query).airportWords).toEqual(expected);
});

it.each([
  ['airport Del Rio', 'nameOrCity'],
  ['international airport De Kalb', 'nameOrCity'],
  ['aeropuerto internacional Del Norte', 'name'],
  // It opens nothing: none follows the airport word, another word comes first, or it stands alone.
  ['Del Rio airport', undefined],
  ['Rio airport de Janeiro', undefined],
  ['aeropuerto de', undefined],
])('reads the connector of %j as part of a %s', (query, expected) => {
  expect(withoutAirportWords(query).connector).toBe(expected);
});

describe('indexSearchText', () => {
  it.each([
    ['O.R. Tambo', [{ token: 'or', start: 0, end: 2 }]],
    ['Rhode Island T. F. Green', [{ token: 'tf', start: 2, end: 4 }]],
    ['Hospital J F K', [{ token: 'jfk', start: 1, end: 4 }]],
    // "A" is dropped as a stopword, so the word replaces the two letters left.
    ['A.N.R. Robinson', [{ token: 'anr', start: 0, end: 2 }]],
    ['John F. Kennedy', []],
    ['Norte e Sul', []],
    ['Terminal B2 C3', []],
    ["O'R. Field", [{ token: 'or', start: 0, end: 2 }]],
    ['金 鸭 子', []],
    // Joined, this is the stopword a query would drop.
    ['A.N. Field', []],
  ])('joins the initials of %j as %j', (text, expected) => {
    expect(indexSearchText(text).joined).toEqual(expected);
  });

  it('keeps the separate letters beside the joined word', () => {
    expect(indexSearchText('O.R. Tambo').split).toEqual(['o', 'r', 'tambo']);
  });
});

describe('matchPhrase', () => {
  it.each([
    ['San Francisco', 'san francisco', 'entire'],
    ['San Francisco Bay', 'san francisco', 'opening'],
    ['Oakland San Francisco Bay', 'san francisco', 'within'],
    ['Oakland San Franciscan Bay', 'san francisc', 'unfinished'],
    ['San Antonio Francisco', 'san francisco', 'none'],
    ['Saint Louis', 'st louis', 'entire'],
    ['Fort Smith', 'ft smith', 'entire'],
    // A finished word later on beats an unfinished one before it.
    ['Romero Rome', 'rome', 'within'],
    ["Chicago O'Hare", 'ohare', 'within'],
    ["O'Hare Chicago", 'ohare', 'opening'],
    ['Düsseldorf', 'duesseldorf', 'entire'],
    ['O.R. Tambo', 'or tambo', 'entire'],
    ['Rome', '', 'none'],
    ['', 'rome', 'none'],
  ] as const)('finds in %j the words %j: %s', (text, query, expected) => {
    const words = tokenizeSearchText(query);
    const shortest = words.split.length;
    expect(matchPhrase(indexSearchText(text), words, shortest)).toBe(PHRASE[expected]);
  });

  it('orders its results from no match to the whole text', () => {
    const { none, unfinished, within, opening, entire } = PHRASE;
    expect([entire, within, none, opening, unfinished].toSorted((a, b) => a - b)).toEqual([
      none,
      unfinished,
      within,
      opening,
      entire,
    ]);
  });
});

describe('keywordEntries', () => {
  it.each([
    ['LON, Crawley,Charlwood', ['LON', 'Crawley', 'Charlwood']],
    ['KLEN; East Stevens Pass, Dardanelles', ['KLEN', 'East Stevens Pass', 'Dardanelles']],
    [' , ;; ', []],
    [undefined, []],
  ])('splits %j into %j', (keywords, expected) => {
    expect(keywordEntries(keywords)).toEqual(expected);
  });
});

describe('place names a caller may type', () => {
  /** What the last words of `query` name, as `prefix @ codes`, for one recorded region. */
  function readings(name: string, query: string, keywords?: string) {
    const places = new PlaceSuffixes();
    places.addRegion({ code: 'ZZ-QX', localCode: 'QX', name, ...(keywords && { keywords }) });
    return places
      .matches(query)
      .map(({ prefix, regions }) => `${prefix} @ ${[...(regions ?? [])].join()}`);
  }

  it.each([
    ['Guangdong Province', 'Guangdong Province'],
    ['Guangdong Province', 'Guangdong'],
    ['Bogotá Capital District', 'Bogota Capital'],
    ['Bogotá Capital District', 'Bogotá'],
    ['Skåne län', 'Skåne'],
    ['County Cork', 'Cork'],
    ['Republic of Tatarstan', 'Tatarstan'],
    ['Autonomous Region of the Azores', 'Azores'],
    ['Newfoundland and Labrador', 'Newfoundland'],
    ['Newfoundland and Labrador', 'Labrador'],
    ['Saint Helena, Ascension and Tristan da Cunha', 'Ascension'],
    ['Sumatera Utara (North Sumatra)', 'Sumatera Utara'],
    ['Sumatera Utara (North Sumatra)', 'North Sumatra'],
    ['Baku (city)', 'Baku'],
    ['Central Province', 'Central'],
    ['Washington', 'QX'],
    ['Washington', 'Q.X.'],
    ['Washington', 'Q. X.'],
    ['Washington', 'Q X'],
  ])('reads %j typed as %j', (name, typed) => {
    expect(readings(name, `Alpha, ${typed}`)).toContain('Alpha @ ZZ-QX');
  });

  it.each([
    // A kind of place names no place.
    ['Capital Region', 'Capital'],
    ['Baku (city)', 'city'],
    ['Newfoundland and Labrador', 'and'],
    // Words inside a name are not the name.
    ['North Holland', 'Holland'],
    ['Holland North', 'Holland'],
  ])('does not read %j typed as %j', (name, typed) => {
    expect(readings(name, `Alpha, ${typed}`)).toEqual([]);
  });

  it.each([
    ['Canton Province, Kwangtung Province', 'Kwangtung', true],
    ['Tibet Autonomous Region; Xizang', 'Tibet', true],
    ['Tibet Autonomous Region; Xizang', 'Xizang', true],
    // The two-letter ones are codes that belong to other places.
    ['SC, Sicilia', 'Sicilia', true],
    ['SC, Sicilia', 'SC', false],
  ])('of the keywords %j, %j names the place: %s', (keywords, typed, expected) => {
    expect(readings('Recorded', `Alpha ${typed}`, keywords)).toEqual(
      expected ? ['Alpha @ ZZ-QX'] : [],
    );
  });

  it.each(['Guangdong', 'Guangdong Province', 'Q.X.', 'QX'])('needs words before %j', (query) => {
    expect(readings('Guangdong Province', query)).toEqual([]);
  });
});
