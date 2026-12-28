import { create } from 'zustand';
import type {
  CameraFlyTarget,
  EntityStatus,
  FeedHealth,
  FeedKey,
  LayerId,
  MapProjectionMode,
  MapViewportState,
  MeasurePoint,
  OsintEvent,
  RangeRing,
  ReconResult,
  SeverityLevel,
  TelemetrySnapshot,
  TrackedEntity,
  WatchZone,
} from '../types/osint';

export type InspectorTab = 'inspector' | 'feed' | 'air' | 'cams' | 'vehicle' | 'recon';

export type AviationRoleFilter = 'ALL' | 'FLIGHT' | 'PLANE' | 'MIL' | 'DRONE';

export type SatelliteOriginFilter = string;

export type OpMode = 'ALL' | 'AIRSPACE' | 'MARITIME' | 'CYBER';

export type UiThemeId = 'nato-cobalt' | 'blackwire' | 'phosphor' | 'amber-sigint';

export const UI_THEME_ORDER: ReadonlyArray<{ id: UiThemeId; label: string }> = [
  { id: 'nato-cobalt', label: 'COBALT' },
  { id: 'blackwire', label: 'OBSIDIAN' },
  { id: 'phosphor', label: 'PHOSPHOR' },
  { id: 'amber-sigint', label: 'AMBER' },
];

const THEME_STORAGE_KEY = 'bw_ui_theme_v1';

function loadInitialTheme(): UiThemeId {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY) as UiThemeId | null;
    if (raw && UI_THEME_ORDER.some((t) => t.id === raw)) return raw;
  } catch {
    // Ignore storage errors
  }
  return 'nato-cobalt';
}

function saveTheme(theme: UiThemeId) {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Ignore storage errors
  }
}

export interface ActiveFlightRouteAirport {
  icao: string;
  iata?: string;
  airport: string;
  countryCode?: string;
  lat: number;
  lon: number;
}

export interface ActiveFlightRoute {
  entityId: string;
  callsign: string;
  routeCode: string;
  origin?: ActiveFlightRouteAirport;
  dest?: ActiveFlightRouteAirport;
}

export interface FilterState {
  minAviationAltFt: number;
  aviationFilter: AviationRoleFilter;
  satelliteOriginFilter: SatelliteOriginFilter;
  minSeismicMag: number;
  statuses: Record<EntityStatus, boolean>;
}

export interface WatchlistItem {
  id: string;
  callsign: string;
  layer: LayerId;
  subtitle: string;
  lat: number;
  lon: number;
  addedAt: number;
}

const WATCHLIST_STORAGE_KEY = 'blackwire_watchlist_v1';

function loadInitialWatchlist(): WatchlistItem[] {
  try {
    const raw = localStorage.getItem(WATCHLIST_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as WatchlistItem[]).slice(0, 25) : [];
  } catch {
    return [];
  }
}

function saveWatchlist(items: WatchlistItem[]) {
  try {
    localStorage.setItem(WATCHLIST_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
}

const WATCHZONES_STORAGE_KEY = 'bw_watchzones_v1';

function loadInitialWatchZones(): WatchZone[] {
  try {
    const raw = localStorage.getItem(WATCHZONES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as WatchZone[]).slice(0, 12) : [];
  } catch {
    return [];
  }
}

function saveWatchZones(items: WatchZone[]) {
  try {
    localStorage.setItem(WATCHZONES_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
}

interface OsintStore {
  // Boot, Theme & UI visibility
  uiTheme: UiThemeId;
  setUiTheme: (theme: UiThemeId) => void;
  cycleUiTheme: () => void;
  bootComplete: boolean;
  setBootComplete: (done: boolean) => void;
  hudVisible: boolean;
  toggleHudVisible: () => void;
  leftRailOpen: boolean;
  setLeftRailOpen: (open: boolean) => void;
  rightDrawerOpen: boolean;
  setRightDrawerOpen: (open: boolean) => void;
  activeDrawerTab: InspectorTab;
  setActiveDrawerTab: (tab: InspectorTab) => void;
  commandPaletteOpen: boolean;
  setCommandPaletteOpen: (open: boolean) => void;
  matrixOpen: boolean;
  toggleMatrixOpen: () => void;
  setMatrixOpen: (open: boolean) => void;
  sourcesModalOpen: boolean;
  setSourcesModalOpen: (open: boolean) => void;
  measureMode: boolean;
  toggleMeasureMode: () => void;
  measurePoints: MeasurePoint[];
  addMeasurePoint: (pt: MeasurePoint) => void;
  clearMeasure: () => void;

  // Map & visual toggles
  projection: MapProjectionMode;
  toggleProjection: () => void;
  setProjection: (proj: MapProjectionMode) => void;
  showTerminator: boolean;
  toggleTerminator: () => void;
  showHeatmap: boolean;
  toggleHeatmap: () => void;
  show3D: boolean;
  toggle3D: () => void;
  autoRecenter: boolean;
  toggleAutoRecenter: () => void;
  showTrails: boolean;
  toggleTrails: () => void;
  showGridOverlay: boolean;
  toggleGridOverlay: () => void;
  showVignette: boolean;
  toggleVignette: () => void;
  basemapHealthy: boolean;
  setBasemapHealthy: (ok: boolean) => void;

  // Viewport & fly-to telemetry
  viewport: MapViewportState;
  setViewport: (vp: MapViewportState) => void;
  flyTarget: CameraFlyTarget | null;
  flyTo: (lat: number, lon: number, zoom?: number, pitch?: number, bearing?: number) => void;
  resetCamera: () => void;

  // Layers & filters
  layers: Record<LayerId, boolean>;
  toggleLayer: (layer: LayerId) => void;
  setLayer: (layer: LayerId, enabled: boolean) => void;
  applyOpMode: (mode: OpMode) => void;
  filters: FilterState;
  setMinAviationAltFt: (ft: number) => void;
  setAviationFilter: (role: AviationRoleFilter) => void;
  setSatelliteOriginFilter: (origin: SatelliteOriginFilter) => void;
  setMinSeismicMag: (mag: number) => void;
  toggleStatusFilter: (status: EntityStatus) => void;

  // Entities & selection
  entitiesByLayer: Record<LayerId, TrackedEntity[]>;
  setLayerEntities: (layer: LayerId, items: TrackedEntity[]) => void;
  offlineCameraIds: Record<string, true>;
  markCameraOffline: (id: string) => void;
  clearCameraOffline: (id: string) => void;
  updateCameraOrientation: (id: string, heading: number, elevationDeg: number) => void;
  addReconEntity: (entity: TrackedEntity) => void;
  removeReconEntity: (id: string) => void;
  selectedEntityId: string | null;
  selectEntity: (id: string | null) => void;
  selectedFlightRoute: ActiveFlightRoute | null;
  setSelectedFlightRoute: (route: ActiveFlightRoute | null) => void;
  followEntityId: string | null;
  setFollowEntityId: (id: string | null) => void;

  // Range rings & watchpoints
  rangeRings: RangeRing[];
  addRangeRing: (ring: Omit<RangeRing, 'id'>) => void;
  removeRangeRing: (id: string) => void;
  clearRangeRings: () => void;

  // Geospatial Watch Zones (live geofence monitoring)
  watchZones: WatchZone[];
  watchZoneDrawRadiusKm: number | null;
  setWatchZoneDrawRadiusKm: (radiusKm: number | null) => void;
  addWatchZone: (zone: Omit<WatchZone, 'id' | 'createdAt'>) => void;
  removeWatchZone: (id: string) => void;
  clearWatchZones: () => void;

  // OSINT ticker & recon history
  events: OsintEvent[];
  setEvents: (events: OsintEvent[]) => void;
  eventSeverityFilter: 'ALL' | SeverityLevel;
  setEventSeverityFilter: (f: 'ALL' | SeverityLevel) => void;
  reconHistory: ReconResult[];
  addReconResult: (res: ReconResult) => void;

  // Persistent target watchlist
  watchlist: WatchlistItem[];
  toggleWatchlist: (item: Omit<WatchlistItem, 'addedAt'>) => void;
  removeWatchlistItem: (id: string) => void;

  // Feed health
  feedHealth: Record<FeedKey, FeedHealth>;
  updateFeedHealth: (key: FeedKey, patch: Partial<FeedHealth>) => void;
  batchUpdateFeeds: (params: {
    layers?: Partial<Record<LayerId, TrackedEntity[]>>;
    health?: Partial<Record<FeedKey, Partial<FeedHealth>>>;
    events?: OsintEvent[];
    pushSnap?: boolean;
  }) => void;

  // Snapshot buffer playback
  snapshots: TelemetrySnapshot[];
  pushSnapshot: () => void;
  playbackIndex: number | null; // null = LIVE
  setPlaybackIndex: (idx: number | null) => void;
}

const initialLayers: Record<LayerId, boolean> = {
  aviation: true,
  satellites: true,
  maritime: true,
  seismic: true,
  cyber: true,
  cameras: true,
  recon: true,
};

const now = Date.now();

const initialFeedHealth: Record<FeedKey, FeedHealth> = {
  aviation: {
    id: 'aviation',
    label: 'AVIATION',
    status: 'DEGRADED',
    latencyMs: 0,
    lastUpdated: now,
    entityCount: 0,
    message: 'Connecting to OpenSky / adsb.fi / adsb.lol...',
  },
  satellites: {
    id: 'satellites',
    label: 'SAT',
    status: 'DEGRADED',
    latencyMs: 0,
    lastUpdated: now,
    entityCount: 0,
    message: 'Fetching CelesTrak / NORAD TLEs...',
  },
  seismic: {
    id: 'seismic',
    label: 'SEISMIC',
    status: 'SIM',
    latencyMs: 0,
    lastUpdated: now,
    entityCount: 0,
  },
  osint: {
    id: 'osint',
    label: 'GEOINT',
    status: 'SIM',
    latencyMs: 0,
    lastUpdated: now,
    entityCount: 0,
  },
  maritime: {
    id: 'maritime',
    label: 'MARITIME',
    status: 'DEGRADED',
    latencyMs: 0,
    lastUpdated: now,
    entityCount: 0,
    message: 'Connecting to Digitraffic Open AIS...',
  },
  cameras: {
    id: 'cameras',
    label: 'CAMS',
    status: 'SIM',
    latencyMs: 0,
    lastUpdated: now,
    entityCount: 0,
  },
};

export const useOsintStore = create<OsintStore>((set, get) => ({
  uiTheme: loadInitialTheme(),
  setUiTheme: (uiTheme) => {
    saveTheme(uiTheme);
    set({ uiTheme });
  },
  cycleUiTheme: () =>
    set((s) => {
      const idx = UI_THEME_ORDER.findIndex((t) => t.id === s.uiTheme);
      const next = UI_THEME_ORDER[(idx + 1) % UI_THEME_ORDER.length].id;
      saveTheme(next);
      return { uiTheme: next };
    }),
  bootComplete: false,
  setBootComplete: (done) => set({ bootComplete: done }),
  hudVisible: true,
  toggleHudVisible: () => set((s) => ({ hudVisible: !s.hudVisible })),
  leftRailOpen: true,
  setLeftRailOpen: (open) => set({ leftRailOpen: open }),
  rightDrawerOpen: true,
  setRightDrawerOpen: (open) => set({ rightDrawerOpen: open }),
  activeDrawerTab: 'feed',
  setActiveDrawerTab: (tab) => set({ activeDrawerTab: tab, rightDrawerOpen: true }),
  commandPaletteOpen: false,
  setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),
  matrixOpen: false,
  toggleMatrixOpen: () => set((s) => ({ matrixOpen: !s.matrixOpen })),
  setMatrixOpen: (open) => set({ matrixOpen: open }),
  sourcesModalOpen: false,
  setSourcesModalOpen: (open) => set({ sourcesModalOpen: open }),
  measureMode: false,
  toggleMeasureMode: () =>
    set((s) => ({
      measureMode: !s.measureMode,
      measurePoints: !s.measureMode ? [] : s.measurePoints,
    })),
  measurePoints: [],
  addMeasurePoint: (pt) =>
    set((s) => ({
      measurePoints: s.measurePoints.length >= 2 ? [pt] : [...s.measurePoints, pt],
    })),
  clearMeasure: () => set({ measurePoints: [], measureMode: false }),

  projection: 'mercator',
  toggleProjection: () =>
    set((s) => ({ projection: s.projection === 'mercator' ? 'globe' : 'mercator' })),
  setProjection: (proj) => set({ projection: proj }),
  showTerminator: true,
  toggleTerminator: () => set((s) => ({ showTerminator: !s.showTerminator })),
  showHeatmap: false,
  toggleHeatmap: () => set((s) => ({ showHeatmap: !s.showHeatmap })),
  show3D: false,
  toggle3D: () => set((s) => ({ show3D: !s.show3D })),
  autoRecenter: false,
  toggleAutoRecenter: () => set((s) => ({ autoRecenter: !s.autoRecenter })),
  showTrails: true,
  toggleTrails: () => set((s) => ({ showTrails: !s.showTrails })),
  showGridOverlay: false,
  toggleGridOverlay: () => set((s) => ({ showGridOverlay: !s.showGridOverlay })),
  showVignette: true,
  toggleVignette: () => set((s) => ({ showVignette: !s.showVignette })),
  basemapHealthy: true,
  setBasemapHealthy: (ok) => set({ basemapHealthy: ok }),

  viewport: { lat: 20, lon: 15, zoom: 1.85, pitch: 0, bearing: 0 },
  setViewport: (vp) => set({ viewport: vp }),
  flyTarget: null,
  flyTo: (lat, lon, zoom = 5.2, pitch = 22, bearing = 0) =>
    set({
      flyTarget: { lat, lon, zoom, pitch, bearing, nonce: Date.now() + Math.random() },
    }),
  resetCamera: () =>
    set((s) => ({
      followEntityId: null,
      flyTarget: {
        lat: 20,
        lon: 15,
        zoom: 1.85,
        pitch: s.show3D ? 58 : 0,
        bearing: s.show3D ? -18 : 0,
        nonce: Date.now() + Math.random(),
      },
    })),

  layers: initialLayers,
  toggleLayer: (layer) =>
    set((s) => ({ layers: { ...s.layers, [layer]: !s.layers[layer] } })),
  setLayer: (layer, enabled) =>
    set((s) => ({ layers: { ...s.layers, [layer]: enabled } })),
  applyOpMode: (mode) =>
    set((s) => {
      if (mode === 'ALL') {
        return {
          layers: { ...initialLayers },
          filters: { ...s.filters, aviationFilter: 'ALL' },
        };
      }
      if (mode === 'AIRSPACE') {
        return {
          layers: {
            aviation: true,
            satellites: true,
            maritime: false,
            seismic: false,
            cyber: false,
            cameras: false,
            recon: true,
          },
          filters: { ...s.filters, aviationFilter: 'ALL' },
        };
      }
      if (mode === 'MARITIME') {
        return {
          layers: {
            aviation: false,
            satellites: true,
            maritime: true,
            seismic: true,
            cyber: false,
            cameras: true,
            recon: true,
          },
        };
      }
      return {
        layers: {
          aviation: false,
          satellites: false,
          maritime: false,
          seismic: true,
          cyber: true,
          cameras: true,
          recon: true,
        },
      };
    }),

  filters: {
    minAviationAltFt: 0,
    aviationFilter: 'ALL',
    satelliteOriginFilter: 'ALL',
    minSeismicMag: 4.0,
    statuses: {
      ACTIVE: true,
      ELEVATED: true,
      CRITICAL: true,
      STATIONARY: true,
    },
  },
  setMinAviationAltFt: (ft) =>
    set((s) => ({ filters: { ...s.filters, minAviationAltFt: ft } })),
  setAviationFilter: (aviationFilter) =>
    set((s) => ({ filters: { ...s.filters, aviationFilter } })),
  setSatelliteOriginFilter: (satelliteOriginFilter) =>
    set((s) => ({ filters: { ...s.filters, satelliteOriginFilter } })),
  setMinSeismicMag: (mag) =>
    set((s) => ({ filters: { ...s.filters, minSeismicMag: mag } })),
  toggleStatusFilter: (status) =>
    set((s) => ({
      filters: {
        ...s.filters,
        statuses: { ...s.filters.statuses, [status]: !s.filters.statuses[status] },
      },
    })),

  entitiesByLayer: {
    aviation: [],
    satellites: [],
    maritime: [],
    seismic: [],
    cyber: [],
    cameras: [],
    recon: [],
  },
  setLayerEntities: (layer, items) =>
    set((s) =>
      s.entitiesByLayer[layer] === items
        ? s
        : { entitiesByLayer: { ...s.entitiesByLayer, [layer]: items } }
    ),
  offlineCameraIds: {},
  markCameraOffline: (id) =>
    set((s) =>
      s.offlineCameraIds[id]
        ? s
        : { offlineCameraIds: { ...s.offlineCameraIds, [id]: true } }
    ),
  clearCameraOffline: (id) =>
    set((s) => {
      if (!s.offlineCameraIds[id]) return s;
      const next = { ...s.offlineCameraIds };
      delete next[id];
      return { offlineCameraIds: next };
    }),
  updateCameraOrientation: (id, heading, elevationDeg) =>
    set((s) => ({
      entitiesByLayer: {
        ...s.entitiesByLayer,
        cameras: s.entitiesByLayer.cameras.map((cam) =>
          cam.id === id
            ? {
                ...cam,
                heading: ((heading % 360) + 360) % 360,
                camera: cam.camera ? { ...cam.camera, elevationDeg } : cam.camera,
              }
            : cam
        ),
      },
    })),
  addReconEntity: (entity) =>
    set((s) => {
      const existing = s.entitiesByLayer.recon.filter((e) => e.id !== entity.id);
      return {
        entitiesByLayer: {
          ...s.entitiesByLayer,
          recon: [entity, ...existing],
        },
        layers: { ...s.layers, recon: true },
      };
    }),
  removeReconEntity: (id) =>
    set((s) => ({
      entitiesByLayer: {
        ...s.entitiesByLayer,
        recon: s.entitiesByLayer.recon.filter((e) => e.id !== id),
      },
      selectedEntityId: s.selectedEntityId === id ? null : s.selectedEntityId,
      followEntityId: s.followEntityId === id ? null : s.followEntityId,
    })),

  selectedEntityId: null,
  selectEntity: (id) =>
    set((s) => ({
      selectedEntityId: id,
      selectedFlightRoute:
        id && s.selectedFlightRoute?.entityId === id ? s.selectedFlightRoute : null,
      rightDrawerOpen: id ? true : s.rightDrawerOpen,
      activeDrawerTab: id ? 'inspector' : s.activeDrawerTab,
      followEntityId: id === null ? null : s.followEntityId === id ? id : null,
    })),
  selectedFlightRoute: null,
  setSelectedFlightRoute: (route) => set({ selectedFlightRoute: route }),
  followEntityId: null,
  setFollowEntityId: (id) => set({ followEntityId: id }),

  rangeRings: [],
  addRangeRing: (ring) =>
    set((s) => ({
      rangeRings: [
        ...s.rangeRings.filter(
          (r) => Math.abs(r.lat - ring.lat) > 0.01 || Math.abs(r.lon - ring.lon) > 0.01
        ),
        { ...ring, id: `ring-${Date.now()}-${Math.random().toString(36).slice(2, 6)}` },
      ],
    })),
  removeRangeRing: (id) =>
    set((s) => ({ rangeRings: s.rangeRings.filter((r) => r.id !== id) })),
  clearRangeRings: () => set({ rangeRings: [] }),

  watchZones: loadInitialWatchZones(),
  watchZoneDrawRadiusKm: null,
  setWatchZoneDrawRadiusKm: (radiusKm) => set({ watchZoneDrawRadiusKm: radiusKm }),
  addWatchZone: (zone) =>
    set((s) => {
      const next: WatchZone[] = [
        {
          ...zone,
          id: `wz-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          createdAt: Date.now(),
        },
        ...s.watchZones,
      ].slice(0, 8);
      saveWatchZones(next);
      return { watchZones: next, watchZoneDrawRadiusKm: null };
    }),
  removeWatchZone: (id) =>
    set((s) => {
      const next = s.watchZones.filter((z) => z.id !== id);
      saveWatchZones(next);
      return { watchZones: next };
    }),
  clearWatchZones: () => {
    saveWatchZones([]);
    set({ watchZones: [], watchZoneDrawRadiusKm: null });
  },

  events: [],
  setEvents: (events) => set({ events }),
  eventSeverityFilter: 'ALL',
  setEventSeverityFilter: (f) => set({ eventSeverityFilter: f }),
  reconHistory: [],
  addReconResult: (res) =>
    set((s) => ({
      reconHistory: [res, ...s.reconHistory.filter((r) => r.query !== res.query)].slice(0, 12),
    })),

  watchlist: loadInitialWatchlist(),
  toggleWatchlist: (item) =>
    set((s) => {
      const exists = s.watchlist.some((w) => w.id === item.id);
      const next = exists
        ? s.watchlist.filter((w) => w.id !== item.id)
        : [{ ...item, addedAt: Date.now() }, ...s.watchlist].slice(0, 25);
      saveWatchlist(next);
      return { watchlist: next };
    }),
  removeWatchlistItem: (id) =>
    set((s) => {
      const next = s.watchlist.filter((w) => w.id !== id);
      saveWatchlist(next);
      return { watchlist: next };
    }),

  feedHealth: initialFeedHealth,
  updateFeedHealth: (key, patch) =>
    set((s) => ({
      feedHealth: {
        ...s.feedHealth,
        [key]: { ...s.feedHealth[key], ...patch },
      },
    })),
  batchUpdateFeeds: ({ layers: layerUpdates, health: healthUpdates, events, pushSnap }) =>
    set((s) => {
      let nextEntities = s.entitiesByLayer;
      if (layerUpdates) {
        for (const [k, items] of Object.entries(layerUpdates) as Array<[LayerId, TrackedEntity[]]>) {
          if (items && nextEntities[k] !== items) {
            if (nextEntities === s.entitiesByLayer) nextEntities = { ...s.entitiesByLayer };
            nextEntities[k] = items;
          }
        }
      }

      let nextHealth = s.feedHealth;
      if (healthUpdates) {
        nextHealth = { ...s.feedHealth };
        for (const [k, patch] of Object.entries(healthUpdates) as Array<
          [FeedKey, Partial<FeedHealth>]
        >) {
          if (patch) nextHealth[k] = { ...nextHealth[k], ...patch };
        }
      }

      let nextSnaps = s.snapshots;
      if (pushSnap && s.playbackIndex === null) {
        nextSnaps = [
          ...s.snapshots,
          { timestamp: Date.now(), entities: { ...nextEntities } },
        ].slice(-12);
      }

      return {
        entitiesByLayer: nextEntities,
        feedHealth: nextHealth,
        events: events ?? s.events,
        snapshots: nextSnaps,
      };
    }),

  snapshots: [],
  pushSnapshot: () => {
    const state = get();
    if (state.playbackIndex !== null) return; // Don't overwrite playback pointer while scrubbed
    const snap: TelemetrySnapshot = {
      timestamp: Date.now(),
      entities: { ...state.entitiesByLayer },
    };
    set((s) => ({
      snapshots: [...s.snapshots, snap].slice(-12), // Bound retained entity generations cleanly
    }));
  },
  playbackIndex: null,
  setPlaybackIndex: (idx) => set({ playbackIndex: idx }),
}));
