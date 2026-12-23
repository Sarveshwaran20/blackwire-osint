import * as satellite from 'satellite.js';
import type { EntityClassification, TrackedEntity } from '../../types/osint';
import { normalizeLon } from '../../utils/geo';
import { fetchWithTimeout, type FeedAdapter, type FeedFetchResult } from './types';

export type SatelliteOriginCode = 'US' | 'CN' | 'EU' | 'RU' | 'IN' | 'JP' | 'OTHER';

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
let lastFetchAttempt = 0;

const satrecCache = new Map<string, satellite.SatRec>();
const orbitPathCache = new Map<string, { computedAt: number; path: Array<[number, number]> }>();

export function resetSatelliteCache() {
  lastFetchAttempt = 0;
  activeTles = [];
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
    /STARLINK|ONEWEB|IRIDIUM|ORBCOMM|GLOBALSTAR|INMARSAT|INTELSAT|GSAT-|SPAINSAT|AETHER/.test(
      upper
    )
  ) {
    return { category: 'Comms Constellation', classification: 'INFRA', footprintKm: 2050 };
  }
  if (
    /SENTINEL|LANDSAT|TERRA|AQUA|HUBBLE|HST|SPOT|RADARSAT|ALOS|CARTOSAT|RESOURCESAT|IRS-|ENVISAT|CXO|FGRST|SDGSAT/.test(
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
      manufacturer: 'Thales Alenia / Northrop',
      operator: 'Iridium',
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
  if (/^ISS/.test(upper)) {
    return {
      originCode: 'OTHER',
      originCountry: 'International (ISS)',
      manufacturer: 'Multinational Consortium',
      operator: 'NASA / Roscosmos / ESA / JAXA / CSA',
    };
  }
  if (/^SAUDISAT/.test(upper)) {
    return {
      originCode: 'OTHER',
      originCountry: 'Saudi Arabia',
      manufacturer: 'KACST',
      operator: 'KACST',
    };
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

  return (await tryUrl(`${DIRECT_TLE_API_BASE}${queryString}`)) ?? (await tryUrl(`${PROXY_TLE_API_BASE}${queryString}`)) ?? [];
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
      const gmst = satellite.gstime(now);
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

      const ahead = new Date(epochMs + 15_000);
      const pvAhead = satellite.propagate(satrec, ahead);
      let heading = 75;
      if (pvAhead && pvAhead.position && typeof pvAhead.position !== 'boolean') {
        const geoAhead = satellite.eciToGeodetic(
          pvAhead.position,
          satellite.gstime(ahead)
        );
        const lat2 = satellite.degreesLat(geoAhead.latitude);
        const lon2 = normalizeLon(satellite.degreesLong(geoAhead.longitude));
        if (!Number.isNaN(lat2) && !Number.isNaN(lon2)) {
          heading = computeHeadingDeg(lat, lon, lat2, lon2);
        }
      }

      let cachedOrbit = orbitPathCache.get(tleKey);
      if (!cachedOrbit || epochMs - cachedOrbit.computedAt > 45_000) {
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
    const collected: TleRecord[] = [];
    const seenNorad = new Set<string>();

    const pushUnique = (records: TleRecord[], cap: number) => {
      let added = 0;
      for (const rec of records) {
        if (added >= cap) break;
        const norad = rec.line1.slice(2, 7).trim();
        if (!norad || seenNorad.has(norad)) continue;
        seenNorad.add(norad);
        collected.push(rec);
        added += 1;
      }
    };

    try {
      // Direct CORS-open NORAD queries (zero CelesTrak ETIMEDOUT hangs)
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

      for (const batch of [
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
      ]) {
        if (batch.length > 0) pushUnique(batch, 25);
      }
    } catch {
      // Handled below
    }

    const latencyMs = Math.round(performance.now() - started);

    if (collected.length > 0) {
      activeTles = collected;
      return {
        items: propagateSatellitesAt(new Date()),
        source: 'LIVE',
        latencyMs,
        message: `NORAD TLE API + SGP4 (${collected.length} live NORAD objects)`,
      };
    }

    if (activeTles.length > 0) {
      return {
        items: propagateSatellitesAt(new Date()),
        source: 'DEGRADED',
        latencyMs,
        message: 'NORAD TLE refresh failed — propagating last live elements',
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
