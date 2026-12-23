import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Compass,
  Crosshair,
  Globe2,
  Layers,
  MapPin,
  MoonStar,
  RotateCcw,
  Search,
  Terminal,
} from 'lucide-react';
import { runReconLookup, reconResultToEntity } from '../../services/recon/reconService';
import { useOsintStore } from '../../store/useOsintStore';
import { parseCoordinateInput } from '../../utils/coordinates';
import { LAYER_META, REGION_PRESETS, STRATEGIC_LOCATIONS } from '../../utils/constants';

interface PaletteItem {
  id: string;
  group: 'COORDS' | 'RECON' | 'TARGET' | 'LOCATION' | 'ACTION';
  title: string;
  subtitle: string;
  run: () => void | Promise<void>;
}

export function CommandPalette() {
  const open = useOsintStore((s) => s.commandPaletteOpen);
  const setOpen = useOsintStore((s) => s.setCommandPaletteOpen);
  const entitiesByLayer = useOsintStore((s) => (s.commandPaletteOpen ? s.entitiesByLayer : null));
  const flyTo = useOsintStore((s) => s.flyTo);
  const selectEntity = useOsintStore((s) => s.selectEntity);
  const toggleLayer = useOsintStore((s) => s.toggleLayer);
  const toggleProjection = useOsintStore((s) => s.toggleProjection);
  const toggleTerminator = useOsintStore((s) => s.toggleTerminator);
  const resetCamera = useOsintStore((s) => s.resetCamera);
  const addReconResult = useOsintStore((s) => s.addReconResult);
  const addReconEntity = useOsintStore((s) => s.addReconEntity);
  const setActiveDrawerTab = useOsintStore((s) => s.setActiveDrawerTab);

  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIdx(0);
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const items = useMemo<PaletteItem[]>(() => {
    if (!open || !entitiesByLayer) return [];
    const q = query.trim();
    const qLower = q.toLowerCase();
    const results: PaletteItem[] = [];

    // 1. Direct coordinate jump if query matches lat, lon
    const parsedCoords = parseCoordinateInput(q);
    if (parsedCoords) {
      results.push({
        id: 'jump-coords',
        group: 'COORDS',
        title: `Jump to ${parsedCoords.lat.toFixed(4)}°, ${parsedCoords.lon.toFixed(4)}°`,
        subtitle: 'WGS84 Direct Coordinate Vector',
        run: () => {
          flyTo(parsedCoords.lat, parsedCoords.lon, 6.2, 22, 0);
          setOpen(false);
        },
      });
    }

    // 2. Recon IP / domain lookup trigger
    if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(q) || /^(?:[a-zA-Z0-9-]+\.)+[a-zA-Z]{2,}$/.test(q)) {
      results.push({
        id: `recon-${q}`,
        group: 'RECON',
        title: `Run Recon Lookup: ${q}`,
        subtitle: 'Geolocate IP / Resolve DNS & RDAP and plot onto map',
        run: async () => {
          setOpen(false);
          const res = await runReconLookup(q);
          addReconResult(res);
          const ent = reconResultToEntity(res);
          addReconEntity(ent);
          selectEntity(ent.id);
          setActiveDrawerTab('recon');
          flyTo(res.lat, res.lon, 5.5, 20, 0);
        },
      });
    }

    // 3. Tracked entities match (short-circuit at 8 hits to avoid scanning 16,000+ entries)
    let matchedCount = 0;
    outer: for (const list of Object.values(entitiesByLayer)) {
      for (let i = 0; i < list.length; i++) {
        const e = list[i];
        if (
          !qLower ||
          e.callsign.toLowerCase().includes(qLower) ||
          e.subtitle.toLowerCase().includes(qLower) ||
          e.id.toLowerCase().includes(qLower)
        ) {
          results.push({
            id: `ent-${e.id}`,
            group: 'TARGET',
            title: `${e.callsign} (${e.layer.toUpperCase()})`,
            subtitle: e.subtitle,
            run: () => {
              flyTo(e.lat, e.lon, 5.5, 22, 0);
              selectEntity(e.id);
              setOpen(false);
            },
          });
          matchedCount += 1;
          if (matchedCount >= 8) break outer;
        }
      }
    }

    // 4. Strategic locations & cities
    const matchedLocs = STRATEGIC_LOCATIONS.filter(
      (l) =>
        !q ||
        l.name.toLowerCase().includes(qLower) ||
        l.country.toLowerCase().includes(qLower) ||
        l.kind.toLowerCase().includes(qLower)
    ).slice(0, q ? 6 : 4);

    for (const loc of matchedLocs) {
      results.push({
        id: `loc-${loc.name}`,
        group: 'LOCATION',
        title: `${loc.name}, ${loc.country}`,
        subtitle: `${loc.kind} · ${loc.lat.toFixed(2)}°, ${loc.lon.toFixed(2)}°`,
        run: () => {
          flyTo(loc.lat, loc.lon, 5.8, 22, 0);
          setOpen(false);
        },
      });
    }

    // 5. Quick Actions & Layer Toggles
    const actions: PaletteItem[] = [
      {
        id: 'act-proj',
        group: 'ACTION',
        title: 'Toggle 2D Flat / 3D Globe Projection',
        subtitle: 'Shortcut: G',
        run: () => {
          toggleProjection();
          setOpen(false);
        },
      },
      {
        id: 'act-term',
        group: 'ACTION',
        title: 'Toggle Solar Day/Night Terminator',
        subtitle: 'Shortcut: T',
        run: () => {
          toggleTerminator();
          setOpen(false);
        },
      },
      {
        id: 'act-reset',
        group: 'ACTION',
        title: 'Reset Camera to Global View',
        subtitle: 'Shortcut: R',
        run: () => {
          resetCamera();
          setOpen(false);
        },
      },
      ...REGION_PRESETS.map((r) => ({
        id: `reg-${r.id}`,
        group: 'ACTION' as const,
        title: `Jump to Theater: ${r.name}`,
        subtitle: `${r.code} Regional Camera Preset`,
        run: () => {
          flyTo(r.lat, r.lon, r.zoom, r.pitch ?? 0, 0);
          setOpen(false);
        },
      })),
      ...LAYER_META.map((l) => ({
        id: `lyr-${l.id}`,
        group: 'ACTION' as const,
        title: `Toggle Layer: ${l.label}`,
        subtitle: `Shortcut: ${l.keyNum}`,
        run: () => {
          toggleLayer(l.id);
          setOpen(false);
        },
      })),
    ];

    const matchedActions = q
      ? actions.filter(
          (a) =>
            a.title.toLowerCase().includes(qLower) ||
            a.subtitle.toLowerCase().includes(qLower)
        )
      : actions.slice(0, 5);

    results.push(...matchedActions);
    return results.slice(0, 14);
  }, [
    addReconEntity,
    addReconResult,
    entitiesByLayer,
    flyTo,
    query,
    resetCamera,
    selectEntity,
    setActiveDrawerTab,
    setOpen,
    toggleLayer,
    toggleProjection,
    toggleTerminator,
  ]);

  if (!open) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((i) => Math.min(items.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter' && items[activeIdx]) {
      e.preventDefault();
      void items[activeIdx].run();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
    }
  };

  return (
    <div
      onClick={() => setOpen(false)}
      className="fixed inset-0 z-50 bg-[#06090D]/80 backdrop-blur-xs flex items-start justify-center pt-20 px-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-xl hud-panel rounded-[2px] overflow-hidden shadow-2xl"
      >
        <div className="px-3.5 py-2.5 border-b border-[#18212C] flex items-center gap-2.5">
          <Search className="w-3.5 h-3.5 text-[#00D084] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIdx(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder="coords (13.08, 80.27), callsign, camera, satellite, ip, domain..."
            className="flex-1 bg-transparent outline-none font-mono-tac text-xs text-[#D8E2EC] placeholder:text-[#64768A] select-text"
          />
          <span className="font-mono-tac text-[9px] text-[#64768A]">ESC</span>
        </div>

        <div className="max-h-80 overflow-y-auto divide-y divide-[#1B2738]/50">
          {items.length === 0 ? (
            <div className="p-6 text-center font-mono-tac text-xs text-[#6E8199]">
              No matching targets, coordinates, or commands found.
            </div>
          ) : (
            items.map((item, idx) => {
              const selected = idx === activeIdx;
              const Icon =
                item.group === 'COORDS'
                  ? Compass
                  : item.group === 'RECON'
                    ? Terminal
                    : item.group === 'TARGET'
                      ? Crosshair
                      : item.group === 'LOCATION'
                        ? MapPin
                        : item.id === 'act-proj'
                          ? Globe2
                          : item.id === 'act-term'
                            ? MoonStar
                            : item.id === 'act-reset'
                              ? RotateCcw
                              : Layers;

              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => void item.run()}
                  className={`w-full text-left px-3.5 py-2 flex items-center justify-between gap-3 transition-colors ${
                    selected ? 'bg-[#00E5FF]/15' : 'hover:bg-white/5'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      className={`w-3.5 h-3.5 shrink-0 ${
                        selected ? 'text-[#00E5FF]' : 'text-[#6E8199]'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-[#E6EEF8] truncate">
                        {item.title}
                      </div>
                      <div className="font-mono-tac text-[10px] text-[#6E8199] truncate">
                        {item.subtitle}
                      </div>
                    </div>
                  </div>
                  <span className="font-mono-tac text-[9px] px-1.5 py-0.5 rounded-sm border border-[#1B2738] text-[#8BA0B8] shrink-0">
                    {item.group}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
