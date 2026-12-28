import * as ort from 'onnxruntime-web/wasm';
import type { MlPrediction } from './inference';

interface VehicleModelMetrics {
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

interface VehicleModelsBundle {
  backbone: string;
  datasets: string[];
  vehicleTypeModel: SerializedVehicleModel;
  vehicleMakeModel: SerializedVehicleModel;
}

interface WorkerRequest {
  id: number;
  chw: Float32Array;
  modelsUrl: string;
  baseUrl?: string;
}

ort.env.wasm.numThreads = 1;
ort.env.wasm.simd = true;

let sessionPromise: Promise<ort.InferenceSession> | null = null;
let bundlePromise: Promise<VehicleModelsBundle> | null = null;

function getSession(baseUrl: string): Promise<ort.InferenceSession> {
  if (!sessionPromise) {
    ort.env.wasm.wasmPaths = {
      wasm: new URL('ort/ort-wasm-simd-threaded.wasm', baseUrl).href,
    };
    const modelUrl = new URL('models/mobilenetv2_q.onnx', baseUrl).href;
    sessionPromise = ort.InferenceSession.create(modelUrl, {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
    });
  }
  return sessionPromise;
}

function getBundle(modelsUrl: string, baseUrl: string): Promise<VehicleModelsBundle> {
  if (!bundlePromise) {
    const absUrl = new URL(modelsUrl, baseUrl).href;
    bundlePromise = fetch(absUrl).then(async (res) => {
      if (!res.ok) throw new Error(`Failed to load vehicle models (${res.status})`);
      return (await res.json()) as VehicleModelsBundle;
    });
  }
  return bundlePromise;
}

function runVehicleMlp(model: SerializedVehicleModel, rawEmbedding: Float32Array): MlPrediction {
  const [W1, b1, W2, b2, W3, b3] = model.weights;

  let invNorm = 1.0;
  if (model.l2Normalize !== false) {
    let sq = 0;
    for (let i = 0; i < rawEmbedding.length; i++) {
      sq += rawEmbedding[i] * rawEmbedding[i];
    }
    invNorm = 1.0 / Math.max(Math.sqrt(sq), 1e-8);
  }

  const x = new Float64Array(rawEmbedding.length);
  for (let i = 0; i < rawEmbedding.length; i++) {
    x[i] = (rawEmbedding[i] * invNorm - model.mean[i]) / (model.std[i] || 1);
  }

  const h1 = new Float64Array(b1.length);
  for (let j = 0; j < b1.length; j++) {
    let sum = b1[j];
    for (let i = 0; i < x.length; i++) {
      sum += x[i] * W1[i][j];
    }
    h1[j] = sum > 0 ? sum : 0;
  }

  const h2 = new Float64Array(b2.length);
  for (let j = 0; j < b2.length; j++) {
    let sum = b2[j];
    for (let i = 0; i < h1.length; i++) {
      sum += h1[i] * W2[i][j];
    }
    h2[j] = sum > 0 ? sum : 0;
  }

  const logits = new Float64Array(b3.length);
  let maxLogit = -Infinity;
  for (let j = 0; j < b3.length; j++) {
    let sum = b3[j];
    for (let i = 0; i < h2.length; i++) {
      sum += h2[i] * W3[i][j];
    }
    logits[j] = sum;
    if (sum > maxLogit) maxLogit = sum;
  }

  let expSum = 0;
  const exps = new Float64Array(logits.length);
  for (let i = 0; i < logits.length; i++) {
    const e = Math.exp(logits[i] - maxLogit);
    exps[i] = e;
    expSum += e;
  }

  let bestIdx = 0;
  const probabilities: Array<{ label: string; prob: number }> = [];
  for (let i = 0; i < exps.length; i++) {
    const p = exps[i] / (expSum || 1);
    probabilities.push({ label: model.labels[i] ?? 'UNKNOWN', prob: p });
    if (p > probabilities[bestIdx].prob) {
      bestIdx = i;
    }
  }

  return {
    modelName: model.name,
    predictedIndex: bestIdx,
    predictedLabel: model.labels[bestIdx] ?? 'UNKNOWN',
    confidence: probabilities[bestIdx]?.prob ?? 0,
    probabilities,
    valAccuracy: model.metrics.valAccuracy,
  };
}

self.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  const { id, chw, modelsUrl, baseUrl } = ev.data;
  const resolvedBase = baseUrl || `${self.location.origin}/`;
  const t0 = performance.now();
  try {
    const [bundle, session] = await Promise.all([
      getBundle(modelsUrl, resolvedBase),
      getSession(resolvedBase),
    ]);
    const inputName = session.inputNames[0] ?? 'pixel_values';
    const outputName = session.outputNames[0] ?? 'logits';

    const inputTensor = new ort.Tensor('float32', chw, [1, 3, 224, 224]);
    const outputs = await session.run({ [inputName]: inputTensor });
    const embeddingTensor = outputs[outputName];
    if (!embeddingTensor || !(embeddingTensor.data instanceof Float32Array)) {
      throw new Error('Backbone ONNX output tensor missing');
    }

    const vehicleType = runVehicleMlp(bundle.vehicleTypeModel, embeddingTensor.data);
    const vehicleMakeModel = runVehicleMlp(bundle.vehicleMakeModel, embeddingTensor.data);
    const top3Types = [...vehicleType.probabilities].sort((a, b) => b.prob - a.prob).slice(0, 3);
    const top3Models = [...vehicleMakeModel.probabilities]
      .sort((a, b) => b.prob - a.prob)
      .slice(0, 3);

    self.postMessage({
      id,
      ok: true,
      result: {
        vehicleType,
        vehicleMakeModel,
        top3Types,
        top3Models,
        inferenceMs: Math.round(performance.now() - t0),
        backbone: bundle.backbone,
      },
    });
  } catch (err) {
    self.postMessage({
      id,
      ok: false,
      error: err instanceof Error ? err.message : 'Worker ONNX inference failed',
    });
  }
};
