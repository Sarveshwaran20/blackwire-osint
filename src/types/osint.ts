export type LayerId =
  | 'aviation'
  | 'satellites'
  | 'maritime'
  | 'seismic'
  | 'cyber'
  | 'cameras'
  | 'recon';

export type FeedKey =
  | 'aviation'
  | 'satellites'
  | 'maritime'
  | 'seismic'
  | 'osint'
  | 'cameras';

export type SeverityLevel = 'INFO' | 'ELEV' | 'CRIT';

export type EntityClassification =
  | 'CIVIL'
  | 'MIL'
  | 'GOV'
  | 'SCI'
  | 'INFRA'
  | 'THREAT'
  | 'HAZARD';

export type EntityStatus = 'ACTIVE' | 'ELEVATED' | 'CRITICAL' | 'STATIONARY';

export type MapProjectionMode = 'mercator' | 'globe';

export interface SparklinePoint {
  t: string;
  value: number;
}

export interface CameraSpec {
  camType: 'TRAFFIC' | 'CITY';
  streamType: 'HLS';
  isLiveVideo: true;
  isHd?: boolean;
  fovDeg: number;
  rangeKm: number;
  elevationDeg: number;
  resolution: string;
  ptzCapable: boolean;
  hlsUrl: string;
  externalPortalUrl?: string;
  streamLabel: string;
}

export interface TrackedEntity {
  id: string;
  layer: LayerId;
  callsign: string;
  subtitle: string;
  classification: EntityClassification;
  severity: SeverityLevel;
  status: EntityStatus;
  lat: number;
  lon: number;
  altitude: number;
  heading: number;
  speed: number;
  speedUnit: 'kts' | 'km/s' | 'km/h' | 'M';
  magnitude?: number;
  footprintKm?: number;
  trail?: Array<[number, number]>;
  orbitPath?: Array<[number, number]>;
  arcTarget?: {
    lat: number;
    lon: number;
    label: string;
  };
  camera?: CameraSpec;
  sparkline: SparklinePoint[];
  timestamp: number;
  source: 'LIVE' | 'SIM';
  metadata: Record<string, unknown>;
}

export interface FeedHealth {
  id: FeedKey;
  label: string;
  status: 'LIVE' | 'SIM' | 'DEGRADED' | 'ERROR';
  latencyMs: number;
  lastUpdated: number;
  entityCount: number;
  message?: string;
}

export interface OsintEvent {
  id: string;
  title: string;
  summary: string;
  category: 'CYBER' | 'GEOPOL' | 'SEISMIC' | 'MARITIME' | 'AEROSPACE' | 'EONET';
  severity: SeverityLevel;
  lat: number;
  lon: number;
  targetLat?: number;
  targetLon?: number;
  timestamp: number;
  source: string;
  entityId?: string;
}

export interface RangeRing {
  id: string;
  lat: number;
  lon: number;
  radiusKm: number;
  label: string;
}

export interface WatchZone {
  id: string;
  label: string;
  lat: number;
  lon: number;
  radiusKm: number;
  createdAt: number;
}

export interface ReconResult {
  id: string;
  query: string;
  type: 'IP' | 'DOMAIN' | 'COORDS';
  lat: number;
  lon: number;
  city?: string;
  country?: string;
  asn?: string;
  org?: string;
  dnsRecords?: Array<{ type: string; value: string }>;
  rdap?: {
    registrar?: string;
    created?: string;
    status?: string[];
  };
  timestamp: number;
  source: 'LIVE' | 'SIM';
  raw: Record<string, unknown>;
}

export interface RegionPreset {
  id: string;
  name: string;
  code: string;
  lat: number;
  lon: number;
  zoom: number;
  pitch?: number;
}

export interface TelemetrySnapshot {
  timestamp: number;
  entities: Record<LayerId, TrackedEntity[]>;
}

export interface MeasurePoint {
  lat: number;
  lon: number;
}

export interface CameraFlyTarget {
  lat: number;
  lon: number;
  zoom?: number;
  pitch?: number;
  bearing?: number;
  nonce: number;
}

export interface MapViewportState {
  lat: number;
  lon: number;
  zoom: number;
  pitch: number;
  bearing: number;
}
