import { getTrustedApiKeys } from '../apiConfig';
import type { EntityClassification, TrackedEntity } from '../../types/osint';
import { fetchWithTimeout, type FeedAdapter, type FeedFetchResult } from './types';

const DIGITRAFFIC_DIRECT_LOC = 'https://meri.digitraffic.fi/api/ais/v1/locations';
const DIGITRAFFIC_DIRECT_VESSELS = 'https://meri.digitraffic.fi/api/ais/v1/vessels';
const DIGITRAFFIC_PROXY_LOC = '/api/digitraffic/locations';
const DIGITRAFFIC_PROXY_VESSELS = '/api/digitraffic/vessels';
const getAisStreamProxyUrl = () => {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/api/aisstream`;
};
const MAX_AISSTREAM_VESSELS = 4000;

async function fetchDigitrafficJson<T>(
  directUrl: string,
  proxyUrl: string,
  timeoutMs: number
): Promise<T | null> {
  const headers = { 'Digitraffic-User': 'BlackwireOSINT/1.0' };

  const attempt = async (url: string): Promise<T | null> => {
    try {
      const res = await fetchWithTimeout(url, timeoutMs, { headers });
      if (!res.ok) return null;
      const ct = res.headers.get('content-type') ?? '';
      if (!ct.includes('json')) return null;
      return (await res.json()) as T;
    } catch {
      return null;
    }
  };

  // Try CORS-open Digitraffic directly first, fallback to Vite dev proxy only in dev mode
  return (await attempt(directUrl)) ?? (import.meta.env.DEV ? await attempt(proxyUrl) : null);
}

interface DigitrafficLocFeature {
  mmsi: number;
  geometry?: { coordinates?: [number, number] };
  properties?: {
    sog?: number;
    cog?: number;
    navStat?: number;
    heading?: number;
    timestampExternal?: number;
  };
}

interface DigitrafficVesselMeta {
  mmsi: number;
  name?: string;
  callSign?: string;
  destination?: string;
  draught?: number;
  imo?: number;
  shipType?: number;
}

interface AisStreamMessage {
  MessageType?: string;
  MetaData?: {
    MMSI?: number;
    ShipName?: string;
    latitude?: number;
    longitude?: number;
    time_utc?: string;
  };
  Message?: {
    PositionReport?: {
      Cog?: number;
      Sog?: number;
      TrueHeading?: number;
      NavigationalStatus?: number;
    };
    ShipStaticData?: {
      Name?: string;
      CallSign?: string;
      Destination?: string;
      ImoNumber?: number;
      Type?: number;
      MaximumStaticDraught?: number;
    };
  };
}

function decodeAisShipType(code?: number): {
  kind: string;
  classification: EntityClassification;
} {
  if (!code) return { kind: 'AIS Vessel', classification: 'CIVIL' };
  if (code === 35) return { kind: 'Naval / Military Ops', classification: 'MIL' };
  if (code >= 50 && code <= 59) return { kind: 'SAR / Patrol / Tug', classification: 'GOV' };
  if (code >= 80 && code <= 89) return { kind: 'Oil / Chemical Tanker', classification: 'INFRA' };
  if (code >= 70 && code <= 79) return { kind: 'Cargo / Container Ship', classification: 'CIVIL' };
  if (code >= 60 && code <= 69) return { kind: 'Passenger / Ro-Pax', classification: 'CIVIL' };
  if (code === 30) return { kind: 'Commercial Fishing', classification: 'CIVIL' };
  return { kind: `AIS Vessel (Type ${code})`, classification: 'CIVIL' };
}

const DEG_TO_RAD = Math.PI / 180;

export function advanceMaritimeFleet(
  current: TrackedEntity[],
  dtSeconds = 4.0
): TrackedEntity[] {
  if (current.length === 0) return current;
  const now = Date.now();
  const out = new Array<TrackedEntity>(current.length);

  for (let i = 0; i < current.length; i++) {
    const v = current[i];
    if (v.status === 'STATIONARY' || v.speed < 0.4 || now - v.timestamp > 120_000) {
      out[i] = v;
      continue;
    }

    const distKm = Math.max(0.015, ((v.speed * 1.852) / 3600) * dtSeconds);
    const radHdg = v.heading * DEG_TO_RAD;
    const dLat = (distKm * Math.cos(radHdg)) / 111.32;
    const cosLat = Math.max(0.18, Math.cos(v.lat * DEG_TO_RAD));
    const dLon = (distKm * Math.sin(radHdg)) / (111.32 * cosLat);

    let newLon = v.lon + dLon;
    if (newLon > 180) newLon -= 360;
    else if (newLon < -180) newLon += 360;

    out[i] = {
      ...v,
      lat: v.lat + dLat,
      lon: newLon,
    };
  }

  return out;
}

// Live AISStream WebSocket state (active when VITE_AISSTREAM_API_KEY or UI key is provided)
let aisSocket: WebSocket | null = null;
let aisSocketKey = '';
const aisStreamVessels = new Map<string, TrackedEntity>();
const aisStaticMeta = new Map<
  string,
  { name?: string; callSign?: string; destination?: string; imo?: number; shipType?: number; draught?: number }
>();

let cachedMaritimeResult: { timestamp: number; data: FeedFetchResult<TrackedEntity> } | null = null;

export function syncMaritimeStreamConnection() {
  const apiKey = getTrustedApiKeys().aisstreamApiKey;
  if (!apiKey) {
    if (aisSocket) {
      aisSocket.close();
      aisSocket = null;
      aisSocketKey = '';
    }
    return;
  }

  if (aisSocket && aisSocketKey === apiKey && aisSocket.readyState <= WebSocket.OPEN) {
    return;
  }

  if (aisSocket) {
    aisSocket.close();
    aisSocket = null;
  }

  aisSocketKey = apiKey;
  try {
    const ws = new WebSocket(getAisStreamProxyUrl());
    aisSocket = ws;

    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          APIKey: apiKey,
          BoundingBoxes: [
            [
              [-90, -180],
              [90, 180],
            ],
          ],
          FilterMessageTypes: ['PositionReport', 'ShipStaticData'],
        })
      );
    };

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as AisStreamMessage;
        const mmsiNum = msg.MetaData?.MMSI;
        if (!mmsiNum) return;
        const mmsi = String(mmsiNum);
        const now = Date.now();

        if (msg.MessageType === 'ShipStaticData' && msg.Message?.ShipStaticData) {
          const sd = msg.Message.ShipStaticData;
          aisStaticMeta.set(mmsi, {
            name: sd.Name?.trim() || msg.MetaData?.ShipName?.trim(),
            callSign: sd.CallSign?.trim(),
            destination: sd.Destination?.trim(),
            imo: sd.ImoNumber,
            shipType: sd.Type,
            draught: sd.MaximumStaticDraught,
          });
        }

        const pr = msg.Message?.PositionReport;
        const lat = msg.MetaData?.latitude;
        const lon = msg.MetaData?.longitude;
        if (!pr || typeof lat !== 'number' || typeof lon !== 'number') return;
        if (Math.abs(lat) > 85 || Math.abs(lon) > 180 || (lat === 0 && lon === 0)) return;

        const meta = aisStaticMeta.get(mmsi);
        const sog = Number((pr.Sog ?? 0).toFixed(1));
        const headingRaw =
          pr.TrueHeading !== undefined && pr.TrueHeading !== 511 ? pr.TrueHeading : pr.Cog ?? 0;
        const heading = Math.round(((headingRaw % 360) + 360) % 360);
        const decoded = decodeAisShipType(meta?.shipType);
        const anchored = pr.NavigationalStatus === 1 || pr.NavigationalStatus === 5 || sog < 0.4;
        const shipName =
          meta?.name || msg.MetaData?.ShipName?.trim() || `MMSI-${mmsi}`;
        const dest = meta?.destination;

        // Evict oldest entries if above bounded cache
        if (!aisStreamVessels.has(mmsi) && aisStreamVessels.size >= MAX_AISSTREAM_VESSELS) {
          const firstKey = aisStreamVessels.keys().next().value;
          if (firstKey) aisStreamVessels.delete(firstKey);
        }

        aisStreamVessels.set(mmsi, {
          id: `ais-stream-${mmsi}`,
          layer: 'maritime',
          callsign: shipName,
          subtitle: `${decoded.kind}${dest ? ` -> ${dest}` : ''} · AISStream Global`,
          classification: decoded.classification,
          severity: decoded.classification === 'MIL' ? 'ELEV' : 'INFO',
          status: anchored
            ? 'STATIONARY'
            : decoded.classification === 'MIL'
              ? 'ELEVATED'
              : 'ACTIVE',
          lat,
          lon,
          altitude: 0,
          heading,
          speed: sog,
          speedUnit: 'kts',
          sparkline: [
            { t: '-10m', value: sog },
            { t: '-5m', value: sog },
            { t: 'NOW', value: sog },
          ],
          timestamp: now,
          source: 'LIVE',
          metadata: {
            mmsi,
            imo: meta?.imo ? String(meta.imo) : undefined,
            callSign: meta?.callSign || undefined,
            destination: dest || undefined,
            draughtM: meta?.draught ? Number((meta.draught / 10).toFixed(1)) : undefined,
            vesselType: decoded.kind,
            navStatus: pr.NavigationalStatus,
            provider: 'AISStream.io Global Live',
          },
        });
      } catch {
        // Skip malformed AIS packet
      }
    };

    ws.onerror = () => {
      // Keep Digitraffic AIS working cleanly even if WebSocket fails
    };
  } catch {
    aisSocket = null;
  }
}

export function resetMaritimeCache() {
  cachedMaritimeResult = null;
  syncMaritimeStreamConnection();
}

export const maritimeFeedAdapter: FeedAdapter<TrackedEntity> = {
  key: 'maritime',

  // Strict live-source policy: never synthesize made-up sea-lane ships
  generateFallbackData(): TrackedEntity[] {
    return cachedMaritimeResult?.data.items ?? [];
  },

  async fetchLive(): Promise<FeedFetchResult<TrackedEntity>> {
    syncMaritimeStreamConnection();
    const now = Date.now();
    if (cachedMaritimeResult && now - cachedMaritimeResult.timestamp < 32_000) {
      return cachedMaritimeResult.data;
    }

    const started = performance.now();
    const byMmsi = new Map<string, TrackedEntity>();

    // Prune stale AISStream ships (>20m old) and add fresh ones first
    for (const [mmsi, ship] of aisStreamVessels) {
      if (now - ship.timestamp > 20 * 60_000) {
        aisStreamVessels.delete(mmsi);
      } else {
        byMmsi.set(mmsi, ship);
      }
    }

    let digitrafficCount = 0;

    try {
      const [locJson, vesselsList] = await Promise.all([
        fetchDigitrafficJson<{ features?: DigitrafficLocFeature[] }>(
          DIGITRAFFIC_DIRECT_LOC,
          DIGITRAFFIC_PROXY_LOC,
          9500
        ),
        fetchDigitrafficJson<DigitrafficVesselMeta[]>(
          DIGITRAFFIC_DIRECT_VESSELS,
          DIGITRAFFIC_PROXY_VESSELS,
          9500
        ),
      ]);

      if (locJson) {
        const metaMap = new Map<number, DigitrafficVesselMeta>();

        if (Array.isArray(vesselsList)) {
          for (const vm of vesselsList) {
            metaMap.set(vm.mmsi, vm);
          }
        }

        for (const f of locJson.features ?? []) {
          const coords = f.geometry?.coordinates;
          const p = f.properties;
          if (!coords || coords.length < 2 || !p) continue;
          const [lon, lat] = coords;
          if (Math.abs(lat) > 85 || Math.abs(lon) > 180) continue;

          const mmsi = String(f.mmsi);
          const vm = metaMap.get(f.mmsi);
          const sog = Number((p.sog ?? 0).toFixed(1));
          const headingRaw =
            p.heading !== undefined && p.heading !== 511 ? p.heading : p.cog ?? 0;
          const heading = Math.round(((headingRaw % 360) + 360) % 360);
          const decoded = decodeAisShipType(vm?.shipType);
          const anchored = p.navStat === 1 || p.navStat === 5 || sog < 0.4;

          const shipName = vm?.name?.trim() || `MMSI-${mmsi}`;
          const dest = vm?.destination?.trim();
          digitrafficCount += 1;

          byMmsi.set(mmsi, {
            id: `ais-live-${mmsi}`,
            layer: 'maritime',
            callsign: shipName,
            subtitle: `${decoded.kind}${dest ? ` -> ${dest}` : ''} · Digitraffic AIS`,
            classification: decoded.classification,
            severity: decoded.classification === 'MIL' ? 'ELEV' : 'INFO',
            status: anchored
              ? 'STATIONARY'
              : decoded.classification === 'MIL'
                ? 'ELEVATED'
                : 'ACTIVE',
            lat,
            lon,
            altitude: 0,
            heading,
            speed: sog,
            speedUnit: 'kts',
            sparkline: [
              { t: '-10m', value: sog },
              { t: '-5m', value: sog },
              { t: 'NOW', value: sog },
            ],
            timestamp: p.timestampExternal ?? now,
            source: 'LIVE',
            metadata: {
              mmsi,
              imo: vm?.imo ? String(vm.imo) : undefined,
              callSign: vm?.callSign?.trim() || undefined,
              destination: dest || undefined,
              draughtM: vm?.draught ? Number((vm.draught / 10).toFixed(1)) : undefined,
              vesselType: decoded.kind,
              navStatus: p.navStat,
              provider: 'Finnish Digitraffic Open AIS',
            },
          });
        }
      }
    } catch {
      // Digitraffic unavailable; AISStream ships (if configured) remain intact
    }

    const latencyMs = Math.round(performance.now() - started);
    const items = Array.from(byMmsi.values());

    if (items.length > 0) {
      const streamCount = aisStreamVessels.size;
      const providers = [
        digitrafficCount > 0 ? `Digitraffic AIS (${digitrafficCount})` : null,
        streamCount > 0 ? `AISStream Global (${streamCount})` : null,
      ]
        .filter(Boolean)
        .join(' + ');

      const result: FeedFetchResult<TrackedEntity> = {
        items,
        source: 'LIVE',
        latencyMs,
        message: streamCount > 0 ? providers : `${providers} — add AISStream key for global coverage`,
      };
      cachedMaritimeResult = { timestamp: Date.now(), data: result };
      return result;
    }

    if (cachedMaritimeResult && cachedMaritimeResult.data.items.length > 0) {
      return {
        ...cachedMaritimeResult.data,
        source: 'DEGRADED',
        latencyMs,
        message: 'Live AIS refresh delayed — showing last verified snapshot',
      };
    }

    return {
      items: [],
      source: 'ERROR',
      latencyMs,
      message: 'Live AIS endpoints unreachable (Digitraffic / AISStream)',
    };
  },
};
