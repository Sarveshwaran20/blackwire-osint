import type { LayerId, RegionPreset } from '../types/osint';

export interface LayerMeta {
  id: LayerId;
  keyNum: string;
  label: string;
  shortLabel: string;
  color: string;
  description: string;
}

export const LAYER_META: LayerMeta[] = [
  {
    id: 'aviation',
    keyNum: '1',
    label: 'Aviation (ADS-B)',
    shortLabel: 'AVIATION',
    color: '#00E5FF',
    description: 'Commercial & tactical ADS-B transponders',
  },
  {
    id: 'satellites',
    keyNum: '2',
    label: 'Satellites (Orbital)',
    shortLabel: 'ORBITAL',
    color: '#A855F7',
    description: 'SGP4 TLE orbital propagation & sensor footprints',
  },
  {
    id: 'maritime',
    keyNum: '3',
    label: 'Maritime (AIS)',
    shortLabel: 'MARITIME',
    color: '#00FF9C',
    description: 'Global sea-lane cargo, tanker & naval traffic',
  },
  {
    id: 'seismic',
    keyNum: '4',
    label: 'Seismic & Natural',
    shortLabel: 'SEISMIC',
    color: '#FFB020',
    description: 'USGS earthquakes & NASA EONET natural hazards',
  },
  {
    id: 'cyber',
    keyNum: '5',
    label: 'Cyber / OSINT',
    shortLabel: 'GEOINT',
    color: '#FF3B5C',
    description: 'Geolocated threat telemetry & incident arcs',
  },
  {
    id: 'cameras',
    keyNum: '6',
    label: 'OSINT Cameras',
    shortLabel: 'CAMS',
    color: '#2DD4BF',
    description: 'Public optical PTZ, port, traffic & volcano cams',
  },
  {
    id: 'recon',
    keyNum: '7',
    label: 'Recon / Watchpoints',
    shortLabel: 'RECON',
    color: '#38BDF8',
    description: 'Pinned IPs, domains & operator watchpoints',
  },
];

export const REGION_PRESETS: RegionPreset[] = [
  { id: 'global', name: 'Global', code: 'GLB', lat: 20, lon: 15, zoom: 1.85, pitch: 0 },
  { id: 'na', name: 'North America', code: 'NORAM', lat: 39.5, lon: -98.35, zoom: 3.5, pitch: 18 },
  { id: 'eu', name: 'Europe', code: 'EUR', lat: 49.5, lon: 12.5, zoom: 4.1, pitch: 20 },
  { id: 'indopac', name: 'Indo-Pacific', code: 'INDOPAC', lat: 22.0, lon: 122.0, zoom: 3.4, pitch: 22 },
  { id: 'me', name: 'Middle East', code: 'CENTCOM', lat: 27.5, lon: 46.5, zoom: 4.2, pitch: 20 },
  { id: 'sa', name: 'South Asia', code: 'IND', lat: 20.5, lon: 78.9, zoom: 4.2, pitch: 18 },
];

export interface StrategicLocation {
  name: string;
  country: string;
  lat: number;
  lon: number;
  kind: 'CITY' | 'STRAIT' | 'SPACEPORT' | 'HUB';
}

export const STRATEGIC_LOCATIONS: StrategicLocation[] = [
  { name: 'Chennai', country: 'IN', lat: 13.0827, lon: 80.2707, kind: 'CITY' },
  { name: 'New Delhi', country: 'IN', lat: 28.6139, lon: 77.209, kind: 'CITY' },
  { name: 'Mumbai', country: 'IN', lat: 19.076, lon: 72.8777, kind: 'CITY' },
  { name: 'Bengaluru', country: 'IN', lat: 12.9716, lon: 77.5946, kind: 'CITY' },
  { name: 'Washington D.C.', country: 'US', lat: 38.9072, lon: -77.0369, kind: 'HUB' },
  { name: 'New York', country: 'US', lat: 40.7128, lon: -74.006, kind: 'CITY' },
  { name: 'San Francisco', country: 'US', lat: 37.7749, lon: -122.4194, kind: 'CITY' },
  { name: 'Cape Canaveral', country: 'US', lat: 28.3922, lon: -80.6077, kind: 'SPACEPORT' },
  { name: 'London', country: 'UK', lat: 51.5072, lon: -0.1276, kind: 'CITY' },
  { name: 'Brussels', country: 'BE', lat: 50.8503, lon: 4.3517, kind: 'HUB' },
  { name: 'Frankfurt', country: 'DE', lat: 50.1109, lon: 8.6821, kind: 'HUB' },
  { name: 'Dubai', country: 'AE', lat: 25.2048, lon: 55.2708, kind: 'HUB' },
  { name: 'Singapore', country: 'SG', lat: 1.3521, lon: 103.8198, kind: 'HUB' },
  { name: 'Tokyo', country: 'JP', lat: 35.6762, lon: 139.6503, kind: 'CITY' },
  { name: 'Taipei', country: 'TW', lat: 25.033, lon: 121.5654, kind: 'CITY' },
  { name: 'Seoul', country: 'KR', lat: 37.5665, lon: 126.978, kind: 'CITY' },
  { name: 'Sydney', country: 'AU', lat: -33.8688, lon: 151.2093, kind: 'CITY' },
  { name: 'Strait of Hormuz', country: 'MARITIME', lat: 26.5667, lon: 56.25, kind: 'STRAIT' },
  { name: 'Strait of Malacca', country: 'MARITIME', lat: 2.5, lon: 101.2, kind: 'STRAIT' },
  { name: 'Suez Canal', country: 'MARITIME', lat: 30.5852, lon: 32.2654, kind: 'STRAIT' },
  { name: 'Bab el-Mandeb', country: 'MARITIME', lat: 12.5833, lon: 43.3333, kind: 'STRAIT' },
  { name: 'Panama Canal', country: 'MARITIME', lat: 9.08, lon: -79.68, kind: 'STRAIT' },
  { name: 'Baikonur Cosmodrome', country: 'KZ', lat: 45.9646, lon: 63.3052, kind: 'SPACEPORT' },
  { name: 'Satish Dhawan Space Centre', country: 'IN', lat: 13.7199, lon: 80.2304, kind: 'SPACEPORT' },
  { name: 'Kourou Spaceport', country: 'GF', lat: 5.236, lon: -52.768, kind: 'SPACEPORT' },
];
