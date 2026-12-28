import * as satellite from 'satellite.js';
import type { EntityClassification, TrackedEntity } from '../../types/osint';
import { normalizeLon } from '../../utils/geo';
import { fetchWithTimeout, type FeedAdapter, type FeedFetchResult } from './types';

export type SatelliteOriginCode = 'US' | 'CN' | 'EU' | 'RU' | 'IN' | 'JP' | 'OTHER';

export interface SatellitePresetOption {
  id: string;
  label: string;
  group: 'COUNTRY' | 'COMPANY';
  queries: string[];
  originCode?: SatelliteOriginCode;
  matchNameRe?: RegExp;
  matchMakerRe?: RegExp;
}

export const SATELLITE_PRESET_CATALOG: ReadonlyArray<SatellitePresetOption> = [
  // Major Spacefaring Countries & Agencies
  {
    id: 'US',
    label: 'United States (NASA / NOAA / USSF)',
    group: 'COUNTRY',
    originCode: 'US',
    queries: ['GPS', 'NOAA', 'LANDSAT'],
  },
  {
    id: 'CN',
    label: 'China (CNSA / BeiDou / CSS)',
    group: 'COUNTRY',
    originCode: 'CN',
    queries: ['BEIDOU', 'CSS', 'FENGYUN'],
  },
  {
    id: 'EU',
    label: 'Europe (ESA / Galileo / Sentinel)',
    group: 'COUNTRY',
    originCode: 'EU',
    queries: ['GALILEO', 'SENTINEL', 'METOP'],
  },
  {
    id: 'RU',
    label: 'Russia / CIS (Roscosmos / GLONASS)',
    group: 'COUNTRY',
    originCode: 'RU',
    queries: ['GLONASS', 'METEOR-M', 'COSMOS'],
  },
  {
    id: 'IN',
    label: 'India (ISRO / Cartosat / GSAT / INSAT)',
    group: 'COUNTRY',
    originCode: 'IN',
    queries: ['CARTOSAT', 'GSAT', 'INSAT'],
  },
  {
    id: 'JP',
    label: 'Japan (JAXA / Himawari / ALOS)',
    group: 'COUNTRY',
    originCode: 'JP',
    queries: ['HIMAWARI', 'ALOS', 'QZS'],
  },
  {
    id: 'CA',
    label: 'Canada (CSA / RADARSAT)',
    group: 'COUNTRY',
    queries: ['RADARSAT'],
    matchNameRe: /RADARSAT|CASSIOPE|SCISAT|M3MSAT/i,
  },
  {
    id: 'KR',
    label: 'South Korea (KARI / KOMPSAT)',
    group: 'COUNTRY',
    queries: ['KOMPSAT'],
    matchNameRe: /KOMPSAT|ARIRANG|KOREASAT/i,
  },
  {
    id: 'FR',
    label: 'France (CNES / SPOT / Pleiades)',
    group: 'COUNTRY',
    queries: ['SPOT'],
    matchNameRe: /SPOT|PLEIADES|JASON/i,
  },
  // Major Commercial Satellite Companies & Operators
  {
    id: 'SPACEX',
    label: 'SpaceX (Starlink)',
    group: 'COMPANY',
    queries: ['STARLINK'],
    matchMakerRe: /SpaceX/i,
    matchNameRe: /^STARLINK/i,
  },
  {
    id: 'ONEWEB',
    label: 'Eutelsat OneWeb',
    group: 'COMPANY',
    queries: ['ONEWEB'],
    matchMakerRe: /OneWeb/i,
    matchNameRe: /^ONEWEB/i,
  },
  {
    id: 'IRIDIUM',
    label: 'Iridium Communications',
    group: 'COMPANY',
    queries: ['IRIDIUM'],
    matchMakerRe: /Iridium/i,
    matchNameRe: /^IRIDIUM/i,
  },
  {
    id: 'PLANET',
    label: 'Planet Labs (Flock / Dove)',
    group: 'COMPANY',
    queries: ['FLOCK'],
    matchMakerRe: /Planet Labs/i,
    matchNameRe: /FLOCK|SKYSAT|DOVE/i,
  },
  {
    id: 'SPIRE',
    label: 'Spire Global (Lemur)',
    group: 'COMPANY',
    queries: ['LEMUR'],
    matchMakerRe: /Spire Global/i,
    matchNameRe: /LEMUR/i,
  },
  {
    id: 'INTELSAT',
    label: 'Intelsat',
    group: 'COMPANY',
    queries: ['INTELSAT'],
    matchMakerRe: /Intelsat/i,
    matchNameRe: /INTELSAT/i,
  },
  {
    id: 'INMARSAT',
    label: 'Viasat / Inmarsat',
    group: 'COMPANY',
    queries: ['INMARSAT'],
    matchMakerRe: /Inmarsat|Viasat/i,
    matchNameRe: /INMARSAT|VIASAT/i,
  },
  {
    id: 'LOCKHEED',
    label: 'Lockheed Martin (GPS / GOES / NASA)',
    group: 'COMPANY',
    queries: ['GPS', 'GOES'],
    matchMakerRe: /Lockheed Martin/i,
  },
  {
    id: 'AIRBUS',
    label: 'Airbus Defence & Space',
    group: 'COMPANY',
    queries: ['SENTINEL', 'SPOT', 'ONEWEB'],
    matchMakerRe: /Airbus/i,
  },
  {
    id: 'ISRO',
    label: 'ISRO (URSC)',
    group: 'COMPANY',
    queries: ['CARTOSAT', 'GSAT', 'INSAT'],
    matchMakerRe: /ISRO/i,
  },
];

const PRESET_BY_ID = new Map(SATELLITE_PRESET_CATALOG.map((p) => [p.id, p]));

export function matchesSatelliteFilter(sat: TrackedEntity, filterId: string): boolean {
  if (!filterId || filterId === 'ALL') return true;
  if (filterId === 'OTHER') {
    return ((sat.metadata.originCode as string | undefined) ?? 'OTHER') === 'OTHER';
  }
  if (filterId.startsWith('QUERY:')) {
    const q = filterId.slice(6).trim().toLowerCase();
    if (!q) return true;
    return (
      sat.callsign.toLowerCase().includes(q) ||
      sat.subtitle.toLowerCase().includes(q) ||
      String(sat.metadata.originCountry ?? '').toLowerCase().includes(q) ||
      String(sat.metadata.manufacturer ?? '').toLowerCase().includes(q) ||
      String(sat.metadata.operator ?? '').toLowerCase().includes(q) ||
      String(sat.metadata.noradId ?? '').toLowerCase().includes(q)
    );
  }

  const preset = PRESET_BY_ID.get(filterId);
  if (!preset) {
    return ((sat.metadata.originCode as string | undefined) ?? 'OTHER') === filterId;
  }

  const maker = String(sat.metadata.manufacturer ?? '');
  const op = String(sat.metadata.operator ?? '');
  if (preset.matchNameRe && preset.matchNameRe.test(sat.callsign)) return true;
  if (preset.matchMakerRe && (preset.matchMakerRe.test(maker) || preset.matchMakerRe.test(op))) {
    return true;
  }
  if (!preset.matchNameRe && !preset.matchMakerRe && preset.originCode) {
    return ((sat.metadata.originCode as string | undefined) ?? 'OTHER') === preset.originCode;
  }
  return false;
}

interface TleRecord {
  name: string;
  line1: string;
  line2: string;
  category: string;
  classification: EntityClassification;
  footprintKm: number;
  provider: string;
  originCode: SatelliteOriginCode;
  originCountry: string;
  manufacturer: string;
  operator: string;
}

const DIRECT_TLE_API_BASE = 'https://tle.ivanstanojevic.me/api/tle';
const PROXY_TLE_API_BASE = '/api/tle-api';
const WHERETHEISS_TLE_URL = 'https://api.wheretheiss.at/v1/satellites/25544/tles?format=text';

let activeTles: TleRecord[] = [];
const fetchedPresetIds = new Set<string>();
const fetchedSearchTerms = new Set<string>();
let lastFetchAttempt = 0;

const satrecCache = new Map<string, satellite.SatRec>();
const orbitPathCache = new Map<string, { computedAt: number; path: Array<[number, number]> }>();

export function resetSatelliteCache() {
  lastFetchAttempt = 0;
  activeTles = [];
  fetchedPresetIds.clear();
  fetchedSearchTerms.clear();
  satrecCache.clear();
  orbitPathCache.clear();
}

function classifySatellite(name: string): {
  category: string;
  classification: EntityClassification;
  footprintKm: number;
} {
  const upper = name.toUpperCase();
  if (
    /ISS|ZARYA|TIANHE|TIANGONG|CSS|PROGRESS|SOYUZ|DRAGON|CYGNUS|NAUKA|POISK|MENGTIAN|WENTIAN/.test(
      upper
    )
  ) {
    return { category: 'Crewed / Station (LEO)', classification: 'SCI', footprintKm: 2250 };
  }
  if (/GPS|NAVSTAR|GLONASS|GALILEO|BEIDOU|GSAT0|IRNSS|QZS|COSMOS/.test(upper)) {
    return { category: 'MEO PNT / Navigation', classification: 'MIL', footprintKm: 5200 };
  }
  if (/NOAA|GOES|METEOSAT|METOP|HIMAWARI|FENGYUN|METEOR|JASON|SUOMI|INSAT/.test(upper)) {
    return { category: 'Meteorological EO', classification: 'SCI', footprintKm: 2950 };
  }
  if (
    /STARLINK|ONEWEB|IRIDIUM|ORBCOMM|GLOBALSTAR|INMARSAT|INTELSAT|GSAT-|SPAINSAT|AETHER|LEMUR/.test(
      upper
    )
  ) {
    return { category: 'Comms / IoT Constellation', classification: 'INFRA', footprintKm: 2050 };
  }
  if (
    /SENTINEL|LANDSAT|TERRA|AQUA|HUBBLE|HST|SPOT|RADARSAT|ALOS|CARTOSAT|RESOURCESAT|IRS-|ENVISAT|CXO|FGRST|SDGSAT|FLOCK|SKYSAT|KOMPSAT|ARIRANG/.test(
      upper
    )
  ) {
    return { category: 'Earth / Space Obs', classification: 'SCI', footprintKm: 2700 };
  }
  return { category: 'NORAD Orbital Platform', classification: 'GOV', footprintKm: 2400 };
}

function resolveSatelliteOriginAndMaker(name: string): {
  originCode: SatelliteOriginCode;
  originCountry: string;
  manufacturer: string;
  operator: string;
} {
  const upper = name.toUpperCase();

  if (/^STARLINK/.test(upper)) {
    return { originCode: 'US', originCountry: 'United States', manufacturer: 'SpaceX', operator: 'SpaceX' };
  }
  if (/^ONEWEB/.test(upper)) {
    return {
      originCode: 'EU',
      originCountry: 'Europe / UK',
      manufacturer: 'Airbus OneWeb Satellites',
      operator: 'Eutelsat OneWeb',
    };
  }
  if (/^IRIDIUM/.test(upper)) {
    return {
      originCode: 'US',
      originCountry: 'United States',
      manufacturer: 'Thales Alenia / Northrop (Iridium)',
      operator: 'Iridium Communications',
    };
  }
  if (/^(FLOCK|SKYSAT|DOVE)/.test(upper)) {
    return {
      originCode: 'US',
      originCountry: 'United States',
      manufacturer: 'Planet Labs',
      operator: 'Planet Labs PBC',
    };
  }
  if (/^LEMUR/.test(upper)) {
    return {
      originCode: 'US',
      originCountry: 'United States',
      manufacturer: 'Spire Global',
      operator: 'Spire Global',
    };
  }
  if (/^INTELSAT/.test(upper)) {
    return {
      originCode: 'OTHER',
      originCountry: 'Luxembourg / Global',
      manufacturer: 'Maxar / Northrop (Intelsat)',
      operator: 'Intelsat',
    };
  }
  if (/^INMARSAT/.test(upper)) {
    return {
      originCode: 'EU',
      originCountry: 'United Kingdom / Global',
      manufacturer: 'Airbus / Boeing (Inmarsat)',
      operator: 'Viasat / Inmarsat',
    };
  }
  if (/^(GPS|NAVSTAR)/.test(upper)) {
    return {
      originCode: 'US',
      originCountry: 'United States',
      manufacturer: 'Lockheed Martin / Boeing',
      operator: 'US Space Force',
    };
  }
  if (/^GOES/.test(upper)) {
    return {
      originCode: 'US',
      originCountry: 'United States',
      manufacturer: 'Lockheed Martin / Boeing',
      operator: 'NOAA / NASA',
    };
  }
  if (/^(NOAA|SUOMI|JPSS)/.test(upper)) {
    return {
      originCode: 'US',
      originCountry: 'United States',
      manufacturer: 'Northrop Grumman / Ball',
      operator: 'NOAA',
    };
  }
  if (/^LANDSAT/.test(upper)) {
    return {
      originCode: 'US',
      originCountry: 'United States',
      manufacturer: 'Northrop Grumman / Ball',
      operator: 'USGS / NASA',
    };
  }
  if (/^(HST|TERRA|AQUA|CXO|FGRST|TDRS|USA-|SBIRS)/.test(upper)) {
    return {
      originCode: 'US',
      originCountry: 'United States',
      manufacturer: 'Lockheed Martin / Northrop',
      operator: 'NASA / US Gov',
    };
  }
  if (/^(AETHER|RADFXSAT|EYESAT)/.test(upper)) {
    return {
      originCode: 'US',
      originCountry: 'United States',
      manufacturer: 'US SmallSat Builders',
      operator: 'US / Commercial',
    };
  }
  if (/^(SENTINEL|METOP|ENVISAT|METEOSAT|GALILEO|GSAT0|CRYOSAT|SWARM)/.test(upper)) {
    const maker = /^(GALILEO|GSAT0)/.test(upper)
      ? 'OHB System / SSTL'
      : 'Airbus Defence & Space';
    return {
      originCode: 'EU',
      originCountry: 'Europe / ESA',
      manufacturer: maker,
      operator: 'ESA / EUMETSAT',
    };
  }
  if (/^(SPOT|PLEIADES)/.test(upper)) {
    return {
      originCode: 'EU',
      originCountry: 'France / Europe',
      manufacturer: 'Airbus Defence & Space',
      operator: 'CNES / Airbus',
    };
  }
  if (/^SPAINSAT/.test(upper)) {
    return {
      originCode: 'EU',
      originCountry: 'Europe / Spain',
      manufacturer: 'Airbus / Space Systems Loral',
      operator: 'Hisdesat',
    };
  }
  if (
    /^(CSS|TIANGONG|TIANHE|WENTIAN|MENGTIAN|SHENZHOU|BEIDOU|FENGYUN|QSS|LILACSAT|SDGSAT|YAOGAN|GAOFEN)/.test(
      upper
    )
  ) {
    return {
      originCode: 'CN',
      originCountry: 'China',
      manufacturer: 'CAST / SAST (CASC)',
      operator: 'CNSA',
    };
  }
  if (
    /^(METEOR-M|ISS \(NAUKA\)|POISK|PROGRESS|SOYUZ|GLONASS|COSMOS|RESURS|ELEKTRO)/.test(
      upper
    )
  ) {
    return {
      originCode: 'RU',
      originCountry: 'Russia / CIS',
      manufacturer: 'Roscosmos / Reshetnev / Khrunichev',
      operator: 'Roscosmos',
    };
  }
  if (/^(CARTOSAT|IRS-|GSAT-|INSAT|IRNSS|RESOURCESAT|RISAT|OCEANSAT|ADITYA)/.test(upper)) {
    return {
      originCode: 'IN',
      originCountry: 'India',
      manufacturer: 'ISRO (URSC)',
      operator: 'ISRO',
    };
  }
  if (/^(HIMAWARI|ALOS|QZS|GCOM|GOSAT)/.test(upper)) {
    return {
      originCode: 'JP',
      originCountry: 'Japan',
      manufacturer: 'Mitsubishi Electric / NEC',
      operator: 'JAXA / JMA',
    };
  }
  if (/^(RADARSAT|CASSIOPE|SCISAT|M3MSAT)/.test(upper)) {
    return {
      originCode: 'OTHER',
      originCountry: 'Canada',
      manufacturer: 'MDA Space',
      operator: 'Canadian Space Agency',
    };
  }
  if (/^(KOMPSAT|ARIRANG|KOREASAT)/.test(upper)) {
    return {
      originCode: 'OTHER',
      originCountry: 'South Korea',
      manufacturer: 'KARI / KAI',
      operator: 'KARI',
    };
  }
  if (/^ISS/.test(upper)) {
    return {
      originCode: 'OTHER',
      originCountry: 'International (ISS)',
      manufacturer: 'Multinational Consortium',
      operator: 'NASA / Roscosmos / ESA / JAXA / CSA',
    };
  }
  if (/^SAUDISAT/.test(upper)) {
    return { originCode: 'OTHER', originCountry: 'Saudi Arabia', manufacturer: 'KACST', operator: 'KACST' };
  }
  if (/^DIWATA/.test(upper)) {
    return {
      originCode: 'OTHER',
      originCountry: 'Philippines',
      manufacturer: 'Tohoku / Hokkaido Univ',
      operator: 'PhilSA / DOST',
    };
  }
  if (/^ASRTU/.test(upper)) {
    return {
      originCode: 'CN',
      originCountry: 'China / Russia',
      manufacturer: 'HIT / Amur State Univ',
      operator: 'ASRTU',
    };
  }

  return {
    originCode: 'OTHER',
    originCountry: 'Multinational / NORAD',
    manufacturer: 'Verified NORAD Registry',
    operator: 'Public TLE Catalog',
  };
}

function enrichRecord(
  name: string,
  line1: string,
  line2: string,
  provider: string
): TleRecord {
  const meta = classifySatellite(name);
  const origin = resolveSatelliteOriginAndMaker(name);
  return {
    name,
    line1,
    line2,
    category: meta.category,
    classification: meta.classification,
    footprintKm: meta.footprintKm,
    provider,
    originCode: origin.originCode,
    originCountry: origin.originCountry,
    manufacturer: origin.manufacturer,
    operator: origin.operator,
  };
}

function parseTleText(text: string, provider: string): TleRecord[] {
  if (!text || text.trimStart().startsWith('<')) return [];
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const parsed: TleRecord[] = [];
  for (let i = 0; i + 2 < lines.length; i += 3) {
    const name = lines[i];
    const line1 = lines[i + 1];
    const line2 = lines[i + 2];
    if (line1.startsWith('1 ') && line2.startsWith('2 ')) {
      parsed.push(enrichRecord(name, line1, line2, provider));
    }
  }
  return parsed;
}

interface TleApiResponse {
  member?: Array<{
    satelliteId?: number;
    name?: string;
    line1?: string;
    line2?: string;
  }>;
}

async function fetchTleApiQuery(queryString: string): Promise<TleRecord[]> {
  const tryUrl = async (url: string): Promise<TleRecord[] | null> => {
    try {
      const res = await fetchWithTimeout(url, 8500);
      if (!res.ok) return null;
      const ct = res.headers.get('content-type') ?? '';
      if (!ct.includes('json')) return null;
      const json = (await res.json()) as TleApiResponse;
      if (!Array.isArray(json.member) || json.member.length === 0) return null;
      const out: TleRecord[] = [];
      for (const m of json.member) {
        if (!m.name || !m.line1 || !m.line2) continue;
        out.push(enrichRecord(m.name.trim(), m.line1.trim(), m.line2.trim(), 'NORAD TLE API'));
      }
      return out.length > 0 ? out : null;
    } catch {
      return null;
    }
  };

  return (
    (await tryUrl(`${DIRECT_TLE_API_BASE}${queryString}`)) ??
    (import.meta.env.DEV ? await tryUrl(`${PROXY_TLE_API_BASE}${queryString}`) : null) ??
    []
  );
}

function mergeRecordsIntoActiveTles(batches: TleRecord[][], perBatchCap = 25): number {
  const seenNorad = new Set(activeTles.map((t) => t.line1.slice(2, 7).trim()));
  let addedTotal = 0;

  for (const batch of batches) {
    let addedBatch = 0;
    for (const rec of batch) {
      if (addedBatch >= perBatchCap) break;
      const norad = rec.line1.slice(2, 7).trim();
      if (!norad || seenNorad.has(norad)) continue;
      seenNorad.add(norad);
      activeTles.push(rec);
      addedBatch += 1;
      addedTotal += 1;
    }
  }
  return addedTotal;
}

export async function fetchSatellitesForPreset(presetId: string): Promise<TrackedEntity[]> {
  if (!presetId || presetId === 'ALL' || presetId === 'OTHER' || presetId.startsWith('QUERY:')) {
    return propagateSatellitesAt(new Date());
  }
  const preset = PRESET_BY_ID.get(presetId);
  if (!preset || fetchedPresetIds.has(presetId)) {
    return propagateSatellitesAt(new Date());
  }
  fetchedPresetIds.add(presetId);

  const batches = await Promise.all(
    preset.queries.map((q) =>
      fetchTleApiQuery(`/?search=${encodeURIComponent(q)}&page-size=20`)
    )
  );
  mergeRecordsIntoActiveTles(batches, 20);
  return propagateSatellitesAt(new Date());
}

export async function searchLiveNoradSatellites(query: string): Promise<TrackedEntity[]> {
  const clean = query.trim();
  if (clean.length < 2) return propagateSatellitesAt(new Date());
  const key = clean.toUpperCase();
  if (!fetchedSearchTerms.has(key)) {
    fetchedSearchTerms.add(key);
    const batch = await fetchTleApiQuery(
      `/?search=${encodeURIComponent(clean)}&page-size=20`
    );
    mergeRecordsIntoActiveTles([batch], 20);
  }
  return propagateSatellitesAt(new Date());
}

function computeHeadingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const phi1 = (lat1 * Math.PI) / 180;
  const phi2 = (lat2 * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const y = Math.sin(dLon) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export function propagateSatellitesAt(now = new Date()): TrackedEntity[] {
  if (activeTles.length === 0) return [];
  const entities: TrackedEntity[] = [];
  const epochMs = now.getTime();
  const gmst = satellite.gstime(now);
  const ahead = new Date(epochMs + 15_000);
  const gmstAhead = satellite.gstime(ahead);

  for (const tle of activeTles) {
    try {
      const tleKey = `${tle.line1}|${tle.line2}`;
      let satrec = satrecCache.get(tleKey);
      if (!satrec) {
        satrec = satellite.twoline2satrec(tle.line1, tle.line2);
        satrecCache.set(tleKey, satrec);
      }

      const pv = satellite.propagate(satrec, now);
      if (!pv || typeof pv.position === 'boolean' || !pv.position) continue;
      const geo = satellite.eciToGeodetic(pv.position, gmst);

      const lat = satellite.degreesLat(geo.latitude);
      const lon = normalizeLon(satellite.degreesLong(geo.longitude));
      const altMeters = Math.max(150_000, geo.height * 1000);

      if (Number.isNaN(lat) || Number.isNaN(lon)) continue;

      let speedKms = 7.66;
      if (pv.velocity && typeof pv.velocity !== 'boolean') {
        speedKms = Math.sqrt(
          pv.velocity.x ** 2 + pv.velocity.y ** 2 + pv.velocity.z ** 2
        );
      }

      const pvAhead = satellite.propagate(satrec, ahead);
      let heading = 75;
      if (pvAhead && pvAhead.position && typeof pvAhead.position !== 'boolean') {
        const geoAhead = satellite.eciToGeodetic(pvAhead.position, gmstAhead);
        const lat2 = satellite.degreesLat(geoAhead.latitude);
        const lon2 = normalizeLon(satellite.degreesLong(geoAhead.longitude));
        if (!Number.isNaN(lat2) && !Number.isNaN(lon2)) {
          heading = computeHeadingDeg(lat, lon, lat2, lon2);
        }
      }

      let cachedOrbit = orbitPathCache.get(tleKey);
      if (!cachedOrbit || epochMs - cachedOrbit.computedAt > 120_000) {
        const orbitPath: Array<[number, number]> = [];
        for (let m = -36; m <= 54; m += 3) {
          const tSample = new Date(epochMs + m * 60_000);
          const pvSample = satellite.propagate(satrec, tSample);
          if (pvSample && pvSample.position && typeof pvSample.position !== 'boolean') {
            const gSample = satellite.eciToGeodetic(
              pvSample.position,
              satellite.gstime(tSample)
            );
            const sLat = satellite.degreesLat(gSample.latitude);
            const sLon = normalizeLon(satellite.degreesLong(gSample.longitude));
            if (!Number.isNaN(sLat) && !Number.isNaN(sLon)) {
              orbitPath.push([sLon, sLat]);
            }
          }
        }
        cachedOrbit = { computedAt: epochMs, path: orbitPath };
        orbitPathCache.set(tleKey, cachedOrbit);
      }

      const noradId = tle.line1.slice(2, 7).trim();
      const altKm = altMeters / 1000;

      entities.push({
        id: `sat-${noradId}`,
        layer: 'satellites',
        callsign: tle.name,
        subtitle: `${tle.originCode} · ${tle.manufacturer} · NORAD ${noradId}`,
        classification: tle.classification,
        severity: 'INFO',
        status: 'ACTIVE',
        lat,
        lon,
        altitude: altMeters,
        heading,
        speed: Number(speedKms.toFixed(2)),
        speedUnit: 'km/s',
        footprintKm: Math.min(tle.footprintKm, Math.max(950, Math.round(altKm * 3.8))),
        orbitPath: cachedOrbit.path,
        sparkline: [
          { t: '-4m', value: Number(altKm.toFixed(1)) },
          { t: '-2m', value: Number(altKm.toFixed(1)) },
          { t: 'NOW', value: Number(altKm.toFixed(1)) },
        ],
        timestamp: epochMs,
        source: 'LIVE',
        metadata: {
          noradId,
          originCode: tle.originCode,
          originCountry: tle.originCountry,
          manufacturer: tle.manufacturer,
          operator: tle.operator,
          category: tle.category,
          altitudeKm: Number(altKm.toFixed(2)),
          velocityKms: Number(speedKms.toFixed(3)),
          inclinationDeg: Number(tle.line2.slice(8, 16).trim()),
          tleLine1: tle.line1,
          tleLine2: tle.line2,
          provider: tle.provider,
        },
      });
    } catch {
      // Skip malformed TLE
    }
  }

  return entities;
}

export const satelliteFeedAdapter: FeedAdapter<TrackedEntity> = {
  key: 'satellites',

  generateFallbackData(): TrackedEntity[] {
    return propagateSatellitesAt(new Date());
  },

  async fetchLive(): Promise<FeedFetchResult<TrackedEntity>> {
    const now = Date.now();
    if (now - lastFetchAttempt < 180_000 && activeTles.length > 0) {
      return {
        items: propagateSatellitesAt(new Date()),
        source: 'LIVE',
        latencyMs: 3,
        message: `NORAD TLE API + SGP4 (${activeTles.length} live spacecraft)`,
      };
    }

    lastFetchAttempt = now;
    const started = performance.now();

    try {
      const [
        page1,
        page2,
        page3,
        galileo,
        glonass,
        beidou,
        starlink,
        iridium,
        cartosat,
        gsat,
        himawari,
        issRaw,
      ] = await Promise.all([
        fetchTleApiQuery('/?page=1&page-size=25&sort=popularity&sort-dir=desc'),
        fetchTleApiQuery('/?page=2&page-size=25&sort=popularity&sort-dir=desc'),
        fetchTleApiQuery('/?page=3&page-size=25&sort=popularity&sort-dir=desc'),
        fetchTleApiQuery('/?search=GALILEO&page-size=8'),
        fetchTleApiQuery('/?search=GLONASS&page-size=8'),
        fetchTleApiQuery('/?search=BEIDOU&page-size=8'),
        fetchTleApiQuery('/?search=STARLINK&page-size=8'),
        fetchTleApiQuery('/?search=IRIDIUM&page-size=8'),
        fetchTleApiQuery('/?search=CARTOSAT&page-size=6'),
        fetchTleApiQuery('/?search=GSAT&page-size=6'),
        fetchTleApiQuery('/?search=HIMAWARI&page-size=4'),
        fetchWithTimeout(WHERETHEISS_TLE_URL, 6000)
          .then(async (res) => (res.ok ? parseTleText(await res.text(), 'WhereTheISS NORAD') : []))
          .catch(() => [] as TleRecord[]),
      ]);

      mergeRecordsIntoActiveTles(
        [
          issRaw,
          cartosat,
          gsat,
          himawari,
          galileo,
          glonass,
          beidou,
          starlink,
          iridium,
          page1,
          page2,
          page3,
        ],
        25
      );
    } catch {
      // Handled below
    }

    const latencyMs = Math.round(performance.now() - started);

    if (activeTles.length > 0) {
      return {
        items: propagateSatellitesAt(new Date()),
        source: 'LIVE',
        latencyMs,
        message: `NORAD TLE API + SGP4 (${activeTles.length} live NORAD objects)`,
      };
    }

    lastFetchAttempt = 0;
    return {
      items: [],
      source: 'ERROR',
      latencyMs,
      message: 'Live orbital TLE endpoints unreachable (NORAD TLE API)',
    };
  },
};
