import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Hls from 'hls.js';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Camera,
  CarFront,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Crosshair,
  Download,
  ExternalLink,
  Maximize,
  Maximize2,
  Minimize2,
  RefreshCw,
  ScanFace,
  Trash2,
  WifiOff,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { analyzeOpticalVideoFrame, type MlPrediction } from '../../ml/inference';
import { classifyVehicleImageSource } from '../../ml/vehicleClassifier';
import {
  createTrackerState,
  updateVehicleTracks,
  type TrackerState,
  type VehicleTrack,
} from '../../ml/vehicleTracker';
import { useOsintStore } from '../../store/useOsintStore';
import type { TrackedEntity } from '../../types/osint';
import { formatZuluTime } from '../../utils/coordinates';
import { ToolTipButton } from './ToolTipButton';
import { downloadTextFile } from '../../utils/sitrepExport';

type OpticalMode = 'RAW' | 'THERMAL' | 'NVG';

declare global {
  interface Window {
    FaceDetector?: new (opts?: { fastMode?: boolean; maxDetectedFaces?: number }) => {
      detect: (
        source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement
      ) => Promise<Array<{ boundingBox: DOMRectReadOnly }>>;
    };
  }
}

interface Props {
  entity: TrackedEntity;
}

export const OpticalCameraViewer = memo(function OpticalCameraViewer({ entity }: Props) {
  const cam = entity.camera;
  const updateCameraOrientation = useOsintStore((s) => s.updateCameraOrientation);
  const cameras = useOsintStore((s) => s.entitiesByLayer.cameras);
  const offlineCameraIds = useOsintStore((s) => s.offlineCameraIds);
  const markCameraOffline = useOsintStore((s) => s.markCameraOffline);
  const clearCameraOffline = useOsintStore((s) => s.clearCameraOffline);
  const selectEntity = useOsintStore((s) => s.selectEntity);
  const flyTo = useOsintStore((s) => s.flyTo);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fsContainerRef = useRef<HTMLDivElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const workCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const prevLumaRef = useRef<Uint8Array | null>(null);
  const trackerRef = useRef<TrackerState>(createTrackerState());
  const classifyingRef = useRef(false);
  const highlightedTrackIdRef = useRef<string | null>(null);

  const [mode, setMode] = useState<OpticalMode>('RAW');
  const [enhanceHd, setEnhanceHd] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [paused, setPaused] = useState(false);
  const [cvEnabled, setCvEnabled] = useState(true);
  const [autoId, setAutoId] = useState(true);
  const [mlPred, setMlPred] = useState<MlPrediction | null>(null);
  const [faceCount, setFaceCount] = useState(0);
  const [tracks, setTracks] = useState<VehicleTrack[]>([]);
  const [highlightedTrackId, setHighlightedTrackId] = useState<string | null>(null);
  highlightedTrackIdRef.current = highlightedTrackId;
  const [vehLoading, setVehLoading] = useState(false);
  const [vehError, setVehError] = useState<string | null>(null);
  const [zoomLevel, setZoomLevel] = useState(1.0);
  const [panX, setPanX] = useState(0);
  const [panY, setPanY] = useState(0);
  const [isNativeFs, setIsNativeFs] = useState(false);
  const [mediaError, setMediaError] = useState(false);
  const [nativeRes, setNativeRes] = useState<string | null>(null);
  const [videoAspect, setVideoAspect] = useState<number>(16 / 9);

  useEffect(() => {
    setMediaError(false);
    setNativeRes(null);
    setVideoAspect(16 / 9);
    setMlPred(null);
    setFaceCount(0);
    setTracks([]);
    setHighlightedTrackId(null);
    setVehError(null);
    setZoomLevel(1.0);
    setPanX(0);
    setPanY(0);
    prevLumaRef.current = null;
    trackerRef.current = createTrackerState();
    classifyingRef.current = false;
  }, [entity.id]);

  // Attach hls.js to live .m3u8 CCTV stream
  useEffect(() => {
    if (!cam?.hlsUrl || !videoRef.current) return;
    const video = videoRef.current;

    if (Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        liveSyncDurationCount: 3,
        startLevel: -1,
        capLevelToPlayerSize: false,
        abrEwmaDefaultEstimate: 5_000_000,
        maxBufferLength: 20,
        maxMaxBufferLength: 30,
        manifestLoadingTimeOut: 6000,
        manifestLoadingMaxRetry: 2,
        levelLoadingTimeOut: 6000,
        levelLoadingMaxRetry: 2,
      });
      hlsRef.current = hls;
      hls.loadSource(cam.hlsUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        clearCameraOffline(entity.id);
        setPaused(false);
        void video.play().catch(() => {});
      });
      hls.on(Hls.Events.ERROR, (_ev, data) => {
        if (data.fatal) {
          markCameraOffline(entity.id);
          setMediaError(true);
        }
      });
      return () => {
        hlsRef.current = null;
        hls.destroy();
      };
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = cam.hlsUrl;
      void video.play().catch(() => {});
    } else {
      setMediaError(true);
    }
  }, [cam?.hlsUrl, clearCameraOffline, entity.id, expanded, markCameraOffline]);

  const classifyTrack = useCallback(async (track: VehicleTrack) => {
    const video = videoRef.current;
    if (!video || video.readyState < 2 || classifyingRef.current) return;
    classifyingRef.current = true;
    setVehLoading(true);
    setVehError(null);
    try {
      const res = await classifyVehicleImageSource(video, track.cropRect);
      track.classification = {
        vehicleType: res.vehicleType.predictedLabel,
        typeConf: res.vehicleType.confidence,
        makeModel: res.vehicleMakeModel.predictedLabel,
        modelConf: res.vehicleMakeModel.confidence,
        topTypes: res.top3Types,
      };
      track.lastClassifiedAt = Date.now();
      setTracks([...trackerRef.current.tracks]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Frame capture blocked';
      setVehError(
        msg.toLowerCase().includes('taint') || msg.toLowerCase().includes('security')
          ? 'STREAM CORS RESTRICTED — USE VEH-ML TAB'
          : msg
      );
    } finally {
      classifyingRef.current = false;
      setVehLoading(false);
    }
  }, []);

  // Real-time Connected-Component Multi-Vehicle Tracker + BW-OPTICAL-MLP + Auto ONNX Queue
  useEffect(() => {
    const overlay = overlayCanvasRef.current;
    if (!cvEnabled || !overlay) {
      if (overlay) {
        const ctx = overlay.getContext('2d');
        ctx?.clearRect(0, 0, overlay.width, overlay.height);
      }
      return;
    }

    if (!workCanvasRef.current || workCanvasRef.current.width !== 240) {
      const c = document.createElement('canvas');
      c.width = 240;
      c.height = 140;
      workCanvasRef.current = c;
    }

    const faceDetector =
      typeof window.FaceDetector === 'function'
        ? new window.FaceDetector({ fastMode: true, maxDetectedFaces: 8 })
        : null;

    let cancelled = false;
    let lastAutoIdAt = 0;
    let lastVideoTime = -1;
    let lastOpticalAt = 0;
    let lastTrackSyncAt = 0;
    let lastConfirmedCount = -1;

    const scanFrame = async () => {
      if (cancelled || !overlay || !workCanvasRef.current) return;
      const video = videoRef.current;
      if (!video || video.readyState < 2 || video.paused || video.videoWidth === 0) return;
      if (video.currentTime === lastVideoTime) return;
      lastVideoTime = video.currentTime;

      const work = workCanvasRef.current;
      const wCtx = work.getContext('2d', { willReadFrequently: true });
      const oCtx = overlay.getContext('2d');
      if (!wCtx || !oCtx) return;

      try {
        wCtx.drawImage(video, 0, 0, work.width, work.height);
        const imgData = wCtx.getImageData(0, 0, work.width, work.height).data;

        const now = Date.now();
        if (now - lastOpticalAt > 480) {
          lastOpticalAt = now;
          const analysis = analyzeOpticalVideoFrame(
            imgData,
            prevLumaRef.current,
            work.width,
            work.height
          );
          prevLumaRef.current = analysis.currLuma;
          if (!cancelled) setMlPred(analysis.prediction);
        }

        const updatedTracks = updateVehicleTracks(
          trackerRef.current,
          imgData,
          work.width,
          work.height,
          now
        );

        let faces: Array<{ boundingBox: DOMRectReadOnly }> = [];
        if (faceDetector) {
          faces = await faceDetector.detect(work);
        }

        if (cancelled) return;
        const confirmedCount = updatedTracks.filter((t) => t.confirmed).length;
        if (now - lastTrackSyncAt > 650 || confirmedCount !== lastConfirmedCount) {
          lastTrackSyncAt = now;
          lastConfirmedCount = confirmedCount;
          setFaceCount(faces.length);
          setTracks([...updatedTracks]);
        }

        oCtx.clearRect(0, 0, overlay.width, overlay.height);

        // Draw tactical corner-bracket bounding boxes ONLY for confirmed translating vehicles (max 6)
        const activeConfirmed = updatedTracks.filter((t) => t.active && t.confirmed).slice(0, 6);
        for (const t of activeConfirmed) {
          const bx = t.xRatio * overlay.width;
          const by = t.yRatio * overlay.height;
          const bw = Math.max(18, t.wRatio * overlay.width);
          const bh = Math.max(14, t.hRatio * overlay.height);
          const isHi = highlightedTrackIdRef.current === t.id;
          const color = isHi
            ? '#E59F28'
            : t.classification
              ? '#00D084'
              : '#38BDF8';

          const tick = Math.min(7, bw * 0.28, bh * 0.28);
          oCtx.strokeStyle = color;
          oCtx.lineWidth = isHi ? 2 : 1.35;

          // Subtle box fill when highlighted
          if (isHi) {
            oCtx.fillStyle = 'rgba(229, 159, 40, 0.14)';
            oCtx.fillRect(bx, by, bw, bh);
          }

          // Four tactical corner ticks
          oCtx.beginPath();
          oCtx.moveTo(bx, by + tick);
          oCtx.lineTo(bx, by);
          oCtx.lineTo(bx + tick, by);
          oCtx.moveTo(bx + bw - tick, by);
          oCtx.lineTo(bx + bw, by);
          oCtx.lineTo(bx + bw, by + tick);
          oCtx.moveTo(bx, by + bh - tick);
          oCtx.lineTo(bx, by + bh);
          oCtx.lineTo(bx + tick, by + bh);
          oCtx.moveTo(bx + bw - tick, by + bh);
          oCtx.lineTo(bx + bw, by + bh);
          oCtx.lineTo(bx + bw, by + bh - tick);
          oCtx.stroke();

          // Velocity vector tail from centroid
          const cxPx = t.cx * overlay.width;
          const cyPx = t.cy * overlay.height;
          oCtx.beginPath();
          oCtx.moveTo(cxPx, cyPx);
          oCtx.lineTo(cxPx + t.vx * overlay.width * 2.4, cyPx + t.vy * overlay.height * 2.4);
          oCtx.strokeStyle = 'rgba(216, 226, 236, 0.65)';
          oCtx.lineWidth = 1;
          oCtx.stroke();

          // Compact clamped track label pill (never spills outside canvas right edge)
          const typeShort = t.classification
            ? t.classification.vehicleType.split('/')[0].trim().toUpperCase()
            : null;
          const label = typeShort
            ? `${t.id} ${typeShort} ${Math.round((t.classification?.typeConf ?? 0) * 100)}%`
            : `${t.id} ${t.flowLabel}`;
          oCtx.font = '8px JetBrains Mono, monospace';
          const tw = oCtx.measureText(label).width + 6;
          const lx = Math.max(2, Math.min(bx, overlay.width - tw - 2));
          const ly = Math.max(12, by - 2);
          oCtx.fillStyle = 'rgba(6, 9, 13, 0.86)';
          oCtx.fillRect(lx, ly - 9, tw, 10);
          oCtx.fillStyle = color;
          oCtx.fillText(label, lx + 3, ly - 1);
        }

        // Draw anonymous FaceDetector boxes if any
        faces.forEach((f, idx) => {
          const bx = (f.boundingBox.x / work.width) * overlay.width;
          const by = (f.boundingBox.y / work.height) * overlay.height;
          const bw = (f.boundingBox.width / work.width) * overlay.width;
          const bh = (f.boundingBox.height / work.height) * overlay.height;
          oCtx.strokeStyle = '#00D084';
          oCtx.lineWidth = 1.5;
          oCtx.strokeRect(bx, by, bw, bh);
          oCtx.fillStyle = '#00D084';
          oCtx.font = '8px JetBrains Mono, monospace';
          oCtx.fillText(`SUBJ-${idx + 1}`, bx + 2, Math.max(9, by - 2));
        });

        // Auto-queue next unclassified confirmed vehicle track in background Web Worker
        if (autoId && !classifyingRef.current && now - lastAutoIdAt > 1350) {
          const candidate = updatedTracks.find(
            (t) =>
              t.active &&
              t.confirmed &&
              t.areaRatio >= 0.0014 &&
              (!t.classification || now - (t.lastClassifiedAt ?? 0) > 12000)
          );
          if (candidate) {
            lastAutoIdAt = now;
            void classifyTrack(candidate);
          }
        }
      } catch {
        // Ignore transient CORS/decode errors
      }
    };

    const timer = window.setInterval(() => {
      void scanFrame();
    }, 150);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [autoId, classifyTrack, cvEnabled]);

  const stepPanTilt = useCallback(
    (dx: number, dy: number, dAz: number, dEl: number) => {
      setPanX((x) => Math.max(-180, Math.min(180, x + dx)));
      setPanY((y) => Math.max(-110, Math.min(110, y + dy)));
      const nextEl = Math.max(-45, Math.min(45, (cam?.elevationDeg ?? -6) + dEl));
      updateCameraOrientation(entity.id, entity.heading + dAz, nextEl);
    },
    [cam?.elevationDeg, entity.heading, entity.id, updateCameraOrientation]
  );

  const resetView = useCallback(() => {
    setZoomLevel(1.0);
    setPanX(0);
    setPanY(0);
  }, []);

  const toggleNativeFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        return;
      }
      if (!expanded) {
        setExpanded(true);
        window.setTimeout(() => {
          void fsContainerRef.current?.requestFullscreen?.().catch(() => {});
        }, 40);
      } else {
        await fsContainerRef.current?.requestFullscreen?.();
      }
    } catch {
      // Fallback safely to viewport fullscreen portal
      setExpanded((e) => !e);
    }
  }, [expanded]);

  const captureSnapshot = useCallback(() => {
    const video = videoRef.current;
    if (!video || video.readyState < 2 || video.videoWidth <= 0) return;
    const out = document.createElement('canvas');
    out.width = video.videoWidth;
    out.height = video.videoHeight;
    const ctx = out.getContext('2d');
    if (!ctx) return;
    try {
      ctx.drawImage(video, 0, 0, out.width, out.height);
      if (overlayCanvasRef.current && cvEnabled) {
        ctx.drawImage(overlayCanvasRef.current, 0, 0, out.width, out.height);
      }
      ctx.fillStyle = 'rgba(6, 9, 13, 0.8)';
      ctx.fillRect(0, out.height - 24, out.width, 24);
      ctx.fillStyle = '#D8E2EC';
      ctx.font = '12px JetBrains Mono, monospace';
      ctx.fillText(
        `BLACKWIRE // ${entity.callsign} // ${formatZuluTime(new Date())}`,
        10,
        out.height - 8
      );
      const dataUrl = out.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `blackwire-${entity.callsign.toLowerCase()}-${Date.now()}.png`;
      a.click();
    } catch {
      setVehError('STREAM CORS RESTRICTED FOR PNG SNAPSHOT');
    }
  }, [cvEnabled, entity.callsign]);

  const exportVehicleCsv = useCallback(() => {
    const confirmed = trackerRef.current.tracks.filter((t) => t.confirmed);
    if (confirmed.length === 0) return;
    const rows = [
      'track_id,status,flow,vehicle_type,type_confidence,make_model,model_confidence,first_seen_utc,last_seen_utc',
      ...confirmed.map((t) =>
        [
          t.id,
          t.active ? 'ACTIVE' : 'EXITED',
          t.flowLabel,
          `"${t.classification?.vehicleType ?? 'UNCLASSIFIED'}"`,
          t.classification ? (t.classification.typeConf * 100).toFixed(1) : '',
          `"${t.classification?.makeModel ?? ''}"`,
          t.classification ? (t.classification.modelConf * 100).toFixed(1) : '',
          new Date(t.firstSeenAt).toISOString(),
          new Date(t.lastSeenAt).toISOString(),
        ].join(',')
      ),
    ];
    downloadTextFile(
      `blackwire-vehicles-${entity.callsign.toLowerCase()}-${Date.now()}.csv`,
      rows.join('\n'),
      'text/csv;charset=utf-8'
    );
  }, [entity.callsign]);

  useEffect(() => {
    const onFsChange = () => {
      setIsNativeFs(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const stepCamera = useCallback(
    (dir: -1 | 1) => {
      if (cameras.length < 2) return;
      const idx = cameras.findIndex((c) => c.id === entity.id);
      const start = idx === -1 ? 0 : idx;
      let target: TrackedEntity | undefined;
      for (let step = 1; step <= cameras.length; step++) {
        const candidate = cameras[(start + dir * step + cameras.length * 2) % cameras.length];
        if (candidate && !offlineCameraIds[candidate.id]) {
          target = candidate;
          break;
        }
      }
      if (!target) {
        target = cameras[(start + dir + cameras.length) % cameras.length];
      }
      if (target) {
        selectEntity(target.id);
        flyTo(target.lat, target.lon, 7.2, 22, 0);
      }
    },
    [cameras, entity.id, flyTo, offlineCameraIds, selectEntity]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);
      if (isInput || e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === 'Escape' && expanded) {
        e.preventDefault();
        e.stopPropagation();
        if (document.fullscreenElement) {
          void document.exitFullscreen().catch(() => {});
        }
        setExpanded(false);
        return;
      }
      if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        void toggleNativeFullscreen();
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        stepPanTilt(24, 0, -10, 0);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        stepPanTilt(-24, 0, 10, 0);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        stepPanTilt(0, 20, 0, 4);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        stepPanTilt(0, -20, 0, -4);
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        setZoomLevel((z) => Math.min(5.0, Number((z + 0.3).toFixed(1))));
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        setZoomLevel((z) => Math.max(1.0, Number((z - 0.3).toFixed(1))));
      } else if (e.key === '0' || e.key.toLowerCase() === 'c') {
        e.preventDefault();
        resetView();
      } else if (e.key === '[') {
        e.preventDefault();
        stepCamera(-1);
      } else if (e.key === ']') {
        e.preventDefault();
        stepCamera(1);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [expanded, resetView, stepCamera, stepPanTilt, toggleNativeFullscreen]);

  if (!cam) return null;

  const sharpenFilter = enhanceHd ? 'contrast(1.08) saturate(1.12) brightness(1.03) ' : '';
  const modeFilter =
    mode === 'THERMAL'
      ? 'hue-rotate(185deg) contrast(1.45) saturate(1.9)'
      : mode === 'NVG'
        ? 'sepia(1) hue-rotate(78deg) saturate(2.4) contrast(1.25)'
        : '';
  const filterCss = `${sharpenFilter}${modeFilter}`.trim() || 'none';
  const transformCss = `translate(${panX}px, ${panY}px) scale(${zoomLevel})`;

  const predColor =
    mlPred?.predictedIndex === 3
      ? 'text-[#E5484D]'
      : mlPred?.predictedIndex === 2
        ? 'text-[#E59F28]'
        : 'text-[#00D084]';

  const viewerContent = (
    <div
      ref={fsContainerRef}
      className={`border border-[#18212C] bg-[#06090D] overflow-hidden flex flex-col ${
        expanded ? 'w-full h-full rounded-none' : 'w-full rounded-[2px]'
      }`}
    >
      {/* Optical Feed Header */}
      <div className="px-2.5 py-1.5 border-b border-[#18212C] flex items-center justify-between bg-[#090D12] gap-1 shrink-0">
        <div className="flex items-center gap-1.5 font-mono-tac text-[10px] text-[#D8E2EC] min-w-0">
          <span className="w-1.5 h-1.5 rounded-full bg-[#00D084] shrink-0" />
          <Camera className="w-3 h-3 text-[#64768A] shrink-0" />
          <span className="truncate">{cam.streamLabel}</span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setEnhanceHd((v) => !v)}
            title="Toggle Clarity Pass"
            className={`px-1 py-0.5 rounded-[2px] font-mono-tac text-[8px] border transition-colors ${
              enhanceHd
                ? 'border-[#2C3E52] bg-white/[0.06] text-[#00D084]'
                : 'border-transparent text-[#64768A] hover:text-[#D8E2EC]'
            }`}
          >
            HD+
          </button>

          <button
            type="button"
            onClick={() => setCvEnabled((v) => !v)}
            title="Toggle Live ML Optical Inference + Multi-Vehicle Tracker"
            className={`px-1 py-0.5 rounded-[2px] font-mono-tac text-[8px] border flex items-center gap-0.5 transition-colors ${
              cvEnabled
                ? 'border-[#38BDF8]/60 bg-[#38BDF8]/15 text-[#38BDF8]'
                : 'border-transparent text-[#64768A] hover:text-[#D8E2EC]'
            }`}
          >
            <ScanFace className="w-2.5 h-2.5" />
            <span>ML</span>
          </button>

          {(['RAW', 'THERMAL', 'NVG'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={`px-1 py-0.5 rounded-[2px] font-mono-tac text-[8px] border transition-colors ${
                mode === m
                  ? 'border-[#2C3E52] bg-white/[0.06] text-[#D8E2EC]'
                  : 'border-transparent text-[#64768A] hover:text-[#D8E2EC]'
              }`}
            >
              {m}
            </button>
          ))}

          <button
            type="button"
            onClick={() => setExpanded((e) => !e)}
            title={expanded ? 'Dock Camera View' : 'Theater Full-Viewport View'}
            className="p-0.5 text-[#8FA1B5] hover:text-[#00D084]"
          >
            {expanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            onClick={() => void toggleNativeFullscreen()}
            title={isNativeFs ? 'Exit Fullscreen (F)' : 'True Fullscreen (F)'}
            className="p-0.5 text-[#8FA1B5] hover:text-[#38BDF8]"
          >
            <Maximize className="w-3.5 h-3.5" />
          </button>

          {expanded && (
            <button
              type="button"
              onClick={() => {
                if (document.fullscreenElement) {
                  void document.exitFullscreen().catch(() => {});
                }
                setExpanded(false);
              }}
              className="p-0.5 text-[#64768A] hover:text-[#D8E2EC]"
              title="Close (Esc)"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Pure Live HLS Video Viewport (with mouse-wheel zoom + synchronized ML box transform) */}
      <div
        onWheel={(e) => {
          e.preventDefault();
          const delta = e.deltaY < 0 ? 0.25 : -0.25;
          setZoomLevel((z) =>
            Math.max(1.0, Math.min(5.0, Number((z + delta).toFixed(2))))
          );
        }}
        className={`relative w-full bg-[#020408] overflow-hidden flex items-center justify-center ${
          expanded ? 'flex-1 min-h-[340px]' : 'h-48'
        }`}
      >
        {mediaError ? (
          <div className="flex flex-col items-center justify-center text-center px-4 gap-2">
            <WifiOff className="w-6 h-6 text-[#E5484D]" />
            <div className="font-mono-tac text-[10px] text-[#D8E2EC]">
              LIVE STREAM OFFLINE OR UNREACHABLE
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  clearCameraOffline(entity.id);
                  setMediaError(false);
                  hlsRef.current?.loadSource(cam.hlsUrl);
                }}
                className="px-2 py-1 rounded-[2px] border border-[#2C3E52] bg-[#090D12] font-mono-tac text-[9px] text-[#D8E2EC] hover:border-[#00D084]"
              >
                RECONNECT
              </button>
              <button
                type="button"
                onClick={() => stepCamera(1)}
                className="px-2 py-1 rounded-[2px] border border-[#00D084]/50 bg-[#00D084]/15 font-mono-tac text-[9px] text-[#00D084] hover:bg-[#00D084]/25"
              >
                NEXT LIVE FEED
              </button>
            </div>
          </div>
        ) : (
          <div
            className={`relative transition-transform duration-150 ${
              expanded ? 'h-full max-w-full mx-auto' : 'w-full h-full'
            }`}
            style={{
              ...(expanded ? { aspectRatio: String(videoAspect) } : {}),
              transform: transformCss,
            }}
          >
            <video
              ref={videoRef}
              key={`${cam.hlsUrl}-${expanded}`}
              crossOrigin="anonymous"
              autoPlay
              muted
              playsInline
              disablePictureInPicture
              controlsList="nodownload noplaybackrate"
              onLoadedMetadata={(ev) => {
                const v = ev.currentTarget;
                if (v.videoWidth && v.videoHeight) {
                  setNativeRes(`${v.videoWidth}×${v.videoHeight}`);
                  setVideoAspect(v.videoWidth / v.videoHeight);
                }
              }}
              onError={() => {
                markCameraOffline(entity.id);
                setMediaError(true);
              }}
              className={`w-full h-full ${expanded ? 'object-fill' : 'object-cover'}`}
              style={{ filter: filterCss }}
            />

            {/* Synchronized ML Overlay Canvas */}
            <canvas
              ref={overlayCanvasRef}
              width={expanded ? 1280 : 320}
              height={expanded ? 720 : 192}
              className="absolute inset-0 w-full h-full pointer-events-none"
            />
          </div>
        )}

        {/* Top / Bottom Overlay Readout */}
        <div className="absolute top-1.5 left-2 right-2 flex items-center justify-between font-mono-tac text-[9px] text-[#D8E2EC] pointer-events-none bg-[#06090D]/75 px-1.5 py-0.5 rounded-[2px]">
          <span className="truncate">{entity.callsign}</span>
          <span className="text-[#00D084] shrink-0">{formatZuluTime(new Date())}</span>
        </div>

        <div className="absolute bottom-1.5 left-2 right-2 flex items-center justify-between font-mono-tac text-[9px] pointer-events-none bg-[#06090D]/75 px-1.5 py-0.5 rounded-[2px]">
          <span className="text-[#8FA1B5]">
            AZ {Math.round(entity.heading)}° · EL {cam.elevationDeg}° · {zoomLevel.toFixed(1)}x
          </span>
          <span className="text-[#00D084]">
            LIVE HLS{nativeRes ? ` · ${nativeRes}` : ''}
          </span>
        </div>
      </div>

      {/* Live Trained ML Model Readout Bar */}
      {cvEnabled && (
        <div className="px-2.5 py-1.5 border-t border-[#18212C] bg-[#06090D] font-mono-tac text-[9px] space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1 text-[#64768A]">
              <Cpu className="w-2.5 h-2.5 text-[#38BDF8]" />
              <span>{mlPred ? mlPred.modelName : 'BW-OPTICAL-MLP-v1'}</span>
            </span>
            {mlPred ? (
              <span className={`${predColor} font-medium`}>
                {mlPred.predictedLabel} ({Math.round(mlPred.confidence * 100)}%)
              </span>
            ) : (
              <span className="text-[#64768A]">SAMPLING FRAMES...</span>
            )}
          </div>
          {mlPred && (
            <div className="flex items-center justify-between text-[8px] text-[#64768A] gap-1">
              <span>
                {faceCount > 0 ? `SUBJ:${faceCount} · ` : ''}ACTIVE{' '}
                <span className="text-[#00D084]">
                  {tracks.filter((t) => t.active && t.confirmed).length}
                </span>{' '}
                · LOG{' '}
                <span className="text-[#D8E2EC]">
                  {tracks.filter((t) => t.confirmed).length}
                </span>
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setAutoId((v) => !v)}
                  className={`px-1.5 py-0.5 rounded-[2px] border text-[8px] ${
                    autoId
                      ? 'border-[#00D084]/50 bg-[#00D084]/15 text-[#00D084]'
                      : 'border-[#2C3E52] text-[#64768A]'
                  }`}
                >
                  AUTO-ID
                </button>
                <button
                  type="button"
                  disabled={vehLoading}
                  onClick={() => {
                    const nextTarget =
                      tracks.find((t) => t.active && t.confirmed && !t.classification) ??
                      tracks.find((t) => t.active && t.confirmed);
                    if (nextTarget) {
                      void classifyTrack(nextTarget);
                    }
                  }}
                  className="px-1.5 py-0.5 rounded-[2px] border border-[#2C3E52] bg-[#090D12] hover:border-[#00D084] text-[#D8E2EC] flex items-center gap-1"
                >
                  <CarFront className="w-2.5 h-2.5 text-[#00D084]" />
                  <span>{vehLoading ? 'ID...' : 'ID NEXT'}</span>
                </button>
                {tracks.some((t) => t.confirmed) && (
                  <>
                    <button
                      type="button"
                      title="Export Tracked Vehicles CSV"
                      onClick={exportVehicleCsv}
                      className="px-1.5 py-0.5 rounded-[2px] border border-[#18212C] hover:border-[#38BDF8] text-[#8FA1B5] hover:text-[#38BDF8] flex items-center gap-0.5 text-[8px]"
                    >
                      <Download className="w-2.5 h-2.5" />
                      <span>CSV</span>
                    </button>
                    <button
                      type="button"
                      title="Clear Track Log"
                      onClick={() => {
                        trackerRef.current.tracks = [];
                        setTracks([]);
                      }}
                      className="p-0.5 rounded-[2px] border border-[#18212C] hover:border-[#E5484D] text-[#64768A] hover:text-[#E5484D]"
                    >
                      <Trash2 className="w-2.5 h-2.5" />
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          {/* Type Tally Chips */}
          {tracks.some((t) => t.classification) && (
            <div className="flex flex-wrap gap-1 pt-0.5">
              {Object.entries(
                tracks.reduce<Record<string, number>>((acc, t) => {
                  const lbl = t.classification?.vehicleType;
                  if (lbl) acc[lbl] = (acc[lbl] ?? 0) + 1;
                  return acc;
                }, {})
              ).map(([lbl, cnt]) => (
                <span
                  key={lbl}
                  className="px-1.5 py-0.5 rounded-[2px] bg-[#090D12] border border-[#18212C] text-[8px] text-[#38BDF8]"
                >
                  {lbl.toUpperCase()} · {cnt}
                </span>
              ))}
            </div>
          )}

          {/* Live Multi-Vehicle Track Table */}
          {tracks.filter((t) => t.confirmed).length > 0 && (
            <div className="max-h-36 overflow-y-auto divide-y divide-[#18212C]/80 border border-[#18212C] rounded-[2px] bg-[#090D12]">
              {tracks
                .filter((t) => t.confirmed)
                .map((t) => {
                  const isHi = highlightedTrackId === t.id;
                  return (
                    <div
                      key={t.id}
                      onMouseEnter={() => setHighlightedTrackId(t.id)}
                      onMouseLeave={() => setHighlightedTrackId(null)}
                      onClick={() => void classifyTrack(t)}
                      title="Click to re-classify vehicle crop"
                      className={`px-2 py-1 flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                        isHi ? 'bg-white/[0.06]' : 'hover:bg-white/[0.03]'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                            t.active ? 'bg-[#00D084]' : 'bg-[#64768A]'
                          }`}
                        />
                        <span className="text-[8px] text-[#D8E2EC] font-semibold shrink-0">
                          {t.id}
                        </span>
                        <span
                          className={`text-[8px] truncate ${
                            t.classification ? 'text-[#00D084]' : 'text-[#8FA1B5]'
                          }`}
                        >
                          {t.classification
                            ? `${t.classification.vehicleType} (${Math.round(t.classification.typeConf * 100)}%)`
                            : t.flowLabel}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0 text-[8px]">
                        {t.classification ? (
                          <span className="text-[#38BDF8] truncate max-w-[95px]">
                            {t.classification.makeModel}
                          </span>
                        ) : (
                          <span className="text-[#64768A]">QUEUED</span>
                        )}
                      </div>
                    </div>
                  );
                })}
            </div>
          )}

          {vehError && (
            <div className="pt-0.5 text-[8px] text-[#E59F28] truncate">{vehError}</div>
          )}
        </div>
      )}

      {/* Arrow-Key PTZ Controls */}
      <div className="px-2 py-1.5 border-t border-[#18212C] bg-[#090D12] space-y-1.5">
        <div className="flex items-center justify-between gap-1">
          <div className="flex items-center gap-0.5">
            <ToolTipButton
              onClick={() => stepPanTilt(24, 0, -10, 0)}
              label="Pan Left"
              shortcut="←"
              side="top-start"
              className="p-1 rounded-[2px] border border-[#18212C] hover:border-[#2C3E52] text-[#8FA1B5] hover:text-[#D8E2EC]"
            >
              <ArrowLeft className="w-3 h-3" />
            </ToolTipButton>
            <ToolTipButton
              onClick={() => stepPanTilt(0, 20, 0, 4)}
              label="Tilt Up"
              shortcut="↑"
              side="top"
              className="p-1 rounded-[2px] border border-[#18212C] hover:border-[#2C3E52] text-[#8FA1B5] hover:text-[#D8E2EC]"
            >
              <ArrowUp className="w-3 h-3" />
            </ToolTipButton>
            <ToolTipButton
              onClick={() => stepPanTilt(0, -20, 0, -4)}
              label="Tilt Down"
              shortcut="↓"
              side="top"
              className="p-1 rounded-[2px] border border-[#18212C] hover:border-[#2C3E52] text-[#8FA1B5] hover:text-[#D8E2EC]"
            >
              <ArrowDown className="w-3 h-3" />
            </ToolTipButton>
            <ToolTipButton
              onClick={() => stepPanTilt(-24, 0, 10, 0)}
              label="Pan Right"
              shortcut="→"
              side="top"
              className="p-1 rounded-[2px] border border-[#18212C] hover:border-[#2C3E52] text-[#8FA1B5] hover:text-[#D8E2EC]"
            >
              <ArrowRight className="w-3 h-3" />
            </ToolTipButton>
            <ToolTipButton
              onClick={resetView}
              label="Center Optical View"
              shortcut="C"
              side="top"
              className="p-1 rounded-[2px] border border-[#18212C] hover:border-[#2C3E52] text-[#8FA1B5] hover:text-[#D8E2EC]"
            >
              <Crosshair className="w-3 h-3" />
            </ToolTipButton>
            <ToolTipButton
              onClick={() => setZoomLevel((z) => Math.min(5.0, Number((z + 0.3).toFixed(1))))}
              label="Optical Zoom In"
              shortcut="+"
              side="top"
              className="p-1 rounded-[2px] border border-[#18212C] hover:border-[#2C3E52] text-[#8FA1B5] hover:text-[#D8E2EC]"
            >
              <ZoomIn className="w-3 h-3" />
            </ToolTipButton>
            <ToolTipButton
              onClick={() => setZoomLevel((z) => Math.max(1.0, Number((z - 0.3).toFixed(1))))}
              label="Optical Zoom Out"
              shortcut="-"
              side="top"
              className="p-1 rounded-[2px] border border-[#18212C] hover:border-[#2C3E52] text-[#8FA1B5] hover:text-[#D8E2EC]"
            >
              <ZoomOut className="w-3 h-3" />
            </ToolTipButton>
          </div>

          <div className="flex items-center gap-1">
            <ToolTipButton
              onClick={() => stepCamera(-1)}
              label="Previous Camera"
              shortcut="["
              side="top-end"
              className="p-1 rounded-[2px] border border-[#18212C] hover:border-[#2C3E52] text-[#8FA1B5] hover:text-[#D8E2EC]"
            >
              <ChevronLeft className="w-3 h-3" />
            </ToolTipButton>
            <ToolTipButton
              onClick={() => stepCamera(1)}
              label="Next Camera"
              shortcut="]"
              side="top-end"
              className="p-1 rounded-[2px] border border-[#18212C] hover:border-[#2C3E52] text-[#8FA1B5] hover:text-[#D8E2EC]"
            >
              <ChevronRight className="w-3 h-3" />
            </ToolTipButton>
          </div>
        </div>

        <div className="flex items-center justify-between gap-1.5 font-mono-tac text-[9px]">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setMediaError(false);
                if (videoRef.current && hlsRef.current?.liveSyncPosition) {
                  videoRef.current.currentTime = hlsRef.current.liveSyncPosition;
                  void videoRef.current.play().catch(() => {});
                  setPaused(false);
                }
              }}
              className="px-1.5 py-0.5 rounded-[2px] border border-[#18212C] hover:border-[#2C3E52] text-[#8FA1B5] hover:text-[#00D084] flex items-center gap-1"
            >
              <RefreshCw className="w-2.5 h-2.5" />
              <span>LIVE EDGE</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const v = videoRef.current;
                if (!v) return;
                if (v.paused) {
                  void v.play().catch(() => {});
                  setPaused(false);
                } else {
                  v.pause();
                  setPaused(true);
                }
              }}
              className="px-1.5 py-0.5 rounded-[2px] border border-[#18212C] hover:border-[#2C3E52] text-[#8FA1B5] hover:text-[#D8E2EC]"
            >
              {paused ? 'PLAY' : 'PAUSE'}
            </button>

            <button
              type="button"
              onClick={captureSnapshot}
              title="Download Annotated Frame Snapshot (.png)"
              className="px-1.5 py-0.5 rounded-[2px] border border-[#18212C] hover:border-[#38BDF8] text-[#8FA1B5] hover:text-[#38BDF8] flex items-center gap-1"
            >
              <Download className="w-2.5 h-2.5" />
              <span>SNAP</span>
            </button>
          </div>

          {cam.externalPortalUrl && (
            <a
              href={cam.externalPortalUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="px-1.5 py-0.5 rounded-[2px] border border-[#18212C] hover:border-[#2C3E52] text-[#8FA1B5] hover:text-[#D8E2EC] flex items-center gap-1"
            >
              <span>SOURCE</span>
              <ExternalLink className="w-2.5 h-2.5" />
            </a>
          )}
        </div>
      </div>
    </div>
  );

  if (expanded) {
    return createPortal(
      <div
        onClick={() => {
          if (document.fullscreenElement) {
            void document.exitFullscreen().catch(() => {});
          }
          setExpanded(false);
        }}
        className="fixed inset-0 z-[100] bg-[#030508] flex flex-col"
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="w-full h-full flex flex-col"
        >
          {viewerContent}
        </div>
      </div>,
      document.body
    );
  }

  return viewerContent;
});
