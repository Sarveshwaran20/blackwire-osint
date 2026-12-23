import { memo } from 'react';
import { useCursorStore } from '../../store/useCursorStore';
import { useOsintStore } from '../../store/useOsintStore';
import type { FeedKey } from '../../types/osint';
import { formatDecimalCoords, formatZuluTime, toMGRSGridRef } from '../../utils/coordinates';

const FEED_ORDER: FeedKey[] = [
  'aviation',
  'satellites',
  'seismic',
  'osint',
  'maritime',
  'cameras',
];

const CursorReadout = memo(function CursorReadout() {
  const cursorCoords = useCursorStore((s) => s.cursorCoords);
  return (
    <>
      <div className="flex items-center gap-1.5 text-[#D8E2EC] truncate">
        <span className="text-[#64768A]">POS</span>
        {cursorCoords ? (
          <span>{formatDecimalCoords(cursorCoords.lat, cursorCoords.lon, 4)}</span>
        ) : (
          <span className="text-[#64768A]">--.--° --, --.--° --</span>
        )}
      </div>
      <div className="hidden md:flex items-center gap-1.5 pl-2.5 border-l border-[#18212C] text-[#38BDF8]">
        <span className="text-[#64768A]">MGRS</span>
        <span>
          {cursorCoords
            ? toMGRSGridRef(cursorCoords.lat, cursorCoords.lon)
            : '-- -- ---- ----'}
        </span>
      </div>
    </>
  );
});

const ViewportReadout = memo(function ViewportReadout() {
  const viewport = useOsintStore((s) => s.viewport);
  return (
    <div className="hidden lg:flex items-center gap-2 pl-2.5 border-l border-[#18212C] text-[#64768A]">
      <span>Z {viewport.zoom.toFixed(2)}</span>
      <span>P {Math.round(viewport.pitch)}°</span>
      <span>B {Math.round(((viewport.bearing % 360) + 360) % 360)}°</span>
    </div>
  );
});

const FeedHealthStrip = memo(function FeedHealthStrip() {
  const feedHealth = useOsintStore((s) => s.feedHealth);
  return (
    <div className="flex items-center gap-2.5 shrink-0">
      {FEED_ORDER.map((k) => {
        const f = feedHealth[k];
        const dotColor =
          f.status === 'LIVE'
            ? 'bg-[#00D084]'
            : f.status === 'ERROR'
              ? 'bg-[#E5484D]'
              : 'bg-[#E59F28]';
        return (
          <div
            key={k}
            className="hidden xl:flex items-center gap-1.5 text-[9px]"
            title={`${f.label}: ${f.status} (${f.latencyMs}ms)`}
          >
            <span className={`w-1.5 h-1.5 rounded-[1px] ${dotColor}`} />
            <span className="text-[#8FA1B5]">{f.label}</span>
            <span className="text-[#64768A]">{f.latencyMs}ms</span>
          </div>
        );
      })}
      <div className="flex xl:hidden items-center gap-1.5">
        {FEED_ORDER.map((k) => {
          const f = feedHealth[k];
          const dotColor =
            f.status === 'LIVE'
              ? 'bg-[#00D084]'
              : f.status === 'ERROR'
                ? 'bg-[#E5484D]'
                : 'bg-[#E59F28]';
          return (
            <span
              key={k}
              className="flex items-center gap-1 text-[9px] text-[#64768A]"
              title={`${f.label}: ${f.status}`}
            >
              <span className={`w-1.5 h-1.5 rounded-[1px] ${dotColor}`} />
              <span className="hidden md:inline">{f.label.slice(0, 3)}</span>
            </span>
          );
        })}
      </div>
    </div>
  );
});

export const BottomTelemetryStrip = memo(function BottomTelemetryStrip() {
  const hudVisible = useOsintStore((s) => s.hudVisible);
  const snapshots = useOsintStore((s) => s.snapshots);
  const playbackIndex = useOsintStore((s) => s.playbackIndex);
  const setPlaybackIndex = useOsintStore((s) => s.setPlaybackIndex);

  if (!hudVisible) return null;

  const isLive = playbackIndex === null;
  const activeSnapTime =
    !isLive && snapshots[playbackIndex]
      ? formatZuluTime(new Date(snapshots[playbackIndex].timestamp))
      : null;

  return (
    <footer className="fixed bottom-2 left-2.5 right-2.5 z-20 h-7 hud-panel rounded-[2px] px-3 flex items-center justify-between gap-3 pointer-events-auto font-mono-tac text-[10px]">
      {/* Left: Cursor Coordinates + MGRS */}
      <div className="flex items-center gap-3 min-w-0">
        <CursorReadout />
        <ViewportReadout />
      </div>

      {/* Center: Snapshot Playback Scrubber */}
      <div className="hidden sm:flex items-center gap-2">
        <button
          type="button"
          onClick={() => setPlaybackIndex(null)}
          className={`px-1.5 py-0.5 rounded-[2px] border text-[9px] transition-colors ${
            isLive
              ? 'border-[#00D084]/40 bg-[#00D084]/10 text-[#00D084]'
              : 'border-[#18212C] text-[#64768A] hover:text-[#D8E2EC]'
          }`}
          title="Return to Live Feed"
        >
          LIVE
        </button>

        <input
          type="range"
          min={0}
          max={Math.max(0, snapshots.length - 1)}
          value={isLive ? Math.max(0, snapshots.length - 1) : playbackIndex}
          disabled={snapshots.length < 2}
          onChange={(e) => {
            const idx = Number(e.target.value);
            if (idx >= snapshots.length - 1) {
              setPlaybackIndex(null);
            } else {
              setPlaybackIndex(idx);
            }
          }}
          className="w-24 md:w-28 tac-slider"
          title="Scrub recent snapshot buffer"
        />
        <span className="text-[#64768A] w-14 text-right text-[9px]">
          {isLive ? 'T-00:00' : activeSnapTime}
        </span>
      </div>

      {/* Right: Quiet Feed Health Readouts */}
      <FeedHealthStrip />
    </footer>
  );
});
