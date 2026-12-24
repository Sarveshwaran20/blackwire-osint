import { memo, useState } from 'react';
import { ChevronLeft, ChevronRight, Layers, Search, Star, X } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import {
  SATELLITE_PRESET_CATALOG,
  fetchSatellitesForPreset,
  searchLiveNoradSatellites,
} from '../../services/feeds/satelliteFeed';
import { useOsintStore } from '../../store/useOsintStore';
import type { EntityStatus, FeedKey, LayerId } from '../../types/osint';
import { LAYER_META, REGION_PRESETS } from '../../utils/constants';

const LAYER_TO_FEED: Record<LayerId, FeedKey | null> = {
  aviation: 'aviation',
  satellites: 'satellites',
  maritime: 'maritime',
  seismic: 'seismic',
  cyber: 'osint',
  cameras: 'cameras',
  recon: null,
};

const STATUS_ITEMS: Array<{ key: EntityStatus; label: string; color: string }> = [
  { key: 'ACTIVE', label: 'ACT', color: '#00D084' },
  { key: 'ELEVATED', label: 'ELV', color: '#E59F28' },
  { key: 'CRITICAL', label: 'CRT', color: '#E5484D' },
  { key: 'STATIONARY', label: 'FIX', color: '#38BDF8' },
];

export const LeftLayerRail = memo(function LeftLayerRail() {
  const hudVisible = useOsintStore((s) => s.hudVisible);
  const leftRailOpen = useOsintStore((s) => s.leftRailOpen);
  const setLeftRailOpen = useOsintStore((s) => s.setLeftRailOpen);
  const layers = useOsintStore((s) => s.layers);
  const toggleLayer = useOsintStore((s) => s.toggleLayer);
  const applyOpMode = useOsintStore((s) => s.applyOpMode);
  const layerCounts = useOsintStore(
    useShallow((s) => ({
      aviation: s.entitiesByLayer.aviation.length,
      satellites: s.entitiesByLayer.satellites.length,
      maritime: s.entitiesByLayer.maritime.length,
      seismic: s.entitiesByLayer.seismic.length,
      cyber: s.entitiesByLayer.cyber.length,
      cameras: s.entitiesByLayer.cameras.length,
      recon: s.entitiesByLayer.recon.length,
    }))
  );
  const feedHealth = useOsintStore((s) => s.feedHealth);
  const flyTo = useOsintStore((s) => s.flyTo);
  const filters = useOsintStore((s) => s.filters);
  const setMinAviationAltFt = useOsintStore((s) => s.setMinAviationAltFt);
  const setAviationFilter = useOsintStore((s) => s.setAviationFilter);
  const setSatelliteOriginFilter = useOsintStore((s) => s.setSatelliteOriginFilter);
  const setMinSeismicMag = useOsintStore((s) => s.setMinSeismicMag);
  const toggleStatusFilter = useOsintStore((s) => s.toggleStatusFilter);
  const showTrails = useOsintStore((s) => s.showTrails);
  const toggleTrails = useOsintStore((s) => s.toggleTrails);
  const showTerminator = useOsintStore((s) => s.showTerminator);
  const toggleTerminator = useOsintStore((s) => s.toggleTerminator);
  const watchlist = useOsintStore((s) => s.watchlist);
  const removeWatchlistItem = useOsintStore((s) => s.removeWatchlistItem);
  const selectEntity = useOsintStore((s) => s.selectEntity);
  const setLayer = useOsintStore((s) => s.setLayer);
  const setLayerEntities = useOsintStore((s) => s.setLayerEntities);

  const [satQuery, setSatQuery] = useState('');
  const [satFetching, setSatFetching] = useState(false);

  const handleSelectSatellitePreset = async (presetId: string) => {
    setSatelliteOriginFilter(presetId);
    if (presetId !== 'ALL' && !layers.satellites) {
      setLayer('satellites', true);
    }
    if (presetId !== 'ALL' && presetId !== 'OTHER' && !presetId.startsWith('QUERY:')) {
      setSatFetching(true);
      try {
        const updated = await fetchSatellitesForPreset(presetId);
        setLayerEntities('satellites', updated);
      } finally {
        setSatFetching(false);
      }
    }
  };

  const handleSatelliteSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = satQuery.trim();
    if (!q) {
      setSatelliteOriginFilter('ALL');
      return;
    }
    if (!layers.satellites) setLayer('satellites', true);
    setSatelliteOriginFilter(`QUERY:${q}`);
    setSatFetching(true);
    try {
      const updated = await searchLiveNoradSatellites(q);
      setLayerEntities('satellites', updated);
    } finally {
      setSatFetching(false);
    }
  };

  if (!hudVisible) return null;

  if (!leftRailOpen) {
    return (
      <div className="fixed top-[54px] left-2.5 z-20 pointer-events-auto">
        <button
          type="button"
          onClick={() => setLeftRailOpen(true)}
          className="hud-panel px-2 py-1.5 rounded-[2px] flex items-center gap-1 text-[10px] font-mono-tac text-[#D8E2EC] hover:border-[#2C3E52]"
          title="Expand Layers"
        >
          <Layers className="w-3.5 h-3.5 text-[#00D084]" />
          <ChevronRight className="w-3 h-3 text-[#64768A]" />
        </button>
      </div>
    );
  }

  return (
    <aside className="fixed top-[54px] bottom-[40px] left-2.5 z-20 w-[224px] hud-panel rounded-[2px] flex flex-col overflow-hidden pointer-events-auto">
      {/* Header */}
      <div className="px-3 py-2 border-b border-[#18212C] flex items-center justify-between shrink-0">
        <span className="font-mono-tac text-[10px] font-medium tracking-[0.16em] text-[#64768A] uppercase">
          LAYERS
        </span>
        <button
          type="button"
          onClick={() => setLeftRailOpen(false)}
          className="p-0.5 text-[#64768A] hover:text-[#D8E2EC]"
          title="Collapse"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-2.5 py-2 space-y-3.5">
        {/* Quick Mission Profile Presets */}
        <div className="grid grid-cols-4 gap-1 font-mono-tac text-[8px]">
          {(
            [
              { id: 'ALL', label: 'ALL' },
              { id: 'AIRSPACE', label: 'AIR' },
              { id: 'MARITIME', label: 'SEA' },
              { id: 'CYBER', label: 'CYBER' },
            ] as const
          ).map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => applyOpMode(p.id)}
              title={`Focus ${p.id} Mission Layers`}
              className="py-1 rounded-[2px] border border-[#18212C] bg-[#06090D] hover:border-[#00D084]/60 text-[#8FA1B5] hover:text-[#00D084] transition-colors"
            >
              {p.label}
            </button>
          ))}
        </div>

        {/* Flat Tactical Layer List */}
        <div className="divide-y divide-[#18212C]/70">
          {LAYER_META.map((layer) => {
            const active = layers[layer.id];
            const count = layerCounts[layer.id] ?? 0;
            const feedKey = LAYER_TO_FEED[layer.id];
            const health = feedKey ? feedHealth[feedKey] : null;
            const statusText = health ? health.status : 'LOCAL';

            return (
              <button
                key={layer.id}
                type="button"
                onClick={() => toggleLayer(layer.id)}
                className={`w-full text-left py-1.5 px-1.5 flex items-center justify-between gap-2 transition-colors hover:bg-white/[0.03] ${
                  active ? 'opacity-100' : 'opacity-40'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-1.5 h-1.5 rounded-[1px] shrink-0"
                    style={{ backgroundColor: active ? layer.color : '#334155' }}
                  />
                  <div className="min-w-0">
                    <div className="text-[11px] text-[#D8E2EC] truncate leading-tight">
                      {layer.label}
                    </div>
                    <div className="font-mono-tac text-[9px] text-[#64768A]">
                      [{layer.keyNum}] {statusText}
                    </div>
                  </div>
                </div>

                <span className="font-mono-tac text-[10px] text-[#8FA1B5] shrink-0">
                  {count.toLocaleString()}
                </span>
              </button>
            );
          })}
        </div>

        {/* Persistent Operator Watchlist */}
        {watchlist.length > 0 && (
          <div className="pt-2.5 border-t border-[#18212C]">
            <div className="flex items-center justify-between font-mono-tac text-[9px] tracking-[0.16em] text-[#64768A] uppercase mb-1.5">
              <span className="flex items-center gap-1">
                <Star className="w-2.5 h-2.5 text-[#E59F28]" fill="#E59F28" />
                <span>WATCHLIST</span>
              </span>
              <span className="text-[#D8E2EC]">{watchlist.length}</span>
            </div>
            <div className="space-y-1 max-h-28 overflow-y-auto">
              {watchlist.map((w) => (
                <div
                  key={w.id}
                  className="px-1.5 py-1 rounded-[2px] bg-[#06090D] border border-[#18212C] hover:border-[#2C3E52] flex items-center justify-between gap-1 group"
                >
                  <button
                    type="button"
                    onClick={() => {
                      flyTo(w.lat, w.lon, 5.8, 22, 0);
                      selectEntity(w.id);
                    }}
                    className="min-w-0 text-left flex-1"
                  >
                    <div className="font-mono-tac text-[9px] text-[#D8E2EC] group-hover:text-[#00D084] truncate">
                      {w.callsign}
                    </div>
                    <div className="text-[8px] text-[#64768A] truncate">
                      {w.layer.toUpperCase()} · {w.subtitle}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => removeWatchlistItem(w.id)}
                    title="Remove from Watchlist"
                    className="p-0.5 text-[#64768A] hover:text-[#E5484D] shrink-0"
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Camera Theater Presets */}
        <div className="pt-2.5 border-t border-[#18212C]">
          <div className="font-mono-tac text-[9px] tracking-[0.16em] text-[#64768A] uppercase mb-1.5">
            SECTORS
          </div>
          <div className="grid grid-cols-2 gap-1">
            {REGION_PRESETS.map((reg) => (
              <button
                key={reg.id}
                type="button"
                onClick={() => flyTo(reg.lat, reg.lon, reg.zoom, reg.pitch ?? 0, 0)}
                className="px-2 py-1 rounded-[2px] bg-[#06090D] border border-[#18212C] hover:border-[#2C3E52] text-left transition-colors"
              >
                <div className="font-mono-tac text-[9px] text-[#00D084]">{reg.code}</div>
                <div className="text-[10px] text-[#D8E2EC] truncate">{reg.name}</div>
              </button>
            ))}
          </div>
        </div>

        {/* Filters */}
        <div className="pt-2.5 border-t border-[#18212C] space-y-2.5">
          <div className="font-mono-tac text-[9px] tracking-[0.16em] text-[#64768A] uppercase">
            FILTERS
          </div>

          <div>
            <div className="flex justify-between font-mono-tac text-[9px] mb-1">
              <span className="text-[#64768A]">FLIGHT / PLANE</span>
              <span className="text-[#38BDF8]">{filters.aviationFilter}</span>
            </div>
            <div className="grid grid-cols-5 gap-1">
              {(
                [
                  { id: 'ALL', label: 'ALL', color: '#38BDF8', tip: 'Show all aircraft & flights' },
                  {
                    id: 'FLIGHT',
                    label: 'FLT',
                    color: '#00E5FF',
                    tip: 'Commercial / Operator Flights (airline flight callsign)',
                  },
                  {
                    id: 'PLANE',
                    label: 'PLN',
                    color: '#2DD4BF',
                    tip: 'Individual / Private GA Planes (tail registration / no flight #)',
                  },
                  { id: 'MIL', label: 'MIL', color: '#FFB020', tip: 'Military aircraft' },
                  { id: 'DRONE', label: 'UAV', color: '#FF4D6D', tip: 'Unmanned drones / UAV' },
                ] as const
              ).map((opt) => {
                const active = filters.aviationFilter === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setAviationFilter(opt.id)}
                    title={opt.tip}
                    className={`py-1 rounded-[2px] border font-mono-tac text-[8px] text-center transition-colors ${
                      active
                        ? 'border-[#2C3E52] bg-[#06090D]'
                        : 'border-[#18212C] text-[#64768A] hover:text-[#D8E2EC]'
                    }`}
                    style={{ color: active ? opt.color : undefined }}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex justify-between font-mono-tac text-[9px]">
              <span className="text-[#64768A]">SATELLITE COUNTRY / CO.</span>
              <span className="text-[#A855F7] truncate max-w-[82px]">
                {satFetching
                  ? 'LOADING...'
                  : filters.satelliteOriginFilter.startsWith('QUERY:')
                    ? filters.satelliteOriginFilter.slice(6).toUpperCase()
                    : filters.satelliteOriginFilter}
              </span>
            </div>

            <select
              value={
                filters.satelliteOriginFilter.startsWith('QUERY:')
                  ? 'ALL'
                  : filters.satelliteOriginFilter
              }
              onChange={(e) => void handleSelectSatellitePreset(e.target.value)}
              className="w-full h-7 px-1.5 rounded-[2px] bg-[#06090D] border border-[#18212C] focus:border-[#A855F7] font-mono-tac text-[9px] text-[#D8E2EC] focus:outline-none"
              aria-label="Filter Satellites by Country or Company"
            >
              <option value="ALL">All Countries &amp; Companies</option>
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

            <form onSubmit={handleSatelliteSearch} className="flex gap-1">
              <div className="flex-1 flex items-center gap-1 bg-[#06090D] border border-[#18212C] px-1.5 py-0.5 rounded-[2px]">
                <Search className="w-2.5 h-2.5 text-[#64768A] shrink-0" />
                <input
                  type="text"
                  value={satQuery}
                  onChange={(e) => {
                    const v = e.target.value;
                    setSatQuery(v);
                    setSatelliteOriginFilter(v.trim() ? `QUERY:${v.trim()}` : 'ALL');
                  }}
                  placeholder="SpaceX, ISRO, Planet..."
                  className="w-full bg-transparent font-mono-tac text-[9px] text-[#D8E2EC] placeholder:text-[#4F6073] focus:outline-none"
                />
                {satQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setSatQuery('');
                      setSatelliteOriginFilter('ALL');
                    }}
                    className="text-[#64768A] hover:text-[#D8E2EC]"
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                )}
              </div>
              <button
                type="submit"
                disabled={satFetching}
                className="px-1.5 rounded-[2px] border border-[#18212C] bg-[#06090D] hover:border-[#A855F7] font-mono-tac text-[8px] text-[#A855F7] disabled:opacity-50"
                title="Fetch live registered NORAD satellites matching query"
              >
                FIND
              </button>
            </form>

            <div className="grid grid-cols-4 gap-1">
              {(
                [
                  { id: 'ALL', label: 'ALL', color: '#A855F7' },
                  { id: 'US', label: 'US', color: '#38BDF8' },
                  { id: 'CN', label: 'CN', color: '#FF4D6D' },
                  { id: 'EU', label: 'EU', color: '#00D084' },
                  { id: 'RU', label: 'RU', color: '#FFB020' },
                  { id: 'IN', label: 'IN', color: '#FB923C' },
                  { id: 'SPACEX', label: 'SPX', color: '#38BDF8' },
                  { id: 'OTHER', label: 'OTH', color: '#C084FC' },
                ] as const
              ).map((opt) => {
                const active = filters.satelliteOriginFilter === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => void handleSelectSatellitePreset(opt.id)}
                    className={`py-1 rounded-[2px] border font-mono-tac text-[8px] text-center transition-colors ${
                      active
                        ? 'border-[#2C3E52] bg-[#06090D]'
                        : 'border-[#18212C] text-[#64768A] hover:text-[#D8E2EC]'
                    }`}
                    style={{ color: active ? opt.color : undefined }}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="flex justify-between font-mono-tac text-[9px] mb-1">
              <span className="text-[#64768A]">MIN ALT</span>
              <span className="text-[#D8E2EC]">
                {filters.minAviationAltFt.toLocaleString()} ft
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={38000}
              step={2000}
              value={filters.minAviationAltFt}
              onChange={(e) => setMinAviationAltFt(Number(e.target.value))}
              className="w-full tac-slider"
            />
          </div>

          <div>
            <div className="flex justify-between font-mono-tac text-[9px] mb-1">
              <span className="text-[#64768A]">MIN SEISMIC</span>
              <span className="text-[#E59F28]">M {filters.minSeismicMag.toFixed(1)}</span>
            </div>
            <input
              type="range"
              min={2.5}
              max={6.5}
              step={0.5}
              value={filters.minSeismicMag}
              onChange={(e) => setMinSeismicMag(Number(e.target.value))}
              className="w-full tac-slider"
            />
          </div>

          <div className="grid grid-cols-4 gap-1">
            {STATUS_ITEMS.map((st) => {
              const enabled = filters.statuses[st.key];
              return (
                <button
                  key={st.key}
                  type="button"
                  onClick={() => toggleStatusFilter(st.key)}
                  className={`py-1 rounded-[2px] border font-mono-tac text-[9px] text-center transition-colors ${
                    enabled
                      ? 'border-[#18212C] bg-[#06090D] text-[#D8E2EC]'
                      : 'border-transparent text-[#64768A] opacity-40'
                  }`}
                >
                  <span style={{ color: enabled ? st.color : undefined }}>{st.label}</span>
                </button>
              );
            })}
          </div>

          <div className="space-y-1 pt-0.5 font-mono-tac text-[9px]">
            <label className="flex items-center justify-between py-1 px-1.5 hover:bg-white/[0.02] cursor-pointer text-[#8FA1B5]">
              <span>TRAILS / ORBITS</span>
              <input
                type="checkbox"
                checked={showTrails}
                onChange={toggleTrails}
                className="accent-[#00D084]"
              />
            </label>
            <label className="flex items-center justify-between py-1 px-1.5 hover:bg-white/[0.02] cursor-pointer text-[#8FA1B5]">
              <span>SOLAR TERMINATOR</span>
              <input
                type="checkbox"
                checked={showTerminator}
                onChange={toggleTerminator}
                className="accent-[#00D084]"
              />
            </label>
          </div>
        </div>
      </div>
    </aside>
  );
});
