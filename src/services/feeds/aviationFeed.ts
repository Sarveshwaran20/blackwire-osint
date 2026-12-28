import { getTrustedApiKeys } from '../apiConfig';
import type { EntityClassification, TrackedEntity } from '../../types/osint';
import { destinationPoint } from '../../utils/geo';
import { fetchWithTimeout, type FeedAdapter, type FeedFetchResult } from './types';

export type AircraftRole = 'CIVIL' | 'MIL' | 'DRONE';
export type AviationKind = 'FLIGHT' | 'PLANE';

export function decodeEmergencySquawk(
  squawk?: string | null
): { code: '7700' | '7600' | '7500'; label: string } | null {
  const sq = (squawk ?? '').trim();
  if (sq === '7700') return { code: '7700', label: 'GENERAL EMERGENCY' };
  if (sq === '7600') return { code: '7600', label: 'RADIO FAILURE (NORDO)' };
  if (sq === '7500') return { code: '7500', label: 'UNLAWFUL INTERFERENCE' };
  return null;
}

const IS_DEV = import.meta.env.DEV;
const OPENSKY_PROXY_URL = IS_DEV
  ? '/api/opensky/states/all?extended=1'
  : 'https://opensky-network.org/api/states/all?extended=1';
const OPENSKY_AUTH_URL = IS_DEV
  ? '/api/opensky-auth/auth/realms/opensky-network/protocol/openid-connect/token'
  : 'https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token';
const ADSB_LOL_BASE = IS_DEV ? '/api/adsb-lol' : 'https://api.adsb.lol/v2';
const ADSB_FI_BASE = IS_DEV ? '/api/adsb-fi' : 'https://opendata.adsb.fi/api/v2';
const AIRLABS_FLIGHTS_URL = IS_DEV
  ? '/api/airlabs/flights'
  : 'https://airlabs.co/api/v9/flights';

// Global aviation sectors queried sequentially on adsb.fi (spaced ~1.1s apart to avoid 429 rate limits)
// preserving adsb.lol's strict 500/day quota for MIL & LADD tracks.
const GLOBAL_ADSB_HUBS: ReadonlyArray<{
  name: string;
  lat: number;
  lon: number;
  distNm: number;
}> = [
  { name: 'London/EU-W', lat: 51.5, lon: -0.5, distNm: 250 },
  { name: 'NewYork/US-E', lat: 40.7, lon: -74.0, distNm: 250 },
  { name: 'Frankfurt/EU-C', lat: 50.0, lon: 8.6, distNm: 250 },
  { name: 'Chicago/Midwest', lat: 41.9, lon: -87.9, distNm: 250 },
  { name: 'Iberia/Lisbon', lat: 39.2, lon: -7.5, distNm: 250 },
  { name: 'Dallas/SouthUS', lat: 32.8, lon: -96.8, distNm: 250 },
  { name: 'LosAngeles/US-W', lat: 34.0, lon: -118.2, distNm: 250 },
  { name: 'Miami/Caribbean', lat: 25.8, lon: -80.3, distNm: 250 },
  { name: 'Istanbul/EMed', lat: 41.0, lon: 29.0, distNm: 250 },
  { name: 'Dubai/Gulf', lat: 25.2, lon: 55.3, distNm: 250 },
  { name: 'Mumbai/India', lat: 19.1, lon: 72.9, distNm: 250 },
  { name: 'Delhi/India', lat: 28.6, lon: 77.2, distNm: 250 },
  { name: 'Bengaluru/India', lat: 13.0, lon: 77.6, distNm: 250 },
  { name: 'Singapore/SEA', lat: 1.4, lon: 103.9, distNm: 250 },
  { name: 'Tokyo/EastAsia', lat: 35.6, lon: 139.8, distNm: 250 },
  { name: 'SaoPaulo/LatAm', lat: -23.5, lon: -46.6, distNm: 250 },
  { name: 'Sydney/Oceania', lat: -33.9, lon: 151.2, distNm: 250 },
];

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
    (n >= 0xae0000 && n <= 0xafffff) ||
    (n >= 0x43c000 && n <= 0x43cfff) ||
    (n >= 0x3ea000 && n <= 0x3ebfff) ||
    (n >= 0x3aa000 && n <= 0x3affff) ||
    (n >= 0x33ff00 && n <= 0x33ffff) ||
    (n >= 0xc2a000 && n <= 0xc2bfff) ||
    (n >= 0x7cf800 && n <= 0x7cffff)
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

const AIRLINE_CALLSIGN_RE = /^[A-Z]{3}\d{1,4}[A-Z]{0,2}$/;
const TAIL_REG_PREFIX_RE = /^(ICAO-|N\d|C-[FG]|G-[A-Z]|D-[A-Z]|F-[A-Z]|VH-[A-Z]|VT-[A-Z]|HB-[A-Z]|JA\d|B-\d)/i;
const GA_CATEGORY_CODES = new Set(['A1', 'A7', 'B1', 'B2', 'B4']);

/**
 * Differentiates an airborne target between an active commercial/operator FLIGHT
 * (operating under an ICAO/IATA flight number/route) vs an individual PLANE
 * (private/GA/unscheduled aircraft operating under a tail registration or hex address).
 */
export function classifyAviationKind(params: {
  callsign: string;
  registration?: string;
  flightIata?: string;
  flightIcao?: string;
  adsbCategory?: string;
  openSkyCategory?: number | null;
}): AviationKind {
  if (params.flightIata || params.flightIcao) return 'FLIGHT';

  const cs = params.callsign.toUpperCase().trim();
  if (!cs || TAIL_REG_PREFIX_RE.test(cs)) return 'PLANE';

  const regClean = (params.registration ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const csClean = cs.replace(/[^A-Z0-9]/g, '');
  if (regClean && csClean === regClean) return 'PLANE';

  if (AIRLINE_CALLSIGN_RE.test(cs)) return 'FLIGHT';

  const isGaCat =
    (params.adsbCategory && GA_CATEGORY_CODES.has(params.adsbCategory)) ||
    params.openSkyCategory === 2 ||
    params.openSkyCategory === 8 ||
    params.openSkyCategory === 9;
  if (isGaCat) return 'PLANE';

  // Heavy / Large airliner emitter categories without tail-reg match
  if (
    params.adsbCategory === 'A3' ||
    params.adsbCategory === 'A4' ||
    params.adsbCategory === 'A5' ||
    params.openSkyCategory === 4 ||
    params.openSkyCategory === 5 ||
    params.openSkyCategory === 6
  ) {
    return 'FLIGHT';
  }

  return 'PLANE';
}

interface AdsbAircraftRaw {
  hex?: string;
  flight?: string;
  r?: string;
  t?: string;
  desc?: string;
  ownOp?: string;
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

interface AirLabsFlightRaw {
  hex?: string;
  reg_number?: string;
  flag?: string;
  lat?: number;
  lng?: number;
  alt?: number;
  dir?: number;
  speed?: number;
  v_speed?: number;
  squawk?: string;
  flight_number?: string;
  flight_icao?: string;
  flight_iata?: string;
  dep_icao?: string;
  dep_iata?: string;
  arr_icao?: string;
  arr_iata?: string;
  airline_icao?: string;
  airline_iata?: string;
  aircraft_icao?: string;
  status?: string;
}

type OpenSkyStateRow = [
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
];

interface AdsbBatch {
  items: AdsbAircraftRaw[];
  isMilFeed: boolean;
  provider: string;
}

let cachedLiveResult: { timestamp: number; data: FeedFetchResult<TrackedEntity> } | null = null;
let cachedOpenSkyStates: { timestamp: number; states: OpenSkyStateRow[] } | null = null;
let cachedAdsbLolMil: { timestamp: number; ac: AdsbAircraftRaw[] } | null = null;
let cachedAdsbLolLadd: { timestamp: number; ac: AdsbAircraftRaw[] } | null = null;
let openSkyInFlight: Promise<OpenSkyStateRow[] | null> | null = null;
let openSkyBackoffUntil = 0;
let openSkyTokenCache: { token: string; expiresAt: number; credKey: string } | null = null;
let asyncMergeListener: ((res: FeedFetchResult<TrackedEntity>) => void) | null = null;
let focusPoint: { lat: number; lon: number } = { lat: 38.7, lon: -9.1 };
let hubSweepInFlight = false;

// Preserve verified live aircraft across staggered hub sweeps (4-minute TTL)
const liveEntityPool = new Map<string, TrackedEntity>();

export function setAviationFocusPoint(lat: number, lon: number) {
  if (Number.isFinite(lat) && Number.isFinite(lon)) {
    focusPoint = { lat, lon };
  }
}

export function onAviationBackgroundMerge(cb: ((res: FeedFetchResult<TrackedEntity>) => void) | null) {
  asyncMergeListener = cb;
}

export function resetAviationCache() {
  cachedLiveResult = null;
  cachedOpenSkyStates = null;
  cachedAdsbLolMil = null;
  cachedAdsbLolLadd = null;
  openSkyBackoffUntil = 0;
  openSkyTokenCache = null;
  liveEntityPool.clear();
}

const DEG_TO_RAD = Math.PI / 180;

export function advanceAviationFleet(
  current: TrackedEntity[],
  dtSeconds = 4.0
): TrackedEntity[] {
  if (current.length === 0) return current;
  const now = Date.now();
  const out = new Array<TrackedEntity>(current.length);

  for (let i = 0; i < current.length; i++) {
    const ac = current[i];
    if (ac.status === 'STATIONARY' || ac.speed < 15 || now - ac.timestamp > 120_000) {
      out[i] = ac;
      continue;
    }

    const kmPerSec = (ac.speed * 1.852) / 3600;
    const distKm = Math.max(0.05, kmPerSec * dtSeconds);
    const radHdg = ac.heading * DEG_TO_RAD;
    const dLat = (distKm * Math.cos(radHdg)) / 111.32;
    const cosLat = Math.max(0.18, Math.cos(ac.lat * DEG_TO_RAD));
    const dLon = (distKm * Math.sin(radHdg)) / (111.32 * cosLat);

    let newLat = ac.lat + dLat;
    if (newLat > 78) newLat = 78;
    else if (newLat < -78) newLat = -78;

    let newLon = ac.lon + dLon;
    if (newLon > 180) newLon -= 360;
    else if (newLon < -180) newLon += 360;

    let nextTrail = ac.trail;
    if (ac.trail && ac.metadata.aircraftRole !== 'CIVIL') {
      nextTrail = [...ac.trail.slice(-12), [newLon, newLat]];
    }

    out[i] = {
      ...ac,
      lat: newLat,
      lon: newLon,
      trail: nextTrail,
    };
  }

  return out;
}

const delay = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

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

function extractAdsbArray(raw: unknown): AdsbAircraftRaw[] {
  if (!raw || typeof raw !== 'object') return [];
  const obj = raw as { ac?: AdsbAircraftRaw[]; aircraft?: AdsbAircraftRaw[] };
  if (Array.isArray(obj.ac)) return obj.ac;
  if (Array.isArray(obj.aircraft)) return obj.aircraft;
  return [];
}

async function getOpenSkyBearerToken(): Promise<string | null> {
  const { openskyClientId, openskyClientSecret } = getTrustedApiKeys();
  if (!openskyClientId || !openskyClientSecret) return null;

  const credKey = `${openskyClientId}:${openskyClientSecret}`;
  const now = Date.now();
  if (
    openSkyTokenCache &&
    openSkyTokenCache.credKey === credKey &&
    now < openSkyTokenCache.expiresAt - 30_000
  ) {
    return openSkyTokenCache.token;
  }

  try {
    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: openskyClientId,
      client_secret: openskyClientSecret,
    });
    const res = await fetchWithTimeout(OPENSKY_AUTH_URL, 8000, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!json.access_token) return null;
    openSkyTokenCache = {
      token: json.access_token,
      expiresAt: now + (json.expires_in ?? 1800) * 1000,
      credKey,
    };
    return json.access_token;
  } catch {
    return null;
  }
}

async function fetchOpenSkyStates(): Promise<OpenSkyStateRow[] | null> {
  const now = Date.now();
  if (cachedOpenSkyStates && now - cachedOpenSkyStates.timestamp < 90_000) {
    return cachedOpenSkyStates.states;
  }
  if (now < openSkyBackoffUntil) {
    return cachedOpenSkyStates?.states ?? null;
  }
  if (openSkyInFlight) {
    return openSkyInFlight;
  }

  openSkyInFlight = (async () => {
    try {
      const token = await getOpenSkyBearerToken();
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;

      const res = await fetchWithTimeout(OPENSKY_PROXY_URL, 11_000, { headers });
      if (!res.ok) {
        // Back off for 5 minutes on 429/503/ETIMEDOUT instead of spamming Vite proxy
        openSkyBackoffUntil = Date.now() + 300_000;
        return cachedOpenSkyStates?.states ?? null;
      }
      const ct = res.headers.get('content-type') ?? '';
      if (!ct.includes('json')) {
        openSkyBackoffUntil = Date.now() + 300_000;
        return cachedOpenSkyStates?.states ?? null;
      }
      const json = (await res.json()) as { states?: OpenSkyStateRow[] };
      const states = Array.isArray(json.states) ? json.states : [];
      if (states.length > 0) {
        cachedOpenSkyStates = { timestamp: Date.now(), states };
      }
      return states;
    } catch {
      openSkyBackoffUntil = Date.now() + 300_000;
      return cachedOpenSkyStates?.states ?? null;
    } finally {
      openSkyInFlight = null;
    }
  })();

  return openSkyInFlight;
}

function mergeIntoLivePool(params: {
  openSkyStates: OpenSkyStateRow[];
  adsbBatches: AdsbBatch[];
  airLabsFlights: AirLabsFlightRaw[];
  now: number;
}): TrackedEntity[] {
  const { openSkyStates, adsbBatches, airLabsFlights, now } = params;

  // Prune stale tracks older than 4.5 minutes
  for (const [hex, ent] of liveEntityPool) {
    if (now - ent.timestamp > 270_000) {
      liveEntityPool.delete(hex);
    }
  }

  for (let i = 0; i < openSkyStates.length; i++) {
    const s = openSkyStates[i];
    const hex = (s[0] ?? '').toLowerCase().trim();
    const lon = s[5];
    const lat = s[6];
    const onGround = Boolean(s[8]);
    if (!hex || onGround || lon === null || lat === null) continue;

    const rawCallsign = (s[1] ?? '').trim();
    const callsign = rawCallsign || `ICAO-${hex.toUpperCase()}`;
    const altM = Math.max(50, Math.round(s[7] ?? s[13] ?? 8500));
    const speedKts = Math.round((s[9] ?? 190) * 1.94384);
    const heading = Math.round(s[10] ?? 0);
    const openSkyCategory = typeof s[17] === 'number' ? s[17] : null;
    const role = classifyAircraftRole({ hex, callsign, openSkyCategory });
    const aviationKind = classifyAviationKind({ callsign, openSkyCategory });
    const emg = decodeEmergencySquawk(s[14]);

    const classification: EntityClassification =
      role === 'DRONE' ? 'GOV' : role === 'MIL' ? 'MIL' : 'CIVIL';

    const back = (heading + 180) % 360;
    const trail =
      role !== 'CIVIL' || emg
        ? [
            destinationPoint(lat, lon, back, 70),
            destinationPoint(lat, lon, back, 35),
            [lon, lat] as [number, number],
          ]
        : undefined;

    liveEntityPool.set(hex, {
      id: `ac-${hex}`,
      layer: 'aviation',
      callsign,
      subtitle: `${s[2] || 'Global'} · ${role === 'DRONE' ? 'UAV / DRONE' : role === 'MIL' ? 'MILITARY' : 'OpenSky ADS-B'}`,
      classification,
      severity: emg ? 'CRIT' : role === 'DRONE' ? 'CRIT' : role === 'MIL' ? 'ELEV' : 'INFO',
      status: emg ? 'CRITICAL' : role === 'CIVIL' ? 'ACTIVE' : 'ELEVATED',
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
        aviationKind,
        categoryCode: openSkyCategory ?? undefined,
        baroAltitudeM: altM,
        verticalRateMs: s[11] ?? 0,
        squawk: s[14] ?? 'N/A',
        emergencySquawk: emg?.code,
        emergencyLabel: emg?.label,
        provider: 'OpenSky Network',
      },
    });
  }

  for (const batch of adsbBatches) {
    for (const ac of batch.items) {
      const hex = (ac.hex ?? '').toLowerCase().trim();
      if (!hex || ac.lat === undefined || ac.lon === undefined) continue;
      if (ac.alt_baro === 'ground') continue;

      const existing = liveEntityPool.get(hex);
      const flightTrim = (ac.flight ?? '').trim();
      const regTrim = (ac.r ?? '').trim();
      const existingReal =
        existing?.callsign && !existing.callsign.startsWith('ICAO-')
          ? existing.callsign
          : '';
      const callsign = flightTrim || existingReal || regTrim || `ICAO-${hex.toUpperCase()}`;

      const role = classifyAircraftRole({
        hex,
        callsign,
        typeCode: ac.t,
        adsbCategory: ac.category,
        fromMilFeed: batch.isMilFeed,
        dbFlags: ac.dbFlags,
      });
      const aviationKind = classifyAviationKind({
        callsign,
        registration: regTrim || (existing?.metadata.registration as string | undefined),
        flightIata: existing?.metadata.flightIata as string | undefined,
        flightIcao: existing?.metadata.flightIcao as string | undefined,
        adsbCategory: ac.category ?? (existing?.metadata.adsbCategory as string | undefined),
      });

      const altFt =
        typeof ac.alt_baro === 'number'
          ? ac.alt_baro
          : typeof ac.alt_geom === 'number'
            ? ac.alt_geom
            : undefined;
      const altM =
        altFt !== undefined ? Math.max(50, Math.round(altFt * 0.3048)) : existing?.altitude ?? 8200;
      const speedKts = ac.gs !== undefined ? Math.round(ac.gs) : existing?.speed ?? 380;
      const heading = ac.track !== undefined ? Math.round(ac.track) : existing?.heading ?? 0;

      const squawk = ac.squawk ?? (existing?.metadata.squawk as string | undefined) ?? 'N/A';
      const emg = decodeEmergencySquawk(squawk);

      const back = (heading + 180) % 360;
      const trail =
        existing?.trail ??
        (role !== 'CIVIL' || emg
          ? [
              destinationPoint(ac.lat, ac.lon, back, 75),
              destinationPoint(ac.lat, ac.lon, back, 38),
              [ac.lon, ac.lat] as [number, number],
            ]
          : undefined);

      const classification: EntityClassification =
        role === 'DRONE' ? 'GOV' : role === 'MIL' ? 'MIL' : 'CIVIL';

      const typeLabel = [ac.desc || ac.t, ac.ownOp, regTrim ? `REG ${regTrim}` : undefined]
        .filter(Boolean)
        .join(' · ');

      const prevProvider = existing?.metadata.provider as string | undefined;
      const provider =
        prevProvider && !prevProvider.includes(batch.provider)
          ? `${prevProvider} + ${batch.provider}`
          : prevProvider ?? batch.provider;

      liveEntityPool.set(hex, {
        id: `ac-${hex}`,
        layer: 'aviation',
        callsign,
        subtitle: typeLabel || existing?.subtitle || `${role} · ${batch.provider}`,
        classification,
        severity: emg ? 'CRIT' : role === 'DRONE' ? 'CRIT' : role === 'MIL' ? 'ELEV' : 'INFO',
        status: emg ? 'CRITICAL' : role === 'CIVIL' ? 'ACTIVE' : 'ELEVATED',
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
          registration: regTrim || (existing?.metadata.registration as string | undefined),
          aircraftType: ac.t ?? (existing?.metadata.aircraftType as string | undefined),
          description: ac.desc ?? (existing?.metadata.description as string | undefined),
          operator: ac.ownOp ?? (existing?.metadata.operator as string | undefined),
          aircraftRole: role,
          aviationKind,
          adsbCategory: ac.category ?? undefined,
          squawk,
          emergencySquawk: emg?.code,
          emergencyLabel: emg?.label,
          baroAltitudeM: altM,
          velocityKts: speedKts,
          provider,
        },
      });
    }
  }

  for (const f of airLabsFlights) {
    const hex = (f.hex ?? '').toLowerCase().trim();
    if (!hex || typeof f.lat !== 'number' || typeof f.lng !== 'number') continue;
    if (f.status === 'landed') continue;

    const existing = liveEntityPool.get(hex);
    const callsign =
      (f.flight_iata ?? f.flight_icao ?? existing?.callsign ?? f.reg_number ?? '').trim() ||
      `ICAO-${hex.toUpperCase()}`;
    const route =
      f.dep_iata && f.arr_iata ? `${f.dep_iata} -> ${f.arr_iata}` : undefined;
    const altM = typeof f.alt === 'number' ? Math.max(50, Math.round(f.alt)) : existing?.altitude ?? 9500;
    const speedKts =
      typeof f.speed === 'number' ? Math.round(f.speed * 0.539957) : existing?.speed ?? 440;
    const heading = typeof f.dir === 'number' ? Math.round(f.dir) : existing?.heading ?? 0;

    liveEntityPool.set(hex, {
      id: `ac-${hex}`,
      layer: 'aviation',
      callsign,
      subtitle:
        [route, f.aircraft_icao, f.reg_number].filter(Boolean).join(' · ') ||
        existing?.subtitle ||
        'AirLabs Commercial ADS-B',
      classification: existing?.classification ?? 'CIVIL',
      severity: existing?.severity ?? 'INFO',
      status: existing?.status ?? 'ACTIVE',
      lat: f.lat,
      lon: f.lng,
      altitude: altM,
      heading,
      speed: speedKts,
      speedUnit: 'kts',
      trail: existing?.trail,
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
        registration: f.reg_number ?? existing?.metadata.registration,
        aircraftType: f.aircraft_icao ?? existing?.metadata.aircraftType,
        flightIata: f.flight_iata ?? undefined,
        flightIcao: f.flight_icao ?? undefined,
        route,
        aircraftRole: existing?.metadata.aircraftRole ?? 'CIVIL',
        aviationKind: classifyAviationKind({
          callsign,
          registration: f.reg_number ?? (existing?.metadata.registration as string | undefined),
          flightIata: f.flight_iata ?? undefined,
          flightIcao: f.flight_icao ?? undefined,
        }),
        squawk: f.squawk ?? existing?.metadata.squawk ?? 'N/A',
        baroAltitudeM: altM,
        velocityKts: speedKts,
        provider: existing ? `${existing.metadata.provider} + AirLabs` : 'AirLabs v9',
      },
    });
  }

  return Array.from(liveEntityPool.values());
}

function buildResultSummary(items: TrackedEntity[], latencyMs: number): FeedFetchResult<TrackedEntity> {
  const milCount = items.filter((a) => a.metadata.aircraftRole === 'MIL').length;
  const droneCount = items.filter((a) => a.metadata.aircraftRole === 'DRONE').length;
  const sourcesList = [
    cachedOpenSkyStates?.states.length ? 'OpenSky' : null,
    'adsb.fi',
    cachedAdsbLolMil?.ac.length ? 'adsb.lol' : null,
  ]
    .filter(Boolean)
    .join(' + ');

  return {
    items,
    source: 'LIVE',
    latencyMs,
    message: `${sourcesList} (${items.length.toLocaleString()} live · ${milCount} MIL · ${droneCount} UAV)`,
  };
}

export const aviationFeedAdapter: FeedAdapter<TrackedEntity> = {
  key: 'aviation',

  generateFallbackData(): TrackedEntity[] {
    return cachedLiveResult?.data.items ?? [];
  },

  async fetchLive(): Promise<FeedFetchResult<TrackedEntity>> {
    const now = Date.now();
    if (cachedLiveResult && now - cachedLiveResult.timestamp < 55_000) {
      return cachedLiveResult.data;
    }

    const started = performance.now();
    const { airlabsApiKey } = getTrustedApiKeys();

    // OpenSky runs asynchronously with 5-min backoff if unreachable (no Vite log spam)
    const openSkyPromise = fetchOpenSkyStates();

    // Cache adsb.lol /mil and /ladd for 3 minutes to respect its 500 req/day quota cleanly
    const lolMilPromise =
      cachedAdsbLolMil && now - cachedAdsbLolMil.timestamp < 180_000
        ? Promise.resolve(cachedAdsbLolMil.ac)
        : fetchJsonSafe(`${ADSB_LOL_BASE}/mil`, 7000).then((raw) => {
            const ac = extractAdsbArray(raw);
            if (ac.length > 0) cachedAdsbLolMil = { timestamp: Date.now(), ac };
            return ac;
          });

    const lolLaddPromise =
      cachedAdsbLolLadd && now - cachedAdsbLolLadd.timestamp < 180_000
        ? Promise.resolve(cachedAdsbLolLadd.ac)
        : fetchJsonSafe(`${ADSB_LOL_BASE}/ladd`, 7000).then((raw) => {
            const ac = extractAdsbArray(raw);
            if (ac.length > 0) cachedAdsbLolLadd = { timestamp: Date.now(), ac };
            return ac;
          });

    const airLabsPromise = airlabsApiKey
      ? fetchJsonSafe(`${AIRLABS_FLIGHTS_URL}?api_key=${encodeURIComponent(airlabsApiKey)}`, 9000).then(
          (raw) => ((raw as { response?: AirLabsFlightRaw[] } | null)?.response ?? [])
        )
      : Promise.resolve<AirLabsFlightRaw[]>([]);

    // Immediate first wave: adsb.fi MIL + adsb.lol MIL/LADD + first priority hub
    const [fiMilRaw, lolMilAc, lolLaddAc, firstHubRaw, airLabsFlights] = await Promise.all([
      fetchJsonSafe(`${ADSB_FI_BASE}/mil`, 7000),
      lolMilPromise,
      lolLaddPromise,
      fetchJsonSafe(
        `${ADSB_FI_BASE}/lat/${GLOBAL_ADSB_HUBS[0].lat}/lon/${GLOBAL_ADSB_HUBS[0].lon}/dist/${GLOBAL_ADSB_HUBS[0].distNm}`,
        7000
      ),
      airLabsPromise,
    ]);

    const quickOpenSky = await Promise.race([
      openSkyPromise,
      new Promise<OpenSkyStateRow[] | null>((resolve) =>
        window.setTimeout(() => resolve(cachedOpenSkyStates?.states ?? null), 800)
      ),
    ]);

    const items = mergeIntoLivePool({
      openSkyStates: quickOpenSky ?? [],
      adsbBatches: [
        { items: extractAdsbArray(fiMilRaw), isMilFeed: true, provider: 'adsb.fi MIL' },
        { items: lolMilAc, isMilFeed: true, provider: 'adsb.lol MIL' },
        { items: lolLaddAc, isMilFeed: false, provider: 'adsb.lol LADD' },
        { items: extractAdsbArray(firstHubRaw), isMilFeed: false, provider: 'adsb.fi' },
      ],
      airLabsFlights,
      now: Date.now(),
    });

    const latencyMs = Math.round(performance.now() - started);

    // Stagger remaining global adsb.fi hubs sequentially (~1.1s apart -> ZERO 429 rate limits!)
    if (!hubSweepInFlight) {
      hubSweepInFlight = true;
      void (async () => {
        try {
          const nearHub = GLOBAL_ADSB_HUBS.some(
            (h) => Math.hypot(h.lat - focusPoint.lat, h.lon - focusPoint.lon) < 2.6
          );
          const sweepTargets = [
            ...GLOBAL_ADSB_HUBS.slice(1),
            ...(nearHub
              ? []
              : [{ name: 'Viewport', lat: focusPoint.lat, lon: focusPoint.lon, distNm: 250 }]),
          ];

          for (let idx = 0; idx < sweepTargets.length; idx++) {
            await delay(1100);
            const hub = sweepTargets[idx];
            const raw = await fetchJsonSafe(
              `${ADSB_FI_BASE}/lat/${hub.lat}/lon/${hub.lon}/dist/${hub.distNm}`,
              7000
            );
            const batch = extractAdsbArray(raw);
            if (batch.length > 0) {
              const merged = mergeIntoLivePool({
                openSkyStates: [],
                adsbBatches: [{ items: batch, isMilFeed: false, provider: 'adsb.fi' }],
                airLabsFlights: [],
                now: Date.now(),
              });
              const updated = buildResultSummary(merged, Math.round(performance.now() - started));
              cachedLiveResult = { timestamp: Date.now(), data: updated };
              // Emit updates every 2 hubs (or on final hub) to keep map fluid without excessive churn
              if (idx % 2 === 1 || idx === sweepTargets.length - 1) {
                asyncMergeListener?.(updated);
              }
            }
          }
        } finally {
          hubSweepInFlight = false;
        }
      })();
    }

    if (!quickOpenSky) {
      void openSkyPromise.then((fullStates) => {
        if (!fullStates || fullStates.length === 0) return;
        const merged = mergeIntoLivePool({
          openSkyStates: fullStates,
          adsbBatches: [],
          airLabsFlights: [],
          now: Date.now(),
        });
        if (merged.length > 0) {
          const nextRes = buildResultSummary(merged, Math.round(performance.now() - started));
          cachedLiveResult = { timestamp: Date.now(), data: nextRes };
          asyncMergeListener?.(nextRes);
        }
      });
    }

    if (items.length > 0) {
      const result = buildResultSummary(items, latencyMs);
      cachedLiveResult = { timestamp: Date.now(), data: result };
      return result;
    }

    if (cachedLiveResult && cachedLiveResult.data.items.length > 0) {
      return {
        ...cachedLiveResult.data,
        source: 'DEGRADED',
        latencyMs,
        message: 'Live ADS-B refresh delayed — showing last verified snapshot',
      };
    }

    return {
      items: [],
      source: 'ERROR',
      latencyMs,
      message: 'Live ADS-B sources unavailable (adsb.fi / adsb.lol / OpenSky)',
    };
  },
};

export async function scanAirspaceSector(
  lat: number,
  lon: number,
  distNm = 250
): Promise<{ items: TrackedEntity[]; scannedCount: number; newlyAdded: number }> {
  const started = performance.now();
  const prevSize = liveEntityPool.size;
  const raw = await fetchJsonSafe(
    `${ADSB_FI_BASE}/lat/${lat.toFixed(2)}/lon/${lon.toFixed(2)}/dist/${Math.min(250, Math.max(25, Math.round(distNm)))}`,
    7500
  );
  const batch = extractAdsbArray(raw);
  const items = mergeIntoLivePool({
    openSkyStates: [],
    adsbBatches: [{ items: batch, isMilFeed: false, provider: 'adsb.fi SCAN' }],
    airLabsFlights: [],
    now: Date.now(),
  });
  const summary = buildResultSummary(items, Math.round(performance.now() - started));
  cachedLiveResult = { timestamp: Date.now(), data: summary };
  return {
    items,
    scannedCount: batch.length,
    newlyAdded: Math.max(0, liveEntityPool.size - prevSize),
  };
}

export async function lookupLiveAircraftGlobal(
  rawQuery: string
): Promise<{ match: TrackedEntity | null; items: TrackedEntity[] }> {
  const q = rawQuery.trim().toUpperCase();
  if (q.length < 3) {
    return { match: null, items: Array.from(liveEntityPool.values()) };
  }

  const started = performance.now();
  let batches: AdsbBatch[] = [];

  if (/^[0-9A-F]{6}$/.test(q)) {
    const raw = await fetchJsonSafe(`${ADSB_FI_BASE}/hex/${q.toLowerCase()}`, 6500);
    batches = [{ items: extractAdsbArray(raw), isMilFeed: false, provider: 'adsb.fi HEX' }];
  } else {
    const [csRaw, regRaw] = await Promise.all([
      fetchJsonSafe(`${ADSB_FI_BASE}/callsign/${encodeURIComponent(q)}`, 6500),
      fetchJsonSafe(`${ADSB_FI_BASE}/registration/${encodeURIComponent(q)}`, 6500),
    ]);
    const csAc = extractAdsbArray(csRaw);
    const regAc = extractAdsbArray(regRaw);
    batches = [
      { items: csAc, isMilFeed: false, provider: 'adsb.fi CALLSIGN' },
      { items: regAc, isMilFeed: false, provider: 'adsb.fi REG' },
    ];
  }

  const firstRaw = batches.flatMap((b) => b.items).find((a) => a.hex && a.lat !== undefined);
  const items = mergeIntoLivePool({
    openSkyStates: [],
    adsbBatches: batches,
    airLabsFlights: [],
    now: Date.now(),
  });
  const summary = buildResultSummary(items, Math.round(performance.now() - started));
  cachedLiveResult = { timestamp: Date.now(), data: summary };

  const matchHex = firstRaw?.hex?.toLowerCase().trim();
  const match =
    (matchHex ? items.find((e) => e.id === `ac-${matchHex}`) : undefined) ??
    items.find(
      (e) =>
        e.callsign.toUpperCase() === q ||
        String(e.metadata.registration ?? '').toUpperCase() === q ||
        String(e.metadata.icao24 ?? '').toUpperCase() === q
    ) ??
    null;

  return { match, items };
}
