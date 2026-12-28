import type { MlPrediction } from './inference';
import vehicleModelsUrl from './vehicleModels.json?url';

export interface VehicleModelMetrics {
  trainImages: number;
  valImages: number;
  epochs: number;
  finalLoss: number;
  trainAccuracy: number;
  valAccuracy: number;
  valTop3Accuracy: number;
}

interface SerializedVehicleModel {
  name: string;
  labels: string[];
  l2Normalize?: boolean;
  mean: number[];
  std: number[];
  weights: [number[][], number[], number[][], number[], number[][], number[]];
  metrics: VehicleModelMetrics;
}

export interface VehicleModelsBundle {
  backbone: string;
  datasets: string[];
  vehicleTypeModel: SerializedVehicleModel;
  vehicleMakeModel: SerializedVehicleModel;
}

export interface NormalizedCropRect {
  xRatio: number;
  yRatio: number;
  wRatio: number;
  hRatio: number;
}

export interface VehicleClassificationResult {
  vehicleType: MlPrediction;
  vehicleMakeModel: MlPrediction;
  top3Types: Array<{ label: string; prob: number }>;
  top3Models: Array<{ label: string; prob: number }>;
  inferenceMs: number;
  backbone: string;
}

const INPUT_SIZE = 224;
const RESIZE_SHORT = 256;

let bundlePromise: Promise<VehicleModelsBundle> | null = null;
let workCanvas: HTMLCanvasElement | null = null;
let mlWorker: Worker | null = null;
let nextReqId = 1;
const pending = new Map<
  number,
  {
    resolve: (res: VehicleClassificationResult) => void;
    reject: (err: Error) => void;
  }
>();

function getWorker(): Worker {
  if (!mlWorker) {
    mlWorker = new Worker(new URL('./vehicleWorker.ts', import.meta.url), {
      type: 'module',
    });
    mlWorker.onmessage = (
      ev: MessageEvent<{
        id: number;
        ok: boolean;
        result?: VehicleClassificationResult;
        error?: string;
      }>
    ) => {
      const entry = pending.get(ev.data.id);
      if (!entry) return;
      pending.delete(ev.data.id);
      if (ev.data.ok && ev.data.result) {
        entry.resolve(ev.data.result);
      } else {
        entry.reject(new Error(ev.data.error || 'ONNX worker failed'));
      }
    };
    mlWorker.onerror = (err) => {
      for (const entry of pending.values()) {
        entry.reject(new Error(err.message || 'ONNX worker crashed'));
      }
      pending.clear();
    };
  }
  return mlWorker;
}

export function getVehicleModelsBundle(): Promise<VehicleModelsBundle> {
  if (!bundlePromise) {
    bundlePromise = fetch(vehicleModelsUrl).then(async (res) => {
      if (!res.ok) {
        throw new Error(`Failed to load vehicle models (${res.status})`);
      }
      return (await res.json()) as VehicleModelsBundle;
    });
  }
  return bundlePromise;
}

export async function preloadVehicleClassifier(): Promise<VehicleModelsBundle> {
  return getVehicleModelsBundle();
}

function extractMobileNetTensor(
  source: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement,
  cropRect?: NormalizedCropRect
): Float32Array {
  const naturalW =
    source instanceof HTMLVideoElement
      ? source.videoWidth
      : source instanceof HTMLImageElement
        ? source.naturalWidth || source.width
        : source.width;
  const naturalH =
    source instanceof HTMLVideoElement
      ? source.videoHeight
      : source instanceof HTMLImageElement
        ? source.naturalHeight || source.height
        : source.height;

  if (naturalW <= 0 || naturalH <= 0) {
    throw new Error('Source frame has invalid dimensions');
  }

  let sx = 0;
  let sy = 0;
  let sw = naturalW;
  let sh = naturalH;

  if (cropRect) {
    sx = Math.max(0, Math.min(naturalW - 16, Math.floor(cropRect.xRatio * naturalW)));
    sy = Math.max(0, Math.min(naturalH - 16, Math.floor(cropRect.yRatio * naturalH)));
    sw = Math.max(16, Math.min(naturalW - sx, Math.ceil(cropRect.wRatio * naturalW)));
    sh = Math.max(16, Math.min(naturalH - sy, Math.ceil(cropRect.hRatio * naturalH)));
  }

  if (!workCanvas) {
    workCanvas = document.createElement('canvas');
    workCanvas.width = INPUT_SIZE;
    workCanvas.height = INPUT_SIZE;
  }

  const ctx = workCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('2D canvas context unavailable');
  }

  // Replicate torchvision/PIL shortest-edge 256 resize + 224 center crop
  const scale = RESIZE_SHORT / Math.min(sw, sh);
  const newW = Math.round(sw * scale);
  const newH = Math.round(sh * scale);
  const offsetX = Math.floor((newW - INPUT_SIZE) / 2);
  const offsetY = Math.floor((newH - INPUT_SIZE) / 2);

  ctx.clearRect(0, 0, INPUT_SIZE, INPUT_SIZE);
  ctx.drawImage(source, sx, sy, sw, sh, -offsetX, -offsetY, newW, newH);

  const rgba = ctx.getImageData(0, 0, INPUT_SIZE, INPUT_SIZE).data;
  const hw = INPUT_SIZE * INPUT_SIZE;
  const chw = new Float32Array(3 * hw);

  for (let i = 0; i < hw; i++) {
    const p = i * 4;
    chw[i] = rgba[p] / 127.5 - 1.0;
    chw[hw + i] = rgba[p + 1] / 127.5 - 1.0;
    chw[2 * hw + i] = rgba[p + 2] / 127.5 - 1.0;
  }

  return chw;
}

export async function classifyVehicleImageSource(
  source: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement,
  cropRect?: NormalizedCropRect
): Promise<VehicleClassificationResult> {
  const chw = extractMobileNetTensor(source, cropRect);
  const worker = getWorker();
  const id = nextReqId++;

  const baseUrl = new URL(import.meta.env.BASE_URL, window.location.href).href;

  return new Promise<VehicleClassificationResult>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    worker.postMessage({ id, chw, modelsUrl: vehicleModelsUrl, baseUrl }, [chw.buffer]);
  });
}
