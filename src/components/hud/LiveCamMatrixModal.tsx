import { memo, useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import { Cpu, Crosshair, Grid2X2, Pause, Play, RefreshCw, X } from 'lucide-react';
import { analyzeOpticalVideoFrame, type MlPrediction } from '../../ml/inference';
import { useOsintStore } from '../../store/useOsintStore';
import type { TrackedEntity } from '../../types/osint';
import { formatZuluTime } from '../../utils/coordinates';

interface QuadTileProps {
  entity: TrackedEntity;
  onFocusCamera: (cam: TrackedEntity) => void;
}

const QuadCamTile = memo(function QuadCamTile({ entity, onFocusCamera }: QuadTileProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const workCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const prevLumaRef = useRef<Uint8Array | null>(null);

  const [mlPred, setMlPred] = useState<MlPrediction | null>(null);
  const [nativeRes, setNativeRes] = useState<string | null>(null);
  const [error, setError] = useState(false);

  const hlsUrl = entity.camera?.hlsUrl;

  useEffect(() => {
    if (!hlsUrl || !videoRef.current) return;
    const video = videoRef.current;
    setError(false);
    setNativeRes(null);

    if (Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: true,
        liveSyncDurationCount: 2,
        startLevel: -1,
        capLevelToPlayerSize: false,
        maxBufferLength: 12,
        manifestLoadingTimeOut: 5500,
        manifestLoadingMaxRetry: 1,
        levelLoadingTimeOut: 5500,
        levelLoadingMaxRetry: 1,
      });
      hls.loadSource(hlsUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, (_ev, data) => {
        if (data.levels.length > 0) hls.currentLevel = data.levels.length - 1;
        void video.play().catch(() => {});
      });
      hls.on(Hls.Events.ERROR, (_ev, data) => {
        if (data.fatal) {
          useOsintStore.getState().markCameraOffline(entity.id);
          setError(true);
        }
      });
      return () => hls.destroy();
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = hlsUrl;
      void video.play().catch(() => {});
    }
  }, [hlsUrl]);

  // Run BW-OPTICAL-MLP-v1 frame inference every 900ms per feed
  useEffect(() => {
    if (!workCanvasRef.current) {
      const c = document.createElement('canvas');
      c.width = 128;
      c.height = 72;
      workCanvasRef.current = c;
    }

    const timer = window.setInterval(() => {
      const video = videoRef.current;
      const work = workCanvasRef.current;
      if (!video || !work || video.readyState < 2 || video.paused) return;
      const ctx = work.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;

      try {
        ctx.drawImage(video, 0, 0, work.width, work.height);
        const rgba = ctx.getImageData(0, 0, work.width, work.height).data;
        const res = analyzeOpticalVideoFrame(
          rgba,
          prevLumaRef.current,
          work.width,
          work.height
        );
        prevLumaRef.current = res.currLuma;
        setMlPred(res.prediction);
      } catch {
        // Ignore transient frame access error
      }
    }, 900);

    return () => window.clearInterval(timer);
  }, []);

  const predColor =
    mlPred?.predictedIndex === 3
      ? 'text-[#E5484D]'
      : mlPred?.predictedIndex === 2
        ? 'text-[#E59F28]'
        : 'text-[#00D084]';

  return (
    <div className="relative bg-[#04070B] border border-[#18212C] rounded-[2px] overflow-hidden flex flex-col">
      <div className="px-2.5 py-1 bg-[#090D12] border-b border-[#18212C] flex items-center justify-between gap-2 font-mono-tac text-[9px]">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="w-1.5 h-1.5 rounded-full bg-[#00D084] shrink-0" />
          <span className="text-[#D8E2EC] font-medium truncate">{entity.callsign}</span>
          <span className="text-[#64768A] truncate hidden sm:inline">
            {entity.metadata.country as string}
          </span>
        </div>
        <button
          type="button"
          onClick={() => onFocusCamera(entity)}
          className="text-[#38BDF8] hover:underline flex items-center gap-1 shrink-0"
          title="Locate on Map & Open Dossier"
        >
          <Crosshair className="w-2.5 h-2.5" />
          <span>LOCK</span>
        </button>
      </div>

      <div className="relative flex-1 min-h-[190px] bg-[#020408] flex items-center justify-center">
        {error ? (
          <div className="font-mono-tac text-[10px] text-[#E5484D]">STREAM OFFLINE</div>
        ) : (
          <video
            ref={videoRef}
            crossOrigin="anonymous"
            autoPlay
            muted
            playsInline
            onLoadedMetadata={(ev) => {
              const v = ev.currentTarget;
              if (v.videoWidth && v.videoHeight) {
                setNativeRes(`${v.videoWidth}×${v.videoHeight}`);
              }
            }}
            onError={() => setError(true)}
            className="w-full h-full object-cover"
          />
        )}

        <div className="absolute bottom-1.5 left-2 right-2 flex items-center justify-between font-mono-tac text-[9px] bg-[#06090D]/80 px-1.5 py-0.5 rounded-[2px] pointer-events-none">
          <span className="flex items-center gap-1 text-[#8FA1B5]">
            <Cpu className="w-2.5 h-2.5 text-[#38BDF8]" />
            {mlPred ? (
              <span className={predColor}>
                {mlPred.predictedLabel} ({Math.round(mlPred.confidence * 100)}%)
              </span>
            ) : (
              <span>SAMPLING...</span>
            )}
          </span>
          <span className="text-[#64768A]">
            {nativeRes ?? 'HLS'} · {formatZuluTime(new Date())}
          </span>
        </div>
      </div>
    </div>
  );
});

export const LiveCamMatrixModal = memo(function LiveCamMatrixModal() {
  const matrixOpen = useOsintStore((s) => s.matrixOpen);
  const setMatrixOpen = useOsintStore((s) => s.setMatrixOpen);
  const cameras = useOsintStore((s) => s.entitiesByLayer.cameras);
  const offlineCameraIds = useOsintStore((s) => s.offlineCameraIds);
  const selectEntity = useOsintStore((s) => s.selectEntity);
  const flyTo = useOsintStore((s) => s.flyTo);

  const [offset, setOffset] = useState(0);
  const [autoPatrol, setAutoPatrol] = useState(false);

  useEffect(() => {
    if (!matrixOpen || !autoPatrol) return;
    const id = window.setInterval(() => {
      setOffset((o) => o + 4);
    }, 15_000);
    return () => window.clearInterval(id);
  }, [autoPatrol, matrixOpen]);

  if (!matrixOpen) return null;

  // Pick 4 geographically diverse online live HLS feeds starting from offset
  const onlineCams = cameras.filter((c) => !offlineCameraIds[c.id]);
  const basePool = onlineCams.length >= 4 ? onlineCams : cameras;
  const hdPool = basePool.filter((c) => c.camera?.isHd);
  const pool = hdPool.length >= 4 ? hdPool : basePool;
  const tiles: TrackedEntity[] = [];
  for (let i = 0; i < Math.min(4, pool.length); i++) {
    tiles.push(pool[(offset + i * 7) % pool.length]);
  }

  const handleFocus = (cam: TrackedEntity) => {
    setMatrixOpen(false);
    selectEntity(cam.id);
    flyTo(cam.lat, cam.lon, 7.2, 22, 0);
  };

  return (
    <div
      onClick={() => setMatrixOpen(false)}
      className="fixed inset-0 z-50 bg-[#06090D]/88 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-5xl hud-panel rounded-[2px] overflow-hidden flex flex-col max-h-[90vh]"
      >
        <div className="px-3.5 py-2 border-b border-[#18212C] bg-[#090D12] flex items-center justify-between">
          <div className="flex items-center gap-2 font-mono-tac text-[11px] text-[#D8E2EC]">
            <Grid2X2 className="w-3.5 h-3.5 text-[#00D084]" />
            <span className="tracking-[0.16em] font-semibold">
              BLACKWIRE QUAD MATRIX · LIVE HLS + ML INFERENCE
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setAutoPatrol((v) => !v)}
              title="Automatically cycle feeds every 15s"
              className={`px-2 py-1 rounded-[2px] border font-mono-tac text-[9px] flex items-center gap-1 transition-colors ${
                autoPatrol
                  ? 'border-[#00D084]/50 bg-[#00D084]/15 text-[#00D084]'
                  : 'border-[#18212C] text-[#8FA1B5] hover:border-[#2C3E52] hover:text-[#D8E2EC]'
              }`}
            >
              {autoPatrol ? <Pause className="w-2.5 h-2.5" /> : <Play className="w-2.5 h-2.5" />}
              <span>{autoPatrol ? 'PATROL 15s' : 'AUTO-PATROL'}</span>
            </button>
            <button
              type="button"
              onClick={() => setOffset((o) => o + 4)}
              className="px-2 py-1 rounded-[2px] border border-[#18212C] hover:border-[#2C3E52] font-mono-tac text-[9px] text-[#8FA1B5] hover:text-[#00D084] flex items-center gap-1"
            >
              <RefreshCw className="w-2.5 h-2.5" />
              <span>CYCLE 4 FEEDS</span>
            </button>
            <button
              type="button"
              onClick={() => setMatrixOpen(false)}
              className="p-1 text-[#64768A] hover:text-[#D8E2EC]"
              title="Close Matrix (Esc)"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-2.5 grid grid-cols-1 md:grid-cols-2 gap-2.5 overflow-y-auto">
          {tiles.map((cam) => (
            <QuadCamTile key={cam.id} entity={cam} onFocusCamera={handleFocus} />
          ))}
        </div>
      </div>
    </div>
  );
});
