import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Orbit } from 'lucide-react';
import { useOsintStore } from '../../store/useOsintStore';
import type { TrackedEntity } from '../../types/osint';
import { formatZuluTime } from '../../utils/coordinates';
import { predictSatellitePasses } from '../../utils/orbitalPasses';

interface Props {
  observerLat: number;
  observerLon: number;
  observerLabel: string;
  defaultOpen?: boolean;
}

const EMPTY_SATS: TrackedEntity[] = [];

function originColor(code: string): string {
  if (code === 'US') return '#38BDF8';
  if (code === 'CN') return '#FF4D6D';
  if (code === 'EU') return '#00D084';
  if (code === 'RU') return '#FFB020';
  if (code === 'IN') return '#FB923C';
  if (code === 'JP') return '#F472B6';
  return '#A855F7';
}

export function SatellitePassPanel({
  observerLat,
  observerLon,
  observerLabel,
  defaultOpen = false,
}: Props) {
  const [open, setOpen] = useState(defaultOpen);

  const satellites = useOsintStore((s) =>
    open ? s.entitiesByLayer.satellites : EMPTY_SATS
  );
  const satelliteOriginFilter = useOsintStore((s) => s.filters.satelliteOriginFilter);
  const flyTo = useOsintStore((s) => s.flyTo);
  const selectEntity = useOsintStore((s) => s.selectEntity);
  const setLayer = useOsintStore((s) => s.setLayer);
  const layers = useOsintStore((s) => s.layers);

  // Quantize observer coords slightly (~15km) so panning/moving planes don't rerun SGP4 unnecessarily
  const qLat = Math.round(observerLat * 8) / 8;
  const qLon = Math.round(observerLon * 8) / 8;

  const passes = useMemo(() => {
    if (!open || satellites.length === 0) return [];
    const filtered =
      satelliteOriginFilter === 'ALL'
        ? satellites
        : satellites.filter(
            (s) => ((s.metadata.originCode as string | undefined) ?? 'OTHER') === satelliteOriginFilter
          );
    return predictSatellitePasses(filtered, qLat, qLon, 12, 120);
  }, [open, qLat, qLon, satelliteOriginFilter, satellites]);

  const nowMs = Date.now();

  return (
    <div className="border border-[#18212C] rounded-[2px] bg-[#06090D]">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full px-2.5 py-1.5 flex items-center justify-between font-mono-tac text-[9px] text-[#8FA1B5] hover:text-[#D8E2EC]"
      >
        <span className="flex items-center gap-1.5 truncate">
          <Orbit className="w-3 h-3 text-[#A855F7] shrink-0" />
          <span className="truncate">SAT OVERPASSES (2H · {observerLabel})</span>
        </span>
        {open ? (
          <ChevronDown className="w-3 h-3 shrink-0" />
        ) : (
          <ChevronRight className="w-3 h-3 shrink-0" />
        )}
      </button>

      {open && (
        <div className="px-2.5 pb-2.5 pt-1.5 border-t border-[#18212C] space-y-1.5 font-mono-tac text-[9px]">
          {passes.length === 0 ? (
            <div className="text-[8.5px] text-[#64768A] py-1">
              No LEO/MEO passes &ge;12&deg; elevation within 2 hours.
            </div>
          ) : (
            <div className="max-h-44 overflow-y-auto divide-y divide-[#18212C]/80 border border-[#18212C] rounded-[2px] bg-[#090D12]">
              {passes.map((p) => {
                const etaMin = Math.max(0, Math.round((p.aosMs - nowMs) / 60_000));
                const color = originColor(p.originCode);
                return (
                  <button
                    key={`${p.satId}-${p.aosMs}`}
                    type="button"
                    onClick={() => {
                      if (!layers.satellites) setLayer('satellites', true);
                      const sat = satellites.find((s) => s.id === p.satId);
                      if (sat) {
                        flyTo(sat.lat, sat.lon, 3.6, 18, 0);
                        selectEntity(sat.id);
                      }
                    }}
                    className="w-full px-2 py-1.5 hover:bg-white/[0.03] text-left space-y-0.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 min-w-0">
                        <span
                          className="w-1.5 h-1.5 rounded-[1px] shrink-0"
                          style={{ backgroundColor: color }}
                        />
                        <span className="text-[#D8E2EC] font-semibold truncate">
                          {p.callsign}
                        </span>
                        <span
                          className="text-[7.5px] px-1 rounded-[2px] border shrink-0"
                          style={{
                            color,
                            borderColor: `${color}44`,
                            backgroundColor: `${color}12`,
                          }}
                        >
                          {p.originCode === 'OTHER' ? 'INTL' : p.originCode}
                        </span>
                      </span>
                      <span
                        className={`text-[8px] shrink-0 tabular-nums ${
                          p.currentlyOverhead ? 'text-[#00D084]' : 'text-[#38BDF8]'
                        }`}
                      >
                        {p.currentlyOverhead ? 'OVERHEAD' : `IN ${etaMin}M`}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[8px] text-[#64768A] pl-3">
                      <span className="truncate">{p.manufacturer}</span>
                      <span className="text-[#8FA1B5] tabular-nums shrink-0">
                        {formatZuluTime(new Date(p.aosMs)).slice(0, 5)}Z · EL {p.maxElevationDeg}
                        &deg; · {p.peakAzimuthOctant}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
