import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Crosshair, ShieldAlert, Trash2 } from 'lucide-react';
import { useOsintStore } from '../../store/useOsintStore';
import type { TrackedEntity } from '../../types/osint';
import { haversineDistanceKm } from '../../utils/geo';

interface ZoneContact {
  entity: TrackedEntity;
  distKm: number;
  priorityScore: number;
}

const ZONE_RADII = [150, 300, 600] as const;
const EMPTY_ENTITIES: TrackedEntity[] = [];

export function WatchZoneMonitor() {
  const [open, setOpen] = useState(true);
  const [activeRadius, setActiveRadius] = useState<number>(300);

  const watchZones = useOsintStore((s) => s.watchZones);
  const watchZoneDrawRadiusKm = useOsintStore((s) => s.watchZoneDrawRadiusKm);
  const setWatchZoneDrawRadiusKm = useOsintStore((s) => s.setWatchZoneDrawRadiusKm);
  const addWatchZone = useOsintStore((s) => s.addWatchZone);
  const removeWatchZone = useOsintStore((s) => s.removeWatchZone);
  const clearWatchZones = useOsintStore((s) => s.clearWatchZones);
  const viewport = useOsintStore((s) => s.viewport);
  const flyTo = useOsintStore((s) => s.flyTo);
  const selectEntity = useOsintStore((s) => s.selectEntity);
  const show3D = useOsintStore((s) => s.show3D);

  const aviation = useOsintStore((s) =>
    open && watchZones.length > 0 ? s.entitiesByLayer.aviation : EMPTY_ENTITIES
  );
  const maritime = useOsintStore((s) =>
    open && watchZones.length > 0 ? s.entitiesByLayer.maritime : EMPTY_ENTITIES
  );
  const seismic = useOsintStore((s) =>
    open && watchZones.length > 0 ? s.entitiesByLayer.seismic : EMPTY_ENTITIES
  );

  const zoneSummaries = useMemo(() => {
    if (!open || watchZones.length === 0) return [];

    return watchZones.map((zone) => {
      const latDelta = zone.radiusKm / 111.32;
      const cosLat = Math.max(0.15, Math.cos((zone.lat * Math.PI) / 180));
      const lonDelta = zone.radiusKm / (111.32 * cosLat);

      let milCount = 0;
      let airCount = 0;
      let seaCount = 0;
      let hazardCount = 0;
      const topContacts: ZoneContact[] = [];

      const scanList = (list: TrackedEntity[], kind: 'air' | 'sea' | 'hazard') => {
        for (let i = 0; i < list.length; i++) {
          const e = list[i];
          if (Math.abs(e.lat - zone.lat) > latDelta) continue;
          if (Math.abs(e.lon - zone.lon) > lonDelta) continue;

          const distKm = haversineDistanceKm(zone.lat, zone.lon, e.lat, e.lon);
          if (distKm > zone.radiusKm) continue;

          const role = e.metadata.aircraftRole as string | undefined;
          const isMil =
            role === 'MIL' ||
            role === 'DRONE' ||
            e.classification === 'MIL' ||
            e.classification === 'GOV';

          if (kind === 'air') {
            airCount += 1;
            if (isMil) milCount += 1;
          } else if (kind === 'sea') {
            seaCount += 1;
            if (isMil) milCount += 1;
          } else {
            hazardCount += 1;
          }

          const priorityScore =
            (role === 'DRONE' ? 300 : isMil ? 200 : kind === 'hazard' ? 120 : 20) -
            distKm * 0.05;

          topContacts.push({ entity: e, distKm, priorityScore });
        }
      };

      scanList(aviation, 'air');
      scanList(maritime, 'sea');
      scanList(seismic, 'hazard');

      topContacts.sort((a, b) => b.priorityScore - a.priorityScore);

      return {
        zone,
        milCount,
        airCount,
        seaCount,
        hazardCount,
        topContacts: topContacts.slice(0, 4),
      };
    });
  }, [aviation, maritime, open, seismic, watchZones]);

  return (
    <div className="mb-2 border border-[#18212C] rounded-[2px] bg-[#06090D]">
      <div className="px-2 py-1.5 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex items-center gap-1.5 font-mono-tac text-[9px] text-[#8FA1B5] hover:text-[#D8E2EC]"
        >
          <ShieldAlert
            className={`w-3 h-3 ${
              watchZones.length > 0 ? 'text-[#FFB020]' : 'text-[#64768A]'
            }`}
          />
          <span>WATCH ZONES ({watchZones.length})</span>
          {open ? (
            <ChevronDown className="w-3 h-3" />
          ) : (
            <ChevronRight className="w-3 h-3" />
          )}
        </button>

        <div className="flex items-center gap-1 font-mono-tac text-[8px]">
          <button
            type="button"
            onClick={() =>
              setWatchZoneDrawRadiusKm(
                watchZoneDrawRadiusKm !== null ? null : activeRadius
              )
            }
            className={`px-1.5 py-0.5 rounded-[2px] border transition-colors ${
              watchZoneDrawRadiusKm !== null
                ? 'border-[#FFB020] bg-[#FFB020]/15 text-[#FFB020]'
                : 'border-[#18212C] text-[#38BDF8] hover:border-[#38BDF8]/60'
            }`}
            title="Click anywhere on map to place a live Geofence Watch Zone"
          >
            {watchZoneDrawRadiusKm !== null ? 'CLICK MAP...' : '+ DROP MAP'}
          </button>

          {watchZones.length > 0 && (
            <button
              type="button"
              onClick={clearWatchZones}
              className="p-0.5 text-[#64768A] hover:text-[#E5484D]"
              title="Clear All Watch Zones"
            >
              <Trash2 className="w-2.5 h-2.5" />
            </button>
          )}
        </div>
      </div>

      {open && (
        <div className="px-2 pb-2 pt-1.5 border-t border-[#18212C] space-y-2 font-mono-tac text-[9px]">
          {/* Quick radius & center placement bar */}
          <div className="flex items-center justify-between gap-1">
            <div className="flex items-center gap-1">
              {ZONE_RADII.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => {
                    setActiveRadius(r);
                    if (watchZoneDrawRadiusKm !== null) {
                      setWatchZoneDrawRadiusKm(r);
                    }
                  }}
                  className={`px-1.5 py-0.5 rounded-[2px] border text-[8px] ${
                    activeRadius === r
                      ? 'border-[#FFB020]/60 bg-[#FFB020]/15 text-[#FFB020]'
                      : 'border-[#18212C] text-[#64768A] hover:text-[#D8E2EC]'
                  }`}
                >
                  {r}km
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() =>
                addWatchZone({
                  label: `ZONE-${watchZones.length + 1}`,
                  lat: Number(viewport.lat.toFixed(3)),
                  lon: Number(viewport.lon.toFixed(3)),
                  radiusKm: activeRadius,
                })
              }
              className="px-1.5 py-0.5 rounded-[2px] border border-[#18212C] hover:border-[#00D084]/60 text-[8px] text-[#00D084] flex items-center gap-1"
              title="Create Watch Zone at current map center"
            >
              <Crosshair className="w-2.5 h-2.5" />
              <span>AT VIEWPORT</span>
            </button>
          </div>

          {zoneSummaries.length === 0 ? (
            <div className="text-[9px] text-[#64768A] py-1">
              Drop a Watch Zone to monitor live MIL, air, maritime &amp; hazard traffic inside a
              perimeter.
            </div>
          ) : (
            <div className="space-y-1.5">
              {zoneSummaries.map(
                ({ zone, milCount, airCount, seaCount, hazardCount, topContacts }) => (
                  <div
                    key={zone.id}
                    className="p-1.5 rounded-[2px] border border-[#18212C] bg-[#090D12] space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          flyTo(
                            zone.lat,
                            zone.lon,
                            5.2,
                            show3D ? 56 : 18,
                            show3D ? -18 : 0
                          )
                        }
                        className="text-left hover:text-[#FFB020] text-[#D8E2EC] font-semibold truncate"
                      >
                        {zone.label} · {zone.radiusKm}km
                      </button>

                      <div className="flex items-center gap-1.5 shrink-0 text-[8px]">
                        {milCount > 0 && (
                          <span className="px-1 rounded-[2px] bg-[#FFB020]/15 text-[#FFB020] border border-[#FFB020]/40">
                            {milCount} MIL
                          </span>
                        )}
                        <span className="text-[#38BDF8]">{airCount} AIR</span>
                        {seaCount > 0 && (
                          <span className="text-[#00D084]">{seaCount} SEA</span>
                        )}
                        {hazardCount > 0 && (
                          <span className="text-[#E5484D]">{hazardCount} HAZ</span>
                        )}
                        <button
                          type="button"
                          onClick={() => removeWatchZone(zone.id)}
                          className="text-[#64768A] hover:text-[#E5484D]"
                          title="Remove Watch Zone"
                        >
                          ×
                        </button>
                      </div>
                    </div>

                    {topContacts.length > 0 && (
                      <div className="space-y-0.5 pt-0.5 border-t border-[#18212C]/70">
                        {topContacts.map(({ entity, distKm }) => (
                          <button
                            key={entity.id}
                            type="button"
                            onClick={() => {
                              flyTo(
                                entity.lat,
                                entity.lon,
                                6.2,
                                show3D ? 56 : 22,
                                show3D ? -18 : 0
                              );
                              selectEntity(entity.id);
                            }}
                            className="w-full flex items-center justify-between gap-2 text-[8.5px] hover:text-[#38BDF8] text-left"
                          >
                            <span className="text-[#D8E2EC] truncate">
                              {entity.callsign}{' '}
                              <span className="text-[#64768A]">
                                ({String(entity.metadata.aircraftRole ?? entity.layer)})
                              </span>
                            </span>
                            <span className="text-[#8FA1B5] tabular-nums shrink-0">
                              {Math.round(distKm)} km
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
