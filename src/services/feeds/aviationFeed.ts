import { getTrustedApiKeys } from '../apiConfig';
import type { EntityClassification, TrackedEntity } from '../../types/osint';
import { destinationPoint } from '../../utils/geo';
import { fetchWithTimeout, type FeedAdapter, type FeedFetchResult } from './types';

export type AircraftRole = 'CIVIL' | 'MIL' | 'DRONE';

const OPENSKY_PROXY_URL = '/api/opensky/states/all?extended=1';
const OPENSKY_AUTH_URL =
  '/api/opensky-auth/auth/realms/opensky-network/protocol/openid-connect/token';
const ADSB_LOL_BASE = '/api/adsb-lol';
const ADSB_FI_BASE = '/api/adsb-fi';
const AIRLABS_FLIGHTS_URL = '/api/airlabs/flights';

// Strategic global airspace hubs alternating cleanly between adsb.fi & adsb.lol (~1.8s load)
const GLOBAL_ADSB_HUBS: ReadonlyArray<{
  name: string;
  lat: number;
  lon: number;
  distNm: number;
  source: 'fi' | 'lol';
}> = [
  { name: 'Iberia/Lisbon', lat: 39.2, lon: -7.5, distNm: 250, source: 'lol' },
  { name: 'London/UK', lat: 51.5, lon: -0.5, distNm: 250, source: 'fi' },
  { name: 'Frankfurt/EU', lat: 50.0, lon: 8.6, distNm: 250, source: 'lol' },
  { name: 'Istanbul/EMed', lat: 41.0, lon: 29.0, distNm: 250, source: 'fi' },
  { name: 'NewYork/USEast', lat: 40.7, lon: -74.0, distNm: 250, source: 'fi' },
  { name: 'Chicago/Midwest', lat: 41.9, lon: -87.9, distNm: 250, source: 'lol' },
  { name: 'Miami/Caribbean', lat: 25.8, lon: -80.3, distNm: 250, source: 'fi' },
  { name: 'LosAngeles/USWest', lat: 34.0, lon: -118.2, distNm: 250, source: 'lol' },
  { name: 'SaoPaulo/LatAm', lat: -23.5, lon: -46.6, distNm: 250, source: 'fi' },
  { name: 'Dubai/Gulf', lat: 25.2, lon: 55.3, distNm: 250, source: 'fi' },
  { name: 'Delhi/NorthIndia', lat: 28.6, lon: 77.2, distNm: 250, source: 'fi' },
  { name: 'Mumbai/WestIndia', lat: 19.1, lon: 72.9, distNm: 250, source: 'lol' },
  { name: 'Bengaluru/SouthIndia', lat: 13.0, lon: 77.6, distNm: 250, source: 'fi' },
  { name: 'Singapore/SEA', lat: 1.4, lon: 103.9, distNm: 250, source: 'lol' },
  { name: 'Tokyo/EastAsia', lat: 35.6, lon: 139.8, distNm: 250, source: 'lol' },
  { name: 'Sydney/Oceania', lat: -33.9, lon: 151.2, distNm: 250, source: 'fi' },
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

let cachedLiveResult: { timestamp: number; data: FeedFetchResult<TrackedEntity> } | null = null;
let cachedOpenSkyStates: { timestamp: number; states: OpenSkyStateRow[] } | null = null;
let openSkyInFlight: Promise<OpenSkyStateRow[] | null> | null = null;
let openSkyRateLimitedUntil = 0;
let openSkyTokenCache: { token: string; expiresAt: number; credKey: string } | null = null;
let asyncMergeListener: ((res: FeedFetchResult<TrackedEntity>) => void) | null = null;
let focusPoint: { lat: number; lon: number } = { lat: 38.7, lon: -9.1 };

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
  openSkyRateLimitedUntil = 0;
  openSkyTokenCache = null;
}

const DEG_TO_RAD = Math.PI / 180;

export function advanceAviationFleet(
  current: TrackedEntity[],
  dtSeconds = 2.2
): TrackedEntity[] {
  if (current.length === 0) return current;
  const now = Date.now();
  const out = new Array<TrackedEntity>(current.length);

  for (let i = 0; i < current.length; i++) {
    const ac = current[i];
    if (ac.status === 'STATIONARY' || ac.speed < 15) {
      out[i] = ac;
      continue;
    }

    // Clamp kinematic extrapolation max age to 90s since last real transponder fix
    if (now - ac.timestamp > 90_000) {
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
  if (cachedOpenSkyStates && now - cachedOpenSkyStates.timestamp < 55_000) {
    return cachedOpenSkyStates.states;
  }
  if (now < openSkyRateLimitedUntil) {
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

      const res = await fetchWithTimeout(OPENSKY_PROXY_URL, 26_000, { headers });
      if (res.status === 429) {
        openSkyRateLimitedUntil = Date.now() + 120_000;
        return cachedOpenSkyStates?.states ?? null;
      }
      if (!res.ok) return cachedOpenSkyStates?.states ?? null;
      const ct = res.headers.get('content-type') ?? '';
      if (!ct.includes('json')) return cachedOpenSkyStates?.states ?? null;
      const json = (await res.json()) as { states?: OpenSkyStateRow[] };
      const states = Array.isArray(json.states) ? json.states : [];
      if (states.length > 0) {
        cachedOpenSkyStates = { timestamp: Date.now(), states };
      }
      return states;
    } catch {
      return cachedOpenSkyStates?.states ?? null;
    } finally {
      openSkyInFlight = null;
    }
  })();

  return openSkyInFlight;
}

function buildMergedAircraftMap(params: {
  openSkyStates: OpenSkyStateRow[];
  adsbBatches: Array<{ items: AdsbAircraftRaw[]; isMilFeed: boolean; provider: string }>;
  airLabsFlights: AirLabsFlightRaw[];
  now: number;
}): TrackedEntity[] {
  const { openSkyStates, adsbBatches, airLabsFlights, now } = params;
  const byHex = new Map<string, TrackedEntity>();

  // 1. Ingest OpenSky global airborne state vectors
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

  // 2. Merge & enrich with adsb.fi & adsb.lol (real registration, ICAO aircraft type, description)
  for (const batch of adsbBatches) {
    for (const ac of batch.items) {
      const hex = (ac.hex ?? '').toLowerCase().trim();
      if (!hex || ac.lat === undefined || ac.lon === undefined) continue;
      if (ac.alt_baro === 'ground') continue;

      const existing = byHex.get(hex);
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

      const typeLabel = [ac.desc || ac.t, ac.ownOp, regTrim ? `REG ${regTrim}` : undefined]
        .filter(Boolean)
        .join(' · ');

      const prevProvider = existing?.metadata.provider as string | undefined;
      const provider =
        prevProvider && !prevProvider.includes(batch.provider)
          ? `${prevProvider} + ${batch.provider}`
          : prevProvider ?? batch.provider;

      byHex.set(hex, {
        id: `ac-${hex}`,
        layer: 'aviation',
        callsign,
        subtitle: typeLabel || existing?.subtitle || `${role} · ${batch.provider}`,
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
          registration: regTrim || (existing?.metadata.registration as string | undefined),
          aircraftType: ac.t ?? (existing?.metadata.aircraftType as string | undefined),
          description: ac.desc ?? (existing?.metadata.description as string | undefined),
          operator: ac.ownOp ?? (existing?.metadata.operator as string | undefined),
          aircraftRole: role,
          adsbCategory: ac.category ?? undefined,
          squawk: ac.squawk ?? existing?.metadata.squawk ?? 'N/A',
          baroAltitudeM: altM,
          velocityKts: speedKts,
          provider,
        },
      });
    }
  }

  // 3. Optional AirLabs API enrichment (commercial IATA flight numbers + origin/destination pairs)
  for (const f of airLabsFlights) {
    const hex = (f.hex ?? '').toLowerCase().trim();
    if (!hex || typeof f.lat !== 'number' || typeof f.lng !== 'number') continue;
    if (f.status === 'landed') continue;

    const existing = byHex.get(hex);
    const callsign =
      (f.flight_iata ?? f.flight_icao ?? existing?.callsign ?? f.reg_number ?? '').trim() ||
      `ICAO-${hex.toUpperCase()}`;
    const route =
      f.dep_iata && f.arr_iata ? `${f.dep_iata} -> ${f.arr_iata}` : undefined;
    const altM = typeof f.alt === 'number' ? Math.max(50, Math.round(f.alt)) : existing?.altitude ?? 9500;
    const speedKts =
      typeof f.speed === 'number' ? Math.round(f.speed * 0.539957) : existing?.speed ?? 440;
    const heading = typeof f.dir === 'number' ? Math.round(f.dir) : existing?.heading ?? 0;

    byHex.set(hex, {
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
        squawk: f.squawk ?? existing?.metadata.squawk ?? 'N/A',
        baroAltitudeM: altM,
        velocityKts: speedKts,
        provider: existing ? `${existing.metadata.provider} + AirLabs` : 'AirLabs v9',
      },
    });
  }

  return Array.from(byHex.values());
}

export const aviationFeedAdapter: FeedAdapter<TrackedEntity> = {
  key: 'aviation',

  // Strict live-source policy: never synthesize made-up flight names or corridors
  generateFallbackData(): TrackedEntity[] {
    return cachedLiveResult?.data.items ?? [];
  },

  async fetchLive(): Promise<FeedFetchResult<TrackedEntity>> {
    const now = Date.now();
    if (cachedLiveResult && now - cachedLiveResult.timestamp < 36_000) {
      return cachedLiveResult.data;
    }

    const started = performance.now();
    const { airlabsApiKey } = getTrustedApiKeys();

    // Start OpenSky global fetch concurrently (non-blocking if OpenSky is slow, merges on arrival)
    const openSkyPromise = fetchOpenSkyStates();

    // Query fast live exchanges + global hubs + active map focus sector (~1.5s response)
    const hubRequests = GLOBAL_ADSB_HUBS.map((hub) => {
      const base = hub.source === 'fi' ? ADSB_FI_BASE : ADSB_LOL_BASE;
      const label = hub.source === 'fi' ? 'adsb.fi' : 'adsb.lol';
      return fetchJsonSafe(`${base}/lat/${hub.lat}/lon/${hub.lon}/dist/${hub.distNm}`, 7000).then(
        (raw) => ({ items: extractAdsbArray(raw), isMilFeed: false, provider: label })
      );
    });

    const nearExistingHub = GLOBAL_ADSB_HUBS.some(
      (h) => Math.hypot(h.lat - focusPoint.lat, h.lon - focusPoint.lon) < 2.6
    );
    const viewportFocusPromise = nearExistingHub
      ? Promise.resolve({ items: [] as AdsbAircraftRaw[], isMilFeed: false, provider: 'adsb.lol' })
      : fetchJsonSafe(
          `${ADSB_LOL_BASE}/lat/${focusPoint.lat.toFixed(2)}/lon/${focusPoint.lon.toFixed(2)}/dist/250`,
          6500
        ).then((raw) => ({ items: extractAdsbArray(raw), isMilFeed: false, provider: 'adsb.lol' }));

    const airLabsPromise = airlabsApiKey
      ? fetchJsonSafe(`${AIRLABS_FLIGHTS_URL}?api_key=${encodeURIComponent(airlabsApiKey)}`, 9000).then(
          (raw) => ((raw as { response?: AirLabsFlightRaw[] } | null)?.response ?? [])
        )
      : Promise.resolve<AirLabsFlightRaw[]>([]);

    const fastBatches = await Promise.all([
      fetchJsonSafe(`${ADSB_FI_BASE}/mil`, 7000).then((raw) => ({
        items: extractAdsbArray(raw),
        isMilFeed: true,
        provider: 'adsb.fi MIL',
      })),
      fetchJsonSafe(`${ADSB_LOL_BASE}/mil`, 7000).then((raw) => ({
        items: extractAdsbArray(raw),
        isMilFeed: true,
        provider: 'adsb.lol MIL',
      })),
      fetchJsonSafe(`${ADSB_LOL_BASE}/ladd`, 7000).then((raw) => ({
        items: extractAdsbArray(raw),
        isMilFeed: false,
        provider: 'adsb.lol LADD',
      })),
      viewportFocusPromise,
      ...hubRequests,
    ]);

    const airLabsFlights = await airLabsPromise;

    // Wait briefly (up to 1.2s) in case cached/fast OpenSky already resolved
    const quickOpenSky = await Promise.race([
      openSkyPromise,
      new Promise<OpenSkyStateRow[] | null>((resolve) =>
        window.setTimeout(() => resolve(cachedOpenSkyStates?.states ?? null), 1200)
      ),
    ]);

    const items = buildMergedAircraftMap({
      openSkyStates: quickOpenSky ?? [],
      adsbBatches: fastBatches,
      airLabsFlights,
      now: Date.now(),
    });

    const latencyMs = Math.round(performance.now() - started);

    // If OpenSky is still downloading in the background, merge its 10k+ flights once ready
    if (!quickOpenSky) {
      void openSkyPromise.then((fullStates) => {
        if (!fullStates || fullStates.length === 0) return;
        const merged = buildMergedAircraftMap({
          openSkyStates: fullStates,
          adsbBatches: fastBatches,
          airLabsFlights,
          now: Date.now(),
        });
        if (merged.length > 0) {
          const milCount = merged.filter((a) => a.metadata.aircraftRole === 'MIL').length;
          const droneCount = merged.filter((a) => a.metadata.aircraftRole === 'DRONE').length;
          const nextRes: FeedFetchResult<TrackedEntity> = {
            items: merged,
            source: 'LIVE',
            latencyMs: Math.round(performance.now() - started),
            message: `OpenSky + adsb.fi + adsb.lol (${merged.length.toLocaleString()} live · ${milCount} MIL · ${droneCount} UAV)`,
          };
          cachedLiveResult = { timestamp: Date.now(), data: nextRes };
          asyncMergeListener?.(nextRes);
        }
      });
    }

    if (items.length > 0) {
      const milCount = items.filter((a) => a.metadata.aircraftRole === 'MIL').length;
      const droneCount = items.filter((a) => a.metadata.aircraftRole === 'DRONE').length;
      const sourcesList = [
        quickOpenSky?.length ? 'OpenSky' : null,
        'adsb.fi',
        'adsb.lol',
        airLabsFlights.length ? 'AirLabs' : null,
      ]
        .filter(Boolean)
        .join(' + ');

      const result: FeedFetchResult<TrackedEntity> = {
        items,
        source: 'LIVE',
        latencyMs,
        message: `${sourcesList} (${items.length.toLocaleString()} live · ${milCount} MIL · ${droneCount} UAV)`,
      };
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
