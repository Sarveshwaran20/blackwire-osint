import type { EntityClassification, TrackedEntity } from '../../types/osint';
import { destinationPoint } from '../../utils/geo';
import { fetchWithTimeout, type FeedAdapter, type FeedFetchResult } from './types';

const DIGITRAFFIC_LOC_URL = 'https://meri.digitraffic.fi/api/ais/v1/locations';
const DIGITRAFFIC_VESSELS_URL = 'https://meri.digitraffic.fi/api/ais/v1/vessels';

interface SeaLane {
  laneName: string;
  waypoints: Array<[number, number]>; // [lon, lat]
  count: number;
  vesselTypes: Array<{
    prefix: string;
    kind: string;
    classification: EntityClassification;
    speedRange: [number, number];
  }>;
}

const SEA_LANES: SeaLane[] = [
  {
    laneName: 'Strait of Malacca / Singapore Approach',
    waypoints: [
      [95.4, 6.1],
      [99.8, 3.4],
      [103.8, 1.15],
      [106.8, 3.4],
    ],
    count: 34,
    vesselTypes: [
      { prefix: 'MV', kind: 'Container Vessel', classification: 'CIVIL', speedRange: [15, 22] },
      { prefix: 'MT', kind: 'VLCC Crude Tanker', classification: 'CIVIL', speedRange: [12, 16] },
      { prefix: 'LNG', kind: 'LNG Carrier', classification: 'INFRA', speedRange: [16, 19] },
    ],
  },
  {
    laneName: 'South China Sea Trunk',
    waypoints: [
      [107.2, 5.1],
      [113.5, 13.4],
      [118.2, 20.1],
      [122.6, 26.8],
    ],
    count: 32,
    vesselTypes: [
      { prefix: 'COSCO', kind: 'Ultra-Large Container', classification: 'CIVIL', speedRange: [17, 23] },
      { prefix: 'MSC', kind: 'Bulk Carrier', classification: 'CIVIL', speedRange: [12, 15] },
      { prefix: 'USN', kind: 'Maritime Patrol', classification: 'MIL', speedRange: [18, 25] },
    ],
  },
  {
    laneName: 'Strait of Hormuz / Persian Gulf',
    waypoints: [
      [51.4, 26.6],
      [56.3, 26.4],
      [60.8, 23.9],
      [66.2, 21.0],
    ],
    count: 26,
    vesselTypes: [
      { prefix: 'MT', kind: 'Suezmax Tanker', classification: 'CIVIL', speedRange: [12, 15] },
      { prefix: 'QAT', kind: 'Q-Max LNG Carrier', classification: 'INFRA', speedRange: [17, 20] },
      { prefix: 'CTF', kind: 'Coalition Escort', classification: 'MIL', speedRange: [19, 24] },
    ],
  },
  {
    laneName: 'Arabian Sea / Mumbai–Colombo Corridor',
    waypoints: [
      [64.5, 21.5],
      [71.8, 18.6],
      [75.4, 11.2],
      [79.6, 6.4],
    ],
    count: 24,
    vesselTypes: [
      { prefix: 'SCI', kind: 'Crude Tanker', classification: 'CIVIL', speedRange: [13, 17] },
      { prefix: 'MAERSK', kind: 'Container Line', classification: 'CIVIL', speedRange: [16, 21] },
      { prefix: 'INS', kind: 'Naval Frigate', classification: 'MIL', speedRange: [19, 26] },
    ],
  },
  {
    laneName: 'Bay of Bengal / Chennai–Andaman Sea',
    waypoints: [
      [80.6, 13.1],
      [84.5, 14.8],
      [89.4, 18.2],
      [94.8, 8.2],
    ],
    count: 18,
    vesselTypes: [
      { prefix: 'MV', kind: 'Bulk Freighter', classification: 'CIVIL', speedRange: [12, 16] },
      { prefix: 'ICG', kind: 'Patrol Vessel', classification: 'MIL', speedRange: [18, 24] },
    ],
  },
  {
    laneName: 'Red Sea / Bab el-Mandeb / Suez',
    waypoints: [
      [32.5, 29.8],
      [38.2, 21.1],
      [43.3, 12.6],
      [50.4, 13.4],
    ],
    count: 22,
    vesselTypes: [
      { prefix: 'MAERSK', kind: 'Feeder Container', classification: 'CIVIL', speedRange: [14, 19] },
      { prefix: 'NAV', kind: 'Naval Escort', classification: 'MIL', speedRange: [18, 24] },
    ],
  },
  {
    laneName: 'Mediterranean Trunk (Gibraltar–Suez)',
    waypoints: [
      [-5.6, 36.0],
      [4.5, 37.6],
      [14.5, 35.8],
      [25.2, 34.4],
      [32.3, 31.4],
    ],
    count: 28,
    vesselTypes: [
      { prefix: 'MSC', kind: 'Container Trunk', classification: 'CIVIL', speedRange: [16, 21] },
      { prefix: 'MT', kind: 'Product Tanker', classification: 'CIVIL', speedRange: [13, 16] },
      { prefix: 'SNMG', kind: 'NATO Maritime Group', classification: 'MIL', speedRange: [18, 23] },
    ],
  },
  {
    laneName: 'Bosphorus / Black Sea Grain Corridor',
    waypoints: [
      [28.9, 41.1],
      [30.2, 43.4],
      [30.8, 46.1],
      [35.4, 44.6],
    ],
    count: 14,
    vesselTypes: [
      { prefix: 'MV', kind: 'Handymax Bulk Carrier', classification: 'CIVIL', speedRange: [11, 14] },
      { prefix: 'TCG', kind: 'Maritime Security', classification: 'MIL', speedRange: [17, 22] },
    ],
  },
  {
    laneName: 'English Channel / North Sea',
    waypoints: [
      [-5.2, 49.6],
      [1.4, 51.0],
      [4.1, 52.1],
      [7.8, 54.1],
    ],
    count: 26,
    vesselTypes: [
      { prefix: 'CMA', kind: 'Container Ship', classification: 'CIVIL', speedRange: [15, 20] },
      { prefix: 'STENA', kind: 'Ro-Ro Cargo', classification: 'CIVIL', speedRange: [14, 18] },
    ],
  },
  {
    laneName: 'North Atlantic / Eastbound',
    waypoints: [
      [-71.2, 40.1],
      [-52.0, 44.5],
      [-28.0, 48.2],
      [-8.5, 49.8],
    ],
    count: 24,
    vesselTypes: [
      { prefix: 'HAPAG', kind: 'Trans-Atlantic Container', classification: 'CIVIL', speedRange: [17, 21] },
      { prefix: 'MT', kind: 'Chemical Tanker', classification: 'CIVIL', speedRange: [13, 16] },
    ],
  },
  {
    laneName: 'Panama Canal / Caribbean Sea',
    waypoints: [
      [-84.5, 8.2],
      [-79.9, 9.35],
      [-74.8, 12.6],
      [-66.5, 16.4],
    ],
    count: 22,
    vesselTypes: [
      { prefix: 'ONE', kind: 'Panamax Container', classification: 'CIVIL', speedRange: [15, 20] },
      { prefix: 'LNG', kind: 'US Gulf LNG', classification: 'INFRA', speedRange: [16, 19] },
      { prefix: 'USCG', kind: 'Coast Guard Cutter', classification: 'MIL', speedRange: [18, 22] },
    ],
  },
  {
    laneName: 'Cape of Good Hope Route',
    waypoints: [
      [11.2, -24.5],
      [18.2, -34.6],
      [28.4, -33.2],
      [40.2, -22.5],
    ],
    count: 20,
    vesselTypes: [
      { prefix: 'MSC', kind: 'Diverted Ultra Container', classification: 'CIVIL', speedRange: [16, 20] },
      { prefix: 'MT', kind: 'VLCC Supertanker', classification: 'CIVIL', speedRange: [12, 15] },
    ],
  },
  {
    laneName: 'East China Sea / Taiwan Strait / Korea',
    waypoints: [
      [120.2, 23.4],
      [123.5, 29.8],
      [127.8, 34.1],
      [135.4, 34.2],
    ],
    count: 24,
    vesselTypes: [
      { prefix: 'EVG', kind: 'Mega Container', classification: 'CIVIL', speedRange: [18, 22] },
      { prefix: 'YANG', kind: 'Feeder Vessel', classification: 'CIVIL', speedRange: [14, 18] },
      { prefix: 'JMSDF', kind: 'Patrol Destroyer', classification: 'MIL', speedRange: [20, 27] },
    ],
  },
  {
    laneName: 'North Pacific (Yokohama–Los Angeles)',
    waypoints: [
      [140.4, 35.1],
      [172.0, 42.5],
      [-152.0, 40.8],
      [-121.5, 34.2],
    ],
    count: 22,
    vesselTypes: [
      { prefix: 'ONE', kind: 'Trans-Pacific Express', classification: 'CIVIL', speedRange: [18, 22] },
      { prefix: 'ZIM', kind: 'Container Vessel', classification: 'CIVIL', speedRange: [16, 20] },
    ],
  },
];

let vesselSimFleet: TrackedEntity[] = [];
let cachedMaritimeResult: { timestamp: number; data: FeedFetchResult<TrackedEntity> } | null = null;

function interpolateLanePoint(
  waypoints: Array<[number, number]>,
  t: number
): { lon: number; lat: number; heading: number } {
  const segCount = waypoints.length - 1;
  const scaled = Math.max(0, Math.min(0.999, t)) * segCount;
  const idx = Math.floor(scaled);
  const localT = scaled - idx;
  const [lon1, lat1] = waypoints[idx];
  const [lon2, lat2] = waypoints[idx + 1];

  let dLon = lon2 - lon1;
  if (dLon > 180) dLon -= 360;
  else if (dLon < -180) dLon += 360;

  let lon = lon1 + dLon * localT;
  if (lon > 180) lon -= 360;
  else if (lon < -180) lon += 360;
  const lat = lat1 + (lat2 - lat1) * localT;

  const y = Math.sin((dLon * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180);
  const x =
    Math.cos((lat1 * Math.PI) / 180) * Math.sin((lat2 * Math.PI) / 180) -
    Math.sin((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.cos((dLon * Math.PI) / 180);
  const heading = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  return { lon, lat, heading };
}

function initMaritimeFleet(): TrackedEntity[] {
  const now = Date.now();
  const ships: TrackedEntity[] = [];
  let seq = 400;

  for (const lane of SEA_LANES) {
    for (let i = 0; i < lane.count; i++) {
      seq++;
      const frac = (i + 0.25) / lane.count;
      const pt = interpolateLanePoint(lane.waypoints, frac);
      const reverse = i % 2 === 1;
      const heading = reverse ? (pt.heading + 180) % 360 : pt.heading;
      const latOffset = Math.sin(seq * 1.9) * 0.45;
      const lonOffset = Math.cos(seq * 2.1) * 0.45;

      const lat = pt.lat + latOffset;
      const lon = pt.lon + lonOffset;
      const vt = lane.vesselTypes[i % lane.vesselTypes.length];
      const speed = Number(
        (
          vt.speedRange[0] +
          ((seq * 37) % 100) * 0.01 * (vt.speedRange[1] - vt.speedRange[0])
        ).toFixed(1)
      );
      const mmsi = `3${String(52000000 + seq * 137).slice(0, 8)}`;

      const back = (heading + 180) % 360;
      const trail: Array<[number, number]> | undefined =
        vt.classification !== 'CIVIL'
          ? [
              destinationPoint(lat, lon, back, 24),
              destinationPoint(lat, lon, back, 12),
              [lon, lat],
            ]
          : undefined;

      ships.push({
        id: `ais-${mmsi}`,
        layer: 'maritime',
        callsign: `${vt.prefix}-${210 + (seq % 780)}`,
        subtitle: `${vt.kind} · ${lane.laneName}`,
        classification: vt.classification,
        severity: vt.classification === 'MIL' ? 'ELEV' : 'INFO',
        status: vt.classification === 'MIL' ? 'ELEVATED' : 'ACTIVE',
        lat,
        lon,
        altitude: 0,
        heading: Math.round(heading),
        speed,
        speedUnit: 'kts',
        trail,
        sparkline: Array.from({ length: 8 }, (_, idx) => ({
          t: `-${(7 - idx) * 5}m`,
          value: Number((speed + Math.sin(idx * 0.6 + seq) * 0.8).toFixed(1)),
        })),
        timestamp: now,
        source: 'SIM',
        metadata: {
          mmsi,
          imo: `9${String(410000 + seq * 29).slice(0, 6)}`,
          vesselType: vt.kind,
          seaLane: lane.laneName,
          draughtM: Number((9.4 + (seq % 7) * 1.1).toFixed(1)),
          provider: 'Global Sea-Lane AIS',
        },
      });
    }
  }

  return ships;
}

function decodeAisShipType(code?: number): {
  kind: string;
  classification: EntityClassification;
} {
  if (!code) return { kind: 'Merchant Vessel', classification: 'CIVIL' };
  if (code === 35) return { kind: 'Naval / Military Ops', classification: 'MIL' };
  if (code >= 50 && code <= 59) return { kind: 'SAR / Patrol / Tug', classification: 'GOV' };
  if (code >= 80 && code <= 89) return { kind: 'Oil / Gas Tanker', classification: 'INFRA' };
  if (code >= 70 && code <= 79) return { kind: 'Cargo / Container Ship', classification: 'CIVIL' };
  if (code >= 60 && code <= 69) return { kind: 'Passenger / Ro-Pax', classification: 'CIVIL' };
  if (code === 30) return { kind: 'Commercial Fishing', classification: 'CIVIL' };
  return { kind: `AIS Vessel (Type ${code})`, classification: 'CIVIL' };
}

const DEG_TO_RAD = Math.PI / 180;

export function advanceMaritimeFleet(current: TrackedEntity[]): TrackedEntity[] {
  const now = Date.now();
  const out = new Array<TrackedEntity>(current.length);

  for (let i = 0; i < current.length; i++) {
    const v = current[i];
    if (v.status === 'STATIONARY' || v.speed < 0.3) {
      out[i] = v;
      continue;
    }

    const distKm = Math.max(0.03, ((v.speed * 1.852) / 3600) * 24);
    const radHdg = v.heading * DEG_TO_RAD;
    const dLat = (distKm * Math.cos(radHdg)) / 111.32;
    const cosLat = Math.max(0.18, Math.cos(v.lat * DEG_TO_RAD));
    const dLon = (distKm * Math.sin(radHdg)) / (111.32 * cosLat);

    let newLon = v.lon + dLon;
    if (newLon > 180) newLon -= 360;
    else if (newLon < -180) newLon += 360;

    let nextTrail = v.trail;
    if (v.trail && v.classification !== 'CIVIL') {
      nextTrail = [...v.trail.slice(-10), [newLon, v.lat + dLat]];
    }

    out[i] = {
      ...v,
      lat: v.lat + dLat,
      lon: newLon,
      trail: nextTrail,
      timestamp: now,
    };
  }

  return out;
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

export const maritimeFeedAdapter: FeedAdapter<TrackedEntity> = {
  key: 'maritime',

  generateFallbackData(): TrackedEntity[] {
    if (vesselSimFleet.length === 0) {
      vesselSimFleet = initMaritimeFleet();
    } else {
      vesselSimFleet = advanceMaritimeFleet(vesselSimFleet);
    }
    return vesselSimFleet;
  },

  async fetchLive(): Promise<FeedFetchResult<TrackedEntity>> {
    const now = Date.now();
    if (cachedMaritimeResult && now - cachedMaritimeResult.timestamp < 35_000) {
      return cachedMaritimeResult.data;
    }

    const started = performance.now();
    const laneShips = this.generateFallbackData();
    const liveShips: TrackedEntity[] = [];

    try {
      const [locRes, metaRes] = await Promise.all([
        fetchWithTimeout(DIGITRAFFIC_LOC_URL, 8500),
        fetchWithTimeout(DIGITRAFFIC_VESSELS_URL, 8500).catch(() => null),
      ]);

      if (locRes.ok) {
        const locJson = (await locRes.json()) as { features?: DigitrafficLocFeature[] };
        const metaMap = new Map<number, DigitrafficVesselMeta>();

        if (metaRes && metaRes.ok) {
          const vesselsList = (await metaRes.json()) as DigitrafficVesselMeta[];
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

          const vm = metaMap.get(f.mmsi);
          const sog = Number((p.sog ?? 0).toFixed(1));
          const headingRaw =
            p.heading !== undefined && p.heading !== 511 ? p.heading : p.cog ?? 0;
          const heading = Math.round(((headingRaw % 360) + 360) % 360);
          const decoded = decodeAisShipType(vm?.shipType);
          const anchored = p.navStat === 1 || p.navStat === 5 || sog < 0.3;

          const shipName = vm?.name?.trim() || `MMSI-${f.mmsi}`;
          const dest = vm?.destination?.trim();

          liveShips.push({
            id: `ais-live-${f.mmsi}`,
            layer: 'maritime',
            callsign: shipName,
            subtitle: `${decoded.kind}${dest ? ` → ${dest}` : ''} · Live AIS`,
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
              mmsi: String(f.mmsi),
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
      // Keep global sea-lane shipping fallback cleanly
    }

    const latencyMs = Math.round(performance.now() - started);
    const merged = [...liveShips, ...laneShips];
    const hasLive = liveShips.length > 0;

    const result: FeedFetchResult<TrackedEntity> = {
      items: merged,
      source: hasLive ? 'LIVE' : 'SIM',
      latencyMs,
      message: hasLive
        ? `Live AIS (${liveShips.length}) + Global Sea-Lanes (${laneShips.length})`
        : `Global shipping-lane AIS (${laneShips.length} vessels)`,
    };
    cachedMaritimeResult = { timestamp: now, data: result };
    return result;
  },
};
