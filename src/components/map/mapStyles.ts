import type { StyleSpecification } from 'maplibre-gl';

export const CARTO_DARK_STYLE_URL =
  'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json';

/**
 * Generates a 15-degree graticule FeatureCollection for the offline fallback basemap.
 */
function buildGraticuleGeoJSON(): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];
  for (let lon = -180; lon <= 180; lon += 15) {
    features.push({
      type: 'Feature',
      properties: { kind: lon === 0 ? 'prime' : 'grid' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [lon, -85],
          [lon, 85],
        ],
      },
    });
  }
  for (let lat = -75; lat <= 75; lat += 15) {
    features.push({
      type: 'Feature',
      properties: { kind: lat === 0 ? 'equator' : 'grid' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [-180, lat],
          [180, lat],
        ],
      },
    });
  }
  return { type: 'FeatureCollection', features };
}

// Simplified low-poly continental outlines for offline fallback mode
const SIMPLIFIED_LAND_POLYGONS: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: [
    // North America
    {
      type: 'Feature',
      properties: { name: 'North America' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [-168, 65],
            [-140, 70],
            [-95, 72],
            [-62, 65],
            [-55, 50],
            [-70, 42],
            [-80, 25],
            [-90, 20],
            [-84, 10],
            [-92, 14],
            [-105, 20],
            [-117, 32],
            [-124, 48],
            [-138, 59],
            [-168, 65],
          ],
        ],
      },
    },
    // South America
    {
      type: 'Feature',
      properties: { name: 'South America' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [-80, 10],
            [-62, 11],
            [-50, 1],
            [-35, -6],
            [-40, -22],
            [-53, -34],
            [-68, -54],
            [-75, -48],
            [-71, -18],
            [-81, -4],
            [-80, 10],
          ],
        ],
      },
    },
    // Europe
    {
      type: 'Feature',
      properties: { name: 'Europe' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [-9, 37],
            [-9, 43],
            [-2, 48],
            [5, 53],
            [10, 58],
            [20, 70],
            [42, 68],
            [60, 68],
            [55, 50],
            [40, 44],
            [28, 41],
            [16, 40],
            [5, 43],
            [-5, 36],
            [-9, 37],
          ],
        ],
      },
    },
    // Africa
    {
      type: 'Feature',
      properties: { name: 'Africa' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [-17, 15],
            [-6, 35],
            [10, 37],
            [32, 31],
            [43, 12],
            [51, 11],
            [40, -10],
            [34, -26],
            [20, -35],
            [12, -16],
            [9, 4],
            [-8, 5],
            [-17, 15],
          ],
        ],
      },
    },
    // Asia
    {
      type: 'Feature',
      properties: { name: 'Asia' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [36, 36],
            [45, 42],
            [60, 68],
            [105, 75],
            [170, 66],
            [142, 52],
            [130, 38],
            [121, 24],
            [108, 12],
            [103, 2],
            [95, 16],
            [80, 8],
            [72, 20],
            [60, 25],
            [48, 29],
            [35, 31],
            [36, 36],
          ],
        ],
      },
    },
    // Australia
    {
      type: 'Feature',
      properties: { name: 'Australia' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [114, -22],
            [130, -12],
            [142, -11],
            [153, -27],
            [148, -38],
            [132, -32],
            [115, -34],
            [114, -22],
          ],
        ],
      },
    },
  ],
};

export const FALLBACK_DARK_STYLE: StyleSpecification = {
  version: 8,
  name: 'BLACKWIRE Obsidian',
  sources: {
    'fallback-graticule': {
      type: 'geojson',
      data: buildGraticuleGeoJSON(),
    },
    'fallback-land': {
      type: 'geojson',
      data: SIMPLIFIED_LAND_POLYGONS,
    },
  },
  layers: [
    {
      id: 'background',
      type: 'background',
      paint: {
        'background-color': '#05080D',
      },
    },
    {
      id: 'fallback-graticule-line',
      type: 'line',
      source: 'fallback-graticule',
      paint: {
        'line-color': [
          'match',
          ['get', 'kind'],
          'equator',
          'rgba(0, 229, 255, 0.14)',
          'prime',
          'rgba(0, 229, 255, 0.14)',
          'rgba(27, 39, 56, 0.55)',
        ],
        'line-width': 0.8,
      },
    },
    {
      id: 'fallback-land-fill',
      type: 'fill',
      source: 'fallback-land',
      paint: {
        'fill-color': '#0B121E',
        'fill-opacity': 0.92,
      },
    },
    {
      id: 'fallback-land-outline',
      type: 'line',
      source: 'fallback-land',
      paint: {
        'line-color': '#1F3147',
        'line-width': 1.1,
      },
    },
  ],
};
