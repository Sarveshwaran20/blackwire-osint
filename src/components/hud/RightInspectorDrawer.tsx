import { lazy, Suspense, useMemo, useState } from 'react';
import {
  Activity,
  BookmarkPlus,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  CircleDot,
  Copy,
  Cpu,
  Crosshair,
  Download,
  Lock,
  Search,
  Star,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import { classifyEntityTelemetry } from '../../ml/inference';
import { runReconLookup, reconResultToEntity } from '../../services/recon/reconService';
import { useOsintStore } from '../../store/useOsintStore';
import type { SeverityLevel, TrackedEntity } from '../../types/osint';
import {
  formatAltitude,
  formatDMS,
  formatDecimalCoords,
  formatRelativeAge,
  formatZuluTime,
  toMGRSGridRef,
} from '../../utils/coordinates';
import { haversineDistanceKm } from '../../utils/geo';
import { LocalWeatherStrip } from './LocalWeatherStrip';
import { ProximityRadarPanel } from './ProximityRadarPanel';
import { SatellitePassPanel } from './SatellitePassPanel';
import { WatchZoneMonitor } from './WatchZoneMonitor';

const OpticalCameraViewer = lazy(() =>
  import('./OpticalCameraViewer').then((m) => ({ default: m.OpticalCameraViewer }))
);
const TargetSparkline = lazy(() =>
  import('./TargetSparkline').then((m) => ({ default: m.TargetSparkline }))
);
const VehicleClassifierPanel = lazy(() =>
  import('./VehicleClassifierPanel').then((m) => ({ default: m.VehicleClassifierPanel }))
);
const FlightDirectoryPanel = lazy(() =>
  import('./FlightDirectoryPanel').then((m) => ({ default: m.FlightDirectoryPanel }))
);

function severityTextClass(sev: SeverityLevel): string {
  if (sev === 'CRIT') return 'text-[#E5484D] border-[#E5484D]/40';
  if (sev === 'ELEV') return 'text-[#E59F28] border-[#E59F28]/40';
  return 'text-[#8FA1B5] border-[#18212C]';
}

function formatMetaKey(key: string): string {
  return key
    .replace(/([A-Z])/g, ' $1')
    .replace(/_/g, ' ')
    .trim()
    .toUpperCase();
}

const EMPTY_LIST: TrackedEntity[] = [];

export function RightInspectorDrawer() {
  const hudVisible = useOsintStore((s) => s.hudVisible);
  const rightDrawerOpen = useOsintStore((s) => s.rightDrawerOpen);
  const setRightDrawerOpen = useOsintStore((s) => s.setRightDrawerOpen);
  const activeDrawerTab = useOsintStore((s) => s.activeDrawerTab);
  const setActiveDrawerTab = useOsintStore((s) => s.setActiveDrawerTab);

  const cameras = useOsintStore((s) => s.entitiesByLayer.cameras);
  const offlineCameraIds = useOsintStore((s) => s.offlineCameraIds);
  const aviation = useOsintStore((s) => (s.activeDrawerTab === 'feed' ? s.entitiesByLayer.aviation : EMPTY_LIST));
  const maritime = useOsintStore((s) => (s.activeDrawerTab === 'feed' ? s.entitiesByLayer.maritime : EMPTY_LIST));
  const seismic = useOsintStore((s) => (s.activeDrawerTab === 'feed' ? s.entitiesByLayer.seismic : EMPTY_LIST));
  const cyber = useOsintStore((s) => (s.activeDrawerTab === 'feed' ? s.entitiesByLayer.cyber : EMPTY_LIST));
  const selectedEntity = useOsintStore((s) => {
    const id = s.selectedEntityId;
    if (!id) return null;
    if (id.startsWith('ac-')) return s.entitiesByLayer.aviation.find((e) => e.id === id) ?? null;
    if (id.startsWith('cam-')) return s.entitiesByLayer.cameras.find((e) => e.id === id) ?? null;
    if (id.startsWith('ais-')) return s.entitiesByLayer.maritime.find((e) => e.id === id) ?? null;
    if (id.startsWith('sat-')) return s.entitiesByLayer.satellites.find((e) => e.id === id) ?? null;
    for (const list of Object.values(s.entitiesByLayer)) {
      const found = list.find((e) => e.id === id);
      if (found) return found;
    }
    return null;
  });
  const selectEntity = useOsintStore((s) => s.selectEntity);
  const followEntityId = useOsintStore((s) => s.followEntityId);
  const setFollowEntityId = useOsintStore((s) => s.setFollowEntityId);
  const flyTo = useOsintStore((s) => s.flyTo);
  const addRangeRing = useOsintStore((s) => s.addRangeRing);
  const addReconEntity = useOsintStore((s) => s.addReconEntity);
  const removeReconEntity = useOsintStore((s) => s.removeReconEntity);

  const events = useOsintStore((s) => s.events);
  const eventSeverityFilter = useOsintStore((s) => s.eventSeverityFilter);
  const setEventSeverityFilter = useOsintStore((s) => s.setEventSeverityFilter);

  const reconHistory = useOsintStore((s) => s.reconHistory);
  const addReconResult = useOsintStore((s) => s.addReconResult);
  const watchlist = useOsintStore((s) => s.watchlist);
  const toggleWatchlist = useOsintStore((s) => s.toggleWatchlist);

  const [rawOpen, setRawOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [reconQuery, setReconQuery] = useState('');
  const [reconLoading, setReconLoading] = useState(false);
  const [camFilter, setCamFilter] = useState<'ALL' | 'HD_720' | 'US' | 'NO' | 'ID'>('HD_720');
  const [camSearch, setCamSearch] = useState('');

  const selectedTelemetryMl = useMemo(() => {
    if (!selectedEntity) return null;
    return classifyEntityTelemetry(selectedEntity);
  }, [selectedEntity]);

  const nearestCamera = useMemo(() => {
    if (!selectedEntity || selectedEntity.layer === 'cameras') return null;
    if (cameras.length === 0) return null;
    const targetLat = selectedEntity.lat;
    const targetLon = selectedEntity.lon;
    const cosLat2 = Math.max(0.05, Math.cos((targetLat * Math.PI) / 180) ** 2);

    let bestCam: TrackedEntity | null = null;
    let bestScore = Infinity;
    for (let i = 0; i < cameras.length; i++) {
      const c = cameras[i];
      if (offlineCameraIds[c.id]) continue;
      const dLat = c.lat - targetLat;
      const dLon = c.lon - targetLon;
      const approxScore = dLat * dLat + dLon * dLon * cosLat2;
      if (approxScore < bestScore) {
        bestScore = approxScore;
        bestCam = c;
      }
    }
    if (!bestCam) return null;
    return {
      cam: bestCam,
      distKm: haversineDistanceKm(targetLat, targetLon, bestCam.lat, bestCam.lon),
    };
  }, [cameras, offlineCameraIds, selectedEntity]);

  const filteredEvents = useMemo(() => {
    if (eventSeverityFilter === 'ALL') return events;
    return events.filter((e) => e.severity === eventSeverityFilter);
  }, [eventSeverityFilter, events]);

  // Global ML Threat Sweep across non-camera tracked entities
  const mlThreatSweep = useMemo(() => {
    if (activeDrawerTab !== 'feed') return [];
    const candidates = [
      ...cyber,
      ...seismic,
      ...aviation.slice(0, 40),
      ...maritime.slice(0, 30),
    ];
    const scored = candidates
      .map((ent) => {
        const pred = classifyEntityTelemetry(ent);
        const riskScore =
          (pred.probabilities[2]?.prob ?? 0) * 1.0 +
          (pred.probabilities[1]?.prob ?? 0) * 0.45;
        return { entity: ent, pred, riskScore };
      })
      .sort((a, b) => b.riskScore - a.riskScore);

    const seenKeys = new Set<string>();
    const uniqueTop: typeof scored = [];
    for (const item of scored) {
      const dedupKey = item.entity.callsign.trim().toUpperCase();
      if (seenKeys.has(dedupKey)) continue;
      seenKeys.add(dedupKey);
      uniqueTop.push(item);
      if (uniqueTop.length >= 4) break;
    }
    return uniqueTop;
  }, [activeDrawerTab, aviation, cyber, maritime, seismic]);

  const filteredCameras = useMemo(() => {
    if (activeDrawerTab !== 'cams') return EMPTY_LIST;
    const q = camSearch.trim().toLowerCase();
    return cameras
      .filter((c) => {
        if (camFilter === 'HD_720' && !c.camera?.isHd) return false;
        if (camFilter === 'US' && c.metadata.country !== 'US') return false;
        if (camFilter === 'NO' && c.metadata.country !== 'NO') return false;
        if (camFilter === 'ID' && c.metadata.country !== 'ID') return false;
        if (
          q &&
          !c.callsign.toLowerCase().includes(q) &&
          !c.subtitle.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const aOff = offlineCameraIds[a.id] ? 1 : 0;
        const bOff = offlineCameraIds[b.id] ? 1 : 0;
        return aOff - bOff;
      });
  }, [activeDrawerTab, camFilter, camSearch, cameras, offlineCameraIds]);

  if (!hudVisible) return null;

  if (!rightDrawerOpen) {
    return (
      <div className="fixed top-[54px] right-2.5 z-20 pointer-events-auto">
        <button
          type="button"
          onClick={() => setRightDrawerOpen(true)}
          className="hud-panel px-2.5 py-1.5 rounded-[2px] flex items-center gap-1.5 text-[10px] font-mono-tac text-[#D8E2EC] hover:border-[#2C3E52]"
          title="Open Console Drawer"
        >
          <Activity className="w-3.5 h-3.5 text-[#00D084]" />
          <span>CONSOLE</span>
        </button>
      </div>
    );
  }

  const handleCopyTelemetry = async () => {
    if (!selectedEntity) return;
    const summary = [
      `TARGET: ${selectedEntity.callsign} (${selectedEntity.id})`,
      `CLASS: ${selectedEntity.classification} | LAYER: ${selectedEntity.layer.toUpperCase()}`,
      `POS: ${formatDecimalCoords(selectedEntity.lat, selectedEntity.lon)}`,
      `DMS: ${formatDMS(selectedEntity.lat, selectedEntity.lon)}`,
      `MGRS: ${toMGRSGridRef(selectedEntity.lat, selectedEntity.lon)}`,
      `ALT: ${formatAltitude(selectedEntity.altitude, selectedEntity.layer)}`,
      `HDG/SPD: ${selectedEntity.heading}° @ ${selectedEntity.speed} ${selectedEntity.speedUnit}`,
      `TIME: ${new Date(selectedEntity.timestamp).toISOString()}`,
    ].join('\n');

    try {
      await navigator.clipboard.writeText(summary);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore
    }
  };

  const handleExportJson = () => {
    if (!selectedEntity) return;
    const blob = new Blob([JSON.stringify(selectedEntity, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${selectedEntity.callsign.replace(/[^a-zA-Z0-9_-]/g, '_')}-telemetry.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handlePinWatchpoint = () => {
    if (!selectedEntity) return;
    if (selectedEntity.layer === 'recon') {
      removeReconEntity(selectedEntity.id);
      return;
    }
    const pinned: TrackedEntity = {
      ...selectedEntity,
      id: `watch-${selectedEntity.id}`,
      layer: 'recon',
      classification: 'INFRA',
      status: 'STATIONARY',
      subtitle: `Pinned from ${selectedEntity.layer.toUpperCase()}`,
      arcTarget: { lat: 38.9072, lon: -77.0369, label: 'Relay' },
    };
    addReconEntity(pinned);
  };

  const executeRecon = async (q?: string) => {
    const target = (q ?? reconQuery).trim();
    if (!target || reconLoading) return;
    setReconLoading(true);
    try {
      const res = await runReconLookup(target);
      addReconResult(res);
      const ent = reconResultToEntity(res);
      addReconEntity(ent);
      selectEntity(ent.id);
      setActiveDrawerTab('recon');
      flyTo(res.lat, res.lon, 5.4, 20, 0);
    } finally {
      setReconLoading(false);
    }
  };

  const dossierEntries = selectedEntity
    ? Object.entries(selectedEntity.metadata).filter(
        ([k, v]) =>
          v !== null &&
          v !== undefined &&
          v !== '' &&
          k !== 'raw' &&
          k !== 'tleLine1' &&
          k !== 'tleLine2'
      )
    : [];

  return (
    <aside className="fixed top-[54px] bottom-[40px] right-2.5 z-20 w-[318px] hud-panel rounded-[2px] flex flex-col overflow-hidden pointer-events-auto">
      {/* Sharp Underline Tabs */}
      <div className="px-2 border-b border-[#18212C] flex items-center justify-between shrink-0">
        <div className="flex items-center">
          {(
            [
              { id: 'inspector', label: 'TARGET' },
              { id: 'feed', label: 'FEED' },
              { id: 'air', label: 'DIR' },
              { id: 'cams', label: 'CAMS' },
              { id: 'vehicle', label: 'VEH-ML' },
              { id: 'recon', label: 'RECON' },
            ] as const
          ).map((tab) => {
            const active = activeDrawerTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveDrawerTab(tab.id)}
                className={`px-1.5 py-2 font-mono-tac text-[9.5px] tracking-[0.06em] border-b-2 transition-colors ${
                  active
                    ? 'border-[#00D084] text-[#D8E2EC]'
                    : 'border-transparent text-[#64768A] hover:text-[#D8E2EC]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => setRightDrawerOpen(false)}
          className="p-1 text-[#64768A] hover:text-[#D8E2EC]"
          title="Collapse Drawer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-3">
        {activeDrawerTab === 'inspector' && (
          <>
            {!selectedEntity ? (
              <div className="h-full flex flex-col items-center justify-center text-center px-4 py-12">
                <Crosshair className="w-6 h-6 text-[#2C3E52] mb-2.5" />
                <div className="font-mono-tac text-[11px] uppercase tracking-[0.16em] text-[#8FA1B5] mb-1">
                  NO TARGET SELECTED
                </div>
                <p className="text-[11px] text-[#64768A] leading-relaxed">
                  Select any entity or camera node on the map to inspect telemetry and live
                  optical feeds.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {/* Identity Block */}
                <div className="pb-2.5 border-b border-[#18212C]">
                  <div className="flex items-start justify-between gap-2 mb-1">
                    <div className="min-w-0">
                      <div className="font-mono-tac text-[9px] text-[#64768A] uppercase tracking-wider truncate">
                        {selectedEntity.layer} · {selectedEntity.id}
                      </div>
                      <h3 className="font-display text-sm font-semibold text-[#D8E2EC] truncate">
                        {selectedEntity.callsign}
                      </h3>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          toggleWatchlist({
                            id: selectedEntity.id,
                            callsign: selectedEntity.callsign,
                            layer: selectedEntity.layer,
                            subtitle: selectedEntity.subtitle,
                            lat: selectedEntity.lat,
                            lon: selectedEntity.lon,
                          })
                        }
                        className={`p-0.5 transition-colors ${
                          watchlist.some((w) => w.id === selectedEntity.id)
                            ? 'text-[#E59F28]'
                            : 'text-[#64768A] hover:text-[#D8E2EC]'
                        }`}
                        title={
                          watchlist.some((w) => w.id === selectedEntity.id)
                            ? 'Remove from Watchlist'
                            : 'Star to Watchlist'
                        }
                      >
                        <Star
                          className="w-3.5 h-3.5"
                          fill={
                            watchlist.some((w) => w.id === selectedEntity.id)
                              ? '#E59F28'
                              : 'none'
                          }
                        />
                      </button>
                      <button
                        type="button"
                        onClick={() => selectEntity(null)}
                        className="text-[#64768A] hover:text-[#D8E2EC] p-0.5"
                        title="Clear Selection (Esc)"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="text-[11px] text-[#8FA1B5] mb-2">
                    {selectedEntity.subtitle}
                  </div>

                  <div className="flex items-center gap-1.5 font-mono-tac text-[9px]">
                    <span className="px-1.5 py-0.5 rounded-[2px] border border-[#18212C] bg-[#06090D] text-[#8FA1B5]">
                      {selectedEntity.classification}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded-[2px] border bg-[#06090D] ${severityTextClass(
                        selectedEntity.severity
                      )}`}
                    >
                      {selectedEntity.status}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded-[2px] border bg-[#06090D] ${
                        selectedEntity.source === 'LIVE'
                          ? 'border-[#00D084]/40 text-[#00D084]'
                          : 'border-[#E59F28]/40 text-[#E59F28]'
                      }`}
                    >
                      {selectedEntity.source}
                    </span>
                  </div>
                </div>

                {/* Optical Viewer if Camera Selected */}
                {selectedEntity.layer === 'cameras' && (
                  <Suspense
                    fallback={
                      <div className="h-48 border border-[#18212C] rounded-[2px] bg-[#06090D] flex items-center justify-center font-mono-tac text-[10px] text-[#64768A]">
                        MOUNTING LIVE HLS STREAMER...
                      </div>
                    }
                  >
                    <OpticalCameraViewer entity={selectedEntity} />
                  </Suspense>
                )}

                {/* Trained ML Threat / Anomaly Classifier */}
                {selectedTelemetryMl && (
                  <div className="border border-[#18212C] rounded-[2px] bg-[#06090D] p-2 space-y-1.5 font-mono-tac">
                    <div className="flex items-center justify-between text-[9px]">
                      <span className="flex items-center gap-1 text-[#64768A]">
                        <Cpu className="w-2.5 h-2.5 text-[#38BDF8]" />
                        <span>{selectedTelemetryMl.modelName}</span>
                      </span>
                      <span
                        className={
                          selectedTelemetryMl.predictedIndex === 2
                            ? 'text-[#E5484D]'
                            : selectedTelemetryMl.predictedIndex === 1
                              ? 'text-[#E59F28]'
                              : 'text-[#00D084]'
                        }
                      >
                        {selectedTelemetryMl.predictedLabel} (
                        {Math.round(selectedTelemetryMl.confidence * 100)}%)
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-1 text-[8px]">
                      {selectedTelemetryMl.probabilities.map((p) => (
                        <div key={p.label} className="space-y-0.5">
                          <div className="flex justify-between text-[#64768A]">
                            <span>{p.label.split(' ')[0]}</span>
                            <span className="text-[#8FA1B5]">{Math.round(p.prob * 100)}%</span>
                          </div>
                          <div className="h-1 bg-[#18212C] overflow-hidden">
                            <div
                              className="h-full bg-[#38BDF8]"
                              style={{ width: `${Math.round(p.prob * 100)}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Nearest Camera Shortcut */}
                {nearestCamera && (
                  <button
                    type="button"
                    onClick={() => {
                      flyTo(nearestCamera.cam.lat, nearestCamera.cam.lon, 6.4, 22, 0);
                      selectEntity(nearestCamera.cam.id);
                    }}
                    className="w-full px-2.5 py-1.5 rounded-[2px] bg-[#06090D] border border-[#18212C] hover:border-[#00D084]/60 flex items-center justify-between gap-2 text-left transition-colors"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Camera className="w-3.5 h-3.5 text-[#00D084] shrink-0" />
                      <div className="min-w-0">
                        <div className="font-mono-tac text-[9px] text-[#00D084]">
                          NEAREST CAM ({Math.round(nearestCamera.distKm)} km)
                        </div>
                        <div className="text-[10px] text-[#D8E2EC] truncate">
                          {nearestCamera.cam.callsign}
                        </div>
                      </div>
                    </div>
                    <span className="font-mono-tac text-[9px] text-[#64768A]">OPEN →</span>
                  </button>
                )}

                {/* Clean Flat Telemetry Table */}
                <LocalWeatherStrip lat={selectedEntity.lat} lon={selectedEntity.lon} />
                <div className="border border-[#18212C] rounded-[2px] bg-[#06090D] divide-y divide-[#18212C]/80 font-mono-tac text-[10px]">
                  <div className="px-2.5 py-1.5 flex justify-between gap-2">
                    <span className="text-[#64768A] text-[9px]">WGS84</span>
                    <span className="text-[#D8E2EC] text-right">
                      {formatDecimalCoords(selectedEntity.lat, selectedEntity.lon)}
                    </span>
                  </div>
                  <div className="px-2.5 py-1.5 flex justify-between gap-2">
                    <span className="text-[#64768A] text-[9px]">DMS</span>
                    <span className="text-[#8FA1B5] text-right">
                      {formatDMS(selectedEntity.lat, selectedEntity.lon)}
                    </span>
                  </div>
                  <div className="px-2.5 py-1.5 flex justify-between gap-2">
                    <span className="text-[#64768A] text-[9px]">MGRS</span>
                    <span className="text-[#38BDF8] text-right">
                      {toMGRSGridRef(selectedEntity.lat, selectedEntity.lon)}
                    </span>
                  </div>
                  <div className="px-2.5 py-1.5 flex justify-between gap-2">
                    <span className="text-[#64768A] text-[9px]">ALT / DEPTH</span>
                    <span className="text-[#D8E2EC]">
                      {formatAltitude(selectedEntity.altitude, selectedEntity.layer)}
                    </span>
                  </div>
                  <div className="px-2.5 py-1.5 flex justify-between gap-2">
                    <span className="text-[#64768A] text-[9px]">HDG / SPD</span>
                    <span className="text-[#D8E2EC]">
                      {selectedEntity.heading}° · {selectedEntity.speed} {selectedEntity.speedUnit}
                    </span>
                  </div>
                  <div className="px-2.5 py-1.5 flex justify-between gap-2">
                    <span className="text-[#64768A] text-[9px]">LAST FIX</span>
                    <span className="text-[#8FA1B5]">
                      {formatZuluTime(new Date(selectedEntity.timestamp))} (
                      {formatRelativeAge(selectedEntity.timestamp)})
                    </span>
                  </div>
                </div>

                {/* Metadata Dossier */}
                {dossierEntries.length > 0 && (
                  <div className="border border-[#18212C] rounded-[2px] bg-[#06090D]">
                    <div className="px-2.5 py-1 border-b border-[#18212C] font-mono-tac text-[9px] text-[#64768A] uppercase tracking-wider">
                      METADATA
                    </div>
                    <div className="divide-y divide-[#18212C]/70">
                      {dossierEntries.map(([k, v]) => {
                        const isUrl = typeof v === 'string' && /^https?:\/\//i.test(v);
                        const displayVal = Array.isArray(v)
                          ? v
                              .map((x) => (typeof x === 'object' ? JSON.stringify(x) : String(x)))
                              .join(', ')
                          : typeof v === 'object'
                            ? JSON.stringify(v)
                            : String(v);
                        return (
                          <div
                            key={k}
                            className="px-2.5 py-1 flex items-start justify-between gap-2 font-mono-tac text-[9px]"
                          >
                            <span className="text-[#64768A] shrink-0">{formatMetaKey(k)}</span>
                            {isUrl ? (
                              <a
                                href={String(v)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-[#38BDF8] hover:underline truncate text-right"
                              >
                                LINK ↗
                              </a>
                            ) : (
                              <span className="text-[#D8E2EC] text-right break-words max-w-[165px]">
                                {displayVal}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Sparkline */}
                <div className="p-2 rounded-[2px] bg-[#06090D] border border-[#18212C]">
                  <div className="flex items-center justify-between font-mono-tac text-[9px] text-[#64768A] mb-1">
                    <span>TREND</span>
                    <span>
                      {selectedEntity.layer === 'aviation'
                        ? 'FL'
                        : selectedEntity.layer === 'satellites'
                          ? 'KM'
                          : selectedEntity.layer === 'seismic'
                            ? 'MAG'
                            : 'VEL'}
                    </span>
                  </div>
                  <Suspense fallback={<div className="h-14 w-full bg-[#090D12]" />}>
                    <TargetSparkline data={selectedEntity.sparkline} />
                  </Suspense>
                </div>

                {/* Flat Tactical Action Strip */}
                <div className="grid grid-cols-2 gap-1 font-mono-tac text-[9px]">
                  <button
                    type="button"
                    onClick={() => {
                      const nextFollow =
                        followEntityId === selectedEntity.id ? null : selectedEntity.id;
                      setFollowEntityId(nextFollow);
                      if (nextFollow) {
                        flyTo(selectedEntity.lat, selectedEntity.lon, 5.5, 24, 0);
                      }
                    }}
                    className={`py-1.5 rounded-[2px] border flex items-center justify-center gap-1 transition-colors ${
                      followEntityId === selectedEntity.id
                        ? 'border-[#00D084] bg-[#00D084]/15 text-[#00D084]'
                        : 'border-[#18212C] bg-[#06090D] text-[#D8E2EC] hover:border-[#2C3E52]'
                    }`}
                  >
                    {followEntityId === selectedEntity.id ? (
                      <Lock className="w-2.5 h-2.5" />
                    ) : (
                      <Unlock className="w-2.5 h-2.5 text-[#64768A]" />
                    )}
                    <span>{followEntityId === selectedEntity.id ? 'LOCKED' : 'FOLLOW'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      addRangeRing({
                        lat: selectedEntity.lat,
                        lon: selectedEntity.lon,
                        radiusKm: selectedEntity.layer === 'satellites' ? 1200 : 350,
                        label: selectedEntity.callsign,
                      })
                    }
                    className="py-1.5 rounded-[2px] border border-[#18212C] bg-[#06090D] text-[#D8E2EC] hover:border-[#2C3E52] flex items-center justify-center gap-1"
                  >
                    <CircleDot className="w-2.5 h-2.5 text-[#64768A]" />
                    <span>RING</span>
                  </button>

                  <button
                    type="button"
                    onClick={handlePinWatchpoint}
                    className="py-1.5 rounded-[2px] border border-[#18212C] bg-[#06090D] text-[#D8E2EC] hover:border-[#2C3E52] flex items-center justify-center gap-1"
                  >
                    {selectedEntity.layer === 'recon' ? (
                      <>
                        <Trash2 className="w-2.5 h-2.5 text-[#E5484D]" />
                        <span>UNPIN</span>
                      </>
                    ) : (
                      <>
                        <BookmarkPlus className="w-2.5 h-2.5 text-[#64768A]" />
                        <span>PIN</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={handleCopyTelemetry}
                    className="py-1.5 rounded-[2px] border border-[#18212C] bg-[#06090D] text-[#D8E2EC] hover:border-[#2C3E52] flex items-center justify-center gap-1"
                  >
                    {copied ? (
                      <Check className="w-2.5 h-2.5 text-[#00D084]" />
                    ) : (
                      <Copy className="w-2.5 h-2.5 text-[#64768A]" />
                    )}
                    <span>{copied ? 'COPIED' : 'COPY'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleExportJson}
                    className="col-span-2 py-1.5 rounded-[2px] border border-[#18212C] bg-[#06090D] text-[#8FA1B5] hover:text-[#D8E2EC] hover:border-[#2C3E52] flex items-center justify-center gap-1"
                  >
                    <Download className="w-2.5 h-2.5" />
                    <span>EXPORT JSON</span>
                  </button>
                </div>

                {/* Proximity Radar & Overhead Satellites */}
                <ProximityRadarPanel target={selectedEntity} />
                <SatellitePassPanel
                  observerLat={selectedEntity.lat}
                  observerLon={selectedEntity.lon}
                  observerLabel={selectedEntity.callsign.slice(0, 10)}
                />

                {/* Raw Payload */}
                <div className="border border-[#18212C] rounded-[2px] bg-[#06090D]">
                  <button
                    type="button"
                    onClick={() => setRawOpen((v) => !v)}
                    className="w-full px-2.5 py-1.5 flex items-center justify-between font-mono-tac text-[9px] text-[#64768A] hover:text-[#D8E2EC]"
                  >
                    <span>RAW PAYLOAD</span>
                    {rawOpen ? (
                      <ChevronDown className="w-3 h-3" />
                    ) : (
                      <ChevronRight className="w-3 h-3" />
                    )}
                  </button>
                  {rawOpen && (
                    <pre className="px-2.5 pb-2.5 text-[9px] font-mono-tac text-[#8FA1B5] overflow-x-auto max-h-44 select-text">
                      {JSON.stringify(selectedEntity.metadata, null, 2)}
                    </pre>
                  )}
                </div>
              </div>
            )}
          </>
        )}

        {activeDrawerTab === 'feed' && (
          <div className="space-y-2.5">
            <WatchZoneMonitor />
            {/* Global ML Threat Sweep Summary */}
            {mlThreatSweep.length > 0 && (
              <div className="border border-[#18212C] rounded-[2px] bg-[#06090D] p-2 space-y-1">
                <div className="flex items-center justify-between font-mono-tac text-[9px] text-[#64768A]">
                  <span className="flex items-center gap-1">
                    <Cpu className="w-2.5 h-2.5 text-[#38BDF8]" />
                    <span>ML THREAT SWEEP</span>
                  </span>
                  <span>TOP {mlThreatSweep.length}</span>
                </div>
                <div className="divide-y divide-[#18212C]/70">
                  {mlThreatSweep.map(({ entity, pred, riskScore }) => (
                    <button
                      key={entity.id}
                      type="button"
                      onClick={() => {
                        flyTo(entity.lat, entity.lon, 5.2, 20, 0);
                        selectEntity(entity.id);
                      }}
                      className="w-full py-1 flex items-center justify-between gap-2 text-left font-mono-tac text-[9px] hover:bg-white/[0.03]"
                    >
                      <span className="text-[#D8E2EC] truncate">{entity.callsign}</span>
                      <span
                        className={
                          pred.predictedIndex === 2
                            ? 'text-[#E5484D] shrink-0'
                            : pred.predictedIndex === 1
                              ? 'text-[#E59F28] shrink-0'
                              : 'text-[#00D084] shrink-0'
                        }
                      >
                        {Math.round(riskScore * 100)}% {pred.predictedLabel.split(' ')[0]}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="flex items-center justify-between pb-2 border-b border-[#18212C]">
              <div className="flex items-center gap-1">
                {(['ALL', 'INFO', 'ELEV', 'CRIT'] as const).map((sev) => (
                  <button
                    key={sev}
                    type="button"
                    onClick={() => setEventSeverityFilter(sev)}
                    className={`px-1.5 py-0.5 rounded-[2px] font-mono-tac text-[9px] border transition-colors ${
                      eventSeverityFilter === sev
                        ? 'border-[#2C3E52] bg-white/[0.06] text-[#D8E2EC]'
                        : 'border-transparent text-[#64768A] hover:text-[#D8E2EC]'
                    }`}
                  >
                    {sev}
                  </button>
                ))}
              </div>
              <span className="font-mono-tac text-[9px] text-[#64768A]">
                {filteredEvents.length}
              </span>
            </div>

            <div className="divide-y divide-[#18212C]/80">
              {filteredEvents.map((ev) => (
                <button
                  key={ev.id}
                  type="button"
                  onClick={() => {
                    flyTo(ev.lat, ev.lon, 5.2, 20, 0);
                    if (ev.entityId) selectEntity(ev.entityId);
                  }}
                  className="w-full text-left py-2 px-1 hover:bg-white/[0.025] transition-colors group"
                >
                  <div className="flex items-center justify-between font-mono-tac text-[9px] mb-0.5">
                    <span
                      className={
                        ev.severity === 'CRIT'
                          ? 'text-[#E5484D]'
                          : ev.severity === 'ELEV'
                            ? 'text-[#E59F28]'
                            : 'text-[#00D084]'
                      }
                    >
                      [{ev.severity}] {ev.category}
                    </span>
                    <span className="text-[#64768A]">{formatRelativeAge(ev.timestamp)}</span>
                  </div>
                  <div className="text-[11px] text-[#D8E2EC] group-hover:text-[#00D084] transition-colors">
                    {ev.title}
                  </div>
                  <div className="text-[10px] text-[#64768A] line-clamp-1 mt-0.5">
                    {ev.summary}
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}

        {activeDrawerTab === 'cams' && (
          <div className="space-y-2">
            <div className="space-y-1.5 pb-2 border-b border-[#18212C]">
              <div className="flex items-center justify-between font-mono-tac text-[9px] text-[#64768A]">
                <span>OPTICAL NODES</span>
                <span className="text-[#00D084]">
                  {filteredCameras.length.toLocaleString()} / {cameras.length.toLocaleString()}
                </span>
              </div>
              <input
                type="text"
                value={camSearch}
                onChange={(e) => setCamSearch(e.target.value)}
                placeholder="filter live feeds: delaware, california, norway, jogja..."
                className="w-full h-7 px-2 rounded-[2px] bg-[#06090D] border border-[#18212C] focus:border-[#2C3E52] outline-none font-mono-tac text-[10px] text-[#D8E2EC] placeholder:text-[#4C5C6E] select-text"
              />
              <div className="flex flex-wrap gap-1">
                {(
                  [
                    { id: 'HD_720', label: '720p+ HD' },
                    { id: 'ALL', label: 'ALL LIVE' },
                    { id: 'US', label: 'US' },
                    { id: 'NO', label: 'NORWAY' },
                    { id: 'ID', label: 'INDONESIA' },
                  ] as const
                ).map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setCamFilter(cat.id)}
                    className={`px-1.5 py-0.5 rounded-[2px] font-mono-tac text-[9px] border transition-colors ${
                      camFilter === cat.id
                        ? 'border-[#2C3E52] bg-white/[0.06] text-[#00D084]'
                        : 'border-transparent text-[#64768A] hover:text-[#D8E2EC]'
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="divide-y divide-[#18212C]/80">
              {filteredCameras.slice(0, 80).map((cam) => {
                const isOffline = Boolean(offlineCameraIds[cam.id]);
                return (
                  <button
                    key={cam.id}
                    type="button"
                    onClick={() => {
                      flyTo(cam.lat, cam.lon, 6.6, 24, 0);
                      selectEntity(cam.id);
                    }}
                    className={`w-full text-left py-1.5 px-1 hover:bg-white/[0.025] transition-colors group ${
                      isOffline ? 'opacity-45' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 font-mono-tac text-[10px]">
                      <span className="flex items-center gap-1.5 text-[#D8E2EC] group-hover:text-[#00D084] truncate">
                        <span
                          className={`w-1.5 h-1.5 rounded-[1px] shrink-0 ${
                            isOffline
                              ? 'bg-[#E5484D]'
                              : cam.camera?.isLiveVideo
                                ? 'bg-[#00D084]'
                                : 'bg-[#64768A]'
                          }`}
                        />
                        <span className="truncate">{cam.callsign}</span>
                      </span>
                      <span className="text-[9px] text-[#64768A] shrink-0">
                        {isOffline ? 'OFF' : cam.camera?.isHd ? '720p' : 'HLS'}
                      </span>
                    </div>
                    <div className="text-[10px] text-[#64768A] truncate pl-3">
                      {cam.subtitle}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {activeDrawerTab === 'air' && (
          <Suspense
            fallback={
              <div className="py-10 text-center font-mono-tac text-[10px] text-[#64768A]">
                LOADING AIRSPACE DIRECTORY...
              </div>
            }
          >
            <FlightDirectoryPanel />
          </Suspense>
        )}

        {activeDrawerTab === 'vehicle' && (
          <Suspense
            fallback={
              <div className="py-10 text-center font-mono-tac text-[10px] text-[#64768A]">
                INITIALIZING VEHICLE ML ENGINE...
              </div>
            }
          >
            <VehicleClassifierPanel />
          </Suspense>
        )}

        {activeDrawerTab === 'recon' && (
          <div className="space-y-3">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void executeRecon();
              }}
              className="space-y-2"
            >
              <div className="font-mono-tac text-[9px] text-[#64768A] uppercase tracking-wider">
                IP / DOMAIN / WGS84 LOOKUP
              </div>
              <div className="flex gap-1">
                <input
                  type="text"
                  value={reconQuery}
                  onChange={(e) => setReconQuery(e.target.value)}
                  placeholder="1.1.1.1, cloudflare.com, 13.08, 80.27"
                  className="flex-1 h-7 px-2 rounded-[2px] bg-[#06090D] border border-[#18212C] focus:border-[#2C3E52] outline-none font-mono-tac text-[10px] text-[#D8E2EC] placeholder:text-[#4C5C6E] select-text"
                />
                <button
                  type="submit"
                  disabled={reconLoading}
                  className="h-7 px-2.5 rounded-[2px] bg-[#00D084]/15 border border-[#00D084]/45 hover:bg-[#00D084]/25 font-mono-tac text-[9px] text-[#00D084] flex items-center gap-1 disabled:opacity-50"
                >
                  <Search className="w-3 h-3" />
                  <span>{reconLoading ? '...' : 'RUN'}</span>
                </button>
              </div>

              <div className="flex flex-wrap gap-1">
                {['1.1.1.1', '8.8.8.8', 'cloudflare.com', '13.08, 80.27'].map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    onClick={() => {
                      setReconQuery(sample);
                      void executeRecon(sample);
                    }}
                    className="px-1.5 py-0.5 rounded-[2px] bg-[#06090D] border border-[#18212C] hover:border-[#2C3E52] font-mono-tac text-[9px] text-[#8FA1B5] hover:text-[#D8E2EC]"
                  >
                    {sample}
                  </button>
                ))}
              </div>
            </form>

            <div className="pt-2 border-t border-[#18212C] space-y-2">
              <div className="font-mono-tac text-[9px] text-[#64768A]">
                HISTORY ({reconHistory.length})
              </div>

              {reconHistory.length === 0 ? (
                <div className="p-3 rounded-[2px] bg-[#06090D] border border-[#18212C] text-center font-mono-tac text-[10px] text-[#64768A]">
                  Enter an IP, domain, or coordinate pair to resolve and plot on the map.
                </div>
              ) : (
                reconHistory.map((item) => (
                  <div
                    key={item.id}
                    className="p-2 rounded-[2px] bg-[#06090D] border border-[#18212C] space-y-1 font-mono-tac text-[9px]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          flyTo(item.lat, item.lon, 5.5, 20, 0);
                          selectEntity(item.id);
                        }}
                        className="text-[11px] text-[#00D084] hover:underline truncate"
                      >
                        {item.query}
                      </button>
                      <span className="text-[#64768A]">
                        {item.type} · {item.source}
                      </span>
                    </div>
                    <div className="text-[#D8E2EC]">
                      {item.city}, {item.country}
                    </div>
                    <div className="text-[#8FA1B5]">
                      {item.asn} · {item.org}
                    </div>
                    {item.rdap?.created && (
                      <div className="text-[8px] text-[#64768A]">
                        REG {item.rdap.created} · {(item.rdap.status ?? []).slice(0, 2).join(', ')}
                      </div>
                    )}
                    {item.dnsRecords && item.dnsRecords.length > 0 && (
                      <div className="pt-1 mt-1 border-t border-[#18212C]/80 space-y-0.5">
                        {item.dnsRecords.slice(0, 6).map((rec, rIdx) => (
                          <div
                            key={`${rec.type}-${rIdx}`}
                            className="flex items-start justify-between gap-2 text-[8px]"
                          >
                            <span className="text-[#38BDF8] shrink-0">{rec.type}</span>
                            <span className="text-[#8FA1B5] text-right truncate max-w-[180px]">
                              {rec.value}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
