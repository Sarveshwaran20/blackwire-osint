import type { EntityClassification, TrackedEntity } from '../../types/osint';
import { destinationPoint } from '../../utils/geo';
import { fetchWithTimeout, type FeedAdapter, type FeedFetchResult } from './types';

export type AircraftRole = 'CIVIL' | 'MIL' | 'DRONE';

const OPENSKY_PROXY_URL = '/api/opensky/states/all?extended=1';
const ADSB_LOL_MIL_URL = '/api/adsb-lol/mil';
const ADSB_LOL_LADD_URL = '/api/adsb-lol/ladd';
const ADSB_FI_MIL_URL = '/api/adsb-fi/mil';

const UAV_TYPE_CODES = new Set([
  'RQ4',
  'MQ9',
  'MQ1',
  'MQ4C',
  'Q4',
  'TB2',
  'BAYR',
  'AKNC',
  'HRON',
  'HERM',
  'B461',
  'GLHK',
  'XQ58',
  'UAV',
  'DRON',
  'RPAS',
  'S100',
  'WK2',
  'V22U',
]);

const MIL_TYPE_CODES = new Set([
  'C17',
  'C5M',
  'C130',
  'C30J',
  'KC10',
  'K35R',
  'KC46',
  'KC135',
  'A330',
  'A400',
  'E3CF',
  'E3TF',
  'E6',
  'E8',
  'P8',
  'P3',
  'RC135',
  'R135',
  'B52',
  'B1',
  'B2',
  'F16',
  'F15',
  'F18',
  'F22',
  'F35',
  'EUFI',
  'RFAL',
  'T38',
  'T6',
  'HAWK',
  'V22',
  'H60',
  'UH60',
  'CH47',
  'H47',
  'A10',
  'IL76',
  'AN124',
  'SU27',
  'MIG29',
  'C295',
]);

const DRONE_CALLSIGN_RE = /^(FORTE|REAPER|HAWK|UAV|DRONE|MQ9|RQ4|GLOBAL|BAMS|TB2|BAYR|Q4)/i;
const MIL_CALLSIGN_RE =
  /^(RCH|CNV|NATO|RRR|ASCOT|MMF|SAM|SPAR|NAVY|ARMY|USAF|LAGR|NCHO|GOLD|PACK|DUKE|PAT|JAKE|IRON|HOIST|TEAL|BART|CFC|GAF|IAM|FAF|AME|SHF|SUI|CEF|PLF|HAF|TUAF|IAF|KAF|RSAF|ROKAF|JASDF|RAAF|PAF|IFC|HRCLS|REACH)/i;

function isMilitaryHex(hex: string): boolean {
  const n = Number.parseInt(hex, 16);
  if (Number.isNaN(n)) return false;
  return (
    (n >= 0xae0000 && n <= 0xafffff) || // US DoD
    (n >= 0x43c000 && n <= 0x43cfff) || // UK RAF
    (n >= 0x3ea000 && n <= 0x3ebfff) || // German Luftwaffe
    (n >= 0x3aa000 && n <= 0x3affff) || // French Air Force
    (n >= 0x33ff00 && n <= 0x33ffff) || // Italian Air Force
    (n >= 0xc2a000 && n <= 0xc2bfff) || // RCAF Canada
    (n >= 0x7cf800 && n <= 0x7cffff) // RAAF Australia
  );
}

function classifyAircraftRole(params: {
  hex: string;
  callsign: string;
  typeCode?: string;
  adsbCategory?: string;
  openSkyCategory?: number | null;
  fromMilFeed?: boolean;
  dbFlags?: number;
}): AircraftRole {
  const tc = (params.typeCode ?? '').toUpperCase().trim();
  const cs = params.callsign.toUpperCase().trim();

  if (
    params.adsbCategory === 'B6' ||
    params.openSkyCategory === 14 ||
    UAV_TYPE_CODES.has(tc) ||
    DRONE_CALLSIGN_RE.test(cs)
  ) {
    return 'DRONE';
  }

  if (
    params.fromMilFeed ||
    ((params.dbFlags ?? 0) & 1) === 1 ||
    isMilitaryHex(params.hex) ||
    MIL_TYPE_CODES.has(tc) ||
    MIL_CALLSIGN_RE.test(cs)
  ) {
    return 'MIL';
  }

  return 'CIVIL';
}

interface CorridorSpec {
  prefix: string;
  airline: string;
  role: AircraftRole;
  aircraftType: string;
  lat1: number;
  lon1: number;
  lat2: number;
  lon2: number;
  count: number;
  altRangeM: [number, number];
  speedRangeKts: [number, number];
}

const FALLBACK_CORRIDORS: CorridorSpec[] = [
  { prefix: 'BAW', airline: 'British Airways', role: 'CIVIL', aircraftType: 'B77W', lat1: 51.47, lon1: -0.45, lat2: 40.64, lon2: -73.78, count: 48, altRangeM: [10200, 11800], speedRangeKts: [460, 515] },
  { prefix: 'DLH', airline: 'Lufthansa', role: 'CIVIL', aircraftType: 'A359', lat1: 50.03, lon1: 8.57, lat2: 25.25, lon2: 55.36, count: 42, altRangeM: [9800, 11600], speedRangeKts: [455, 505] },
  { prefix: 'UAE', airline: 'Emirates', role: 'CIVIL', aircraftType: 'A388', lat1: 25.25, lon1: 55.36, lat2: 1.36, lon2: 103.99, count: 44, altRangeM: [10600, 12100], speedRangeKts: [470, 520] },
  { prefix: 'AIC', airline: 'Air India', role: 'CIVIL', aircraftType: 'B788', lat1: 28.55, lon1: 77.1, lat2: 19.08, lon2: 72.87, count: 36, altRangeM: [8800, 11000], speedRangeKts: [420, 480] },
  { prefix: 'IGO', airline: 'IndiGo', role: 'CIVIL', aircraftType: 'A20N', lat1: 28.55, lon1: 77.1, lat2: 12.95, lon2: 77.67, count: 40, altRangeM: [8500, 11200], speedRangeKts: [410, 470] },
  { prefix: 'SIA', airline: 'Singapore Airlines', role: 'CIVIL', aircraftType: 'A359', lat1: 1.36, lon1: 103.99, lat2: 35.55, lon2: 139.78, count: 38, altRangeM: [10400, 12200], speedRangeKts: [465, 515] },
  { prefix: 'UAL', airline: 'United Airlines', role: 'CIVIL', aircraftType: 'B739', lat1: 37.62, lon1: -122.38, lat2: 40.64, lon2: -73.78, count: 65, altRangeM: [9900, 11900], speedRangeKts: [450, 510] },
  { prefix: 'DAL', airline: 'Delta Air Lines', role: 'CIVIL', aircraftType: 'A321', lat1: 33.64, lon1: -84.42, lat2: 47.45, lon2: -122.31, count: 55, altRangeM: [9600, 11600], speedRangeKts: [445, 495] },
  { prefix: 'ANA', airline: 'All Nippon Airways', role: 'CIVIL', aircraftType: 'B789', lat1: 35.55, lon1: 139.78, lat2: 37.62, lon2: -122.38, count: 34, altRangeM: [10400, 12000], speedRangeKts: [470, 525] },
  { prefix: 'QFA', airline: 'Qantas', role: 'CIVIL', aircraftType: 'B789', lat1: -33.94, lon1: 151.18, lat2: 1.36, lon2: 103.99, count: 28, altRangeM: [10500, 12100], speedRangeKts: [465, 510] },
  { prefix: 'TAM', airline: 'LATAM Airlines', role: 'CIVIL', aircraftType: 'A320', lat1: -23.43, lon1: -46.47, lat2: 25.79, lon2: -80.29, count: 28, altRangeM: [10100, 11600], speedRangeKts: [450, 500] },
  { prefix: 'RCH', airline: 'USAF Air Mobility Command', role: 'MIL', aircraftType: 'C17', lat1: 49.44, lon1: 7.6, lat2: 25.11, lon2: 51.31, count: 24, altRangeM: [8200, 10600], speedRangeKts: [395, 445] },
  { prefix: 'LAGR', airline: 'NATO Aerial Refueling', role: 'MIL', aircraftType: 'K35R', lat1: 52.4, lon1: 14.5, lat2: 44.2, lon2: 26.8, count: 16, altRangeM: [7500, 9500], speedRangeKts: [380, 425] },
  { prefix: 'FORTE', airline: 'High-Altitude ISR UAV', role: 'DRONE', aircraftType: 'RQ4', lat1: 37.4, lon1: 14.9, lat2: 43.2, lon2: 34.4, count: 12, altRangeM: [15800, 17800], speedRangeKts: [305, 345] },
  { prefix: 'REAPER', airline: 'Tactical MALE UAV', role: 'DRONE', aircraftType: 'MQ9', lat1: 24.5, lon1: 46.8, lat2: 14.2, lon2: 49.1, count: 10, altRangeM: [6800, 9200], speedRangeKts: [185, 225] },
];

interface AdsbAircraftRaw {
  hex?: string;
  flight?: string;
  r?: string;
  t?: string;
  desc?: string;
  dbFlags?: number;
  alt_baro?: number | 'ground';
  alt_geom?: number;
  gs?: number;
  track?: number;
  baro_rate?: number;
  geom_rate?: number;
  squawk?: string;
  category?: string;
  lat?: number;
  lon?: number;
}

let cachedLiveResult: { timestamp: number; data: FeedFetchResult<TrackedEntity> } | null = null;
let rateLimitedUntil = 0;
let simFleet: TrackedEntity[] = [];

function bearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const p1 = (lat1 * Math.PI) / 180;
  const p2 = (lat2 * Math.PI) / 180;
  const dl = ((lon2 - lon1) * Math.PI) / 180;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function createSimFleet(): TrackedEntity[] {
  const now = Date.now();
  const list: TrackedEntity[] = [];
  let seq = 1000;

  for (const corridor of FALLBACK_CORRIDORS) {
    for (let i = 0; i < corridor.count; i++) {
      seq++;
      const frac = (i + 0.25) / corridor.count;
      const reverse = i % 2 === 1;
      const startLat = reverse ? corridor.lat2 : corridor.lat1;
      const startLon = reverse ? corridor.lon2 : corridor.lon1;
      const endLat = reverse ? corridor.lat1 : corridor.lat2;
      const endLon = reverse ? corridor.lon1 : corridor.lon2;

      const latJitter = Math.sin(seq * 1.7) * 3.4;
      const lonJitter = Math.cos(seq * 2.3) * 4.2;
      const lat = Math.max(-72, Math.min(72, startLat + (endLat - startLat) * frac + latJitter));
      const lon = startLon + (endLon - startLon) * frac + lonJitter;
      const heading = bearingDeg(lat, lon, endLat, endLon);

      const altM = Math.round(
        corridor.altRangeM[0] +
          ((seq * 197) % 100) * 0.01 * (corridor.altRangeM[1] - corridor.altRangeM[0])
      );
      const speedKts = Math.round(
        corridor.speedRangeKts[0] +
          ((seq * 131) % 100) * 0.01 * (corridor.speedRangeKts[1] - corridor.speedRangeKts[0])
      );

      const backHeading = (heading + 180) % 360;
      const trail: Array<[number, number]> | undefined =
        corridor.role !== 'CIVIL'
          ? [
              destinationPoint(lat, lon, backHeading, 90),
              destinationPoint(lat, lon, backHeading, 45),
              [lon, lat],
            ]
          : undefined;

      const flightNum = 100 + ((seq * 17) % 8900);
      const hex = (corridor.role === 'CIVIL' ? 0x400000 + seq : 0xae0000 + seq).toString(16);
      const classification: EntityClassification =
        corridor.role === 'DRONE' ? 'GOV' : corridor.role === 'MIL' ? 'MIL' : 'CIVIL';

      list.push({
        id: `ac-sim-${seq}`,
        layer: 'aviation',
        callsign: `${corridor.prefix}${flightNum}`,
        subtitle: `${corridor.airline} · ${corridor.aircraftType} (${corridor.role})`,
        classification,
        severity: corridor.role === 'DRONE' ? 'CRIT' : corridor.role === 'MIL' ? 'ELEV' : 'INFO',
        status: corridor.role === 'CIVIL' ? 'ACTIVE' : 'ELEVATED',
        lat,
        lon,
        altitude: altM,
        heading: Math.round(heading),
        speed: speedKts,
        speedUnit: 'kts',
        trail,
        sparkline: Array.from({ length: 8 }, (_, idx) => ({
          t: `-${(7 - idx) * 2}m`,
          value: Math.round((altM * 3.28084) / 100 + Math.sin(idx * 0.5 + seq) * 4),
        })),
        timestamp: now,
        source: 'SIM',
        metadata: {
          icao24: hex,
          aircraftRole: corridor.role,
          aircraftType: corridor.aircraftType,
          operator: corridor.airline,
          squawk: corridor.role === 'CIVIL' ? '2000' : '4412',
          baroAltitudeM: altM,
          velocityKts: speedKts,
          provider: 'Global Corridor Sim',
        },
      });
    }
  }

  return list;
}

const DEG_TO_RAD = Math.PI / 180;

export function advanceAviationFleet(
  current: TrackedEntity[],
  dtSeconds = 2.2
): TrackedEntity[] {
  const now = Date.now();
  const out = new Array<TrackedEntity>(current.length);

  for (let i = 0; i < current.length; i++) {
    const ac = current[i];
    if (ac.status === 'STATIONARY') {
      out[i] = ac;
      continue;
    }

    const kmPerSec = (ac.speed * 1.852) / 3600;
    const distKm = Math.max(0.08, kmPerSec * dtSeconds * 3.2);
    const radHdg = ac.heading * DEG_TO_RAD;
    const dLat = (distKm * Math.cos(radHdg)) / 111.32;
    const cosLat = Math.max(0.18, Math.cos(ac.lat * DEG_TO_RAD));
    const dLon = (distKm * Math.sin(radHdg)) / (111.32 * cosLat);

    let newLat = ac.lat + dLat;
    if (newLat > 78) newLat = -74;
    else if (newLat < -78) newLat = 74;

    let newLon = ac.lon + dLon;
    if (newLon > 180) newLon -= 360;
    else if (newLon < -180) newLon += 360;

    // Preserve breadcrumb trails on MIL / DRONE / already-trailed entities cleanly
    let nextTrail = ac.trail;
    if (ac.trail && ac.metadata.aircraftRole !== 'CIVIL') {
      nextTrail = [...ac.trail.slice(-12), [newLon, newLat]];
    }

    out[i] = {
      ...ac,
      lat: newLat,
      lon: newLon,
      trail: nextTrail,
      timestamp: now,
    };
  }

  return out;
}

async function fetchJsonSafe(url: string, timeoutMs = 8000): Promise<unknown | null> {
  try {
    const res = await fetchWithTimeout(url, timeoutMs);
    if (!res.ok) return null;
    const ct = res.headers.get('content-type') ?? '';
    if (!ct.includes('json') && !ct.includes('text/plain')) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export const aviationFeedAdapter: FeedAdapter<TrackedEntity> = {
  key: 'aviation',

  generateFallbackData(): TrackedEntity[] {
    if (simFleet.length === 0) {
      simFleet = createSimFleet();
    } else {
      simFleet = advanceAviationFleet(simFleet, 2.2);
    }
    return simFleet;
  },

  async fetchLive(): Promise<FeedFetchResult<TrackedEntity>> {
    const now = Date.now();
    if (cachedLiveResult && now - cachedLiveResult.timestamp < 25_000) {
      if (cachedLiveResult.data.source === 'SIM') {
        const items = this.generateFallbackData();
        return { ...cachedLiveResult.data, items };
      }
      return cachedLiveResult.data;
    }

    const started = performance.now();

    try {
      // Query global OpenSky + live Military & LADD/Defense ADS-B exchanges in parallel via Vite same-origin proxy
      const openSkyPromise =
        now < rateLimitedUntil
          ? Promise.resolve(null)
          : fetchWithTimeout(OPENSKY_PROXY_URL, 11000)
              .then(async (res) => {
                if (res.status === 429) {
                  rateLimitedUntil = now + 90_000;
                  return null;
                }
                if (!res.ok) return null;
                const ct = res.headers.get('content-type') ?? '';
                if (!ct.includes('json')) return null;
                return (await res.json()) as {
                  states?: Array<
                    [
                      string,
                      string | null,
                      string,
                      number | null,
                      number | null,
                      number | null,
                      number | null,
                      number | null,
                      boolean,
                      number | null,
                      number | null,
                      number | null,
                      number[] | null,
                      number | null,
                      string | null,
                      boolean | null,
                      number | null,
                      number | null,
                    ]
                  >;
                };
              })
              .catch(() => null);

      const milLolPromise = fetchJsonSafe(ADSB_LOL_MIL_URL, 7500);
      const milFiPromise = fetchJsonSafe(ADSB_FI_MIL_URL, 7500);
      const laddPromise = fetchJsonSafe(ADSB_LOL_LADD_URL, 7500);

      const [openSkyJson, milLolRaw, milFiRaw, laddRaw] = await Promise.all([
        openSkyPromise,
        milLolPromise,
        milFiPromise,
        laddPromise,
      ]);

      const latencyMs = Math.round(performance.now() - started);
      const byHex = new Map<string, TrackedEntity>();

      const milLolAc = ((milLolRaw as { ac?: AdsbAircraftRaw[] } | null)?.ac ?? []);
      const milFiAc = ((milFiRaw as { ac?: AdsbAircraftRaw[] } | null)?.ac ?? []);
      const laddAc = ((laddRaw as { ac?: AdsbAircraftRaw[] } | null)?.ac ?? []);

      // 1. Ingest ALL airborne aircraft from OpenSky Network (no 220 cap!)
      const states = openSkyJson?.states ?? [];
      for (let i = 0; i < states.length; i++) {
        const s = states[i];
        const hex = (s[0] ?? '').toLowerCase().trim();
        const lon = s[5];
        const lat = s[6];
        const onGround = Boolean(s[8]);
        if (!hex || onGround || lon === null || lat === null) continue;

        const callsign = (s[1] ?? hex).trim() || hex.toUpperCase();
        const altM = Math.max(50, Math.round(s[7] ?? s[13] ?? 8500));
        const speedKts = Math.round((s[9] ?? 190) * 1.94384);
        const heading = Math.round(s[10] ?? 0);
        const openSkyCategory = typeof s[17] === 'number' ? s[17] : null;
        const role = classifyAircraftRole({
          hex,
          callsign,
          openSkyCategory,
        });

        const classification: EntityClassification =
          role === 'DRONE' ? 'GOV' : role === 'MIL' ? 'MIL' : 'CIVIL';

        const back = (heading + 180) % 360;
        const trail =
          role !== 'CIVIL'
            ? [
                destinationPoint(lat, lon, back, 70),
                destinationPoint(lat, lon, back, 35),
                [lon, lat] as [number, number],
              ]
            : undefined;

        byHex.set(hex, {
          id: `ac-${hex}`,
          layer: 'aviation',
          callsign,
          subtitle: `${s[2] || 'Global'} · ${role === 'DRONE' ? 'UAV / DRONE' : role === 'MIL' ? 'MILITARY' : 'OpenSky ADS-B'}`,
          classification,
          severity: role === 'DRONE' ? 'CRIT' : role === 'MIL' ? 'ELEV' : 'INFO',
          status: role === 'CIVIL' ? 'ACTIVE' : 'ELEVATED',
          lat,
          lon,
          altitude: altM,
          heading,
          speed: speedKts,
          speedUnit: 'kts',
          trail,
          sparkline: [
            { t: '-6m', value: Math.round((altM * 3.28084) / 100) },
            { t: '-3m', value: Math.round((altM * 3.28084) / 100) },
            { t: 'NOW', value: Math.round((altM * 3.28084) / 100) },
          ],
          timestamp: now,
          source: 'LIVE',
          metadata: {
            icao24: hex,
            originCountry: s[2],
            aircraftRole: role,
            categoryCode: openSkyCategory ?? undefined,
            baroAltitudeM: altM,
            verticalRateMs: s[11] ?? 0,
            squawk: s[14] ?? 'N/A',
            provider: 'OpenSky Network',
          },
        });
      }

      // 2. Merge & enrich live Military / Defense / Drone tracks from adsb.lol & adsb.fi
      const upsertAdsbAircraft = (ac: AdsbAircraftRaw, isMilFeed: boolean, providerName: string) => {
        const hex = (ac.hex ?? '').toLowerCase().trim();
        if (!hex || ac.lat === undefined || ac.lon === undefined) return;
        if (ac.alt_baro === 'ground') return;

        const existing = byHex.get(hex);
        const callsign = (ac.flight ?? existing?.callsign ?? ac.r ?? hex).trim() || hex.toUpperCase();
        const role = classifyAircraftRole({
          hex,
          callsign,
          typeCode: ac.t,
          adsbCategory: ac.category,
          fromMilFeed: isMilFeed,
          dbFlags: ac.dbFlags,
        });

        const altFt =
          typeof ac.alt_baro === 'number'
            ? ac.alt_baro
            : typeof ac.alt_geom === 'number'
              ? ac.alt_geom
              : undefined;
        const altM = altFt !== undefined ? Math.max(50, Math.round(altFt * 0.3048)) : existing?.altitude ?? 8200;
        const speedKts = ac.gs !== undefined ? Math.round(ac.gs) : existing?.speed ?? 380;
        const heading = ac.track !== undefined ? Math.round(ac.track) : existing?.heading ?? 0;

        const back = (heading + 180) % 360;
        const trail =
          existing?.trail ??
          (role !== 'CIVIL'
            ? [
                destinationPoint(ac.lat, ac.lon, back, 75),
                destinationPoint(ac.lat, ac.lon, back, 38),
                [ac.lon, ac.lat] as [number, number],
              ]
            : undefined);

        const classification: EntityClassification =
          role === 'DRONE' ? 'GOV' : role === 'MIL' ? 'MIL' : 'CIVIL';

        const typeLabel = [ac.t, ac.desc, ac.r ? `REG ${ac.r}` : undefined]
          .filter(Boolean)
          .join(' · ');

        byHex.set(hex, {
          id: `ac-${hex}`,
          layer: 'aviation',
          callsign,
          subtitle: typeLabel || `${role} · ${providerName}`,
          classification,
          severity: role === 'DRONE' ? 'CRIT' : role === 'MIL' ? 'ELEV' : 'INFO',
          status: role === 'CIVIL' ? 'ACTIVE' : 'ELEVATED',
          lat: ac.lat,
          lon: ac.lon,
          altitude: altM,
          heading,
          speed: speedKts,
          speedUnit: 'kts',
          trail,
          sparkline: existing?.sparkline ?? [
            { t: '-6m', value: Math.round((altM * 3.28084) / 100) },
            { t: '-3m', value: Math.round((altM * 3.28084) / 100) },
            { t: 'NOW', value: Math.round((altM * 3.28084) / 100) },
          ],
          timestamp: now,
          source: 'LIVE',
          metadata: {
            ...(existing?.metadata ?? {}),
            icao24: hex,
            registration: ac.r ?? undefined,
            aircraftType: ac.t ?? undefined,
            description: ac.desc ?? undefined,
            aircraftRole: role,
            adsbCategory: ac.category ?? undefined,
            squawk: ac.squawk ?? existing?.metadata.squawk ?? 'N/A',
            baroAltitudeM: altM,
            velocityKts: speedKts,
            provider: existing ? `OpenSky + ${providerName}` : providerName,
          },
        });
      };

      for (const ac of laddAc) upsertAdsbAircraft(ac, false, 'adsb.lol LADD');
      for (const ac of milFiAc) upsertAdsbAircraft(ac, true, 'adsb.fi MIL');
      for (const ac of milLolAc) upsertAdsbAircraft(ac, true, 'adsb.lol MIL');

      if (byHex.size > 0) {
        const items = Array.from(byHex.values());
        const milCount = items.filter((a) => a.metadata.aircraftRole === 'MIL').length;
        const droneCount = items.filter((a) => a.metadata.aircraftRole === 'DRONE').length;

        const result: FeedFetchResult<TrackedEntity> = {
          items,
          source: 'LIVE',
          latencyMs,
          message: `${items.length.toLocaleString()} airborne (${milCount} MIL, ${droneCount} UAV)`,
        };
        cachedLiveResult = { timestamp: now, data: result };
        return result;
      }
    } catch {
      // Fall back cleanly below
    }

    const latencyMs = Math.round(performance.now() - started);
    const items = this.generateFallbackData();
    const fallbackRes: FeedFetchResult<TrackedEntity> = {
      items,
      source: 'SIM',
      latencyMs,
      message: `Global corridor sim (${items.length} airborne incl. MIL/UAV)`,
    };
    cachedLiveResult = { timestamp: now, data: fallbackRes };
    return fallbackRes;
  },
};
