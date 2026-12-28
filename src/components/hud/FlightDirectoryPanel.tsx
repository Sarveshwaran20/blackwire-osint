import { memo, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Anchor, Plane, Satellite, Search, X } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import {
  SATELLITE_PRESET_CATALOG,
  fetchSatellitesForPreset,
  matchesSatelliteFilter,
  searchLiveNoradSatellites,
} from '../../services/feeds/satelliteFeed';
import { decodeMmsiFlagState } from '../../services/registryService';
import { type AviationRoleFilter, useOsintStore } from '../../store/useOsintStore';
import type { TrackedEntity } from '../../types/osint';

const EMPTY_LIST: TrackedEntity[] = [];

type DirectoryDomain = 'AIR' | 'SEA' | 'SAT';
type AirGroupMode = 'FLAT' | 'COUNTRY' | 'AIRLINE';
type SeaFilter = 'ALL' | 'CARGO' | 'TANKER' | 'MIL';
type SeaGroupMode = 'FLAT' | 'FLAG';
type SatGroupMode = 'ORIGIN' | 'MAKER' | 'FLAT';
type SortKey = 'ALT' | 'SPD' | 'ID';

const ICAO_AIRLINES: Record<string, string> = {
  AAL: 'American Airlines',
  ACA: 'Air Canada',
  AFR: 'Air France',
  AIC: 'Air India',
  ANA: 'All Nippon Airways',
  ASA: 'Alaska Airlines',
  BAW: 'British Airways',
  CCA: 'Air China',
  CES: 'China Eastern',
  CPA: 'Cathay Pacific',
  CSN: 'China Southern',
  DAL: 'Delta Air Lines',
  DLH: 'Lufthansa',
  EIN: 'Aer Lingus',
  EJA: 'NetJets Aviation',
  EKW: 'Emirates SkyCargo',
  ETD: 'Etihad Airways',
  EZY: 'easyJet',
  FDX: 'FedEx Express',
  FIN: 'Finnair',
  GTI: 'Atlas Air Cargo',
  IBE: 'Iberia',
  IGO: 'IndiGo',
  JAL: 'Japan Airlines',
  JBU: 'JetBlue',
  KLM: 'KLM Royal Dutch',
  KAL: 'Korean Air',
  NATO: 'NATO Ops',
  NAX: 'Norwegian Air',
  QFA: 'Qantas',
  QTR: 'Qatar Airways',
  RCH: 'USAF Air Mobility',
  RRR: 'Royal Air Force',
  RYR: 'Ryanair',
  SAS: 'Scandinavian Airlines',
  SIA: 'Singapore Airlines',
  SWA: 'Southwest Airlines',
  SWR: 'Swiss Intl',
  THY: 'Turkish Airlines',
  UAE: 'Emirates',
  UAL: 'United Airlines',
  UPS: 'UPS Airlines',
  VIR: 'Virgin Atlantic',
  VJT: 'VistaJet',
};

function resolveAirlineName(item: TrackedEntity): string {
  const explicitOp = item.metadata.operator as string | undefined;
  if (explicitOp) return explicitOp;
  const prefix = item.callsign.slice(0, 3).toUpperCase();
  if (/^[A-Z]{3}\d/.test(item.callsign.toUpperCase()) && ICAO_AIRLINES[prefix]) {
    return ICAO_AIRLINES[prefix];
  }
  return item.metadata.aviationKind === 'PLANE'
    ? 'Private / General Aviation'
    : 'Other Operator';
}

const MAX_VISIBLE_ROWS = 120;

const AIR_ROLE_OPTIONS: ReadonlyArray<{
  id: AviationRoleFilter;
  label: string;
  color: string;
}> = [
    { id: 'ALL', label: 'ALL', color: '#38BDF8' },
    { id: 'FLIGHT', label: 'FLIGHT', color: '#00E5FF' },
    { id: 'PLANE', label: 'PLANE', color: '#2DD4BF' },
    { id: 'MIL', label: 'MIL', color: '#FFB020' },
    { id: 'DRONE', label: 'UAV', color: '#FF4D6D' },
  ];

const SEA_OPTIONS: ReadonlyArray<{ id: SeaFilter; label: string; color: string }> = [
  { id: 'ALL', label: 'ALL', color: '#00D084' },
  { id: 'CARGO', label: 'CARGO', color: '#38BDF8' },
  { id: 'TANKER', label: 'TANKER', color: '#E59F28' },
  { id: 'MIL', label: 'MIL/GOV', color: '#FF4D6D' },
];

const SAT_ORIGIN_OPTIONS: ReadonlyArray<{
  id: string;
  label: string;
  color: string;
}> = [
    { id: 'ALL', label: 'ALL', color: '#A855F7' },
    { id: 'US', label: 'US', color: '#38BDF8' },
    { id: 'CN', label: 'CN', color: '#FF4D6D' },
    { id: 'EU', label: 'EU', color: '#00D084' },
    { id: 'RU', label: 'RU', color: '#FFB020' },
    { id: 'IN', label: 'IN', color: '#FB923C' },
    { id: 'SPACEX', label: 'SPX', color: '#38BDF8' },
    { id: 'OTHER', label: 'OTH', color: '#C084FC' },
  ];

function getAirBadgeStyle(role: string | undefined, kind: string | undefined): {
  label: string;
  color: string;
} {
  if (role === 'MIL') return { label: 'MIL', color: '#FFB020' };
  if (role === 'DRONE') return { label: 'UAV', color: '#FF4D6D' };
  if (kind === 'PLANE') return { label: 'PLANE', color: '#2DD4BF' };
  return { label: 'FLIGHT', color: '#00E5FF' };
}

function getSatOriginColor(code: string | undefined): string {
  if (code === 'US') return '#38BDF8';
  if (code === 'CN') return '#FF4D6D';
  if (code === 'EU') return '#00D084';
  if (code === 'RU') return '#FFB020';
  if (code === 'IN') return '#FB923C';
  if (code === 'JP') return '#F472B6';
  return '#C084FC';
}

function formatFlightLevel(altitudeM: number): string {
  const ft = altitudeM * 3.28084;
  if (!Number.isFinite(ft) || ft <= 0) return 'GND';
  if (ft < 1800) return `${Math.round(ft)}ft`;
  return `FL${String(Math.round(ft / 100)).padStart(3, '0')}`;
}

export const FlightDirectoryPanel = memo(function FlightDirectoryPanel() {
  const [domain, setDomain] = useState<DirectoryDomain>('AIR');
  const [airCountryFilter, setAirCountryFilter] = useState<string>('ALL');
  const [airGroupMode, setAirGroupMode] = useState<AirGroupMode>('FLAT');
  const [seaFilter, setSeaFilter] = useState<SeaFilter>('ALL');
  const [seaFlagFilter, setSeaFlagFilter] = useState<string>('ALL');
  const [seaGroupMode, setSeaGroupMode] = useState<SeaGroupMode>('FLAT');
  const [satGroupMode, setSatGroupMode] = useState<SatGroupMode>('ORIGIN');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('ALT');

  useEffect(() => {
    const id = window.setTimeout(() => setDebouncedSearch(search), 120);
    return () => window.clearTimeout(id);
  }, [search]);

  const domainCounts = useOsintStore(
    useShallow((s) => ({
      air: s.entitiesByLayer.aviation.length,
      sea: s.entitiesByLayer.maritime.length,
      sat: s.entitiesByLayer.satellites.length,
    }))
  );
  const aviationEntities = useOsintStore((s) =>
    domain === 'AIR' ? s.entitiesByLayer.aviation : EMPTY_LIST
  );
  const maritimeEntities = useOsintStore((s) =>
    domain === 'SEA' ? s.entitiesByLayer.maritime : EMPTY_LIST
  );
  const satelliteEntities = useOsintStore((s) =>
    domain === 'SAT' ? s.entitiesByLayer.satellites : EMPTY_LIST
  );

  const aviationFilter = useOsintStore((s) => s.filters.aviationFilter);
  const satelliteOriginFilter = useOsintStore((s) => s.filters.satelliteOriginFilter);
  const minAltFt = useOsintStore((s) => s.filters.minAviationAltFt);
  const setAviationFilter = useOsintStore((s) => s.setAviationFilter);
  const setSatelliteOriginFilter = useOsintStore((s) => s.setSatelliteOriginFilter);
  const layers = useOsintStore((s) => s.layers);
  const setLayer = useOsintStore((s) => s.setLayer);
  const setLayerEntities = useOsintStore((s) => s.setLayerEntities);
  const show3D = useOsintStore((s) => s.show3D);
  const flyTo = useOsintStore((s) => s.flyTo);
  const selectEntity = useOsintStore((s) => s.selectEntity);
  const selectedEntityId = useOsintStore((s) => s.selectedEntityId);

  const airCounts = useMemo(() => {
    if (domain !== 'AIR') return { ALL: 0, FLIGHT: 0, PLANE: 0, MIL: 0, DRONE: 0 };
    let flight = 0;
    let plane = 0;
    let mil = 0;
    let drone = 0;
    let total = 0;

    for (const e of aviationEntities) {
      if (e.altitude * 3.28084 < minAltFt) continue;
      total += 1;
      const role = e.metadata.aircraftRole as string | undefined;
      const kind = (e.metadata.aviationKind as string | undefined) ?? 'FLIGHT';
      if (role === 'MIL') mil += 1;
      else if (role === 'DRONE') drone += 1;
      else if (kind === 'PLANE') plane += 1;
      else flight += 1;
    }
    return { ALL: total, FLIGHT: flight, PLANE: plane, MIL: mil, DRONE: drone };
  }, [aviationEntities, domain, minAltFt]);

  const emergencySquawks = useMemo(() => {
    if (domain !== 'AIR') return EMPTY_LIST;
    return aviationEntities.filter((e) => Boolean(e.metadata.emergencySquawk));
  }, [aviationEntities, domain]);

  const airCountryOptions = useMemo(() => {
    if (domain !== 'AIR') return [];
    const counts = new Map<string, number>();
    for (const e of aviationEntities) {
      const c = String(e.metadata.originCountry ?? '').trim();
      if (!c) continue;
      counts.set(c, (counts.get(c) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [aviationEntities, domain]);

  const seaCounts = useMemo(() => {
    if (domain !== 'SEA') return { ALL: 0, CARGO: 0, TANKER: 0, MIL: 0 };
    let cargo = 0;
    let tanker = 0;
    let mil = 0;
    for (const v of maritimeEntities) {
      const vt = String(v.metadata.vesselType ?? '').toLowerCase();
      if (v.classification === 'MIL' || v.classification === 'GOV') mil += 1;
      else if (vt.includes('tanker') || v.classification === 'INFRA') tanker += 1;
      else cargo += 1;
    }
    return { ALL: maritimeEntities.length, CARGO: cargo, TANKER: tanker, MIL: mil };
  }, [domain, maritimeEntities]);

  const seaFlagOptions = useMemo(() => {
    if (domain !== 'SEA') return [];
    const counts = new Map<string, number>();
    for (const v of maritimeEntities) {
      const flag = decodeMmsiFlagState(String(v.metadata.mmsi ?? '')) ?? 'Other / Unlisted MID';
      counts.set(flag, (counts.get(flag) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [domain, maritimeEntities]);

  const satCounts = useMemo(() => {
    const counts: Record<string, number> = {
      ALL: satelliteEntities.length,
      US: 0,
      CN: 0,
      EU: 0,
      RU: 0,
      IN: 0,
      SPACEX: 0,
      OTHER: 0,
    };
    if (domain !== 'SAT') return counts;
    for (const s of satelliteEntities) {
      const code = (s.metadata.originCode as string | undefined) ?? 'OTHER';
      if (code in counts) counts[code] += 1;
      else counts.OTHER += 1;
      if (/^STARLINK/i.test(s.callsign)) counts.SPACEX += 1;
    }
    return counts;
  }, [domain, satelliteEntities]);

  const filteredItems = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    const list: TrackedEntity[] = [];

    if (domain === 'AIR') {
      for (const e of aviationEntities) {
        if (e.altitude * 3.28084 < minAltFt) continue;
        const role = (e.metadata.aircraftRole as string | undefined) ?? 'CIVIL';
        const kind = (e.metadata.aviationKind as string | undefined) ?? 'FLIGHT';
        if (aviationFilter === 'FLIGHT' && (role !== 'CIVIL' || kind !== 'FLIGHT')) continue;
        if (aviationFilter === 'PLANE' && (role !== 'CIVIL' || kind !== 'PLANE')) continue;
        if (aviationFilter === 'MIL' && role !== 'MIL') continue;
        if (aviationFilter === 'DRONE' && role !== 'DRONE') continue;

        const originCountry = String(e.metadata.originCountry ?? '').trim();
        if (airCountryFilter !== 'ALL' && originCountry !== airCountryFilter) continue;

        if (q) {
          const airline = resolveAirlineName(e);
          const matches =
            e.callsign.toLowerCase().includes(q) ||
            e.subtitle.toLowerCase().includes(q) ||
            airline.toLowerCase().includes(q) ||
            String(e.metadata.icao24 ?? '').toLowerCase().includes(q) ||
            String(e.metadata.registration ?? '').toLowerCase().includes(q) ||
            String(e.metadata.aircraftType ?? '').toLowerCase().includes(q) ||
            originCountry.toLowerCase().includes(q) ||
            String(e.metadata.squawk ?? '').toLowerCase().includes(q);
          if (!matches) continue;
        }
        list.push(e);
      }
    } else if (domain === 'SEA') {
      for (const v of maritimeEntities) {
        const vt = String(v.metadata.vesselType ?? '').toLowerCase();
        const isMil = v.classification === 'MIL' || v.classification === 'GOV';
        const isTanker = vt.includes('tanker') || v.classification === 'INFRA';
        if (seaFilter === 'MIL' && !isMil) continue;
        if (seaFilter === 'TANKER' && !isTanker) continue;
        if (seaFilter === 'CARGO' && (isMil || isTanker)) continue;

        const flag = decodeMmsiFlagState(String(v.metadata.mmsi ?? '')) ?? 'Other / Unlisted MID';
        if (seaFlagFilter !== 'ALL' && flag !== seaFlagFilter) continue;

        if (q) {
          const matches =
            v.callsign.toLowerCase().includes(q) ||
            v.subtitle.toLowerCase().includes(q) ||
            flag.toLowerCase().includes(q) ||
            String(v.metadata.mmsi ?? '').toLowerCase().includes(q) ||
            String(v.metadata.imo ?? '').toLowerCase().includes(q) ||
            String(v.metadata.destination ?? '').toLowerCase().includes(q);
          if (!matches) continue;
        }
        list.push(v);
      }
    } else {
      for (const s of satelliteEntities) {
        if (!matchesSatelliteFilter(s, satelliteOriginFilter)) continue;

        if (q) {
          const matches =
            s.callsign.toLowerCase().includes(q) ||
            s.subtitle.toLowerCase().includes(q) ||
            String(s.metadata.noradId ?? '').toLowerCase().includes(q) ||
            String(s.metadata.originCountry ?? '').toLowerCase().includes(q) ||
            String(s.metadata.originCode ?? '').toLowerCase().includes(q) ||
            String(s.metadata.manufacturer ?? '').toLowerCase().includes(q) ||
            String(s.metadata.operator ?? '').toLowerCase().includes(q);
          if (!matches) continue;
        }
        list.push(s);
      }
    }

    list.sort((a, b) => {
      if (sortBy === 'ALT') return b.altitude - a.altitude || b.speed - a.speed;
      if (sortBy === 'SPD') return b.speed - a.speed;
      return a.callsign.localeCompare(b.callsign);
    });

    return list;
  }, [
    airCountryFilter,
    aviationEntities,
    aviationFilter,
    debouncedSearch,
    domain,
    maritimeEntities,
    minAltFt,
    satelliteEntities,
    satelliteOriginFilter,
    seaFilter,
    seaFlagFilter,
    sortBy,
  ]);

  const groupedAir = useMemo(() => {
    if (domain !== 'AIR' || airGroupMode === 'FLAT') return null;
    const groups = new Map<string, TrackedEntity[]>();
    for (const ac of filteredItems) {
      const key =
        airGroupMode === 'COUNTRY'
          ? String(ac.metadata.originCountry ?? '').trim() || 'ADS-B Regional / Unlisted'
          : resolveAirlineName(ac);
      let bucket = groups.get(key);
      if (!bucket) {
        bucket = [];
        groups.set(key, bucket);
      }
      bucket.push(ac);
    }
    return Array.from(groups.entries()).sort(
      (a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])
    );
  }, [airGroupMode, domain, filteredItems]);

  const groupedMaritime = useMemo(() => {
    if (domain !== 'SEA' || seaGroupMode === 'FLAT') return null;
    const groups = new Map<string, TrackedEntity[]>();
    for (const v of filteredItems) {
      const flag = decodeMmsiFlagState(String(v.metadata.mmsi ?? '')) ?? 'Other / Unlisted MID';
      let bucket = groups.get(flag);
      if (!bucket) {
        bucket = [];
        groups.set(flag, bucket);
      }
      bucket.push(v);
    }
    return Array.from(groups.entries()).sort(
      (a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])
    );
  }, [domain, filteredItems, seaGroupMode]);

  // Group satellites cleanly by Country of Origin or Manufacturer when in SAT mode
  const groupedSatellites = useMemo(() => {
    if (domain !== 'SAT' || satGroupMode === 'FLAT') return null;

    const groups = new Map<string, { color: string; items: TrackedEntity[] }>();
    for (const sat of filteredItems) {
      const originCode = (sat.metadata.originCode as string | undefined) ?? 'OTHER';
      const groupTitle =
        satGroupMode === 'ORIGIN'
          ? String(sat.metadata.originCountry ?? originCode)
          : String(sat.metadata.manufacturer ?? 'Verified NORAD Registry');

      let entry = groups.get(groupTitle);
      if (!entry) {
        entry = { color: getSatOriginColor(originCode), items: [] };
        groups.set(groupTitle, entry);
      }
      entry.items.push(sat);
    }

    return Array.from(groups.entries()).sort(
      (a, b) => b[1].items.length - a[1].items.length || a[0].localeCompare(b[0])
    );
  }, [domain, filteredItems, satGroupMode]);

  const activeIcon =
    domain === 'AIR' ? (
      <Plane className="w-3 h-3 text-[#38BDF8]" />
    ) : domain === 'SEA' ? (
      <Anchor className="w-3 h-3 text-[#00D084]" />
    ) : (
      <Satellite className="w-3 h-3 text-[#A855F7]" />
    );

  const renderAirRow = (item: TrackedEntity) => {
    const selected = selectedEntityId === item.id;
    const role = (item.metadata.aircraftRole as string | undefined) ?? 'CIVIL';
    const kind = (item.metadata.aviationKind as string | undefined) ?? 'FLIGHT';
    const badge = getAirBadgeStyle(role, kind);
    const airline = resolveAirlineName(item);
    const metaLine = [
      airline !== 'Other Operator' ? airline : kind === 'PLANE' ? 'Private / Tail Reg' : 'Scheduled / Flight #',
      item.metadata.aircraftType as string | undefined,
      item.metadata.registration as string | undefined,
      (item.metadata.originCountry as string | undefined) || item.subtitle,
    ]
      .filter(Boolean)
      .join(' · ');

    return (
      <button
        key={item.id}
        type="button"
        onClick={() => {
          if (!layers.aviation) setLayer('aviation', true);
          flyTo(item.lat, item.lon, 6.4, show3D ? 58 : 24, show3D ? -18 : 0);
          selectEntity(item.id);
        }}
        className={`w-full text-left py-1.5 px-1.5 transition-colors group rounded-[2px] ${selected ? 'bg-white/[0.06]' : 'hover:bg-white/[0.025]'
          }`}
      >
        <div className="flex items-center justify-between gap-2 font-mono-tac text-[10px]">
          <span className="flex items-center gap-1.5 min-w-0">
            <span
              className="w-1.5 h-1.5 rounded-[1px] shrink-0"
              style={{ backgroundColor: badge.color }}
            />
            <span className="text-[#D8E2EC] group-hover:text-[#38BDF8] font-semibold truncate">
              {item.callsign}
            </span>
            <span
              className="text-[8px] px-1 py-0 rounded-[2px] border shrink-0"
              style={{
                color: badge.color,
                borderColor: `${badge.color}44`,
                backgroundColor: `${badge.color}12`,
              }}
            >
              {badge.label}
            </span>
          </span>
          <span className="text-[9px] text-[#8FA1B5] tabular-nums shrink-0">
            {formatFlightLevel(item.altitude)} · {Math.round(item.speed)}kt
          </span>
        </div>
        <div className="text-[9.5px] text-[#64768A] truncate pl-3">{metaLine}</div>
      </button>
    );
  };

  const renderSatRow = (item: TrackedEntity) => {
    const selected = selectedEntityId === item.id;
    const originCode = (item.metadata.originCode as string | undefined) ?? 'OTHER';
    const maker = String(item.metadata.manufacturer ?? 'NORAD Registry');
    const color = getSatOriginColor(originCode);

    return (
      <button
        key={item.id}
        type="button"
        onClick={() => {
          if (!layers.satellites) setLayer('satellites', true);
          flyTo(item.lat, item.lon, 3.6, show3D ? 48 : 16, show3D ? -12 : 0);
          selectEntity(item.id);
        }}
        className={`w-full text-left py-1.5 px-1.5 transition-colors group rounded-[2px] ${selected ? 'bg-white/[0.06]' : 'hover:bg-white/[0.025]'
          }`}
      >
        <div className="flex items-center justify-between gap-2 font-mono-tac text-[10px]">
          <span className="flex items-center gap-1.5 min-w-0">
            <span
              className="w-1.5 h-1.5 rounded-[1px] shrink-0"
              style={{ backgroundColor: color }}
            />
            <span className="text-[#D8E2EC] group-hover:text-[#A855F7] font-semibold truncate">
              {item.callsign}
            </span>
            <span
              className="text-[8px] px-1 py-0 rounded-[2px] border shrink-0"
              style={{
                color,
                borderColor: `${color}44`,
                backgroundColor: `${color}12`,
              }}
            >
              {originCode === 'OTHER' ? 'INTL' : originCode}
            </span>
          </span>
          <span className="text-[9px] text-[#8FA1B5] tabular-nums shrink-0">
            {Math.round(item.altitude / 1000).toLocaleString()}km · {item.speed}km/s
          </span>
        </div>
        <div className="text-[9.5px] text-[#64768A] truncate pl-3">
          {maker} · NORAD {String(item.metadata.noradId ?? '')}
        </div>
      </button>
    );
  };

  const renderSeaRow = (item: TrackedEntity, showFlagBadge: boolean) => {
    const selected = selectedEntityId === item.id;
    const flag = showFlagBadge ? decodeMmsiFlagState(String(item.metadata.mmsi ?? '')) : null;
    const shipColor =
      item.classification === 'MIL' || item.classification === 'GOV'
        ? '#FF4D6D'
        : item.classification === 'INFRA'
          ? '#E59F28'
          : '#00D084';

    return (
      <button
        key={item.id}
        type="button"
        onClick={() => {
          if (!layers.maritime) setLayer('maritime', true);
          flyTo(item.lat, item.lon, 7.2, show3D ? 48 : 20, show3D ? -15 : 0);
          selectEntity(item.id);
        }}
        className={`w-full text-left py-1.5 px-1.5 transition-colors group rounded-[2px] ${selected ? 'bg-white/[0.06]' : 'hover:bg-white/[0.025]'
          }`}
      >
        <div className="flex items-center justify-between gap-2 font-mono-tac text-[10px]">
          <span className="flex items-center gap-1.5 min-w-0">
            <span
              className="w-1.5 h-1.5 rounded-[1px] shrink-0"
              style={{ backgroundColor: shipColor }}
            />
            <span className="text-[#D8E2EC] group-hover:text-[#00D084] font-semibold truncate">
              {item.callsign}
            </span>
            {flag && (
              <span className="text-[8px] px-1 py-0 rounded-[2px] border border-[#18212C] text-[#8FA1B5] shrink-0">
                {flag}
              </span>
            )}
          </span>
          <span className="text-[9px] text-[#8FA1B5] tabular-nums shrink-0">
            {item.speed.toFixed(1)}kt · {item.heading}°
          </span>
        </div>
        <div className="text-[9.5px] text-[#64768A] truncate pl-3">
          MMSI {String(item.metadata.mmsi ?? '')} · {item.subtitle}
        </div>
      </button>
    );
  };

  return (
    <div className="space-y-2.5">
      {/* Domain Switcher: AIR | SEA | SAT */}
      <div className="grid grid-cols-3 gap-1 font-mono-tac text-[9px]">
        {(
          [
            { id: 'AIR', label: `AIR (${domainCounts.air.toLocaleString()})`, color: '#38BDF8' },
            { id: 'SEA', label: `SEA (${domainCounts.sea.toLocaleString()})`, color: '#00D084' },
            { id: 'SAT', label: `SAT (${domainCounts.sat.toLocaleString()})`, color: '#A855F7' },
          ] as const
        ).map((tab) => {
          const active = domain === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setDomain(tab.id);
                setSortBy(tab.id === 'SEA' ? 'SPD' : 'ALT');
              }}
              className={`py-1 rounded-[2px] border text-center transition-colors ${active
                ? 'border-[#2C3E52] bg-[#06090D]'
                : 'border-[#18212C] text-[#64768A] hover:text-[#D8E2EC]'
                }`}
              style={{ color: active ? tab.color : undefined }}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Domain-Specific Category Filter Pills */}
      {domain === 'AIR' && emergencySquawks.length > 0 && (
        <div className="border border-[#FF3B5C]/50 bg-[#FF3B5C]/10 rounded-[2px] p-1.5 space-y-1">
          <div className="flex items-center justify-between font-mono-tac text-[8.5px] text-[#FF3B5C] font-semibold">
            <span className="flex items-center gap-1">
              <AlertTriangle className="w-3 h-3 animate-pulse" />
              <span>LIVE EMERGENCY SQUAWK ({emergencySquawks.length})</span>
            </span>
            <span>7500 / 7600 / 7700</span>
          </div>
          <div className="space-y-0.5 max-h-24 overflow-y-auto">
            {emergencySquawks.slice(0, 5).map((ac) => (
              <button
                key={ac.id}
                type="button"
                onClick={() => {
                  if (!layers.aviation) setLayer('aviation', true);
                  flyTo(ac.lat, ac.lon, 6.8, show3D ? 58 : 24, show3D ? -18 : 0);
                  selectEntity(ac.id);
                }}
                className="w-full flex items-center justify-between gap-2 px-1.5 py-0.5 rounded-[2px] bg-[#06090D]/80 hover:bg-[#FF3B5C]/20 font-mono-tac text-[9px] text-left transition-colors"
              >
                <span className="text-[#E6EEF8] font-semibold truncate">
                  {ac.callsign}{' '}
                  <span className="text-[#FF3B5C]">[{String(ac.metadata.emergencySquawk)}]</span>
                </span>
                <span className="text-[#8FA1B5] tabular-nums shrink-0">
                  {formatFlightLevel(ac.altitude)}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {domain === 'AIR' && (
        <div className="space-y-1.5">
          <div className="grid grid-cols-5 gap-1">
            {AIR_ROLE_OPTIONS.map((opt) => {
              const active = aviationFilter === opt.id;
              const tip =
                opt.id === 'FLIGHT'
                  ? 'Commercial / operator flights broadcasting an airline flight number'
                  : opt.id === 'PLANE'
                    ? 'Private / general aviation planes operating on tail registration or hex'
                    : opt.id === 'MIL'
                      ? 'Military aircraft'
                      : opt.id === 'DRONE'
                        ? 'Unmanned aerial vehicles / drones'
                        : 'Show all airborne traffic';
              return (
                <button
                  key={opt.id}
                  type="button"
                  title={tip}
                  onClick={() => {
                    setAviationFilter(opt.id);
                    if (!layers.aviation) setLayer('aviation', true);
                  }}
                  className={`py-1 px-0.5 rounded-[2px] border text-center transition-colors ${active
                    ? 'border-[#2C3E52] bg-white/[0.06]'
                    : 'border-[#18212C] text-[#64768A] hover:text-[#D8E2EC]'
                    }`}
                >
                  <div
                    className="font-mono-tac text-[8.5px] font-semibold tracking-wide"
                    style={{ color: active ? opt.color : undefined }}
                  >
                    {opt.label}
                  </div>
                  <div className="font-mono-tac text-[8px] text-[#64768A] tabular-nums">
                    {airCounts[opt.id].toLocaleString()}
                  </div>
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-1">
            <select
              value={airCountryFilter}
              onChange={(e) => {
                setAirCountryFilter(e.target.value);
                if (!layers.aviation) setLayer('aviation', true);
              }}
              className="flex-1 min-w-0 h-7 px-1.5 rounded-[2px] bg-[#06090D] border border-[#18212C] focus:border-[#38BDF8] font-mono-tac text-[9px] text-[#D8E2EC] focus:outline-none"
              aria-label="Filter Aircraft by Country"
            >
              <option value="ALL">All Registry Countries</option>
              {airCountryOptions.map(([country, count]) => (
                <option key={country} value={country}>
                  {country} ({count})
                </option>
              ))}
            </select>
            <div className="flex items-center gap-0.5 font-mono-tac text-[7.5px] shrink-0">
              {(
                [
                  { id: 'FLAT', label: 'LIST' },
                  { id: 'COUNTRY', label: 'CTRY' },
                  { id: 'AIRLINE', label: 'OP' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setAirGroupMode(m.id)}
                  title={`Group airspace by ${m.label}`}
                  className={`px-1.5 py-1 rounded-[2px] border transition-colors ${airGroupMode === m.id
                    ? 'border-[#38BDF8]/50 bg-[#38BDF8]/15 text-[#38BDF8]'
                    : 'border-[#18212C] text-[#64768A] hover:text-[#D8E2EC]'
                    }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {domain === 'SEA' && (
        <div className="space-y-1.5">
          <div className="grid grid-cols-4 gap-1">
            {SEA_OPTIONS.map((opt) => {
              const active = seaFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setSeaFilter(opt.id);
                    if (!layers.maritime) setLayer('maritime', true);
                  }}
                  className={`py-1 px-1 rounded-[2px] border text-center transition-colors ${active
                    ? 'border-[#2C3E52] bg-white/[0.06]'
                    : 'border-[#18212C] text-[#64768A] hover:text-[#D8E2EC]'
                    }`}
                >
                  <div
                    className="font-mono-tac text-[8.5px] font-semibold tracking-wider"
                    style={{ color: active ? opt.color : undefined }}
                  >
                    {opt.label}
                  </div>
                  <div className="font-mono-tac text-[8px] text-[#64768A] tabular-nums">
                    {seaCounts[opt.id].toLocaleString()}
                  </div>
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-1.5">
            <select
              value={seaFlagFilter}
              onChange={(e) => {
                setSeaFlagFilter(e.target.value);
                if (!layers.maritime) setLayer('maritime', true);
              }}
              className="flex-1 h-7 px-2 rounded-[2px] bg-[#06090D] border border-[#18212C] focus:border-[#00D084] font-mono-tac text-[9px] text-[#D8E2EC] focus:outline-none"
              aria-label="Filter Vessels by Registered Flag State"
            >
              <option value="ALL">All Flag States (MID)</option>
              {seaFlagOptions.map(([flag, count]) => (
                <option key={flag} value={flag}>
                  {flag} ({count})
                </option>
              ))}
            </select>
            <div className="flex items-center gap-1 font-mono-tac text-[8px]">
              {(['FLAT', 'FLAG'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setSeaGroupMode(mode)}
                  title={mode === 'FLAG' ? 'Group ships by MMSI Flag State' : 'Flat list'}
                  className={`px-1.5 py-1 rounded-[2px] border transition-colors ${seaGroupMode === mode
                    ? 'border-[#00D084]/50 bg-[#00D084]/15 text-[#00D084]'
                    : 'border-[#18212C] text-[#64768A] hover:text-[#D8E2EC]'
                    }`}
                >
                  {mode === 'FLAG' ? 'BY FLAG' : 'FLAT'}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {domain === 'SAT' && (
        <div className="space-y-1.5">
          <select
            value={
              satelliteOriginFilter.startsWith('QUERY:') ? 'ALL' : satelliteOriginFilter
            }
            onChange={(e) => {
              const id = e.target.value;
              setSatelliteOriginFilter(id);
              if (id !== 'ALL' && !layers.satellites) setLayer('satellites', true);
              void fetchSatellitesForPreset(id).then((items) =>
                setLayerEntities('satellites', items)
              );
            }}
            className="w-full h-7 px-2 rounded-[2px] bg-[#06090D] border border-[#18212C] focus:border-[#A855F7] font-mono-tac text-[9.5px] text-[#D8E2EC] focus:outline-none"
            aria-label="Filter Satellites by Country or Company"
          >
            <option value="ALL">All Space Agencies &amp; Companies</option>
            <optgroup label="COUNTRIES &amp; AGENCIES">
              {SATELLITE_PRESET_CATALOG.filter((p) => p.group === 'COUNTRY').map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </optgroup>
            <optgroup label="COMPANIES &amp; CONSTELLATIONS">
              {SATELLITE_PRESET_CATALOG.filter((p) => p.group === 'COMPANY').map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </optgroup>
          </select>

          <div className="grid grid-cols-4 gap-1">
            {SAT_ORIGIN_OPTIONS.map((opt) => {
              const active = satelliteOriginFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setSatelliteOriginFilter(opt.id);
                    if (!layers.satellites) setLayer('satellites', true);
                    void fetchSatellitesForPreset(opt.id).then((items) =>
                      setLayerEntities('satellites', items)
                    );
                  }}
                  className={`py-1 px-1 rounded-[2px] border text-center transition-colors ${active
                    ? 'border-[#2C3E52] bg-white/[0.06]'
                    : 'border-[#18212C] text-[#64768A] hover:text-[#D8E2EC]'
                    }`}
                >
                  <div
                    className="font-mono-tac text-[8.5px] font-semibold tracking-wider"
                    style={{ color: active ? opt.color : undefined }}
                  >
                    {opt.label}
                  </div>
                  <div className="font-mono-tac text-[8px] text-[#64768A] tabular-nums">
                    {(satCounts[opt.id] ?? 0).toLocaleString()}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between font-mono-tac text-[8.5px] bg-[#06090D] border border-[#18212C] rounded-[2px] px-2 py-1">
            <span className="text-[#64768A]">SEPARATE BY</span>
            <div className="flex items-center gap-1">
              {(
                [
                  { id: 'ORIGIN', label: 'COUNTRY' },
                  { id: 'MAKER', label: 'MANUFACTURER' },
                  { id: 'FLAT', label: 'LIST' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setSatGroupMode(m.id)}
                  className={`px-1.5 py-0.5 rounded-[2px] border transition-colors ${satGroupMode === m.id
                    ? 'border-[#A855F7]/60 bg-[#A855F7]/15 text-[#A855F7]'
                    : 'border-transparent text-[#64768A] hover:text-[#D8E2EC]'
                    }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Search & Sort Controls */}
      <div className="space-y-1.5 pb-2 border-b border-[#18212C]">
        <div className="flex items-center gap-1.5 bg-[#06090D] border border-[#18212C] px-2 py-1 rounded-[2px]">
          <Search className="w-3 h-3 text-[#64768A] shrink-0" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              domain === 'AIR'
                ? 'Callsign, ICAO, reg, country, type...'
                : domain === 'SEA'
                  ? 'Vessel name, MMSI, IMO, destination...'
                  : 'Satellite, country, maker (SpaceX, ISRO, Airbus)...'
            }
            className="w-full bg-transparent text-[11px] font-mono-tac text-[#D8E2EC] placeholder:text-[#4F6073] focus:outline-none"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="text-[#64768A] hover:text-[#D8E2EC]"
              title="Clear Search"
            >
              <X className="w-3 h-3" />
            </button>
          )}
          {domain === 'SAT' && search.trim().length >= 2 && (
            <button
              type="button"
              onClick={() =>
                void searchLiveNoradSatellites(search.trim()).then((items) =>
                  setLayerEntities('satellites', items)
                )
              }
              className="px-1.5 py-0.5 rounded-[2px] border border-[#A855F7]/50 bg-[#A855F7]/15 text-[#A855F7] font-mono-tac text-[8px] shrink-0"
              title="Fetch live NORAD satellites matching search"
            >
              NORAD
            </button>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 font-mono-tac text-[9px]">
          <span className="text-[#64768A] flex items-center gap-1">
            {activeIcon}
            <span>
              {filteredItems.length.toLocaleString()} MATCHED
              {domain === 'AIR' && minAltFt > 0
                ? ` · >${Math.round(minAltFt / 1000)}k ft`
                : ''}
            </span>
          </span>

          <div className="flex items-center gap-1">
            <span className="text-[#4F6073]">SORT</span>
            {(['ALT', 'SPD', 'ID'] as const).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setSortBy(key)}
                className={`px-1.5 py-0.5 rounded-[2px] border transition-colors ${sortBy === key
                  ? 'border-[#2C3E52] bg-white/[0.06] text-[#38BDF8]'
                  : 'border-transparent text-[#64768A] hover:text-[#D8E2EC]'
                  }`}
              >
                {key}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Scrollable Directory Rows */}
      {filteredItems.length === 0 ? (
        <div className="py-8 text-center font-mono-tac text-[10px] text-[#64768A]">
          NO {domain} ASSETS MATCH CURRENT FILTER
        </div>
      ) : groupedAir ? (
        <div className="space-y-2.5">
          {groupedAir.slice(0, 35).map(([groupTitle, list]) => (
            <div
              key={groupTitle}
              className="border border-[#18212C] rounded-[2px] bg-[#06090D] overflow-hidden"
            >
              <div className="px-2 py-1 border-b border-[#18212C] flex items-center justify-between font-mono-tac text-[9px] bg-[#090D12]">
                <span className="flex items-center gap-1.5 text-[#D8E2EC] font-semibold truncate">
                  <span className="w-1.5 h-1.5 rounded-[1px] bg-[#38BDF8] shrink-0" />
                  <span className="truncate">{groupTitle.toUpperCase()}</span>
                </span>
                <span className="text-[#8FA1B5] tabular-nums shrink-0">{list.length}</span>
              </div>
              <div className="divide-y divide-[#18212C]/70">
                {list.slice(0, 25).map(renderAirRow)}
              </div>
            </div>
          ))}
        </div>
      ) : groupedMaritime ? (
        <div className="space-y-2.5">
          {groupedMaritime.map(([flagName, ships]) => (
            <div
              key={flagName}
              className="border border-[#18212C] rounded-[2px] bg-[#06090D] overflow-hidden"
            >
              <div className="px-2 py-1 border-b border-[#18212C] flex items-center justify-between font-mono-tac text-[9px] bg-[#090D12]">
                <span className="flex items-center gap-1.5 text-[#D8E2EC] font-semibold truncate">
                  <span className="w-1.5 h-1.5 rounded-[1px] bg-[#00D084] shrink-0" />
                  <span className="truncate">{flagName.toUpperCase()}</span>
                </span>
                <span className="text-[#8FA1B5] tabular-nums shrink-0">{ships.length}</span>
              </div>
              <div className="divide-y divide-[#18212C]/70">
                {ships.slice(0, 40).map((item) => renderSeaRow(item, false))}
              </div>
            </div>
          ))}
        </div>
      ) : groupedSatellites ? (
        <div className="space-y-2.5">
          {groupedSatellites.map(([groupTitle, group]) => (
            <div
              key={groupTitle}
              className="border border-[#18212C] rounded-[2px] bg-[#06090D] overflow-hidden"
            >
              <div className="px-2 py-1 border-b border-[#18212C] flex items-center justify-between font-mono-tac text-[9px] bg-[#090D12]">
                <span className="flex items-center gap-1.5 text-[#D8E2EC] font-semibold truncate">
                  <span
                    className="w-1.5 h-1.5 rounded-[1px] shrink-0"
                    style={{ backgroundColor: group.color }}
                  />
                  <span className="truncate">{groupTitle.toUpperCase()}</span>
                </span>
                <span className="text-[#8FA1B5] tabular-nums shrink-0">
                  {group.items.length}
                </span>
              </div>
              <div className="divide-y divide-[#18212C]/70">
                {group.items.map(renderSatRow)}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="divide-y divide-[#18212C]/80">
          {filteredItems.slice(0, MAX_VISIBLE_ROWS).map((item) => {
            if (domain === 'AIR') {
              return renderAirRow(item);
            }

            if (domain === 'SEA') {
              return renderSeaRow(item, true);
            }

            return renderSatRow(item);
          })}
        </div>
      )}

      {!groupedAir && !groupedSatellites && !groupedMaritime && filteredItems.length > MAX_VISIBLE_ROWS && (
        <div className="pt-1 pb-2 text-center font-mono-tac text-[8.5px] text-[#4F6073]">
          SHOWING TOP {MAX_VISIBLE_ROWS} OF {filteredItems.length.toLocaleString()} — USE SEARCH TO NARROW
        </div>
      )}
    </div>
  );
});
