import { useDeferredValue, useMemo, useState } from 'react';
import { Plane, Search, X } from 'lucide-react';
import { type AviationRoleFilter, useOsintStore } from '../../store/useOsintStore';
import type { TrackedEntity } from '../../types/osint';

type FlightSortKey = 'ALT' | 'SPD' | 'ID';

const MAX_VISIBLE_FLIGHTS = 120;

const ROLE_OPTIONS: ReadonlyArray<{
  id: AviationRoleFilter;
  label: string;
  color: string;
}> = [
  { id: 'ALL', label: 'ALL', color: '#38BDF8' },
  { id: 'CIVIL', label: 'COMM', color: '#00D084' },
  { id: 'MIL', label: 'MIL', color: '#FFB020' },
  { id: 'DRONE', label: 'UAV', color: '#FF4D6D' },
];

function getRoleColor(role: string | undefined): string {
  if (role === 'MIL') return '#FFB020';
  if (role === 'DRONE') return '#FF4D6D';
  return '#38BDF8';
}

function formatFlightLevel(altitudeM: number): string {
  const ft = altitudeM * 3.28084;
  if (!Number.isFinite(ft) || ft <= 0) return 'GND';
  if (ft < 1800) return `${Math.round(ft)}ft`;
  return `FL${String(Math.round(ft / 100)).padStart(3, '0')}`;
}

export function FlightDirectoryPanel() {
  const aviationEntities = useOsintStore((s) => s.entitiesByLayer.aviation);
  const aviationFilter = useOsintStore((s) => s.filters.aviationFilter);
  const minAltFt = useOsintStore((s) => s.filters.minAviationAltFt);
  const setAviationFilter = useOsintStore((s) => s.setAviationFilter);
  const aviationEnabled = useOsintStore((s) => s.layers.aviation);
  const setLayer = useOsintStore((s) => s.setLayer);
  const show3D = useOsintStore((s) => s.show3D);
  const flyTo = useOsintStore((s) => s.flyTo);
  const selectEntity = useOsintStore((s) => s.selectEntity);
  const selectedEntityId = useOsintStore((s) => s.selectedEntityId);

  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [sortBy, setSortBy] = useState<FlightSortKey>('ALT');

  const roleCounts = useMemo(() => {
    let civil = 0;
    let mil = 0;
    let drone = 0;
    let total = 0;

    for (const e of aviationEntities) {
      if (e.altitude * 3.28084 < minAltFt) continue;
      total += 1;
      const role = e.metadata.aircraftRole as string | undefined;
      if (role === 'MIL') mil += 1;
      else if (role === 'DRONE') drone += 1;
      else civil += 1;
    }

    return { ALL: total, CIVIL: civil, MIL: mil, DRONE: drone };
  }, [aviationEntities, minAltFt]);

  const filteredFlights = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    const list: TrackedEntity[] = [];

    for (const e of aviationEntities) {
      if (e.altitude * 3.28084 < minAltFt) continue;
      const role = (e.metadata.aircraftRole as string | undefined) ?? 'CIVIL';
      if (aviationFilter === 'CIVIL' && role !== 'CIVIL') continue;
      if (aviationFilter === 'MIL' && role !== 'MIL') continue;
      if (aviationFilter === 'DRONE' && role !== 'DRONE') continue;

      if (q) {
        const icao = String(e.metadata.icao24 ?? '').toLowerCase();
        const reg = String(e.metadata.registration ?? '').toLowerCase();
        const acType = String(e.metadata.aircraftType ?? '').toLowerCase();
        const desc = String(e.metadata.description ?? '').toLowerCase();
        const country = String(e.metadata.originCountry ?? '').toLowerCase();
        const squawk = String(e.metadata.squawk ?? '').toLowerCase();

        const matches =
          e.callsign.toLowerCase().includes(q) ||
          e.subtitle.toLowerCase().includes(q) ||
          icao.includes(q) ||
          reg.includes(q) ||
          acType.includes(q) ||
          desc.includes(q) ||
          country.includes(q) ||
          squawk.includes(q);
        if (!matches) continue;
      }

      list.push(e);
    }

    list.sort((a, b) => {
      if (sortBy === 'ALT') return b.altitude - a.altitude;
      if (sortBy === 'SPD') return b.speed - a.speed;
      return a.callsign.localeCompare(b.callsign);
    });

    return list;
  }, [aviationEntities, aviationFilter, minAltFt, deferredSearch, sortBy]);

  const handleRoleSelect = (role: AviationRoleFilter) => {
    setAviationFilter(role);
    if (!aviationEnabled) {
      setLayer('aviation', true);
    }
  };

  return (
    <div className="space-y-2.5">
      {/* Category Role Pills (synced with map & left rail) */}
      <div className="grid grid-cols-4 gap-1">
        {ROLE_OPTIONS.map((opt) => {
          const active = aviationFilter === opt.id;
          const count = roleCounts[opt.id];
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => handleRoleSelect(opt.id)}
              className={`py-1 px-1 rounded-[2px] border text-center transition-colors ${
                active
                  ? 'border-[#2C3E52] bg-white/[0.06]'
                  : 'border-[#18212C] text-[#64768A] hover:text-[#D8E2EC]'
              }`}
            >
              <div
                className="font-mono-tac text-[9px] font-semibold tracking-wider"
                style={{ color: active ? opt.color : undefined }}
              >
                {opt.label}
              </div>
              <div className="font-mono-tac text-[8px] text-[#64768A] tabular-nums">
                {count.toLocaleString()}
              </div>
            </button>
          );
        })}
      </div>

      {/* Search & Sort Controls */}
      <div className="space-y-1.5 pb-2 border-b border-[#18212C]">
        <div className="flex items-center gap-1.5 bg-[#06090D] border border-[#18212C] px-2 py-1 rounded-[2px]">
          <Search className="w-3 h-3 text-[#64768A] shrink-0" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Callsign, ICAO, reg, country, type..."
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
        </div>

        <div className="flex items-center justify-between gap-2 font-mono-tac text-[9px]">
          <span className="text-[#64768A] flex items-center gap-1">
            <Plane className="w-3 h-3 text-[#38BDF8]" />
            <span>
              {filteredFlights.length.toLocaleString()} MATCHED
              {minAltFt > 0 ? ` · >${Math.round(minAltFt / 1000)}k ft` : ''}
            </span>
          </span>

          <div className="flex items-center gap-1">
            <span className="text-[#4F6073]">SORT</span>
            {(['ALT', 'SPD', 'ID'] as const).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setSortBy(key)}
                className={`px-1.5 py-0.5 rounded-[2px] border transition-colors ${
                  sortBy === key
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
      {filteredFlights.length === 0 ? (
        <div className="py-8 text-center font-mono-tac text-[10px] text-[#64768A]">
          NO AIRCRAFT MATCH CURRENT FILTER
        </div>
      ) : (
        <div className="divide-y divide-[#18212C]/80">
          {filteredFlights.slice(0, MAX_VISIBLE_FLIGHTS).map((flight) => {
            const role = (flight.metadata.aircraftRole as string | undefined) ?? 'CIVIL';
            const roleColor = getRoleColor(role);
            const acType = flight.metadata.aircraftType as string | undefined;
            const reg = flight.metadata.registration as string | undefined;
            const country = flight.metadata.originCountry as string | undefined;
            const selected = selectedEntityId === flight.id;

            const metaLine = [acType, reg, country || flight.subtitle]
              .filter(Boolean)
              .join(' · ');

            return (
              <button
                key={flight.id}
                type="button"
                onClick={() => {
                  if (!aviationEnabled) setLayer('aviation', true);
                  flyTo(
                    flight.lat,
                    flight.lon,
                    6.4,
                    show3D ? 58 : 24,
                    show3D ? -18 : 0
                  );
                  selectEntity(flight.id);
                }}
                className={`w-full text-left py-1.5 px-1.5 transition-colors group rounded-[2px] ${
                  selected ? 'bg-white/[0.06]' : 'hover:bg-white/[0.025]'
                }`}
              >
                <div className="flex items-center justify-between gap-2 font-mono-tac text-[10px]">
                  <span className="flex items-center gap-1.5 min-w-0">
                    <span
                      className="w-1.5 h-1.5 rounded-[1px] shrink-0"
                      style={{ backgroundColor: roleColor }}
                    />
                    <span className="text-[#D8E2EC] group-hover:text-[#38BDF8] font-semibold truncate">
                      {flight.callsign}
                    </span>
                    <span
                      className="text-[8px] px-1 py-0 rounded-[2px] border shrink-0"
                      style={{
                        color: roleColor,
                        borderColor: `${roleColor}44`,
                        backgroundColor: `${roleColor}12`,
                      }}
                    >
                      {role === 'CIVIL' ? 'COMM' : role}
                    </span>
                  </span>

                  <span className="text-[9px] text-[#8FA1B5] tabular-nums shrink-0">
                    {formatFlightLevel(flight.altitude)} · {Math.round(flight.speed)}kt
                  </span>
                </div>

                <div className="text-[9.5px] text-[#64768A] truncate pl-3">
                  {metaLine}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {filteredFlights.length > MAX_VISIBLE_FLIGHTS && (
        <div className="pt-1 pb-2 text-center font-mono-tac text-[8.5px] text-[#4F6073]">
          SHOWING TOP {MAX_VISIBLE_FLIGHTS} OF {filteredFlights.length.toLocaleString()} — USE SEARCH TO NARROW
        </div>
      )}
    </div>
  );
}
