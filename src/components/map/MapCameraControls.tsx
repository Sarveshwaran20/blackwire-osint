import { memo, useMemo, useState } from 'react';
import {
  Box,
  Compass,
  Eye,
  Flame,
  Globe2,
  Grid3X3,
  Layers,
  LocateFixed,
  Map as MapIcon,
  Minus,
  MoonStar,
  Plus,
  Radar,
  RotateCcw,
  Ruler,
  ShieldAlert,
  X,
} from 'lucide-react';
import { scanAirspaceSector } from '../../services/feeds/aviationFeed';
import { useOsintStore } from '../../store/useOsintStore';
import { haversineDistanceKm } from '../../utils/geo';
import { computeBearingDeg } from '../../utils/sitrepExport';
import { ToolTipButton } from '../hud/ToolTipButton';

export const MapCameraControls = memo(function MapCameraControls() {
  const projection = useOsintStore((s) => s.projection);
  const toggleProjection = useOsintStore((s) => s.toggleProjection);
  const showTerminator = useOsintStore((s) => s.showTerminator);
  const toggleTerminator = useOsintStore((s) => s.toggleTerminator);
  const showHeatmap = useOsintStore((s) => s.showHeatmap);
  const toggleHeatmap = useOsintStore((s) => s.toggleHeatmap);
  const show3D = useOsintStore((s) => s.show3D);
  const toggle3D = useOsintStore((s) => s.toggle3D);
  const autoRecenter = useOsintStore((s) => s.autoRecenter);
  const toggleAutoRecenter = useOsintStore((s) => s.toggleAutoRecenter);
  const showGridOverlay = useOsintStore((s) => s.showGridOverlay);
  const toggleGridOverlay = useOsintStore((s) => s.toggleGridOverlay);
  const showVignette = useOsintStore((s) => s.showVignette);
  const toggleVignette = useOsintStore((s) => s.toggleVignette);
  const viewport = useOsintStore((s) => s.viewport);
  const flyTo = useOsintStore((s) => s.flyTo);
  const resetCamera = useOsintStore((s) => s.resetCamera);
  const rightDrawerOpen = useOsintStore((s) => s.rightDrawerOpen);
  const rangeRings = useOsintStore((s) => s.rangeRings);
  const clearRangeRings = useOsintStore((s) => s.clearRangeRings);
  const watchZones = useOsintStore((s) => s.watchZones);
  const watchZoneDrawRadiusKm = useOsintStore((s) => s.watchZoneDrawRadiusKm);
  const setWatchZoneDrawRadiusKm = useOsintStore((s) => s.setWatchZoneDrawRadiusKm);
  const clearWatchZones = useOsintStore((s) => s.clearWatchZones);
  const measureMode = useOsintStore((s) => s.measureMode);
  const toggleMeasureMode = useOsintStore((s) => s.toggleMeasureMode);
  const measurePoints = useOsintStore((s) => s.measurePoints);
  const clearMeasure = useOsintStore((s) => s.clearMeasure);
  const [scanningSector, setScanningSector] = useState(false);
  const [scanNotice, setScanNotice] = useState<string | null>(null);

  const handleScanSector = async () => {
    if (scanningSector) return;
    setScanningSector(true);
    try {
      const res = await scanAirspaceSector(viewport.lat, viewport.lon, 250);
      const st = useOsintStore.getState();
      st.setLayer('aviation', true);
      st.setLayerEntities('aviation', res.items);
      st.updateFeedHealth('aviation', {
        status: 'LIVE',
        lastUpdated: Date.now(),
        entityCount: res.items.length,
        message: `Sector scan at ${viewport.lat.toFixed(1)}°, ${viewport.lon.toFixed(1)}° (${res.scannedCount} aircraft)`,
      });
      setScanNotice(
        res.scannedCount > 0
          ? `${res.scannedCount} ACFT (+${res.newlyAdded})`
          : '0 IN SECTOR'
      );
      window.setTimeout(() => setScanNotice(null), 3200);
    } finally {
      setScanningSector(false);
    }
  };

  const measureSummary = useMemo(() => {
    if (measurePoints.length < 2) return null;
    const [a, b] = measurePoints;
    const km = haversineDistanceKm(a.lat, a.lon, b.lat, b.lon);
    const nm = km * 0.539957;
    const brg = computeBearingDeg(a.lat, a.lon, b.lat, b.lon);
    return { km, nm, brg };
  }, [measurePoints]);

  const rightOffsetClass = rightDrawerOpen ? 'right-[338px]' : 'right-2.5';

  return (
    <div
      className={`fixed top-[54px] ${rightOffsetClass} z-20 flex flex-col items-end gap-1.5 transition-all duration-200 pointer-events-auto`}
    >
      <div className="flex items-start gap-1.5">
        {scanNotice && (
          <div className="hud-panel rounded-[2px] px-2 py-1 font-mono-tac text-[9px] text-[#00E5FF] border border-[#00E5FF]/40">
            SCAN · {scanNotice}
          </div>
        )}
        {(measureMode || measureSummary) && (
          <div className="hud-panel rounded-[2px] px-2.5 py-1.5 font-mono-tac text-[9px] flex items-center gap-2">
            {measureSummary ? (
              <>
                <span className="text-[#E59F28] font-medium">
                  {Math.round(measureSummary.km).toLocaleString()} km
                </span>
                <span className="text-[#8FA1B5]">
                  {Math.round(measureSummary.nm).toLocaleString()} NM
                </span>
                <span className="text-[#D8E2EC]">{measureSummary.brg}°</span>
              </>
            ) : (
              <span className="text-[#E59F28]">
                {measurePoints.length === 0 ? 'CLICK ORIGIN PT' : 'CLICK TARGET PT'}
              </span>
            )}
            <button
              type="button"
              onClick={clearMeasure}
              className="text-[#64768A] hover:text-[#D8E2EC]"
              title="Clear Measurement"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <div className="hud-panel rounded-[2px] p-0.5 flex flex-col divide-y divide-[#18212C]/70">
            <ToolTipButton
              onClick={toggleProjection}
              label={projection === 'globe' ? '2D Mercator Map' : '3D Globe View'}
              shortcut="G"
              className={`flex items-center justify-center w-7 h-7 transition-colors ${
                projection === 'globe'
                  ? 'text-[#00D084] bg-white/[0.04]'
                  : 'text-[#64768A] hover:text-[#D8E2EC]'
              }`}
            >
              {projection === 'globe' ? (
                <Globe2 className="w-3.5 h-3.5" />
              ) : (
                <MapIcon className="w-3.5 h-3.5" />
              )}
            </ToolTipButton>

            <ToolTipButton
              onClick={toggleTerminator}
              label="Solar Day/Night Terminator"
              shortcut="T"
              className={`flex items-center justify-center w-7 h-7 transition-colors ${
                showTerminator
                  ? 'text-[#00D084] bg-white/[0.04]'
                  : 'text-[#64768A] hover:text-[#D8E2EC]'
              }`}
            >
              <MoonStar className="w-3.5 h-3.5" />
            </ToolTipButton>

            <ToolTipButton
              onClick={toggleHeatmap}
              label="Traffic Density Heatmap"
              className={`flex items-center justify-center w-7 h-7 transition-colors ${
                showHeatmap
                  ? 'text-[#E5484D] bg-white/[0.06]'
                  : 'text-[#64768A] hover:text-[#D8E2EC]'
              }`}
            >
              <Flame className="w-3.5 h-3.5" />
            </ToolTipButton>

            <ToolTipButton
              onClick={toggle3D}
              label="3D Blueprint Airspace"
              shortcut="V"
              className={`flex flex-col items-center justify-center w-7 h-7 transition-colors ${
                show3D
                  ? 'text-[#00E5FF] bg-[#00E5FF]/15'
                  : 'text-[#64768A] hover:text-[#D8E2EC]'
              }`}
            >
              <Box className="w-3 h-3" />
              <span className="font-mono-tac text-[7px] leading-none mt-0.5">3D</span>
            </ToolTipButton>

            <ToolTipButton
              onClick={toggleGridOverlay}
              label="Coordinate Grid Overlay"
              className={`flex items-center justify-center w-7 h-7 transition-colors ${
                showGridOverlay
                  ? 'text-[#00D084] bg-white/[0.04]'
                  : 'text-[#64768A] hover:text-[#D8E2EC]'
              }`}
            >
              <Grid3X3 className="w-3.5 h-3.5" />
            </ToolTipButton>

            <ToolTipButton
              onClick={toggleMeasureMode}
              label="Measure Distance & Bearing"
              shortcut="L"
              className={`flex items-center justify-center w-7 h-7 transition-colors ${
                measureMode
                  ? 'text-[#E59F28] bg-white/[0.06]'
                  : 'text-[#64768A] hover:text-[#D8E2EC]'
              }`}
            >
              <Ruler className="w-3.5 h-3.5" />
            </ToolTipButton>

            <ToolTipButton
              onClick={() =>
                setWatchZoneDrawRadiusKm(watchZoneDrawRadiusKm !== null ? null : 300)
              }
              label={
                watchZoneDrawRadiusKm !== null
                  ? 'Click Map to Place Watch Zone'
                  : 'Drop Geofence Watch Zone (300km)'
              }
              shortcut={watchZoneDrawRadiusKm !== null ? 'Esc' : undefined}
              className={`flex items-center justify-center w-7 h-7 transition-colors ${
                watchZoneDrawRadiusKm !== null
                  ? 'text-[#FFB020] bg-[#FFB020]/15'
                  : 'text-[#64768A] hover:text-[#D8E2EC]'
              }`}
            >
              <ShieldAlert className="w-3.5 h-3.5" />
            </ToolTipButton>

            <ToolTipButton
              onClick={handleScanSector}
              label={
                scanningSector
                  ? 'Scanning Live ADS-B Sector...'
                  : 'Scan Live ADS-B Traffic at Map Center (250 NM)'
              }
              className={`flex items-center justify-center w-7 h-7 transition-colors ${
                scanningSector
                  ? 'text-[#00E5FF] bg-[#00E5FF]/15 animate-pulse'
                  : 'text-[#64768A] hover:text-[#00E5FF]'
              }`}
            >
              <Radar className="w-3.5 h-3.5" />
            </ToolTipButton>

            <ToolTipButton
              onClick={toggleVignette}
              label="Edge Vignette Overlay"
              className={`flex items-center justify-center w-7 h-7 transition-colors ${
                showVignette ? 'text-[#D8E2EC]' : 'text-[#64768A] hover:text-[#D8E2EC]'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
            </ToolTipButton>
          </div>

          <div className="hud-panel rounded-[2px] p-0.5 flex flex-col divide-y divide-[#18212C]/70">
            <ToolTipButton
              onClick={() =>
                flyTo(
                  viewport.lat,
                  viewport.lon,
                  Math.min(16, viewport.zoom + 1.2),
                  viewport.pitch,
                  viewport.bearing
                )
              }
              label="Zoom In"
              className="flex items-center justify-center w-7 h-7 text-[#64768A] hover:text-[#D8E2EC] transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
            </ToolTipButton>
            <ToolTipButton
              onClick={() =>
                flyTo(
                  viewport.lat,
                  viewport.lon,
                  Math.max(1, viewport.zoom - 1.2),
                  viewport.pitch,
                  viewport.bearing
                )
              }
              label="Zoom Out"
              className="flex items-center justify-center w-7 h-7 text-[#64768A] hover:text-[#D8E2EC] transition-colors"
            >
              <Minus className="w-3.5 h-3.5" />
            </ToolTipButton>
            <ToolTipButton
              onClick={() => flyTo(viewport.lat, viewport.lon, viewport.zoom, 0, 0)}
              label="Align North Up"
              className="flex items-center justify-center w-7 h-7 text-[#64768A] hover:text-[#D8E2EC] transition-colors"
            >
              <Compass className="w-3.5 h-3.5" />
            </ToolTipButton>
            <ToolTipButton
              onClick={toggleAutoRecenter}
              label={autoRecenter ? 'Auto-Recenter Active (8s)' : 'Auto-Recenter on Idle'}
              shortcut="A"
              className={`relative flex items-center justify-center w-7 h-7 transition-colors ${
                autoRecenter
                  ? 'text-[#00D084] bg-[#00D084]/12'
                  : 'text-[#64768A] hover:text-[#D8E2EC]'
              }`}
            >
              <LocateFixed className="w-3.5 h-3.5" />
              {autoRecenter && (
                <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-[#00D084]" />
              )}
            </ToolTipButton>
            <ToolTipButton
              onClick={resetCamera}
              label="Reset Global Camera"
              shortcut="R"
              className="flex items-center justify-center w-7 h-7 text-[#64768A] hover:text-[#D8E2EC] transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </ToolTipButton>
          </div>

          {rangeRings.length > 0 && (
            <ToolTipButton
              onClick={clearRangeRings}
              label="Clear Range Rings"
              className="hud-panel rounded-[2px] px-1.5 py-1 flex items-center justify-center gap-1 text-[9px] font-mono-tac text-[#D8E2EC] hover:border-[#2C3E52]"
            >
              <Layers className="w-2.5 h-2.5 text-[#00D084]" />
              <span>{rangeRings.length}</span>
            </ToolTipButton>
          )}
          {watchZones.length > 0 && (
            <ToolTipButton
              onClick={clearWatchZones}
              label="Clear Watch Zones"
              className="hud-panel rounded-[2px] px-1.5 py-1 flex items-center justify-center gap-1 text-[9px] font-mono-tac text-[#FFB020] hover:border-[#FFB020]/60"
            >
              <ShieldAlert className="w-2.5 h-2.5" />
              <span>{watchZones.length}</span>
            </ToolTipButton>
          )}
        </div>
      </div>
    </div>
  );
});
