import { useEffect, useMemo, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import { useCursorStore } from '../../store/useCursorStore';
import { useOsintStore } from '../../store/useOsintStore';
import type { LayerId, TrackedEntity } from '../../types/osint';
import {
  computeSolarTerminatorGeoJSON,
  destinationPoint,
  generateCircleRing,
  generateGreatCircleArc,
  splitAntiMeridianLine,
} from '../../utils/geo';
import { registerTacticalMapIcons } from './mapIcons';
import { matchesSatelliteFilter } from '../../services/feeds/satelliteFeed';
import { CARTO_DARK_STYLE_URL, FALLBACK_DARK_STYLE } from './mapStyles';
import {
  createBlueprint3dLayer,
  type Blueprint3dLayerController,
} from './blueprint3dLayer';

const INTERACTIVE_LAYERS = [
  'entities-aviation',
  'entities-aviation-dense',
  'entities-aviation-priority',
  'entities-maritime',
  'entities-satellites',
  'entities-cyber',
  'entities-cameras',
  'cameras-clusters',
  'entities-recon',
  'seismic-core',
  'seismic-pulse',
];

const EMPTY_FC: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: [],
};

const orbitSegmentCache = new WeakMap<
  Array<[number, number]>,
  Array<Array<[number, number]>>
>();

function getCachedOrbitSegments(path: Array<[number, number]>): Array<Array<[number, number]>> {
  let cached = orbitSegmentCache.get(path);
  if (!cached) {
    cached = splitAntiMeridianLine(path);
    orbitSegmentCache.set(path, cached);
  }
  return cached;
}

const trailSegmentCache = new WeakMap<
  Array<[number, number]>,
  Array<Array<[number, number]>>
>();

function getCachedTrailSegments(path: Array<[number, number]>): Array<Array<[number, number]>> {
  let cached = trailSegmentCache.get(path);
  if (!cached) {
    cached = splitAntiMeridianLine(path);
    trailSegmentCache.set(path, cached);
  }
  return cached;
}

const BLUEPRINT_WORLD_TINT_FC: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [-180, -85],
            [180, -85],
            [180, 85],
            [-180, 85],
            [-180, -85],
          ],
        ],
      },
    },
  ],
};

function buildBlueprintGridGeoJSON(): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];
  for (let lon = -180; lon <= 180; lon += 10) {
    features.push({
      type: 'Feature',
      properties: { major: lon % 30 === 0 },
      geometry: {
        type: 'LineString',
        coordinates: [
          [lon, -82],
          [lon, 82],
        ],
      },
    });
  }
  for (let lat = -80; lat <= 80; lat += 10) {
    features.push({
      type: 'Feature',
      properties: { major: lat % 30 === 0 },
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

const BLUEPRINT_GRID_FC = buildBlueprintGridGeoJSON();

function ensureOverlaySourcesAndLayers(map: maplibregl.Map) {
  registerTacticalMapIcons(map);

  const addSourceIfMissing = (id: string) => {
    if (!map.getSource(id)) {
      map.addSource(id, { type: 'geojson', data: EMPTY_FC });
    }
  };

  addSourceIfMissing('terminator-source');
  addSourceIfMissing('range-rings-source');
  addSourceIfMissing('camera-fov-source');
  addSourceIfMissing('measure-source');
  addSourceIfMissing('trails-source');
  addSourceIfMissing('arcs-source');
  addSourceIfMissing('flight-route-source');
  addSourceIfMissing('vectors-source');
  addSourceIfMissing('seismic-source');
  addSourceIfMissing('telemetry-3d-source');
  if (!map.getSource('blueprint-tint-source')) {
    map.addSource('blueprint-tint-source', {
      type: 'geojson',
      data: BLUEPRINT_WORLD_TINT_FC,
    });
  }
  if (!map.getSource('blueprint-grid-source')) {
    map.addSource('blueprint-grid-source', {
      type: 'geojson',
      data: BLUEPRINT_GRID_FC,
    });
  }
  addSourceIfMissing('aviation-source');
  addSourceIfMissing('entities-source');
  if (!map.getSource('terrain-dem')) {
    map.addSource('terrain-dem', {
      type: 'raster-dem',
      tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
      encoding: 'terrarium',
      tileSize: 256,
      maxzoom: 15,
    });
  }
  if (!map.getSource('cameras-source')) {
    map.addSource('cameras-source', {
      type: 'geojson',
      data: EMPTY_FC,
      cluster: true,
      clusterMaxZoom: 7,
      clusterRadius: 48,
    });
  }
  addSourceIfMissing('selected-source');

  if (!map.getLayer('blueprint-tint-fill')) {
    map.addLayer({
      id: 'blueprint-tint-fill',
      type: 'fill',
      source: 'blueprint-tint-source',
      layout: { visibility: 'none' },
      paint: {
        'fill-color': '#042240',
        'fill-opacity': 0.36,
      },
    });
  }

  if (!map.getLayer('blueprint-grid-line')) {
    map.addLayer({
      id: 'blueprint-grid-line',
      type: 'line',
      source: 'blueprint-grid-source',
      layout: { visibility: 'none' },
      paint: {
        'line-color': ['case', ['==', ['get', 'major'], true], '#157AC0', '#0A4470'],
        'line-width': ['case', ['==', ['get', 'major'], true], 1.0, 0.55],
        'line-opacity': ['case', ['==', ['get', 'major'], true], 0.55, 0.36],
      },
    });
  }

  if (!map.getLayer('terrain-hillshade')) {
    map.addLayer({
      id: 'terrain-hillshade',
      type: 'hillshade',
      source: 'terrain-dem',
      layout: { visibility: 'none' },
      paint: {
        'hillshade-shadow-color': '#020B17',
        'hillshade-highlight-color': '#00D4FF',
        'hillshade-accent-color': '#0077B6',
        'hillshade-exaggeration': 0.65,
      },
    });
  }

  if (map.getSource('protomaps') && !map.getLayer('buildings-3d')) {
    map.addLayer({
      id: 'buildings-3d',
      type: 'fill-extrusion',
      source: 'protomaps',
      'source-layer': 'buildings',
      minzoom: 12.5,
      layout: { visibility: 'none' },
      paint: {
        'fill-extrusion-color': '#0B355C',
        'fill-extrusion-height': ['coalesce', ['get', 'height'], 22],
        'fill-extrusion-base': ['coalesce', ['get', 'min_height'], 0],
        'fill-extrusion-opacity': 0.88,
        'fill-extrusion-vertical-gradient': true,
      },
    });
  }

  if (!map.getLayer('telemetry-3d-extrusions')) {
    map.addLayer({
      id: 'telemetry-3d-extrusions',
      type: 'fill-extrusion',
      source: 'telemetry-3d-source',
      layout: { visibility: 'none' },
      paint: {
        'fill-extrusion-color': ['coalesce', ['get', 'color'], '#38BDF8'],
        'fill-extrusion-height': ['coalesce', ['get', 'height'], 80000],
        'fill-extrusion-base': 0,
        'fill-extrusion-opacity': 0.72,
        'fill-extrusion-vertical-gradient': true,
      },
    });
  }

  if (!map.getLayer('terminator-fill')) {
    map.addLayer({
      id: 'terminator-fill',
      type: 'fill',
      source: 'terminator-source',
      paint: {
        'fill-color': '#02050B',
        'fill-opacity': 0.44,
      },
    });
  }

  if (!map.getLayer('terminator-edge')) {
    map.addLayer({
      id: 'terminator-edge',
      type: 'line',
      source: 'terminator-source',
      paint: {
        'line-color': 'rgba(0, 229, 255, 0.25)',
        'line-width': 1,
        'line-dasharray': [4, 4],
      },
    });
  }

  if (!map.getLayer('range-rings-fill')) {
    map.addLayer({
      id: 'range-rings-fill',
      type: 'fill',
      source: 'range-rings-source',
      paint: {
        'fill-color': ['coalesce', ['get', 'color'], '#00E5FF'],
        'fill-opacity': ['coalesce', ['get', 'fillOpacity'], 0.06],
      },
    });
  }

  if (!map.getLayer('range-rings-line')) {
    map.addLayer({
      id: 'range-rings-line',
      type: 'line',
      source: 'range-rings-source',
      paint: {
        'line-color': ['coalesce', ['get', 'color'], '#00E5FF'],
        'line-width': 1.25,
        'line-opacity': 0.65,
        'line-dasharray': [3, 3],
      },
    });
  }

  if (!map.getLayer('camera-fov-fill')) {
    map.addLayer({
      id: 'camera-fov-fill',
      type: 'fill',
      source: 'camera-fov-source',
      paint: {
        'fill-color': '#2DD4BF',
        'fill-opacity': ['case', ['==', ['get', 'selected'], true], 0.22, 0.09],
      },
    });
  }

  if (!map.getLayer('camera-fov-line')) {
    map.addLayer({
      id: 'camera-fov-line',
      type: 'line',
      source: 'camera-fov-source',
      paint: {
        'line-color': '#2DD4BF',
        'line-width': ['case', ['==', ['get', 'selected'], true], 1.6, 0.9],
        'line-opacity': ['case', ['==', ['get', 'selected'], true], 0.85, 0.4],
      },
    });
  }

  if (!map.getLayer('measure-line')) {
    map.addLayer({
      id: 'measure-line',
      type: 'line',
      source: 'measure-source',
      paint: {
        'line-color': '#E59F28',
        'line-width': 1.75,
        'line-dasharray': [3, 2],
      },
    });
  }

  if (!map.getLayer('measure-points')) {
    map.addLayer({
      id: 'measure-points',
      type: 'circle',
      source: 'measure-source',
      filter: ['==', ['geometry-type'], 'Point'],
      paint: {
        'circle-radius': 4.5,
        'circle-color': '#E59F28',
        'circle-stroke-width': 1.5,
        'circle-stroke-color': '#06090D',
      },
    });
  }

  if (!map.getLayer('trails-line')) {
    map.addLayer({
      id: 'trails-line',
      type: 'line',
      source: 'trails-source',
      paint: {
        'line-color': ['coalesce', ['get', 'color'], '#00E5FF'],
        'line-width': ['coalesce', ['get', 'width'], 1.3],
        'line-opacity': ['coalesce', ['get', 'opacity'], 0.45],
      },
    });
  }

  if (!map.getLayer('arcs-line')) {
    map.addLayer({
      id: 'arcs-line',
      type: 'line',
      source: 'arcs-source',
      paint: {
        'line-color': ['coalesce', ['get', 'color'], '#FF3B5C'],
        'line-width': 1.6,
        'line-opacity': 0.72,
        'line-dasharray': [2, 2],
      },
    });
  }

  if (!map.getLayer('flight-route-flown')) {
    map.addLayer({
      id: 'flight-route-flown',
      type: 'line',
      source: 'flight-route-source',
      filter: ['==', ['get', 'leg'], 'flown'],
      paint: {
        'line-color': '#00E5FF',
        'line-width': 2.2,
        'line-opacity': 0.88,
      },
    });
  }

  if (!map.getLayer('flight-route-remaining')) {
    map.addLayer({
      id: 'flight-route-remaining',
      type: 'line',
      source: 'flight-route-source',
      filter: ['==', ['get', 'leg'], 'remaining'],
      paint: {
        'line-color': '#38BDF8',
        'line-width': 1.6,
        'line-opacity': 0.7,
        'line-dasharray': [4, 3],
      },
    });
  }

  if (!map.getLayer('flight-route-airports')) {
    map.addLayer({
      id: 'flight-route-airports',
      type: 'circle',
      source: 'flight-route-source',
      filter: ['==', ['geometry-type'], 'Point'],
      paint: {
        'circle-radius': 4.5,
        'circle-color': ['coalesce', ['get', 'color'], '#00E5FF'],
        'circle-stroke-width': 1.5,
        'circle-stroke-color': '#05080D',
      },
    });
  }

  if (map.getStyle()?.glyphs && !map.getLayer('flight-route-labels')) {
    map.addLayer({
      id: 'flight-route-labels',
      type: 'symbol',
      source: 'flight-route-source',
      filter: ['==', ['geometry-type'], 'Point'],
      layout: {
        'text-field': ['get', 'label'],
        'text-font': ['Open Sans Semibold', 'Arial Unicode MS Regular'],
        'text-size': 10,
        'text-offset': [0, 1.3],
        'text-anchor': 'top',
        'text-allow-overlap': true,
      },
      paint: {
        'text-color': ['coalesce', ['get', 'color'], '#E6EEF8'],
        'text-halo-color': '#05080D',
        'text-halo-width': 1.4,
      },
    });
  }

  if (!map.getLayer('vectors-line')) {
    map.addLayer({
      id: 'vectors-line',
      type: 'line',
      source: 'vectors-source',
      paint: {
        'line-color': ['coalesce', ['get', 'color'], '#00E5FF'],
        'line-width': 1.2,
        'line-opacity': 0.55,
      },
    });
  }

  // Seismic pulse outer ring & core (subtle at global zoom, scales cleanly when zoomed in)
  if (!map.getLayer('seismic-pulse')) {
    map.addLayer({
      id: 'seismic-pulse',
      type: 'circle',
      source: 'seismic-source',
      paint: {
        'circle-radius': [
          'interpolate',
          ['linear'],
          ['zoom'],
          1,
          ['interpolate', ['linear'], ['get', 'magnitude'], 2.5, 5, 6.5, 13],
          5,
          ['interpolate', ['linear'], ['get', 'magnitude'], 2.5, 9, 6.5, 22],
        ],
        'circle-color': ['get', 'color'],
        'circle-opacity': 0.1,
        'circle-stroke-width': 1,
        'circle-stroke-color': ['get', 'color'],
        'circle-stroke-opacity': 0.42,
      },
    });
  }

  if (!map.getLayer('seismic-core')) {
    map.addLayer({
      id: 'seismic-core',
      type: 'circle',
      source: 'seismic-source',
      paint: {
        'circle-radius': [
          'interpolate',
          ['linear'],
          ['zoom'],
          1,
          ['interpolate', ['linear'], ['get', 'magnitude'], 2.5, 2.5, 6.5, 5.5],
          5,
          ['interpolate', ['linear'], ['get', 'magnitude'], 2.5, 4, 6.5, 8.5],
        ],
        'circle-color': ['get', 'color'],
        'circle-opacity': 0.88,
        'circle-stroke-width': 1.2,
        'circle-stroke-color': '#05080D',
      },
    });
  }

  if (!map.getLayer('entities-heatmap')) {
    map.addLayer({
      id: 'entities-heatmap',
      type: 'heatmap',
      source: 'aviation-source',
      layout: {
        visibility: 'none',
      },
      paint: {
        'heatmap-weight': 0.85,
        'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 1, 0.7, 6, 2.2],
        'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 1, 14, 5, 22, 9, 30],
        'heatmap-opacity': 0.72,
        'heatmap-color': [
          'interpolate',
          ['linear'],
          ['heatmap-density'],
          0,
          'rgba(0, 0, 0, 0)',
          0.2,
          'rgba(56, 189, 248, 0.45)',
          0.45,
          'rgba(0, 208, 132, 0.7)',
          0.7,
          'rgba(229, 159, 40, 0.85)',
          1,
          'rgba(229, 72, 77, 0.95)',
        ],
      },
    });
  }

  // Entity symbol layers
  if (!map.getLayer('entities-maritime')) {
    map.addLayer({
      id: 'entities-maritime',
      type: 'symbol',
      source: 'entities-source',
      filter: ['==', ['get', 'layer'], 'maritime'],
      layout: {
        'icon-image': [
          'case',
          ['==', ['get', 'classification'], 'MIL'],
          'icon-vessel-mil',
          'icon-vessel',
        ],
        'icon-size': ['interpolate', ['linear'], ['zoom'], 1, 0.32, 4, 0.56, 7, 0.84],
        'icon-rotate': ['get', 'heading'],
        'icon-rotation-alignment': 'map',
        'icon-allow-overlap': false,
        'icon-padding': 0,
      },
    });
  }

  // Global decluttered civil aviation (<4.5 zoom) prevents solid cyan blobs
  if (!map.getLayer('entities-aviation')) {
    map.addLayer({
      id: 'entities-aviation',
      type: 'symbol',
      source: 'aviation-source',
      maxzoom: 4.5,
      filter: [
        'all',
        ['!=', ['get', 'aircraftRole'], 'MIL'],
        ['!=', ['get', 'aircraftRole'], 'DRONE'],
      ],
      layout: {
        'icon-image': [
          'case',
          ['==', ['get', 'aviationKind'], 'PLANE'],
          'icon-plane',
          'icon-aircraft',
        ],
        'icon-size': ['interpolate', ['linear'], ['zoom'], 1, 0.32, 4.5, 0.5],
        'icon-rotate': ['get', 'heading'],
        'icon-rotation-alignment': 'map',
        'icon-allow-overlap': false,
        'icon-padding': 1,
      },
      paint: {
        'icon-opacity': 0.82,
      },
    });
  }

  // Full-density civil aviation when zoomed into regional airspace (>=4.5 zoom)
  if (!map.getLayer('entities-aviation-dense')) {
    map.addLayer({
      id: 'entities-aviation-dense',
      type: 'symbol',
      source: 'aviation-source',
      minzoom: 4.5,
      filter: [
        'all',
        ['!=', ['get', 'aircraftRole'], 'MIL'],
        ['!=', ['get', 'aircraftRole'], 'DRONE'],
      ],
      layout: {
        'icon-image': [
          'case',
          ['==', ['get', 'aviationKind'], 'PLANE'],
          'icon-plane',
          'icon-aircraft',
        ],
        'icon-size': ['interpolate', ['linear'], ['zoom'], 4.5, 0.5, 8, 0.88],
        'icon-rotate': ['get', 'heading'],
        'icon-rotation-alignment': 'map',
        'icon-allow-overlap': true,
      },
    });
  }

  // Priority MIL & UAV flights always visible on top without collision culling
  if (!map.getLayer('entities-aviation-priority')) {
    map.addLayer({
      id: 'entities-aviation-priority',
      type: 'symbol',
      source: 'aviation-source',
      filter: [
        'any',
        ['==', ['get', 'aircraftRole'], 'MIL'],
        ['==', ['get', 'aircraftRole'], 'DRONE'],
      ],
      layout: {
        'icon-image': [
          'case',
          ['==', ['get', 'aircraftRole'], 'DRONE'],
          'icon-drone',
          'icon-aircraft-mil',
        ],
        'icon-size': ['interpolate', ['linear'], ['zoom'], 1, 0.42, 4, 0.64, 7, 0.88],
        'icon-rotate': ['get', 'heading'],
        'icon-rotation-alignment': 'map',
        'icon-allow-overlap': true,
      },
    });
  }

  if (!map.getLayer('entities-satellites')) {
    map.addLayer({
      id: 'entities-satellites',
      type: 'symbol',
      source: 'entities-source',
      filter: ['==', ['get', 'layer'], 'satellites'],
      layout: {
        'icon-image': [
          'match',
          ['get', 'originCode'],
          'US',
          'icon-sat-US',
          'CN',
          'icon-sat-CN',
          'EU',
          'icon-sat-EU',
          'RU',
          'icon-sat-RU',
          'IN',
          'icon-sat-IN',
          'JP',
          'icon-sat-JP',
          'icon-sat-OTHER',
        ],
        'icon-size': ['interpolate', ['linear'], ['zoom'], 1, 0.52, 4, 0.72, 7, 0.9],
        'icon-allow-overlap': false,
        'icon-padding': 2,
      },
    });
  }

  if (!map.getLayer('entities-cyber')) {
    map.addLayer({
      id: 'entities-cyber',
      type: 'symbol',
      source: 'entities-source',
      filter: ['==', ['get', 'layer'], 'cyber'],
      layout: {
        'icon-image': [
          'match',
          ['get', 'severity'],
          'CRIT',
          'icon-cyber-crit',
          'ELEV',
          'icon-cyber-elev',
          'icon-cyber-info',
        ],
        'icon-size': 0.9,
        'icon-allow-overlap': true,
      },
    });
  }

  if (!map.getLayer('entities-recon')) {
    map.addLayer({
      id: 'entities-recon',
      type: 'symbol',
      source: 'entities-source',
      filter: ['==', ['get', 'layer'], 'recon'],
      layout: {
        'icon-image': 'icon-recon',
        'icon-size': 0.95,
        'icon-allow-overlap': true,
      },
    });
  }

  if (!map.getLayer('cameras-clusters')) {
    map.addLayer({
      id: 'cameras-clusters',
      type: 'circle',
      source: 'cameras-source',
      filter: ['has', 'point_count'],
      paint: {
        'circle-color': 'rgba(45, 212, 191, 0.16)',
        'circle-stroke-color': '#2DD4BF',
        'circle-stroke-width': 1,
        'circle-radius': ['step', ['get', 'point_count'], 8, 30, 11, 120, 14, 400, 17],
      },
    });
  }

  if (map.getStyle()?.glyphs && !map.getLayer('cameras-cluster-count')) {
    map.addLayer({
      id: 'cameras-cluster-count',
      type: 'symbol',
      source: 'cameras-source',
      filter: ['has', 'point_count'],
      layout: {
        'text-field': ['get', 'point_count_abbreviated'],
        'text-font': ['Open Sans Semibold', 'Arial Unicode MS Regular'],
        'text-size': 10,
      },
      paint: {
        'text-color': '#E6EEF8',
      },
    });
  }

  if (!map.getLayer('entities-cameras')) {
    map.addLayer({
      id: 'entities-cameras',
      type: 'symbol',
      source: 'cameras-source',
      filter: ['!', ['has', 'point_count']],
      layout: {
        'icon-image': [
          'case',
          ['==', ['get', 'isLiveVideo'], true],
          'icon-camera-live',
          'icon-camera',
        ],
        'icon-size': ['case', ['==', ['get', 'isLiveVideo'], true], 0.94, 0.78],
        'icon-allow-overlap': true,
      },
    });
  }

  if (map.getStyle()?.glyphs && !map.getLayer('entities-labels')) {
    map.addLayer({
      id: 'entities-labels',
      type: 'symbol',
      source: 'entities-source',
      minzoom: 3.3,
      layout: {
        'text-field': ['get', 'callsign'],
        'text-font': ['Open Sans Semibold', 'Arial Unicode MS Regular'],
        'text-size': 10,
        'text-offset': [0, 1.45],
        'text-anchor': 'top',
        'text-optional': true,
      },
      paint: {
        'text-color': '#B8CCE0',
        'text-halo-color': '#05080D',
        'text-halo-width': 1.2,
      },
    });
  }

  if (map.getStyle()?.glyphs && !map.getLayer('aviation-labels')) {
    map.addLayer({
      id: 'aviation-labels',
      type: 'symbol',
      source: 'aviation-source',
      minzoom: 5.5,
      layout: {
        'text-field': ['get', 'callsign'],
        'text-font': ['Open Sans Semibold', 'Arial Unicode MS Regular'],
        'text-size': 9.5,
        'text-offset': [0, 1.4],
        'text-anchor': 'top',
        'text-optional': true,
      },
      paint: {
        'text-color': '#9CC2DC',
        'text-halo-color': '#05080D',
        'text-halo-width': 1.2,
      },
    });
  }

  // Selected entity targeting reticle
  if (!map.getLayer('selected-ring-outer')) {
    map.addLayer({
      id: 'selected-ring-outer',
      type: 'circle',
      source: 'selected-source',
      paint: {
        'circle-radius': 18,
        'circle-color': 'rgba(0, 229, 255, 0.08)',
        'circle-stroke-width': 1.75,
        'circle-stroke-color': '#00E5FF',
      },
    });
  }
}

export function MapViewport() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const styleReadyRef = useRef(false);
  const fallbackAppliedRef = useRef(false);
  const activeLayersRef = useRef<string[]>([]);
  const blueprint3dRef = useRef<Blueprint3dLayerController | null>(null);
  const [styleReadyTick, setStyleReadyTick] = useState(0);
  const [vecZoomTier, setVecZoomTier] = useState<0 | 1 | 2>(0);

  const projection = useOsintStore((s) => s.projection);
  const showTerminator = useOsintStore((s) => s.showTerminator);
  const showHeatmap = useOsintStore((s) => s.showHeatmap);
  const show3D = useOsintStore((s) => s.show3D);
  const autoRecenter = useOsintStore((s) => s.autoRecenter);
  const showTrails = useOsintStore((s) => s.showTrails);
  const prevShow3DRef = useRef(false);
  const layers = useOsintStore((s) => s.layers);
  const filters = useOsintStore((s) => s.filters);
  const entitiesByLayer = useOsintStore((s) => s.entitiesByLayer);
  const snapshots = useOsintStore((s) => s.snapshots);
  const playbackIndex = useOsintStore((s) => s.playbackIndex);
  const selectedEntityId = useOsintStore((s) => s.selectedEntityId);
  const selectedFlightRoute = useOsintStore((s) => s.selectedFlightRoute);
  const followEntityId = useOsintStore((s) => s.followEntityId);
  const rangeRings = useOsintStore((s) => s.rangeRings);
  const watchZones = useOsintStore((s) => s.watchZones);
  const watchZoneDrawRadiusKm = useOsintStore((s) => s.watchZoneDrawRadiusKm);
  const measurePoints = useOsintStore((s) => s.measurePoints);
  const measureMode = useOsintStore((s) => s.measureMode);
  const flyTarget = useOsintStore((s) => s.flyTarget);

  // Resolve active entity snapshot (LIVE vs Playback scrubbed snapshot)
  const activeEntitiesByLayer = useMemo(() => {
    if (playbackIndex !== null && snapshots[playbackIndex]) {
      return snapshots[playbackIndex].entities;
    }
    return entitiesByLayer;
  }, [entitiesByLayer, playbackIndex, snapshots]);

  const visibleAviation = useMemo(() => {
    if (!layers.aviation) return { list: [] as TrackedEntity[], priority: [] as TrackedEntity[] };
    const list: TrackedEntity[] = [];
    const priority: TrackedEntity[] = [];
    for (const e of activeEntitiesByLayer.aviation ?? []) {
      if (!filters.statuses[e.status]) continue;
      if (e.altitude * 3.28084 < filters.minAviationAltFt) continue;
      const role = e.metadata.aircraftRole as string | undefined;
      const kind = (e.metadata.aviationKind as string | undefined) ?? 'FLIGHT';
      if (filters.aviationFilter === 'FLIGHT' && (role !== 'CIVIL' || kind !== 'FLIGHT')) {
        continue;
      }
      if (filters.aviationFilter === 'PLANE' && (role !== 'CIVIL' || kind !== 'PLANE')) {
        continue;
      }
      if (filters.aviationFilter === 'DRONE' && role !== 'DRONE') continue;
      if (filters.aviationFilter === 'MIL' && role !== 'MIL') continue;
      list.push(e);
      if (role === 'MIL' || role === 'DRONE') priority.push(e);
    }
    return { list, priority };
  }, [
    activeEntitiesByLayer.aviation,
    filters.aviationFilter,
    filters.minAviationAltFt,
    filters.statuses,
    layers.aviation,
  ]);

  const visibleSatellites = useMemo(() => {
    if (!layers.satellites) return [];
    const out: TrackedEntity[] = [];
    for (const e of activeEntitiesByLayer.satellites ?? []) {
      if (!filters.statuses[e.status]) continue;
      if (!matchesSatelliteFilter(e, filters.satelliteOriginFilter)) continue;
      out.push(e);
    }
    return out;
  }, [
    activeEntitiesByLayer.satellites,
    filters.satelliteOriginFilter,
    filters.statuses,
    layers.satellites,
  ]);

  const visibleMaritime = useMemo(() => {
    if (!layers.maritime) return [];
    const out: TrackedEntity[] = [];
    for (const e of activeEntitiesByLayer.maritime ?? []) {
      if (!filters.statuses[e.status]) continue;
      out.push(e);
    }
    return out;
  }, [activeEntitiesByLayer.maritime, filters.statuses, layers.maritime]);

  const visibleStaticEntities = useMemo(() => {
    const out: TrackedEntity[] = [];
    const staticOrder: LayerId[] = ['seismic', 'cyber', 'recon'];
    for (const lid of staticOrder) {
      if (!layers[lid]) continue;
      for (const e of activeEntitiesByLayer[lid] ?? []) {
        if (!filters.statuses[e.status]) continue;
        if (lid === 'seismic' && (e.magnitude ?? 0) < filters.minSeismicMag) continue;
        out.push(e);
      }
    }
    return out;
  }, [
    activeEntitiesByLayer,
    filters.minSeismicMag,
    filters.statuses,
    layers,
  ]);

  const visibleCameras = useMemo(() => {
    if (!layers.cameras) return [];
    const allCams = activeEntitiesByLayer.cameras ?? [];
    const st = filters.statuses;
    if (st.ACTIVE && st.ELEVATED && st.CRITICAL && st.STATIONARY) return allCams;
    return allCams.filter((c) => st[c.status]);
  }, [activeEntitiesByLayer.cameras, filters.statuses, layers.cameras]);

  // Initialize MapLibre GL JS once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: CARTO_DARK_STYLE_URL,
      center: [15, 20],
      zoom: 1.85,
      pitch: 0,
      bearing: 0,
      attributionControl: { compact: true },
      maxPitch: 65,
    });

    mapRef.current = map;

    const onStyleReady = () => {
      styleReadyRef.current = true;
      ensureOverlaySourcesAndLayers(map);
      if (!blueprint3dRef.current) {
        blueprint3dRef.current = createBlueprint3dLayer(map);
      }
      if (!map.getLayer('blueprint-3d-flight')) {
        map.addLayer(blueprint3dRef.current.layer);
      }
      activeLayersRef.current = INTERACTIVE_LAYERS.filter((id) => Boolean(map.getLayer(id)));
      try {
        const proj = useOsintStore.getState().projection;
        map.setProjection({ type: proj === 'globe' ? 'globe' : 'mercator' });
      } catch {
        // Ignore if projection unsupported on older style transition
      }
      setStyleReadyTick((t) => t + 1);
    };

    map.on('style.load', onStyleReady);

    map.on('error', () => {
      if (!fallbackAppliedRef.current && !styleReadyRef.current) {
        fallbackAppliedRef.current = true;
        useOsintStore.getState().setBasemapHealthy(false);
        map.setStyle(FALLBACK_DARK_STYLE);
      }
    });

    // If CARTO style takes > 5.5s (e.g. offline), swap to instant local dark tactical style
    const styleWatchdog = window.setTimeout(() => {
      if (!styleReadyRef.current && !fallbackAppliedRef.current) {
        fallbackAppliedRef.current = true;
        useOsintStore.getState().setBasemapHealthy(false);
        map.setStyle(FALLBACK_DARK_STYLE);
      }
    }, 5500);

    let mouseRaf = 0;
    let lastHitCheckMs = 0;
    let latestPoint: { x: number; y: number; lat: number; lon: number; onCanvas: boolean } | null =
      null;
    const canvasEl = map.getCanvas();

    map.on('mousemove', (e) => {
      latestPoint = {
        x: e.point.x,
        y: e.point.y,
        lat: e.lngLat.lat,
        lon: e.lngLat.lng,
        onCanvas: e.originalEvent.target === canvasEl,
      };
      if (mouseRaf) return;
      mouseRaf = window.requestAnimationFrame(() => {
        mouseRaf = 0;
        if (!latestPoint) return;
        useCursorStore.getState().setCursorCoords({
          lat: latestPoint.lat,
          lon: latestPoint.lon,
        });

        if (!latestPoint.onCanvas || !styleReadyRef.current || map.isMoving()) return;
        const stNow = useOsintStore.getState();
        if (stNow.measureMode || stNow.watchZoneDrawRadiusKm !== null) {
          canvasEl.style.cursor = 'crosshair';
          return;
        }
        const nowMs = performance.now();
        if (nowMs - lastHitCheckMs < 65) return;
        lastHitCheckMs = nowMs;
        const activeLayers = activeLayersRef.current;
        if (activeLayers.length === 0) return;
        const bbox: [maplibregl.PointLike, maplibregl.PointLike] = [
          [latestPoint.x - 7, latestPoint.y - 7],
          [latestPoint.x + 7, latestPoint.y + 7],
        ];
        const hits = map.queryRenderedFeatures(bbox, { layers: activeLayers });
        canvasEl.style.cursor = hits.length > 0 ? 'pointer' : 'grab';
      });
    });

    map.on('mouseout', () => {
      useCursorStore.getState().setCursorCoords(null);
    });

    map.on('moveend', () => {
      const c = map.getCenter();
      const z = map.getZoom();
      setVecZoomTier(z >= 5.2 ? 2 : z >= 4.5 ? 1 : 0);
      useOsintStore.getState().setViewport({
        lat: c.lat,
        lon: c.lng,
        zoom: z,
        pitch: map.getPitch(),
        bearing: map.getBearing(),
      });
      if (useOsintStore.getState().show3D && blueprint3dRef.current) {
        map.triggerRepaint();
      }
    });

    map.on('click', (e) => {
      if (!styleReadyRef.current) return;
      const st = useOsintStore.getState();
      if (st.watchZoneDrawRadiusKm !== null) {
        st.addWatchZone({
          label: `ZONE-${st.watchZones.length + 1}`,
          lat: Number(e.lngLat.lat.toFixed(4)),
          lon: Number(e.lngLat.lng.toFixed(4)),
          radiusKm: st.watchZoneDrawRadiusKm,
        });
        st.setActiveDrawerTab('feed');
        return;
      }
      if (st.measureMode) {
        st.addMeasurePoint({
          lat: e.lngLat.lat,
          lon: e.lngLat.lng,
        });
        return;
      }
      const activeLayers = activeLayersRef.current;
      if (activeLayers.length === 0) return;
      const bbox: [maplibregl.PointLike, maplibregl.PointLike] = [
        [e.point.x - 8, e.point.y - 8],
        [e.point.x + 8, e.point.y + 8],
      ];
      const hits = map.queryRenderedFeatures(bbox, { layers: activeLayers });
      if (hits.length > 0) {
        const hit = hits[0];
        if (hit.layer.id === 'cameras-clusters' && hit.properties?.cluster_id !== undefined) {
          const clusterId = Number(hit.properties.cluster_id);
          const camSrc = map.getSource('cameras-source') as maplibregl.GeoJSONSource | undefined;
          const coords = (hit.geometry as GeoJSON.Point).coordinates as [number, number];
          camSrc
            ?.getClusterExpansionZoom(clusterId)
            .then((zoom) => {
              map.easeTo({ center: coords, zoom: Math.min(12, zoom + 0.6), duration: 650 });
            })
            .catch(() => {
              map.easeTo({ center: coords, zoom: map.getZoom() + 2, duration: 650 });
            });
          return;
        }
        const entityId = hit.properties?.id as string | undefined;
        if (entityId) {
          useOsintStore.getState().selectEntity(entityId);
          return;
        }
      }
    });

    const onMapPan = (ev: Event) => {
      const detail = (ev as CustomEvent<{ dx: number; dy: number }>).detail;
      if (!detail) return;
      map.panBy([detail.dx, detail.dy], { duration: 180 });
    };
    window.addEventListener('ge-map-pan', onMapPan);

    return () => {
      window.removeEventListener('ge-map-pan', onMapPan);
      if (mouseRaf) window.cancelAnimationFrame(mouseRaf);
      window.clearTimeout(styleWatchdog);
      styleReadyRef.current = false;
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Sync 2D Mercator / 3D Globe projection
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;
    try {
      map.setProjection({ type: projection === 'globe' ? 'globe' : 'mercator' });
    } catch {
      // Ignore projection transition errors
    }
  }, [projection, styleReadyTick]);

  // Toggle WebGL entity density heatmap layer
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current || !map.getLayer('entities-heatmap')) return;
    map.setLayoutProperty(
      'entities-heatmap',
      'visibility',
      showHeatmap ? 'visible' : 'none'
    );
  }, [showHeatmap, styleReadyTick]);

  // Toggle 3D Blueprint Mode (CAD grid, terrain relief, 3D buildings, 3D flying aircraft & tethers)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;

    const vis = show3D ? 'visible' : 'none';
    for (const lid of [
      'blueprint-tint-fill',
      'blueprint-grid-line',
      'terrain-hillshade',
      'buildings-3d',
      'telemetry-3d-extrusions',
    ]) {
      if (map.getLayer(lid)) {
        map.setLayoutProperty(lid, 'visibility', vis);
      }
    }

    // Dim flat 2D aviation & satellite stickers in 3D Blueprint mode while preserving click hit-testing
    for (const flatId of [
      'entities-aviation',
      'entities-aviation-dense',
      'entities-aviation-priority',
      'entities-satellites',
    ]) {
      if (map.getLayer(flatId)) {
        map.setPaintProperty(flatId, 'icon-opacity', show3D ? 0.02 : flatId === 'entities-aviation' ? 0.82 : 1);
      }
    }

    try {
      if (show3D && map.getSource('terrain-dem')) {
        map.setTerrain({ source: 'terrain-dem', exaggeration: 1.85 });
      } else {
        map.setTerrain(null);
      }
    } catch {
      // Ignore terrain projection transition limits
    }

    if (prevShow3DRef.current !== show3D) {
      prevShow3DRef.current = show3D;
      map.easeTo({
        pitch: show3D ? 58 : 0,
        bearing: show3D ? -18 : 0,
        duration: 800,
      });
    }
  }, [show3D, styleReadyTick]);

  // Sync 3D Volumetric Extrusion Geometry + Custom WebGL 3D Flying Planes when 3D Mode is enabled
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;

    blueprint3dRef.current?.updateData({
      enabled: show3D,
      aircraft: show3D ? visibleAviation.list : [],
      satellites: show3D ? visibleSatellites : [],
      selectedId: selectedEntityId,
    });

    const src = map.getSource('telemetry-3d-source') as maplibregl.GeoJSONSource | undefined;
    if (!src) return;

    if (!show3D) {
      src.setData(EMPTY_FC);
      return;
    }

    const features: GeoJSON.Feature[] = [];

    for (const e of visibleStaticEntities) {
      if (e.layer === 'seismic') {
        const mag = e.magnitude ?? 3.5;
        const color =
          e.severity === 'CRIT'
            ? '#FF3B5C'
            : e.severity === 'ELEV'
              ? '#FFB020'
              : '#FACC15';
        features.push({
          type: 'Feature',
          properties: {
            color,
            height: Math.round(mag * 55_000),
          },
          geometry: {
            type: 'Polygon',
            coordinates: [generateCircleRing(e.lon, e.lat, 14 + mag * 4, 12)],
          },
        });
      } else if (e.layer === 'cyber') {
        const color =
          e.severity === 'CRIT'
            ? '#FF3B5C'
            : e.severity === 'ELEV'
              ? '#FFB020'
              : '#00E5FF';
        features.push({
          type: 'Feature',
          properties: {
            color,
            height: e.severity === 'CRIT' ? 240_000 : 140_000,
          },
          geometry: {
            type: 'Polygon',
            coordinates: [generateCircleRing(e.lon, e.lat, 18, 8)],
          },
        });
      }
    }

    src.setData({ type: 'FeatureCollection', features });
  }, [
    show3D,
    visibleStaticEntities,
    visibleAviation,
    visibleSatellites,
    selectedEntityId,
    styleReadyTick,
  ]);

  // Handle programmatic camera fly-to
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !flyTarget) return;
    map.flyTo({
      center: [flyTarget.lon, flyTarget.lat],
      zoom: flyTarget.zoom ?? map.getZoom(),
      pitch: flyTarget.pitch ?? map.getPitch(),
      bearing: flyTarget.bearing ?? 0,
      duration: 1100,
      essential: true,
    });
  }, [flyTarget]);

  // Auto-Recenter Watchdog: smoothly returns to selected target or Global center after 8s idle
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !autoRecenter || !styleReadyRef.current) return;

    let idleTimer = 0;

    const scheduleRecenter = () => {
      window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(() => {
        const st = useOsintStore.getState();
        if (!st.autoRecenter || map.isMoving()) return;

        let targetLat = 20;
        let targetLon = 15;
        let targetZoom = 1.85;
        let foundTarget = false;

        if (st.selectedEntityId) {
          for (const list of Object.values(st.entitiesByLayer)) {
            const ent = list.find((e) => e.id === st.selectedEntityId);
            if (ent) {
              targetLat = ent.lat;
              targetLon = ent.lon;
              targetZoom = Math.max(4.5, map.getZoom());
              foundTarget = true;
              break;
            }
          }
        }

        const c = map.getCenter();
        const distDeg = Math.hypot(c.lat - targetLat, c.lng - targetLon);
        const zoomDiff = Math.abs(map.getZoom() - targetZoom);

        if ((foundTarget && distDeg > 0.15) || (!foundTarget && (distDeg > 4 || zoomDiff > 0.45))) {
          map.flyTo({
            center: [targetLon, targetLat],
            zoom: foundTarget ? targetZoom : 1.85,
            pitch: st.show3D ? 58 : 0,
            bearing: st.show3D ? -18 : 0,
            duration: 1100,
            essential: true,
          });
        }
      }, 8000);
    };

    map.on('moveend', scheduleRecenter);
    map.on('dragend', scheduleRecenter);
    map.on('zoomend', scheduleRecenter);
    scheduleRecenter();

    return () => {
      window.clearTimeout(idleTimer);
      map.off('moveend', scheduleRecenter);
      map.off('dragend', scheduleRecenter);
      map.off('zoomend', scheduleRecenter);
    };
  }, [autoRecenter, styleReadyTick]);

  // Sync Solar Day/Night Terminator every 30s or when toggled
  useEffect(() => {
    const updateTerminator = () => {
      const map = mapRef.current;
      if (!map || !styleReadyRef.current) return;
      const src = map.getSource('terminator-source') as maplibregl.GeoJSONSource | undefined;
      if (!src) return;
      src.setData(showTerminator ? computeSolarTerminatorGeoJSON(new Date()) : EMPTY_FC);
    };

    updateTerminator();
    const timer = window.setInterval(updateTerminator, 30_000);
    return () => window.clearInterval(timer);
  }, [showTerminator, styleReadyTick]);

  // Sync Geodesic Measure Line & Endpoints
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;

    const features: GeoJSON.Feature[] = measurePoints.map((pt) => ({
      type: 'Feature',
      properties: {},
      geometry: { type: 'Point', coordinates: [pt.lon, pt.lat] },
    }));

    if (measurePoints.length === 2) {
      const [p1, p2] = measurePoints;
      const segs = generateGreatCircleArc(p1.lon, p1.lat, p2.lon, p2.lat);
      for (const seg of segs) {
        features.push({
          type: 'Feature',
          properties: {},
          geometry: { type: 'LineString', coordinates: seg },
        });
      }
    }

    const src = map.getSource('measure-source') as maplibregl.GeoJSONSource | undefined;
    if (src) src.setData({ type: 'FeatureCollection', features });

    map.getCanvas().style.cursor =
      measureMode || watchZoneDrawRadiusKm !== null ? 'crosshair' : 'grab';
  }, [measureMode, measurePoints, watchZoneDrawRadiusKm, styleReadyTick]);

  // Sync clustered cameras-source ONLY when cameras list/filter changes (keeps 7,700+ cameras at 60fps!)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;

    const cameraFeatures: GeoJSON.Feature[] = [];
    for (const c of visibleCameras) {
      cameraFeatures.push({
        type: 'Feature',
        properties: {
          id: c.id,
          layer: 'cameras',
          callsign: c.callsign,
          isLiveVideo: Boolean(c.camera?.isLiveVideo),
        },
        geometry: { type: 'Point', coordinates: [c.lon, c.lat] },
      });
    }

    const src = map.getSource('cameras-source') as maplibregl.GeoJSONSource | undefined;
    if (src) src.setData({ type: 'FeatureCollection', features: cameraFeatures });
  }, [visibleCameras, styleReadyTick]);

  // Sync camera FOV cones & selected camera ring
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;

    const src = map.getSource('camera-fov-source') as maplibregl.GeoJSONSource | undefined;
    if (!src) return;

    const zoom = map.getZoom();
    const isCamSelected = Boolean(selectedEntityId?.startsWith('cam-'));
    if (zoom < 6.0 && !isCamSelected) {
      src.setData(EMPTY_FC);
      return;
    }

    const fovFeatures: GeoJSON.Feature[] = [];
    for (const c of visibleCameras) {
      const isSelected = c.id === selectedEntityId;
      if (c.camera && (isSelected || (zoom >= 6.0 && fovFeatures.length < 24))) {
        const halfFov = c.camera.fovDeg / 2;
        const coneCoords: Array<[number, number]> = [[c.lon, c.lat]];
        const steps = 12;
        for (let i = 0; i <= steps; i++) {
          const ang = c.heading - halfFov + (i / steps) * c.camera.fovDeg;
          coneCoords.push(destinationPoint(c.lat, c.lon, ang, c.camera.rangeKm));
        }
        coneCoords.push([c.lon, c.lat]);
        fovFeatures.push({
          type: 'Feature',
          properties: { id: c.id, selected: isSelected },
          geometry: { type: 'Polygon', coordinates: [coneCoords] },
        });
      }
    }

    src.setData({ type: 'FeatureCollection', features: fovFeatures });
  }, [visibleCameras, selectedEntityId, styleReadyTick]);

  // Sync static overlays (seismic epicenters & cyber/recon great-circle arcs) ONLY when static layers change
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;

    const seismicFeatures: GeoJSON.Feature[] = [];
    const arcFeatures: GeoJSON.Feature[] = [];

    for (const e of visibleStaticEntities) {
      if (e.layer === 'seismic') {
        const color =
          e.severity === 'CRIT'
            ? '#FF3B5C'
            : e.severity === 'ELEV'
              ? '#FFB020'
              : '#FACC15';
        seismicFeatures.push({
          type: 'Feature',
          properties: {
            id: e.id,
            callsign: e.callsign,
            magnitude: e.magnitude ?? 3.5,
            color,
          },
          geometry: { type: 'Point', coordinates: [e.lon, e.lat] },
        });
      }

      if ((e.layer === 'cyber' || e.layer === 'recon') && e.arcTarget) {
        const arcSegs = generateGreatCircleArc(
          e.lon,
          e.lat,
          e.arcTarget.lon,
          e.arcTarget.lat
        );
        const arcColor =
          e.layer === 'recon'
            ? '#38BDF8'
            : e.severity === 'CRIT'
              ? '#FF3B5C'
              : e.severity === 'ELEV'
                ? '#FFB020'
                : '#00E5FF';
        for (const seg of arcSegs) {
          arcFeatures.push({
            type: 'Feature',
            properties: { color: arcColor },
            geometry: { type: 'LineString', coordinates: seg },
          });
        }
      }
    }

    const seisSrc = map.getSource('seismic-source') as maplibregl.GeoJSONSource | undefined;
    if (seisSrc) seisSrc.setData({ type: 'FeatureCollection', features: seismicFeatures });

    const arcsSrc = map.getSource('arcs-source') as maplibregl.GeoJSONSource | undefined;
    if (arcsSrc) arcsSrc.setData({ type: 'FeatureCollection', features: arcFeatures });
  }, [visibleStaticEntities, styleReadyTick]);

  const selectedSatForRing = useMemo(() => {
    if (!selectedEntityId || !selectedEntityId.startsWith('sat-') || !layers.satellites) {
      return null;
    }
    return (
      (activeEntitiesByLayer.satellites ?? []).find(
        (e) => e.id === selectedEntityId && e.footprintKm
      ) ?? null
    );
  }, [activeEntitiesByLayer.satellites, layers.satellites, selectedEntityId]);

  // Sync operator range rings & selected satellite sensor footprint without touching static overlays
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;

    const ringFeatures: GeoJSON.Feature[] = [];

    if (selectedSatForRing?.footprintKm) {
      ringFeatures.push({
        type: 'Feature',
        properties: { color: '#A855F7', fillOpacity: 0.08 },
        geometry: {
          type: 'Polygon',
          coordinates: [
            generateCircleRing(
              selectedSatForRing.lon,
              selectedSatForRing.lat,
              selectedSatForRing.footprintKm,
              72
            ),
          ],
        },
      });
    }

    for (const ring of rangeRings) {
      ringFeatures.push({
        type: 'Feature',
        properties: { color: '#00E5FF', fillOpacity: 0.06 },
        geometry: {
          type: 'Polygon',
          coordinates: [generateCircleRing(ring.lon, ring.lat, ring.radiusKm, 72)],
        },
      });
    }

    for (const zone of watchZones) {
      ringFeatures.push({
        type: 'Feature',
        properties: { color: '#FFB020', fillOpacity: 0.08 },
        geometry: {
          type: 'Polygon',
          coordinates: [generateCircleRing(zone.lon, zone.lat, zone.radiusKm, 72)],
        },
      });
    }

    const ringSrc = map.getSource('range-rings-source') as maplibregl.GeoJSONSource | undefined;
    if (ringSrc) ringSrc.setData({ type: 'FeatureCollection', features: ringFeatures });
  }, [rangeRings, watchZones, selectedSatForRing, styleReadyTick]);

  // 1a. Sync aviation-source independently so satellite/maritime ticks never re-tile 10k aircraft
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;

    const airList = visibleAviation.list;
    const features = new Array<GeoJSON.Feature>(airList.length);
    for (let i = 0; i < airList.length; i++) {
      const e = airList[i];
      const role = (e.metadata.aircraftRole as string | undefined) ?? 'CIVIL';
      const aviationKind = (e.metadata.aviationKind as string | undefined) ?? 'FLIGHT';
      features[i] = {
        type: 'Feature',
        properties: {
          id: e.id,
          callsign: e.callsign,
          aircraftRole: role,
          aviationKind,
          heading: e.heading,
        },
        geometry: { type: 'Point', coordinates: [e.lon, e.lat] },
      };
    }

    const src = map.getSource('aviation-source') as maplibregl.GeoJSONSource | undefined;
    if (src) src.setData({ type: 'FeatureCollection', features });
  }, [visibleAviation, styleReadyTick]);

  // 1b. Sync satellites, maritime & static entities-source cleanly (~1k points max)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;

    const entityFeatures = new Array<GeoJSON.Feature>(
      visibleStaticEntities.length + visibleSatellites.length + visibleMaritime.length
    );
    let writeIdx = 0;

    for (let i = 0; i < visibleStaticEntities.length; i++) {
      const e = visibleStaticEntities[i];
      if (e.layer === 'seismic') continue;
      entityFeatures[writeIdx++] = {
        type: 'Feature',
        properties: {
          id: e.id,
          layer: e.layer,
          callsign: e.callsign,
          classification: e.classification,
          severity: e.severity,
          heading: e.heading,
        },
        geometry: { type: 'Point', coordinates: [e.lon, e.lat] },
      };
    }

    for (let i = 0; i < visibleSatellites.length; i++) {
      const e = visibleSatellites[i];
      const originCode = (e.metadata.originCode as string | undefined) ?? 'OTHER';
      entityFeatures[writeIdx++] = {
        type: 'Feature',
        properties: {
          id: e.id,
          layer: 'satellites',
          callsign: e.callsign,
          classification: e.classification,
          originCode,
          severity: e.severity,
          heading: e.heading,
        },
        geometry: { type: 'Point', coordinates: [e.lon, e.lat] },
      };
    }

    for (let i = 0; i < visibleMaritime.length; i++) {
      const e = visibleMaritime[i];
      entityFeatures[writeIdx++] = {
        type: 'Feature',
        properties: {
          id: e.id,
          layer: 'maritime',
          callsign: e.callsign,
          classification: e.classification,
          severity: e.severity,
          heading: e.heading,
        },
        geometry: { type: 'Point', coordinates: [e.lon, e.lat] },
      };
    }

    entityFeatures.length = writeIdx;
    const src = map.getSource('entities-source') as maplibregl.GeoJSONSource | undefined;
    if (src) src.setData({ type: 'FeatureCollection', features: entityFeatures });
  }, [visibleSatellites, visibleMaritime, visibleStaticEntities, styleReadyTick]);

  // 2. Sync trails, orbital ground tracks & velocity vectors without scanning 10k civil planes when global
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;

    const trailFeatures: GeoJSON.Feature[] = [];
    const vectorFeatures: GeoJSON.Feature[] = [];

    const showCivilAirVec = vecZoomTier >= 2;
    const showCivilSeaVec = vecZoomTier >= 1;
    let shownSatOrbits = 0;

    // Only scan full aircraft list when zoomed in (`>=5.2`) or when trails are toggled ON
    const airScanList =
      showCivilAirVec || showTrails ? visibleAviation.list : visibleAviation.priority;
    let selectedCivilHandled = false;

    const pushAirVectorsAndTrails = (e: TrackedEntity) => {
      const isSelected = e.id === selectedEntityId;
      const role = e.metadata.aircraftRole as string | undefined;
      const aviationKind = (e.metadata.aviationKind as string | undefined) ?? 'FLIGHT';

      if (role === 'MIL' || role === 'DRONE' || isSelected || showCivilAirVec) {
        const tip = destinationPoint(e.lat, e.lon, e.heading, 42);
        if (Math.abs(tip[0] - e.lon) < 180) {
          vectorFeatures.push({
            type: 'Feature',
            properties: {
              color:
                role === 'DRONE'
                  ? '#FF4D6D'
                  : e.classification === 'MIL' || e.classification === 'GOV'
                    ? '#FFB020'
                    : aviationKind === 'PLANE'
                      ? '#2DD4BF'
                      : '#00E5FF',
            },
            geometry: {
              type: 'LineString',
              coordinates: [[e.lon, e.lat], tip],
            },
          });
        }
      }

      if ((showTrails || isSelected) && e.trail && e.trail.length > 1) {
        const segs = getCachedTrailSegments(e.trail);
        for (const seg of segs) {
          trailFeatures.push({
            type: 'Feature',
            properties: {
              color:
                role === 'DRONE'
                  ? '#FF4D6D'
                  : e.classification === 'MIL'
                    ? '#FFB020'
                    : '#00E5FF',
              width: isSelected ? 2.2 : 1.15,
              opacity: isSelected ? 0.88 : 0.36,
            },
            geometry: { type: 'LineString', coordinates: seg },
          });
        }
      }
    };

    for (let i = 0; i < airScanList.length; i++) {
      const e = airScanList[i];
      if (e.id === selectedEntityId) selectedCivilHandled = true;
      pushAirVectorsAndTrails(e);
    }

    if (!selectedCivilHandled && selectedEntityId?.startsWith('ac-')) {
      const selAc = visibleAviation.list.find((e) => e.id === selectedEntityId);
      if (selAc) pushAirVectorsAndTrails(selAc);
    }

    for (let i = 0; i < visibleMaritime.length; i++) {
      const e = visibleMaritime[i];
      const isSelected = e.id === selectedEntityId;
      if (e.speed >= 0.5 && (e.classification === 'MIL' || isSelected || showCivilSeaVec)) {
        const tip = destinationPoint(e.lat, e.lon, e.heading, 16);
        if (Math.abs(tip[0] - e.lon) < 180) {
          vectorFeatures.push({
            type: 'Feature',
            properties: {
              color: e.classification === 'MIL' ? '#FFB020' : '#00FF9C',
            },
            geometry: {
              type: 'LineString',
              coordinates: [[e.lon, e.lat], tip],
            },
          });
        }
      }
      if ((showTrails || isSelected) && e.trail && e.trail.length > 1) {
        const segs = getCachedTrailSegments(e.trail);
        for (const seg of segs) {
          trailFeatures.push({
            type: 'Feature',
            properties: {
              color: '#00FF9C',
              width: isSelected ? 2.2 : 1.15,
              opacity: isSelected ? 0.88 : 0.36,
            },
            geometry: { type: 'LineString', coordinates: seg },
          });
        }
      }
    }

    for (let i = 0; i < visibleSatellites.length; i++) {
      const e = visibleSatellites[i];
      const isSelected = e.id === selectedEntityId;
      if (e.orbitPath && e.orbitPath.length > 1) {
        const showThisOrbit =
          isSelected ||
          filters.satelliteOriginFilter !== 'ALL' ||
          (showTrails &&
            shownSatOrbits < 5 &&
            /^(ISS|CSS|TIANHE|HST|NOAA-20|SENTINEL-2)/i.test(e.callsign));
        if (showThisOrbit) {
          if (!isSelected) shownSatOrbits += 1;
          const originCode = (e.metadata.originCode as string | undefined) ?? 'OTHER';
          const satOrbitColor =
            originCode === 'US'
              ? '#38BDF8'
              : originCode === 'CN'
                ? '#FF4D6D'
                : originCode === 'EU'
                  ? '#00D084'
                  : originCode === 'RU'
                    ? '#FFB020'
                    : originCode === 'IN'
                      ? '#FB923C'
                      : originCode === 'JP'
                        ? '#F472B6'
                        : '#A855F7';
          const segs = getCachedOrbitSegments(e.orbitPath);
          for (const seg of segs) {
            trailFeatures.push({
              type: 'Feature',
              properties: {
                color: satOrbitColor,
                width: isSelected ? 2.1 : 0.9,
                opacity: isSelected ? 0.85 : filters.satelliteOriginFilter !== 'ALL' ? 0.28 : 0.22,
              },
              geometry: { type: 'LineString', coordinates: seg },
            });
          }
        }
      }
    }

    const trailsSrc = map.getSource('trails-source') as maplibregl.GeoJSONSource | undefined;
    if (trailsSrc) trailsSrc.setData({ type: 'FeatureCollection', features: trailFeatures });

    const vecSrc = map.getSource('vectors-source') as maplibregl.GeoJSONSource | undefined;
    if (vecSrc) vecSrc.setData({ type: 'FeatureCollection', features: vectorFeatures });
  }, [
    visibleAviation,
    visibleMaritime,
    visibleSatellites,
    selectedEntityId,
    showTrails,
    vecZoomTier,
    filters.satelliteOriginFilter,
    styleReadyTick,
  ]);

  // 3. Sync single selected target reticle & follow-camera lock without touching 15k entity points
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;

    const selSrc = map.getSource('selected-source') as maplibregl.GeoJSONSource | undefined;
    if (!selectedEntityId) {
      if (selSrc) selSrc.setData(EMPTY_FC);
      return;
    }

    let selectedEntity: TrackedEntity | undefined;
    if (selectedEntityId.startsWith('cam-')) {
      selectedEntity = visibleCameras.find((c) => c.id === selectedEntityId);
    } else if (selectedEntityId.startsWith('ac-')) {
      selectedEntity = visibleAviation.list.find((e) => e.id === selectedEntityId);
    } else if (selectedEntityId.startsWith('sat-')) {
      selectedEntity = visibleSatellites.find((e) => e.id === selectedEntityId);
    } else if (selectedEntityId.startsWith('ais-')) {
      selectedEntity = visibleMaritime.find((e) => e.id === selectedEntityId);
    } else {
      selectedEntity = visibleStaticEntities.find((e) => e.id === selectedEntityId);
    }

    if (selSrc) {
      selSrc.setData(
        selectedEntity
          ? {
              type: 'FeatureCollection',
              features: [
                {
                  type: 'Feature',
                  properties: { id: selectedEntity.id },
                  geometry: {
                    type: 'Point',
                    coordinates: [selectedEntity.lon, selectedEntity.lat],
                  },
                },
              ],
            }
          : EMPTY_FC
      );
    }

    if (followEntityId && selectedEntity && selectedEntity.id === followEntityId) {
      map.easeTo({
        center: [selectedEntity.lon, selectedEntity.lat],
        duration: 950,
      });
    }
  }, [
    selectedEntityId,
    followEntityId,
    visibleAviation,
    visibleSatellites,
    visibleMaritime,
    visibleStaticEntities,
    visibleCameras,
    styleReadyTick,
  ]);

  // 4. Sync active registered flight route corridor (DEP -> live aircraft -> ARR)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;
    const src = map.getSource('flight-route-source') as maplibregl.GeoJSONSource | undefined;
    if (!src) return;

    if (!selectedFlightRoute || selectedFlightRoute.entityId !== selectedEntityId) {
      src.setData(EMPTY_FC);
      return;
    }

    const ac = visibleAviation.list.find((e) => e.id === selectedFlightRoute.entityId);
    const features: GeoJSON.Feature[] = [];
    const { origin, dest } = selectedFlightRoute;

    if (origin) {
      features.push({
        type: 'Feature',
        properties: {
          label: `DEP ${origin.iata ?? origin.icao}`,
          color: '#38BDF8',
        },
        geometry: { type: 'Point', coordinates: [origin.lon, origin.lat] },
      });
      if (ac) {
        const segs = generateGreatCircleArc(origin.lon, origin.lat, ac.lon, ac.lat, 28);
        for (const seg of segs) {
          features.push({
            type: 'Feature',
            properties: { leg: 'flown' },
            geometry: { type: 'LineString', coordinates: seg },
          });
        }
      }
    }

    if (dest) {
      features.push({
        type: 'Feature',
        properties: {
          label: `ARR ${dest.iata ?? dest.icao}`,
          color: '#00D084',
        },
        geometry: { type: 'Point', coordinates: [dest.lon, dest.lat] },
      });
      if (ac) {
        const segs = generateGreatCircleArc(ac.lon, ac.lat, dest.lon, dest.lat, 28);
        for (const seg of segs) {
          features.push({
            type: 'Feature',
            properties: { leg: 'remaining' },
            geometry: { type: 'LineString', coordinates: seg },
          });
        }
      } else if (origin) {
        const segs = generateGreatCircleArc(origin.lon, origin.lat, dest.lon, dest.lat, 36);
        for (const seg of segs) {
          features.push({
            type: 'Feature',
            properties: { leg: 'remaining' },
            geometry: { type: 'LineString', coordinates: seg },
          });
        }
      }
    }

    src.setData({ type: 'FeatureCollection', features });
  }, [selectedEntityId, selectedFlightRoute, visibleAviation, styleReadyTick]);

  return (
    <div
      ref={containerRef}
      className="absolute inset-0 w-full h-full bg-[#05080D]"
      data-testid="map-viewport"
    />
  );
}
