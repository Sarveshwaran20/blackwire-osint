const EARTH_RADIUS_KM = 6371.0088;

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function toDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function normalizeLon(lon: number): number {
  return ((((lon + 180) % 360) + 360) % 360) - 180;
}

export function haversineDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(a));
}

export function destinationPoint(
  lat: number,
  lon: number,
  bearingDeg: number,
  distanceKm: number
): [number, number] {
  const angDist = distanceKm / EARTH_RADIUS_KM;
  const brng = toRad(bearingDeg);
  const lat1 = toRad(lat);
  const lon1 = toRad(lon);

  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(angDist) +
      Math.cos(lat1) * Math.sin(angDist) * Math.cos(brng)
  );
  const lon2 =
    lon1 +
    Math.atan2(
      Math.sin(brng) * Math.sin(angDist) * Math.cos(lat1),
      Math.cos(angDist) - Math.sin(lat1) * Math.sin(lat2)
    );

  return [normalizeLon(toDeg(lon2)), toDeg(lat2)];
}

/**
 * Generates a geodesic circle ring as [lon, lat] coordinates for GeoJSON Polygons.
 */
export function generateCircleRing(
  lon: number,
  lat: number,
  radiusKm: number,
  steps = 64
): Array<[number, number]> {
  const ring: Array<[number, number]> = [];
  for (let i = 0; i <= steps; i++) {
    const bearing = (i / steps) * 360;
    const pt = destinationPoint(lat, lon, bearing, radiusKm);
    ring.push(pt);
  }
  return ring;
}

/**
 * Splits a coordinate sequence whenever longitude jumps across the anti-meridian (>180 deg)
 * so MapLibre never draws a horizontal streak across the world.
 */
export function splitAntiMeridianLine(
  points: Array<[number, number]>
): Array<Array<[number, number]>> {
  if (points.length === 0) return [];
  const segments: Array<Array<[number, number]>> = [];
  let current: Array<[number, number]> = [points[0]];

  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    if (Math.abs(curr[0] - prev[0]) > 180) {
      if (current.length > 1) segments.push(current);
      current = [curr];
    } else {
      current.push(curr);
    }
  }
  if (current.length > 1) segments.push(current);
  return segments;
}

/**
 * Computes a great-circle arc split across the anti-meridian if needed.
 */
export function generateGreatCircleArc(
  lon1: number,
  lat1: number,
  lon2: number,
  lat2: number,
  steps = 44
): Array<Array<[number, number]>> {
  const phi1 = toRad(lat1);
  const lam1 = toRad(lon1);
  const phi2 = toRad(lat2);
  const lam2 = toRad(lon2);

  const d =
    2 *
    Math.asin(
      Math.sqrt(
        Math.sin((phi2 - phi1) / 2) ** 2 +
          Math.cos(phi1) * Math.cos(phi2) * Math.sin((lam2 - lam1) / 2) ** 2
      )
    );

  if (d < 1e-5) return [[[lon1, lat1], [lon2, lat2]]];

  const points: Array<[number, number]> = [];
  for (let i = 0; i <= steps; i++) {
    const f = i / steps;
    const A = Math.sin((1 - f) * d) / Math.sin(d);
    const B = Math.sin(f * d) / Math.sin(d);
    const x = A * Math.cos(phi1) * Math.cos(lam1) + B * Math.cos(phi2) * Math.cos(lam2);
    const y = A * Math.cos(phi1) * Math.sin(lam1) + B * Math.cos(phi2) * Math.sin(lam2);
    const z = A * Math.sin(phi1) + B * Math.sin(phi2);
    const lat = toDeg(Math.atan2(z, Math.sqrt(x * x + y * y)));
    const lon = normalizeLon(toDeg(Math.atan2(y, x)));
    points.push([lon, lat]);
  }

  return splitAntiMeridianLine(points);
}

/**
 * Computes an approximate solar night-side terminator GeoJSON polygon for a given UTC Date.
 */
export function computeSolarTerminatorGeoJSON(
  date: Date = new Date()
): GeoJSON.FeatureCollection {
  const rad = Math.PI / 180;
  const deg = 180 / Math.PI;

  // Julian day
  const julianDay = date.getTime() / 86400000 + 2440587.5;
  const n = julianDay - 2451545.0;

  // Mean longitude and anomaly of Sun
  const L = (280.46 + 0.9856474 * n) % 360;
  const g = ((357.528 + 0.9856003 * n) % 360) * rad;
  const lambda = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad;
  const epsilon = (23.439 - 0.0000004 * n) * rad;

  // Solar declination
  const dec = Math.asin(Math.sin(epsilon) * Math.sin(lambda));

  // Subsolar longitude
  const utcHours =
    date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
  const equationOfTimeDeg =
    -1.915 * Math.sin(g) -
    0.02 * Math.sin(2 * g) +
    2.466 * Math.sin(2 * lambda) -
    0.053 * Math.sin(4 * lambda);
  const subsolarLon = normalizeLon((12 - utcHours) * 15 - equationOfTimeDeg);

  const tanDec = Math.tan(dec);
  const terminatorLine: Array<[number, number]> = [];

  for (let lon = -180; lon <= 180; lon += 2) {
    const hourAngle = (lon - subsolarLon) * rad;
    let lat = Math.atan(-Math.cos(hourAngle) / (Math.abs(tanDec) < 1e-4 ? 1e-4 : tanDec)) * deg;
    lat = Math.max(-85, Math.min(85, lat));
    terminatorLine.push([lon, lat]);
  }

  // Close polygon over the night pole (opposite hemisphere to solar declination)
  const nightPoleLat = dec >= 0 ? -85 : 85;
  const ring: Array<[number, number]> = [
    [-180, nightPoleLat],
    ...terminatorLine,
    [180, nightPoleLat],
    [-180, nightPoleLat],
  ];

  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { kind: 'night-shadow' },
        geometry: {
          type: 'Polygon',
          coordinates: [ring],
        },
      },
    ],
  };
}
