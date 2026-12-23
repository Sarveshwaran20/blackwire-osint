import type { TrackedEntity } from '../../types/osint';
import { fetchWithTimeout, type FeedAdapter, type FeedFetchResult } from './types';

const USGS_URL =
  'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_week.geojson';
const EONET_URL =
  'https://eonet.gsfc.nasa.gov/api/v3/events?limit=40&status=open';

interface UsgsFeature {
  id: string;
  properties: {
    mag: number | null;
    place: string | null;
    time: number | null;
    title: string | null;
    alert: string | null;
    tsunami: number | null;
    url: string | null;
    sig: number | null;
  };
  geometry: {
    coordinates: [number, number, number];
  } | null;
}

interface EonetResponse {
  events?: Array<{
    id: string;
    title: string;
    categories: Array<{ id: string; title: string }>;
    geometry: Array<{
      date: string;
      type: string;
      coordinates: number[] | number[][][];
    }>;
  }>;
}

function buildSparkline(base: number, variance: number) {
  return Array.from({ length: 10 }, (_, idx) => ({
    t: `T-${(9 - idx) * 5}m`,
    value: Number(
      Math.max(0.5, base + Math.sin(idx * 0.9 + base) * variance).toFixed(2)
    ),
  }));
}

function mapQuakeSeverity(mag: number): 'INFO' | 'ELEV' | 'CRIT' {
  if (mag >= 5.5) return 'CRIT';
  if (mag >= 4.2) return 'ELEV';
  return 'INFO';
}

const FALLBACK_SEISMIC: Array<{
  id: string;
  title: string;
  place: string;
  lat: number;
  lon: number;
  depthKm: number;
  mag: number;
  kind: 'EARTHQUAKE' | 'WILDFIRE' | 'STORM' | 'VOLCANO';
}> = [
  {
    id: 'eq-sim-1',
    title: 'M 5.8 - Kuril Islands',
    place: '142 km ESE of Kurilsk',
    lat: 44.62,
    lon: 149.84,
    depthKm: 38.4,
    mag: 5.8,
    kind: 'EARTHQUAKE',
  },
  {
    id: 'eq-sim-2',
    title: 'M 4.9 - Andaman Sea',
    place: '94 km WNW of Sabang, Indonesia',
    lat: 6.31,
    lon: 94.42,
    depthKm: 18.2,
    mag: 4.9,
    kind: 'EARTHQUAKE',
  },
  {
    id: 'eq-sim-3',
    title: 'M 4.4 - Southern California',
    place: '19 km NNE of Ridgecrest, CA',
    lat: 35.78,
    lon: -117.58,
    depthKm: 8.7,
    mag: 4.4,
    kind: 'EARTHQUAKE',
  },
  {
    id: 'eq-sim-4',
    title: 'M 5.2 - Hindu Kush Region',
    place: '44 km SSW of Jurm, Afghanistan',
    lat: 36.49,
    lon: 70.64,
    depthKm: 196.0,
    mag: 5.2,
    kind: 'EARTHQUAKE',
  },
  {
    id: 'eq-sim-5',
    title: 'M 6.1 - Tonga Trench',
    place: '112 km ENE of Neiafu, Tonga',
    lat: -18.21,
    lon: -172.92,
    depthKm: 24.5,
    mag: 6.1,
    kind: 'EARTHQUAKE',
  },
  {
    id: 'eq-sim-6',
    title: 'M 4.1 - Aegean Sea',
    place: '36 km SSW of Santorini, Greece',
    lat: 36.12,
    lon: 25.19,
    depthKm: 12.1,
    mag: 4.1,
    kind: 'EARTHQUAKE',
  },
  {
    id: 'eq-sim-7',
    title: 'M 4.7 - Atacama Region',
    place: '68 km W of Copiapo, Chile',
    lat: -27.28,
    lon: -71.01,
    depthKm: 41.3,
    mag: 4.7,
    kind: 'EARTHQUAKE',
  },
  {
    id: 'eonet-sim-1',
    title: 'EONET: Sakurajima Volcanic Plume',
    place: 'Kagoshima Prefecture, Japan',
    lat: 31.585,
    lon: 130.657,
    depthKm: 0,
    mag: 4.8,
    kind: 'VOLCANO',
  },
  {
    id: 'eonet-sim-2',
    title: 'EONET: Tropical Cyclone Disturbance',
    place: 'Philippine Sea Basin',
    lat: 16.4,
    lon: 132.8,
    depthKm: 0,
    mag: 5.4,
    kind: 'STORM',
  },
  {
    id: 'eonet-sim-3',
    title: 'EONET: Boreal Thermal Anomaly',
    place: 'Northern Alberta Sector',
    lat: 57.12,
    lon: -112.45,
    depthKm: 0,
    mag: 4.0,
    kind: 'WILDFIRE',
  },
];

let cachedResult: { timestamp: number; data: FeedFetchResult<TrackedEntity> } | null = null;

export const seismicFeedAdapter: FeedAdapter<TrackedEntity> = {
  key: 'seismic',

  generateFallbackData(): TrackedEntity[] {
    const now = Date.now();
    return FALLBACK_SEISMIC.map((item, idx) => {
      const severity = mapQuakeSeverity(item.mag);
      return {
        id: item.id,
        layer: 'seismic',
        callsign: item.kind === 'EARTHQUAKE' ? `M${item.mag.toFixed(1)}` : item.kind,
        subtitle: item.place,
        classification: 'HAZARD',
        severity,
        status: severity === 'CRIT' ? 'CRITICAL' : severity === 'ELEV' ? 'ELEVATED' : 'ACTIVE',
        lat: item.lat,
        lon: item.lon,
        altitude: -item.depthKm * 1000,
        heading: 0,
        speed: item.mag,
        speedUnit: 'M',
        magnitude: item.mag,
        sparkline: buildSparkline(item.mag, 0.35),
        timestamp: now - idx * 420000,
        source: 'SIM',
        metadata: {
          title: item.title,
          eventType: item.kind,
          depthKm: item.depthKm,
          magnitude: item.mag,
          provider: 'SIM-FALLBACK',
        },
      };
    });
  },

  async fetchLive(): Promise<FeedFetchResult<TrackedEntity>> {
    const now = Date.now();
    if (cachedResult && now - cachedResult.timestamp < 45_000) {
      return cachedResult.data;
    }

    const started = performance.now();
    const entities: TrackedEntity[] = [];
    let liveSuccess = false;

    try {
      const usgsRes = await fetchWithTimeout(USGS_URL, 6500);
      if (usgsRes.ok) {
        const json = (await usgsRes.json()) as { features?: UsgsFeature[] };
        const features = (json.features ?? []).slice(0, 180);
        for (const f of features) {
          if (!f.geometry?.coordinates) continue;
          const [lon, lat, depthKm = 10] = f.geometry.coordinates;
          const mag = f.properties.mag ?? 2.5;
          const severity = mapQuakeSeverity(mag);
          entities.push({
            id: `usgs-${f.id}`,
            layer: 'seismic',
            callsign: `M${mag.toFixed(1)}`,
            subtitle: f.properties.place ?? 'Seismic Event',
            classification: 'HAZARD',
            severity,
            status:
              severity === 'CRIT'
                ? 'CRITICAL'
                : severity === 'ELEV'
                  ? 'ELEVATED'
                  : 'ACTIVE',
            lat,
            lon,
            altitude: -Math.abs(depthKm) * 1000,
            heading: 0,
            speed: mag,
            speedUnit: 'M',
            magnitude: mag,
            sparkline: buildSparkline(mag, 0.3),
            timestamp: f.properties.time ?? now,
            source: 'LIVE',
            metadata: {
              title: f.properties.title,
              depthKm,
              alert: f.properties.alert,
              tsunami: f.properties.tsunami,
              sig: f.properties.sig,
              url: f.properties.url,
              eventType: 'EARTHQUAKE',
              provider: 'USGS',
            },
          });
        }
        liveSuccess = entities.length > 0;
      }
    } catch {
      // Fallback handled below
    }

    // Attempt NASA EONET natural events enrichment
    try {
      const eonetRes = await fetchWithTimeout(EONET_URL, 5500);
      if (eonetRes.ok) {
        const eonetJson = (await eonetRes.json()) as EonetResponse;
        for (const ev of (eonetJson.events ?? []).slice(0, 32)) {
          const latestGeom = ev.geometry?.[ev.geometry.length - 1];
          if (!latestGeom || !Array.isArray(latestGeom.coordinates)) continue;
          if (typeof latestGeom.coordinates[0] !== 'number') continue;
          const lon = latestGeom.coordinates[0] as number;
          const lat = latestGeom.coordinates[1] as number;
          const catTitle = ev.categories?.[0]?.title ?? 'Natural Event';
          const isSevere = /cyclone|storm|volcano/i.test(catTitle);
          entities.push({
            id: `eonet-${ev.id}`,
            layer: 'seismic',
            callsign: catTitle.toUpperCase().slice(0, 12),
            subtitle: ev.title,
            classification: 'HAZARD',
            severity: isSevere ? 'ELEV' : 'INFO',
            status: isSevere ? 'ELEVATED' : 'ACTIVE',
            lat,
            lon,
            altitude: 0,
            heading: 0,
            speed: isSevere ? 4.8 : 3.8,
            speedUnit: 'M',
            magnitude: isSevere ? 4.8 : 3.8,
            sparkline: buildSparkline(4.1, 0.25),
            timestamp: Date.parse(latestGeom.date) || now,
            source: 'LIVE',
            metadata: {
              title: ev.title,
              category: catTitle,
              eventType: catTitle.toUpperCase(),
              provider: 'NASA EONET',
            },
          });
        }
        if ((eonetJson.events?.length ?? 0) > 0) liveSuccess = true;
      }
    } catch {
      // Ignore EONET failure if USGS worked or fallback kicks in
    }

    const latencyMs = Math.round(performance.now() - started);

    if (!liveSuccess) {
      const fallback = this.generateFallbackData();
      const result: FeedFetchResult<TrackedEntity> = {
        items: fallback,
        source: 'SIM',
        latencyMs,
        message: 'USGS/EONET unreachable — simulation active',
      };
      cachedResult = { timestamp: now, data: result };
      return result;
    }

    const result: FeedFetchResult<TrackedEntity> = {
      items: entities,
      source: 'LIVE',
      latencyMs,
      message: `USGS + EONET (${entities.length} events)`,
    };
    cachedResult = { timestamp: now, data: result };
    return result;
  },
};
