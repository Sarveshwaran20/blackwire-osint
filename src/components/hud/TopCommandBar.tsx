import { memo, useEffect, useMemo, useState } from 'react';
import { Eye, EyeOff, FileDown, Grid2X2, KeyRound, Palette, Search } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import {
  fetchPlanetaryKpIndex,
  type PlanetaryKpTelemetry,
} from '../../services/weatherService';
import { UI_THEME_ORDER, useOsintStore } from '../../store/useOsintStore';
import { formatLocalTime, formatZuluTime } from '../../utils/coordinates';
import { exportMissionSitrep } from '../../utils/sitrepExport';
import { BrandMark } from './BrandMark';

const PlanetaryKpStrip = memo(function PlanetaryKpStrip({
  onOpenFeed,
}: {
  onOpenFeed: () => void;
}) {
  const [kp, setKp] = useState<PlanetaryKpTelemetry | null>(null);

  useEffect(() => {
    let active = true;
    const pull = () => {
      void fetchPlanetaryKpIndex().then((res) => {
        if (active && res) setKp(res);
      });
    };
    pull();
    const id = window.setInterval(pull, 10 * 60_000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, []);

  if (!kp) return null;

  const color =
    kp.kp >= 5 ? 'text-[#FF3B5C]' : kp.kp >= 4 ? 'text-[#FFB020]' : 'text-[#00D084]';

  return (
    <button
      type="button"
      onClick={onOpenFeed}
      title={`NOAA SWPC Planetary K-Index: Kp ${kp.kp.toFixed(2)} (${kp.gScale}) · ${kp.stationCount} stations (${kp.timeTag}Z)`}
      className="hidden xl:flex items-center gap-1.5 pl-2.5 border-l border-[#18212C] hover:text-[#D8E2EC] transition-colors"
    >
      <span className="text-[#64768A]">KP</span>
      <span className={`${color} font-medium tabular-nums`}>
        {kp.kp.toFixed(1)}·{kp.gScale}
      </span>
    </button>
  );
});

const LiveClocks = memo(function LiveClocks() {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  return (
    <div className="hidden lg:flex items-center gap-3 pl-3 border-l border-[#18212C] font-mono-tac text-[10px]">
      <div className="flex items-center gap-1.5">
        <span className="text-[#64768A]">ZULU</span>
        <span className="text-[#D8E2EC] font-medium">{formatZuluTime(now)}</span>
      </div>
      <div className="flex items-center gap-1.5">
        <span className="text-[#64768A]">LCL</span>
        <span className="text-[#8FA1B5]">{formatLocalTime(now)}</span>
      </div>
    </div>
  );
});

export const TopCommandBar = memo(function TopCommandBar() {
  const hudVisible = useOsintStore((s) => s.hudVisible);
  const toggleHudVisible = useOsintStore((s) => s.toggleHudVisible);
  const setCommandPaletteOpen = useOsintStore((s) => s.setCommandPaletteOpen);
  const feedHealth = useOsintStore((s) => s.feedHealth);
  const layers = useOsintStore((s) => s.layers);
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
  const events = useOsintStore((s) => s.events);
  const setActiveDrawerTab = useOsintStore((s) => s.setActiveDrawerTab);
  const toggleMatrixOpen = useOsintStore((s) => s.toggleMatrixOpen);
  const setSourcesModalOpen = useOsintStore((s) => s.setSourcesModalOpen);
  const playbackIndex = useOsintStore((s) => s.playbackIndex);
  const uiTheme = useOsintStore((s) => s.uiTheme);
  const cycleUiTheme = useOsintStore((s) => s.cycleUiTheme);
  const activeThemeLabel =
    UI_THEME_ORDER.find((t) => t.id === uiTheme)?.label ?? 'COBALT';

  const activeCount = useMemo(() => {
    let count = 0;
    (Object.keys(layerCounts) as Array<keyof typeof layerCounts>).forEach((k) => {
      if (layers[k]) count += layerCounts[k];
    });
    return count;
  }, [layerCounts, layers]);

  const alertCount = useMemo(
    () => events.filter((e) => e.severity === 'CRIT' || e.severity === 'ELEV').length,
    [events]
  );

  const modeBadge = useMemo<'LIVE' | 'HYBRID' | 'SIM'>(() => {
    const statuses = Object.values(feedHealth).map((f) => f.status);
    const liveCount = statuses.filter((s) => s === 'LIVE').length;
    return liveCount === statuses.length ? 'LIVE' : liveCount > 0 ? 'HYBRID' : 'SIM';
  }, [feedHealth]);

  if (!hudVisible) {
    return (
      <div className="fixed top-2.5 right-2.5 z-30 pointer-events-auto flex items-center gap-2.5 hud-panel px-2.5 py-1 rounded-[2px] font-mono-tac text-[10px]">
        <button
          type="button"
          onClick={() => {
            const st = useOsintStore.getState();
            exportMissionSitrep({
              entitiesByLayer: st.entitiesByLayer,
              layers: st.layers,
              feedHealth: st.feedHealth,
              events: st.events,
              reconHistory: st.reconHistory,
              watchlist: st.watchlist,
            });
          }}
          title="Export Mission Intelligence SITREP (.md)"
          className="text-[#8FA1B5] hover:text-[#38BDF8] flex items-center gap-1 transition-colors"
        >
          <FileDown className="w-3 h-3" />
          <span className="hidden lg:inline">SITREP</span>
        </button>

        <button
          type="button"
          onClick={() => setSourcesModalOpen(true)}
          title="Trusted API Sources & Optional Keys"
          className="pl-2.5 border-l border-[#18212C] text-[#8FA1B5] hover:text-[#38BDF8] flex items-center gap-1 transition-colors"
        >
          <KeyRound className="w-3 h-3" />
          <span className="hidden lg:inline">APIS</span>
        </button>

        <button
          type="button"
          onClick={toggleMatrixOpen}
          title="Open 2x2 Live Camera Matrix (M)"
          className="pl-2.5 border-l border-[#18212C] text-[#8FA1B5] hover:text-[#00D084] flex items-center gap-1 transition-colors"
        >
          <Grid2X2 className="w-3 h-3" />
          <span className="hidden lg:inline">MATRIX</span>
        </button>

        <button
          type="button"
          onClick={toggleHudVisible}
          title="Restore Console HUD (H)"
          className="pl-2.5 border-l border-[#18212C] flex items-center gap-1.5 text-[#D8E2EC] hover:text-[#00D084] transition-colors"
        >
          <Eye className="w-3 h-3 text-[#00D084]" />
          <span>HUD [H]</span>
        </button>
      </div>
    );
  }

  const statusColor =
    playbackIndex !== null
      ? 'text-[#E59F28]'
      : modeBadge === 'LIVE'
        ? 'text-[#00D084]'
        : modeBadge === 'HYBRID'
          ? 'text-[#38BDF8]'
          : 'text-[#E59F28]';

  const statusDot =
    playbackIndex !== null
      ? 'bg-[#E59F28]'
      : modeBadge === 'LIVE'
        ? 'bg-[#00D084]'
        : modeBadge === 'HYBRID'
          ? 'bg-[#38BDF8]'
          : 'bg-[#E59F28]';

  return (
    <header className="fixed top-2 left-2.5 right-2.5 z-30 h-10 hud-panel rounded-[2px] px-3 flex items-center justify-between gap-3 pointer-events-auto">
      {/* Left: BLACKWIRE Insignia + Status + Clocks */}
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="flex items-center gap-2">
          <BrandMark className="w-[18px] h-[18px] shrink-0" />
          <span className="font-display text-xs font-bold tracking-[0.24em] text-[#D8E2EC] whitespace-nowrap">
            BLACKWIRE
          </span>
        </div>

        <span
          className={`hidden sm:inline-flex items-center gap-1.5 pl-2.5 border-l border-[#18212C] font-mono-tac text-[10px] tracking-wider ${statusColor}`}
          title="Telemetry Mode"
        >
          <span className={`w-1.5 h-1.5 rounded-full ${statusDot}`} />
          <span>{playbackIndex !== null ? 'REPLAY' : modeBadge}</span>
        </span>

        <LiveClocks />
      </div>

      {/* Center: Command Search Bar */}
      <button
        type="button"
        onClick={() => setCommandPaletteOpen(true)}
        className="flex-1 max-w-md h-6 px-2.5 rounded-[2px] bg-[#06090D] border border-[#18212C] hover:border-[#2C3E52] flex items-center justify-between gap-2 transition-colors group"
      >
        <div className="flex items-center gap-2 text-[#64768A] group-hover:text-[#D8E2EC] truncate">
          <Search className="w-3 h-3 shrink-0" />
          <span className="font-mono-tac text-[10px] truncate">
            search coords, callsigns, cameras, domains, ips...
          </span>
        </div>
        <span className="hidden md:inline font-mono-tac text-[9px] text-[#64768A]">
          ^K
        </span>
      </button>

      {/* Right: Clean Tabular Readouts */}
      <div className="flex items-center gap-3 shrink-0 font-mono-tac text-[10px]">
        <div className="hidden sm:flex items-center gap-1.5" title="Active Tracked Objects">
          <span className="text-[#64768A]">TRK</span>
          <span className="text-[#D8E2EC] font-medium">{activeCount.toLocaleString()}</span>
        </div>

        <button
          type="button"
          onClick={() => setActiveDrawerTab('feed')}
          title="Open Priority Alerts"
          className="flex items-center gap-1.5 pl-2.5 border-l border-[#18212C] hover:text-[#D8E2EC] transition-colors"
        >
          <span className="text-[#64768A]">ALRT</span>
          <span className="text-[#E59F28] font-medium">{alertCount}</span>
        </button>

        <PlanetaryKpStrip onOpenFeed={() => setActiveDrawerTab('feed')} />

        <button
          type="button"
          onClick={cycleUiTheme}
          title="Switch Tactical Console Theme (Cobalt / Obsidian / Phosphor / Amber)"
          className="pl-2.5 border-l border-[#18212C] text-[#8FA1B5] hover:text-[#00E5FF] flex items-center gap-1 transition-colors"
        >
          <Palette className="w-3 h-3" />
          <span className="hidden lg:inline">{activeThemeLabel}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            const st = useOsintStore.getState();
            exportMissionSitrep({
              entitiesByLayer: st.entitiesByLayer,
              layers: st.layers,
              feedHealth: st.feedHealth,
              events: st.events,
              reconHistory: st.reconHistory,
              watchlist: st.watchlist,
            });
          }}
          title="Export Mission Intelligence SITREP (.md)"
          className="pl-2.5 border-l border-[#18212C] text-[#8FA1B5] hover:text-[#38BDF8] flex items-center gap-1 transition-colors"
        >
          <FileDown className="w-3 h-3" />
          <span className="hidden lg:inline">SITREP</span>
        </button>

        <button
          type="button"
          onClick={() => setSourcesModalOpen(true)}
          title="Trusted API Sources & Optional Keys"
          className="pl-2.5 border-l border-[#18212C] text-[#8FA1B5] hover:text-[#38BDF8] flex items-center gap-1 transition-colors"
        >
          <KeyRound className="w-3 h-3" />
          <span className="hidden lg:inline">APIS</span>
        </button>

        <button
          type="button"
          onClick={toggleMatrixOpen}
          title="Open 2x2 Live Camera Matrix (M)"
          className="pl-2.5 border-l border-[#18212C] text-[#8FA1B5] hover:text-[#00D084] flex items-center gap-1 transition-colors"
        >
          <Grid2X2 className="w-3 h-3" />
          <span className="hidden lg:inline">MATRIX</span>
        </button>

        <button
          type="button"
          onClick={toggleHudVisible}
          title="Hide HUD (H)"
          className="pl-2.5 border-l border-[#18212C] text-[#64768A] hover:text-[#D8E2EC] flex items-center gap-1 transition-colors"
        >
          <EyeOff className="w-3 h-3" />
          <span className="hidden xl:inline">HIDE</span>
        </button>
      </div>
    </header>
  );
});
