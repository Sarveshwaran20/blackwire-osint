import { fetchWithTimeout } from './feeds/types';

export interface LocalWeatherTelemetry {
  temperatureC: number;
  windSpeedKmh: number;
  windDirDeg: number;
  pressureHpa: number;
  cloudCoverPct: number;
  visibilityKm: number;
  fetchedAt: number;
}

const CACHE_TTL_MS = 10 * 60_000;
const weatherCache = new Map<string, LocalWeatherTelemetry>();

export async function fetchLocalWeather(
  lat: number,
  lon: number
): Promise<LocalWeatherTelemetry | null> {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (Math.abs(lat) > 85 || Math.abs(lon) > 180) return null;

  // Quantize to ~0.2° grid cell (~22km) to minimize duplicate API requests
  const qLat = (Math.round(lat * 5) / 5).toFixed(2);
  const qLon = (Math.round(lon * 5) / 5).toFixed(2);
  const key = `${qLat},${qLon}`;

  const cached = weatherCache.get(key);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return cached;
  }

  try {
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${qLat}&longitude=${qLon}` +
      '&current=temperature_2m,wind_speed_10m,wind_direction_10m,pressure_msl,cloud_cover,visibility';
    const res = await fetchWithTimeout(url, 6000);
    if (!res.ok) return null;
    const json = (await res.json()) as {
      current?: {
        temperature_2m?: number;
        wind_speed_10m?: number;
        wind_direction_10m?: number;
        pressure_msl?: number;
        cloud_cover?: number;
        visibility?: number;
      };
    };
    const cur = json.current;
    if (!cur || typeof cur.temperature_2m !== 'number') return null;

    const entry: LocalWeatherTelemetry = {
      temperatureC: Math.round(cur.temperature_2m * 10) / 10,
      windSpeedKmh: Math.round(cur.wind_speed_10m ?? 0),
      windDirDeg: Math.round(cur.wind_direction_10m ?? 0),
      pressureHpa: Math.round(cur.pressure_msl ?? 1013),
      cloudCoverPct: Math.round(cur.cloud_cover ?? 0),
      visibilityKm: Number(((cur.visibility ?? 24000) / 1000).toFixed(1)),
      fetchedAt: Date.now(),
    };
    weatherCache.set(key, entry);
    return entry;
  } catch {
    return null;
  }
}
