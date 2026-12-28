import { fetchWithTimeout } from './feeds/types';

export interface AirportMetarRecord {
  icaoId: string;
  fltCat?: 'VFR' | 'MVFR' | 'IFR' | 'LIFR' | string;
  tempC?: number;
  wdir?: number | string;
  wspdKt?: number;
  visib?: string | number;
  altimHpa?: number;
  rawOb?: string;
}

export interface AirportMeta {
  icao: string;
  iata?: string;
  airport: string;
  countryCode?: string;
  regionName?: string;
  lat?: number;
  lon?: number;
  metar?: AirportMetarRecord | null;
}

export interface AircraftRegistryRecord {
  icao24: string;
  registration?: string;
  manufacturer?: string;
  icaoTypeCode?: string;
  aircraftModel?: string;
  registeredOwners?: string;
  operatorFlagCode?: string;
  routeCode?: string;
  originAirport?: AirportMeta | null;
  destAirport?: AirportMeta | null;
  source: string;
}

export interface SatelliteRegistryRecord {
  noradId: string;
  cosparId?: string;
  name?: string;
  altNames?: string;
  status?: string;
  launched?: string;
  countries?: string;
  operator?: string;
  website?: string;
  telemetryCount?: number;
  source: string;
}

const IS_DEV = import.meta.env.DEV;
const METAR_BASE = IS_DEV ? '/api/metar' : 'https://aviationweather.gov/api/data';
const HEXDB_BASE = IS_DEV ? '/api/hexdb' : 'https://hexdb.io/api/v1';
const ADSB_FI_BASE = IS_DEV ? '/api/adsb-fi' : 'https://opendata.adsb.fi/api/v2';
const SATNOGS_BASE = IS_DEV ? '/api/satnogs' : 'https://db.satnogs.org/api';

const aircraftCache = new Map<string, AircraftRegistryRecord>();
const airportCache = new Map<string, AirportMeta | null>();
const metarCache = new Map<string, { fetchedAt: number; data: AirportMetarRecord | null }>();
const satCache = new Map<string, SatelliteRegistryRecord>();

// ITU Maritime Identification Digits (first 3 digits of MMSI) -> Registered Flag State
const MMSI_MID_COUNTRIES: Record<string, string> = {
  '205': 'Belgium',
  '209': 'Cyprus',
  '210': 'Cyprus',
  '211': 'Germany',
  '212': 'Cyprus',
  '215': 'Malta',
  '218': 'Germany',
  '219': 'Denmark',
  '220': 'Denmark',
  '224': 'Spain',
  '226': 'France',
  '227': 'France',
  '228': 'France',
  '229': 'Malta',
  '230': 'Finland',
  '232': 'United Kingdom',
  '235': 'United Kingdom',
  '236': 'Gibraltar',
  '237': 'Greece',
  '239': 'Greece',
  '240': 'Greece',
  '241': 'Greece',
  '244': 'Netherlands',
  '245': 'Netherlands',
  '246': 'Netherlands',
  '247': 'Italy',
  '248': 'Malta',
  '249': 'Malta',
  '250': 'Ireland',
  '255': 'Madeira (Portugal)',
  '256': 'Malta',
  '257': 'Norway',
  '258': 'Norway',
  '259': 'Norway',
  '261': 'Poland',
  '263': 'Portugal',
  '265': 'Sweden',
  '266': 'Sweden',
  '271': 'Turkey',
  '273': 'Russia',
  '275': 'Latvia',
  '276': 'Estonia',
  '277': 'Lithuania',
  '303': 'Alaska (US)',
  '304': 'Antigua & Barbuda',
  '305': 'Antigua & Barbuda',
  '308': 'Bahamas',
  '309': 'Bahamas',
  '310': 'Bermuda',
  '311': 'Bahamas',
  '312': 'Belize',
  '314': 'Barbados',
  '316': 'Canada',
  '319': 'Cayman Islands',
  '338': 'United States',
  '351': 'Panama',
  '352': 'Panama',
  '353': 'Panama',
  '354': 'Panama',
  '355': 'Panama',
  '356': 'Panama',
  '357': 'Panama',
  '366': 'United States',
  '367': 'United States',
  '368': 'United States',
  '369': 'United States',
  '370': 'Panama',
  '371': 'Panama',
  '372': 'Panama',
  '373': 'Panama',
  '374': 'Panama',
  '412': 'China',
  '413': 'China',
  '414': 'China',
  '416': 'Taiwan',
  '419': 'India',
  '431': 'Japan',
  '432': 'Japan',
  '440': 'South Korea',
  '441': 'South Korea',
  '477': 'Hong Kong',
  '503': 'Australia',
  '525': 'Indonesia',
  '533': 'Malaysia',
  '538': 'Marshall Islands',
  '548': 'Philippines',
  '563': 'Singapore',
  '564': 'Singapore',
  '565': 'Singapore',
  '566': 'Singapore',
  '636': 'Liberia',
  '637': 'Liberia',
};

export function decodeMmsiFlagState(mmsi?: string): string | null {
  if (!mmsi) return null;
  const digits = mmsi.replace(/\D/g, '');
  if (digits.length < 3) return null;
  return MMSI_MID_COUNTRIES[digits.slice(0, 3)] ?? null;
}

export function formatCosparFromTle(tleLine1?: string): string | undefined {
  if (!tleLine1 || tleLine1.length < 17) return undefined;
  const raw = tleLine1.slice(9, 17).trim();
  if (raw.length < 5) return undefined;
  const yy = Number(raw.slice(0, 2));
  if (Number.isNaN(yy)) return undefined;
  const year = yy >= 57 ? 1900 + yy : 2000 + yy;
  return `${year}-${raw.slice(2)}`;
}

async function fetchJsonChecked<T>(url: string, timeoutMs = 6000): Promise<T | null> {
  try {
    const res = await fetchWithTimeout(url, timeoutMs);
    if (!res.ok) return null;
    const ct = res.headers.get('content-type') ?? '';
    if (!ct.includes('json')) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export async function fetchAirportMetars(icaos: string[]): Promise<Record<string, AirportMetarRecord>> {
  const clean = Array.from(
    new Set(icaos.map((c) => c.trim().toUpperCase()).filter((c) => /^[A-Z0-9]{4}$/.test(c)))
  );
  if (clean.length === 0) return {};

  const now = Date.now();
  const out: Record<string, AirportMetarRecord> = {};
  const missing: string[] = [];

  for (const id of clean) {
    const cached = metarCache.get(id);
    if (cached && now - cached.fetchedAt < 5 * 60_000) {
      if (cached.data) out[id] = cached.data;
    } else {
      missing.push(id);
    }
  }

  if (missing.length > 0) {
    const url = `${METAR_BASE}/metar?ids=${encodeURIComponent(missing.join(','))}&format=json`;
    const rows = await fetchJsonChecked<
      Array<{
        icaoId?: string;
        fltCat?: string;
        temp?: number;
        wdir?: number | string;
        wspd?: number;
        visib?: string | number;
        altim?: number;
        rawOb?: string;
      }>
    >(url, 5500);

    const seen = new Set<string>();
    if (Array.isArray(rows)) {
      for (const r of rows) {
        const id = r.icaoId?.trim().toUpperCase();
        if (!id) continue;
        seen.add(id);
        const rec: AirportMetarRecord = {
          icaoId: id,
          fltCat: r.fltCat,
          tempC: typeof r.temp === 'number' ? r.temp : undefined,
          wdir: r.wdir,
          wspdKt: typeof r.wspd === 'number' ? r.wspd : undefined,
          visib: r.visib,
          altimHpa: typeof r.altim === 'number' ? Math.round(r.altim) : undefined,
          rawOb: r.rawOb,
        };
        metarCache.set(id, { fetchedAt: now, data: rec });
        out[id] = rec;
      }
    }
    for (const id of missing) {
      if (!seen.has(id)) {
        metarCache.set(id, { fetchedAt: now, data: null });
      }
    }
  }

  return out;
}

export async function fetchAirportMeta(icao: string): Promise<AirportMeta | null> {
  const code = icao.trim().toUpperCase();
  if (!/^[A-Z0-9]{4}$/.test(code)) return null;
  if (airportCache.has(code)) return airportCache.get(code) ?? null;

  const data = await fetchJsonChecked<{
    icao?: string;
    iata?: string;
    airport?: string;
    country_code?: string;
    region_name?: string;
    latitude?: number;
    longitude?: number;
  }>(`${HEXDB_BASE}/airport/icao/${encodeURIComponent(code)}`, 5000);

  if (!data || !data.airport) {
    airportCache.set(code, null);
    return null;
  }

  const parsed: AirportMeta = {
    icao: data.icao ?? code,
    iata: data.iata || undefined,
    airport: data.airport,
    countryCode: data.country_code || undefined,
    regionName: data.region_name || undefined,
    lat: typeof data.latitude === 'number' ? data.latitude : undefined,
    lon: typeof data.longitude === 'number' ? data.longitude : undefined,
  };
  airportCache.set(code, parsed);
  return parsed;
}

export async function fetchAirportBriefing(
  icao: string
): Promise<AirportMeta | null> {
  const code = icao.trim().toUpperCase();
  if (!/^[A-Z0-9]{4}$/.test(code)) return null;
  const [meta, metars] = await Promise.all([
    fetchAirportMeta(code),
    fetchAirportMetars([code]),
  ]);
  if (!meta) return null;
  return { ...meta, metar: metars[meta.icao] ?? null };
}

export async function fetchAircraftRegistry(
  icao24: string,
  callsign?: string
): Promise<AircraftRegistryRecord | null> {
  const hex = icao24.trim().toLowerCase();
  if (!hex) return null;

  const cs = callsign?.trim().toUpperCase() ?? '';
  const cacheKey = `${hex}:${cs}`;
  const cached = aircraftCache.get(cacheKey);
  if (cached) return cached;

  const hexPromise = fetchJsonChecked<{
    ModeS?: string;
    Registration?: string;
    Manufacturer?: string;
    ICAOTypeCode?: string;
    Type?: string;
    RegisteredOwners?: string;
    OperatorFlagCode?: string;
  }>(`${HEXDB_BASE}/aircraft/${encodeURIComponent(hex)}`, 6000);

  const routePromise =
    cs && !cs.startsWith('ICAO-')
      ? fetchJsonChecked<{ route?: string }>(
          `${HEXDB_BASE}/route/icao/${encodeURIComponent(cs)}`,
          5000
        )
      : Promise.resolve(null);

  const [hexData, routeData] = await Promise.all([hexPromise, routePromise]);

  let reg = hexData?.Registration?.trim() || undefined;
  let mfg = hexData?.Manufacturer?.trim() || undefined;
  let typeCode = hexData?.ICAOTypeCode?.trim() || undefined;
  let model = hexData?.Type?.trim() || undefined;
  let owner = hexData?.RegisteredOwners?.trim() || undefined;
  let opCode = hexData?.OperatorFlagCode?.trim() || undefined;
  let source = hexData ? 'HexDB ICAO24 Registry' : '';

  // Supplement from adsb.fi hex registry if HexDB lacked fields
  if (!reg || !model || !owner) {
    const fiData = await fetchJsonChecked<{
      aircraft?: Array<{ r?: string; t?: string; desc?: string; ownOp?: string }>;
      ac?: Array<{ r?: string; t?: string; desc?: string; ownOp?: string }>;
    }>(`${ADSB_FI_BASE}/hex/${encodeURIComponent(hex)}`, 5000);
    const fiAc = (fiData?.aircraft ?? fiData?.ac ?? [])[0];
    if (fiAc) {
      reg = reg || fiAc.r?.trim() || undefined;
      typeCode = typeCode || fiAc.t?.trim() || undefined;
      model = model || fiAc.desc?.trim() || undefined;
      owner = owner || fiAc.ownOp?.trim() || undefined;
      source = source ? `${source} + adsb.fi` : 'adsb.fi Registry';
    }
  }

  let routeCode: string | undefined;
  let originAirport: AirportMeta | null = null;
  let destAirport: AirportMeta | null = null;

  if (routeData?.route && routeData.route.includes('-')) {
    routeCode = routeData.route.trim().toUpperCase();
    const [orig, dest] = routeCode.split('-');
    if (orig && dest) {
      const [oMeta, dMeta, metars] = await Promise.all([
        fetchAirportMeta(orig),
        fetchAirportMeta(dest),
        fetchAirportMetars([orig, dest]),
      ]);
      originAirport = oMeta ? { ...oMeta, metar: metars[oMeta.icao] ?? null } : null;
      destAirport = dMeta ? { ...dMeta, metar: metars[dMeta.icao] ?? null } : null;
    }
  }

  if (!reg && !mfg && !typeCode && !model && !owner && !routeCode) {
    return null;
  }

  const record: AircraftRegistryRecord = {
    icao24: hex.toUpperCase(),
    registration: reg,
    manufacturer: mfg,
    icaoTypeCode: typeCode,
    aircraftModel: model,
    registeredOwners: owner,
    operatorFlagCode: opCode,
    routeCode,
    originAirport,
    destAirport,
    source: source || 'HexDB Route DB',
  };
  aircraftCache.set(cacheKey, record);
  return record;
}

export async function fetchSatelliteRegistry(
  noradId: string,
  tleLine1?: string
): Promise<SatelliteRegistryRecord | null> {
  const id = noradId.trim();
  if (!id) return null;

  const cached = satCache.get(id);
  if (cached) return cached;

  const cosparId = formatCosparFromTle(tleLine1);

  const satnogsList = await fetchJsonChecked<
    Array<{
      norad_cat_id?: number;
      name?: string;
      names?: string;
      status?: string;
      launched?: string | null;
      countries?: string;
      operator?: string;
      website?: string;
      telemetries?: unknown[];
    }>
  >(`${SATNOGS_BASE}/satellites/?norad_cat_id=${encodeURIComponent(id)}&format=json`, 6500);

  const item = Array.isArray(satnogsList) ? satnogsList[0] : undefined;

  const record: SatelliteRegistryRecord = {
    noradId: id,
    cosparId,
    name: item?.name || undefined,
    altNames: item?.names || undefined,
    status: item?.status || undefined,
    launched: item?.launched ? item.launched.slice(0, 10) : undefined,
    countries: item?.countries || undefined,
    operator: item?.operator && item.operator !== 'None' ? item.operator : undefined,
    website: item?.website || undefined,
    telemetryCount: Array.isArray(item?.telemetries) ? item.telemetries.length : undefined,
    source: item ? 'SatNOGS + NORAD Catalog' : 'NORAD TLE Designator',
  };

  satCache.set(id, record);
  return record;
}
