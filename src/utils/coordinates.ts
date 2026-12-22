import type { LayerId } from '../types/osint';

export function formatDecimalCoords(lat: number, lon: number, precision = 4): string {
  const latDir = lat >= 0 ? 'N' : 'S';
  const lonDir = lon >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(precision)}° ${latDir}, ${Math.abs(lon).toFixed(precision)}° ${lonDir}`;
}

function toDMSPart(value: number, pos: string, neg: string, padDeg: number): string {
  const dir = value >= 0 ? pos : neg;
  const abs = Math.abs(value);
  const deg = Math.floor(abs);
  const minFloat = (abs - deg) * 60;
  const min = Math.floor(minFloat);
  const sec = Math.round((minFloat - min) * 60);

  const adjSec = sec === 60 ? 0 : sec;
  const adjMin = sec === 60 ? min + 1 : min;
  const finalMin = adjMin === 60 ? 0 : adjMin;
  const finalDeg = adjMin === 60 ? deg + 1 : deg;

  return `${String(finalDeg).padStart(padDeg, '0')}°${String(finalMin).padStart(2, '0')}'${String(adjSec).padStart(2, '0')}"${dir}`;
}

export function formatDMS(lat: number, lon: number): string {
  return `${toDMSPart(lat, 'N', 'S', 2)} ${toDMSPart(lon, 'E', 'W', 3)}`;
}

const LAT_BANDS = 'CDEFGHJKLMNPQRSTUVWXX';
const SET1_COLS = 'ABCDEFGH';
const SET2_COLS = 'JKLMNPQR';
const SET3_COLS = 'STUVWXYZ';
const ROW_LETTERS_ODD = 'ABCDEFGHJKLMNPQRSTUV';
const ROW_LETTERS_EVEN = 'FGHJKLMNPQRSTUVABCDE';

/**
 * Computes a tactical MGRS-style grid reference string from WGS84 lat/lon.
 */
export function toMGRSGridRef(lat: number, lon: number): string {
  const clampedLat = Math.max(-80, Math.min(84, lat));
  const normLon = ((((lon + 180) % 360) + 360) % 360) - 180;

  if (lat < -80 || lat > 84) {
    return `${lat >= 0 ? 'Z' : 'A'} POLAR ${Math.abs(lat).toFixed(1)}/${Math.abs(normLon).toFixed(1)}`;
  }

  let zone = Math.floor((normLon + 180) / 6) + 1;
  if (clampedLat >= 56 && clampedLat < 64 && normLon >= 3 && normLon < 12) zone = 32;
  if (clampedLat >= 72 && clampedLat < 84) {
    if (normLon >= 0 && normLon < 9) zone = 31;
    else if (normLon >= 9 && normLon < 21) zone = 33;
    else if (normLon >= 21 && normLon < 33) zone = 35;
    else if (normLon >= 33 && normLon < 42) zone = 37;
  }

  const bandIdx = Math.max(0, Math.min(LAT_BANDS.length - 1, Math.floor((clampedLat + 80) / 8)));
  const band = LAT_BANDS[bandIdx];

  // Simplified UTM projection for 100km grid square + 4-digit precision
  const a = 6378137.0;
  const f = 1 / 298.257223563;
  const k0 = 0.9996;
  const e2 = 2 * f - f * f;
  const ep2 = e2 / (1 - e2);

  const latRad = (clampedLat * Math.PI) / 180;
  const lonRad = (normLon * Math.PI) / 180;
  const lon0 = (((zone - 1) * 6 - 180 + 3) * Math.PI) / 180;

  const N = a / Math.sqrt(1 - e2 * Math.sin(latRad) ** 2);
  const T = Math.tan(latRad) ** 2;
  const C = ep2 * Math.cos(latRad) ** 2;
  const A = Math.cos(latRad) * (lonRad - lon0);

  const M =
    a *
    ((1 - e2 / 4 - (3 * e2 ** 2) / 64 - (5 * e2 ** 3) / 256) * latRad -
      ((3 * e2) / 8 + (3 * e2 ** 2) / 32 + (45 * e2 ** 3) / 1024) * Math.sin(2 * latRad) +
      ((15 * e2 ** 2) / 256 + (45 * e2 ** 3) / 1024) * Math.sin(4 * latRad) -
      ((35 * e2 ** 3) / 3072) * Math.sin(6 * latRad));

  const easting =
    k0 * N * (A + ((1 - T + C) * A ** 3) / 6 + ((5 - 18 * T + T ** 2 + 72 * C - 58 * ep2) * A ** 5) / 120) +
    500000;

  let northing =
    k0 *
    (M +
      N *
        Math.tan(latRad) *
        (A ** 2 / 2 +
          ((5 - T + 9 * C + 4 * C ** 2) * A ** 4) / 24 +
          ((61 - 58 * T + T ** 2 + 600 * C - 330 * ep2) * A ** 6) / 720));

  if (clampedLat < 0) northing += 10000000;

  const colOrigin = Math.floor(easting / 100000);
  const set = zone % 3;
  const colPool = set === 1 ? SET1_COLS : set === 2 ? SET2_COLS : SET3_COLS;
  const colChar = colPool[Math.max(0, Math.min(7, colOrigin - 1))] ?? 'A';

  const rowOrigin = Math.floor(northing / 100000) % 20;
  const rowPool = zone % 2 === 1 ? ROW_LETTERS_ODD : ROW_LETTERS_EVEN;
  const rowChar = rowPool[Math.max(0, Math.min(19, rowOrigin))] ?? 'A';

  const e4 = String(Math.floor((easting % 100000) / 10)).padStart(4, '0');
  const n4 = String(Math.floor((northing % 100000) / 10)).padStart(4, '0');

  return `${zone}${band} ${colChar}${rowChar} ${e4} ${n4}`;
}

export function formatAltitude(altitude: number, layer: LayerId): string {
  if (layer === 'satellites') {
    return `${(altitude / 1000).toFixed(1)} km`;
  }
  if (layer === 'seismic') {
    return `Depth ${(Math.abs(altitude) / 1000).toFixed(1)} km`;
  }
  if (layer === 'maritime' || layer === 'cyber' || layer === 'recon') {
    return 'SURFACE';
  }
  const feet = Math.round(altitude * 3.28084);
  if (feet >= 18000) {
    return `FL${Math.round(feet / 100)} (${Math.round(altitude).toLocaleString()} m)`;
  }
  return `${feet.toLocaleString()} ft (${Math.round(altitude).toLocaleString()} m)`;
}

export function formatZuluTime(date: Date): string {
  return date.toISOString().slice(11, 19) + 'Z';
}

export function formatLocalTime(date: Date): string {
  return date.toLocaleTimeString('en-GB', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatRelativeAge(epochMs: number, nowMs = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((nowMs - epochMs) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  return `${diffHr}h ${diffMin % 60}m ago`;
}

export function parseCoordinateInput(raw: string): { lat: number; lon: number } | null {
  const cleaned = raw.trim().replace(/[°]/g, '');
  const match = cleaned.match(/^(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)$/);
  if (!match) return null;
  const lat = Number.parseFloat(match[1]);
  const lon = Number.parseFloat(match[2]);
  if (Number.isNaN(lat) || Number.isNaN(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return { lat, lon };
}
