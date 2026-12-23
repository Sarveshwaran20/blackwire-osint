import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Navigation, Radar, Satellite, ShieldAlert } from 'lucide-react';
import { useOsintStore } from '../../store/useOsintStore';
import type { LayerId, TrackedEntity } from '../../types/osint';
import { destinationPoint, haversineDistanceKm } from '../../utils/geo';
import { compassOctant, computeBearingDeg } from '../../utils/sitrepExport';

interface Props {
  target: TrackedEntity;
}

const RADIUS_OPTIONS = [150, 500, 1500] as const;

export function ProximityRadarPanel({ target }: Props) {
  const [open, setOpen] = useState(false);
  const [radiusKm, setRadiusKm] = useState<number>(500);

  const entitiesByLayer = useOsintStore((s) =>
    open ? s.entitiesByLayer : null
  );
  const selectEntity = useOsintStore((s) => s.selectEntity);
  const flyTo = useOsintStore((s) => s.flyTo);
  const addRangeRing = useOsintStore((s) => s.addRangeRing);
  const watchZones = useOsintStore((s) => s.watchZones);
  const addWatchZone = useOsintStore((s) => s.addWatchZone);

  const trajectoryPreview = useMemo(() => {
    if (!open || (target.layer !== 'aviation' && target.layer !== 'maritime')) return null;
    if (!Number.isFinite(target.speed) || target.speed < 5) return null;
    const kmPerHour = target.speed * 1.852;
    const dist15mKm = (kmPerHour * 15) / 60;
    const [projLon, projLat] = destinationPoint(
      target.lat,
      target.lon,
      target.heading,
      dist15mKm
    );

    let closestZone: { label: string; distKm: number; brg: number; etaMin: number } | null = null;
    for (const z of watchZones) {
      const distKm = haversineDistanceKm(target.lat, target.lon, z.lat, z.lon);
      if (!closestZone || distKm < closestZone.distKm) {
        const brg = computeBearingDeg(target.lat, target.lon, z.lat, z.lon);
        const etaMin = kmPerHour > 1 ? Math.round((distKm / kmPerHour) * 60) : 0;
        closestZone = { label: z.label, distKm, brg, etaMin };
      }
    }

    return { dist15mKm, projLat, projLon, closestZone };
  }, [open, target.heading, target.lat, target.layer, target.lon, target.speed, watchZones]);

  const { nearby, overheadSats, layerSummary } = useMemo(() => {
    if (!open || !entitiesByLayer) {
      return { nearby: [], overheadSats: [], layerSummary: [] };
    }

    const hits: Array<{ entity: TrackedEntity; distKm: number; brg: number }> = [];
    const sats: Array<{ entity: TrackedEntity; distKm: number }> = [];
    const counts: Partial<Record<LayerId, number>> = {};

    for (const [lid, list] of Object.entries(entitiesByLayer) as Array<
      [LayerId, TrackedEntity[]]
    >) {
      for (const e of list) {
        if (e.id === target.id) continue;
        const distKm = haversineDistanceKm(target.lat, target.lon, e.lat, e.lon);

        if (lid === 'satellites' && e.footprintKm && distKm <= e.footprintKm) {
          sats.push({ entity: e, distKm });
        }

        if (distKm <= radiusKm) {
          counts[lid] = (counts[lid] ?? 0) + 1;
          hits.push({
            entity: e,
            distKm,
            brg: computeBearingDeg(target.lat, target.lon, e.lat, e.lon),
          });
        }
      }
    }

    hits.sort((a, b) => a.distKm - b.distKm);
    sats.sort((a, b) => a.distKm - b.distKm);

    const summary = (Object.entries(counts) as Array<[LayerId, number]>).sort(
      (a, b) => b[1] - a[1]
    );

    return {
      nearby: hits.slice(0, 10),
      overheadSats: sats.slice(0, 4),
      layerSummary: summary,
    };
  }, [entitiesByLayer, open, radiusKm, target.id, target.lat, target.lon]);

  return (
    <div className="border border-[#18212C] rounded-[2px] bg-[#06090D]">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full px-2.5 py-1.5 flex items-center justify-between font-mono-tac text-[9px] text-[#8FA1B5] hover:text-[#D8E2EC]"
      >
        <span className="flex items-center gap-1.5">
          <Radar className="w-3 h-3 text-[#38BDF8]" />
          <span>PROXIMITY &amp; ORBITAL COVERAGE</span>
        </span>
        {open ? (
          <ChevronDown className="w-3 h-3" />
        ) : (
          <ChevronRight className="w-3 h-3" />
        )}
      </button>

      {open && (
        <div className="px-2.5 pb-2.5 pt-1 border-t border-[#18212C] space-y-2 font-mono-tac text-[9px]">
          {/* Radius Selector + Plot Ring */}
          <div className="flex items-center justify-between gap-1">
            <div className="flex items-center gap-1">
              {RADIUS_OPTIONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRadiusKm(r)}
                  className={`px-1.5 py-0.5 rounded-[2px] border text-[8px] ${
                    radiusKm === r
                      ? 'border-[#38BDF8]/60 bg-[#38BDF8]/15 text-[#38BDF8]'
                      : 'border-[#18212C] text-[#64768A] hover:text-[#D8E2EC]'
                  }`}
                >
                  {r}km
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() =>
                  addRangeRing({
                    lat: target.lat,
                    lon: target.lon,
                    radiusKm,
                    label: `${target.callsign} (${radiusKm}km)`,
                  })
                }
                className="px-1.5 py-0.5 rounded-[2px] border border-[#2C3E52] bg-[#090D12] hover:border-[#00D084] text-[8px] text-[#00D084]"
              >
                PLOT RING
              </button>
              <button
                type="button"
                onClick={() =>
                  addWatchZone({
                    label: target.callsign.slice(0, 12),
                    lat: Number(target.lat.toFixed(4)),
                    lon: Number(target.lon.toFixed(4)),
                    radiusKm,
                  })
                }
                className="px-1.5 py-0.5 rounded-[2px] border border-[#2C3E52] bg-[#090D12] hover:border-[#FFB020] text-[8px] text-[#FFB020] flex items-center gap-0.5"
                title="Monitor traffic inside this perimeter"
              >
                <ShieldAlert className="w-2.5 h-2.5" />
                <span>WATCH</span>
              </button>
            </div>
          </div>

          {/* 15m Projected Vector & Closest Watch Zone ETA */}
          {trajectoryPreview && (
            <div className="p-1.5 rounded-[2px] border border-[#18212C] bg-[#090D12] space-y-1">
              <div className="flex items-center justify-between text-[8px] text-[#64768A]">
                <span className="flex items-center gap-1">
                  <Navigation className="w-2.5 h-2.5 text-[#38BDF8]" />
                  <span>+15M PROJECTED VECTOR</span>
                </span>
                <span className="text-[#38BDF8] tabular-nums">
                  {Math.round(trajectoryPreview.dist15mKm)} km @ {target.heading}°
                </span>
              </div>
              <div className="text-[8px] text-[#D8E2EC] tabular-nums">
                {trajectoryPreview.projLat.toFixed(4)}°, {trajectoryPreview.projLon.toFixed(4)}°
              </div>
              {trajectoryPreview.closestZone && (
                <div className="flex items-center justify-between text-[8px] pt-0.5 border-t border-[#18212C]/70">
                  <span className="text-[#FFB020]">
                    TO {trajectoryPreview.closestZone.label}
                  </span>
                  <span className="text-[#8FA1B5] tabular-nums">
                    {Math.round(trajectoryPreview.closestZone.distKm)} km ·{' '}
                    {trajectoryPreview.closestZone.brg}° · ETA{' '}
                    {trajectoryPreview.closestZone.etaMin}m
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Overhead Satellites with Active Footprint Coverage */}
          <div className="p-1.5 rounded-[2px] border border-[#18212C] bg-[#090D12] space-y-1">
            <div className="flex items-center justify-between text-[8px] text-[#64768A]">
              <span className="flex items-center gap-1">
                <Satellite className="w-2.5 h-2.5 text-[#A855F7]" />
                <span>SATELLITES IN LINE OF SIGHT</span>
              </span>
              <span className="text-[#D8E2EC]">{overheadSats.length}</span>
            </div>
            {overheadSats.length === 0 ? (
              <div className="text-[8px] text-[#64768A]">No tracked orbital sensors overhead</div>
            ) : (
              overheadSats.map(({ entity, distKm }) => (
                <button
                  key={entity.id}
                  type="button"
                  onClick={() => {
                    flyTo(entity.lat, entity.lon, 3.8, 16, 0);
                    selectEntity(entity.id);
                  }}
                  className="w-full flex items-center justify-between text-[8px] hover:text-[#00D084] text-left"
                >
                  <span className="text-[#D8E2EC] truncate">{entity.callsign}</span>
                  <span className="text-[#A855F7] shrink-0">
                    {Math.round(distKm).toLocaleString()} km sub-pt
                  </span>
                </button>
              ))
            )}
          </div>

          {/* Layer Tallies */}
          {layerSummary.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {layerSummary.map(([lid, cnt]) => (
                <span
                  key={lid}
                  className="px-1.5 py-0.5 rounded-[2px] bg-[#090D12] border border-[#18212C] text-[8px] text-[#8FA1B5]"
                >
                  {lid.toUpperCase()} · {cnt}
                </span>
              ))}
            </div>
          )}

          {/* Closest Entities */}
          {nearby.length === 0 ? (
            <div className="text-[8px] text-[#64768A]">
              No tracked targets within {radiusKm} km.
            </div>
          ) : (
            <div className="max-h-36 overflow-y-auto divide-y divide-[#18212C]/80 border border-[#18212C] rounded-[2px] bg-[#090D12]">
              {nearby.map(({ entity, distKm, brg }) => (
                <button
                  key={entity.id}
                  type="button"
                  onClick={() => {
                    flyTo(entity.lat, entity.lon, 5.8, 22, 0);
                    selectEntity(entity.id);
                  }}
                  className="w-full px-2 py-1 flex items-center justify-between gap-2 hover:bg-white/[0.03] text-left"
                >
                  <div className="min-w-0">
                    <div className="text-[8px] text-[#D8E2EC] truncate">
                      {entity.callsign}
                    </div>
                    <div className="text-[7px] text-[#64768A] truncate">
                      {entity.layer.toUpperCase()} · {entity.classification}
                    </div>
                  </div>
                  <div className="text-right shrink-0 text-[8px]">
                    <div className="text-[#00D084]">{Math.round(distKm)} km</div>
                    <div className="text-[#64768A]">
                      {brg}° {compassOctant(brg)}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
