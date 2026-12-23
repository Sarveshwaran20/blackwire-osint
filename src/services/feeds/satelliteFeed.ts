import * as satellite from 'satellite.js';
import type { EntityClassification, TrackedEntity } from '../../types/osint';
import { normalizeLon } from '../../utils/geo';
import { fetchWithTimeout, type FeedAdapter, type FeedFetchResult } from './types';

interface TleRecord {
  name: string;
  line1: string;
  line2: string;
  category: string;
  classification: EntityClassification;
  footprintKm: number;
  provider: string;
}

const CELESTRAK_GROUPS: ReadonlyArray<{ group: string; limit: number }> = [
  { group: 'stations', limit: 20 },
  { group: 'weather', limit: 26 },
  { group: 'gps-ops', limit: 24 },
  { group: 'galileo', limit: 20 },
  { group: 'glo-ops', limit: 18 },
  { group: 'beidou', limit: 22 },
  { group: 'resource', limit: 28 },
  { group: 'science', limit: 20 },
  { group: 'iridium-NEXT', limit: 24 },
];

let activeTles: TleRecord[] = [];
let activeProviderLabel = 'CelesTrak NORAD GP';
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
  if (/ISS|ZARYA|TIANHE|TIANGONG|CSS|PROGRESS|SOYUZ|DRAGON|CYGNUS/.test(upper)) {
    return { category: 'Crewed / Station (LEO)', classification: 'SCI', footprintKm: 2250 };
  }
  if (/GPS|NAVSTAR|GLONASS|GALILEO|BEIDOU|GSAT/.test(upper)) {
    return { category: 'MEO PNT / Navigation', classification: 'MIL', footprintKm: 5200 };
  }
  if (/NOAA|GOES|METEOSAT|METOP|HIMAWARI|FENGYUN|METEOR|JASON|SUOMI/.test(upper)) {
    return { category: 'Meteorological EO', classification: 'SCI', footprintKm: 2950 };
  }
  if (/STARLINK|ONEWEB|IRIDIUM|ORBCOMM|GLOBALSTAR|INMARSAT|INTELSAT/.test(upper)) {
    return { category: 'Comms Constellation', classification: 'INFRA', footprintKm: 2050 };
  }
  if (/SENTINEL|LANDSAT|TERRA|AQUA|HUBBLE|HST|SPOT|RADARSAT|ALOS|CARTOSAT|RESOURCESAT/.test(upper)) {
    return { category: 'Earth / Space Obs', classification: 'SCI', footprintKm: 2700 };
  }
  return { category: 'NORAD Orbital Platform', classification: 'GOV', footprintKm: 2400 };
}

function parseTleText(text: string, provider: string): TleRecord[] {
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
      const meta = classifySatellite(name);
      parsed.push({
        name,
        line1,
        line2,
        category: meta.category,
        classification: meta.classification,
        footprintKm: meta.footprintKm,
        provider,
      });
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
        subtitle: `${tle.category} · NORAD ${noradId}`,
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

  // Strict live-source policy: never serve stale offline TLEs as current orbital tracks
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
        message: `${activeProviderLabel} SGP4 (${activeTles.length} live spacecraft)`,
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
      const celestrakFetches = CELESTRAK_GROUPS.map((g) =>
        fetchWithTimeout(
          `/api/celestrak/NORAD/elements/gp.php?GROUP=${g.group}&FORMAT=tle`,
          10000
        )
          .then(async (res) => {
            if (!res.ok) return [] as TleRecord[];
            const txt = await res.text();
            return parseTleText(txt, 'CelesTrak NORAD GP');
          })
          .catch(() => [] as TleRecord[])
      );

      const tleApiFetch = fetchWithTimeout(
        '/api/tle-api/?page-size=40&sort=popularity&sort-dir=desc',
        7500
      )
        .then(async (res) => {
          if (!res.ok) return [] as TleRecord[];
          const json = (await res.json()) as TleApiResponse;
          const out: TleRecord[] = [];
          for (const m of json.member ?? []) {
            if (!m.name || !m.line1 || !m.line2) continue;
            const meta = classifySatellite(m.name);
            out.push({
              name: m.name.trim(),
              line1: m.line1.trim(),
              line2: m.line2.trim(),
              category: meta.category,
              classification: meta.classification,
              footprintKm: meta.footprintKm,
              provider: 'NORAD TLE API',
            });
          }
          return out;
        })
        .catch(() => [] as TleRecord[]);

      const [groupResults, tleApiRecords] = await Promise.all([
        Promise.all(celestrakFetches),
        tleApiFetch,
      ]);

      let usedCelestrak = false;
      for (let i = 0; i < CELESTRAK_GROUPS.length; i++) {
        const recs = groupResults[i];
        if (recs.length > 0) {
          usedCelestrak = true;
          pushUnique(recs, CELESTRAK_GROUPS[i].limit);
        }
      }

      if (tleApiRecords.length > 0) {
        pushUnique(tleApiRecords, usedCelestrak ? 25 : 40);
      }

      activeProviderLabel = usedCelestrak
        ? tleApiRecords.length > 0
          ? 'CelesTrak + TLE API'
          : 'CelesTrak NORAD GP'
        : 'NORAD TLE API';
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
        message: `${activeProviderLabel} + SGP4 (${collected.length} live NORAD objects)`,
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

    return {
      items: [],
      source: 'ERROR',
      latencyMs,
      message: 'Live orbital TLE endpoints unreachable (CelesTrak / TLE API)',
    };
  },
};
