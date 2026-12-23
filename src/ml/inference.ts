import trainedModels from './trainedModels.json';
import type { TrackedEntity } from '../types/osint';

interface SerializedMlp {
  name: string;
  labels: string[];
  mean: number[];
  std: number[];
  weights: [number[][], number[], number[][], number[], number[][], number[]];
  metrics: {
    trainSamples: number;
    valSamples: number;
    epochs: number;
    finalLoss: number;
    trainAccuracy: number;
    valAccuracy: number;
  };
}

export interface MlPrediction {
  modelName: string;
  predictedIndex: number;
  predictedLabel: string;
  confidence: number;
  probabilities: Array<{ label: string; prob: number }>;
  valAccuracy: number;
}

const opticalModel = trainedModels.opticalModel as unknown as SerializedMlp;
const telemetryModel = trainedModels.telemetryModel as unknown as SerializedMlp;

function runMlp(model: SerializedMlp, raw: number[]): MlPrediction {
  const [W1, b1, W2, b2, W3, b3] = model.weights;
  const { mean, std, labels } = model;

  const xLen = raw.length;
  const x = new Float64Array(xLen);
  for (let i = 0; i < xLen; i++) {
    x[i] = (raw[i] - mean[i]) / (std[i] || 1);
  }

  const h1Len = b1.length;
  const h1 = new Float64Array(h1Len);
  for (let j = 0; j < h1Len; j++) {
    let sum = b1[j];
    for (let i = 0; i < xLen; i++) sum += x[i] * W1[i][j];
    h1[j] = sum > 0 ? sum : 0;
  }

  const h2Len = b2.length;
  const h2 = new Float64Array(h2Len);
  for (let j = 0; j < h2Len; j++) {
    let sum = b2[j];
    for (let i = 0; i < h1Len; i++) sum += h1[i] * W2[i][j];
    h2[j] = sum > 0 ? sum : 0;
  }

  const outLen = b3.length;
  const logits = new Float64Array(outLen);
  let maxLogit = -Infinity;
  for (let j = 0; j < outLen; j++) {
    let sum = b3[j];
    for (let i = 0; i < h2Len; i++) sum += h2[i] * W3[i][j];
    logits[j] = sum;
    if (sum > maxLogit) maxLogit = sum;
  }

  let expSum = 0;
  for (let j = 0; j < outLen; j++) {
    const e = Math.exp(logits[j] - maxLogit);
    logits[j] = e;
    expSum += e;
  }

  const invSum = 1 / (expSum || 1);
  let bestIdx = 0;
  const probabilities: Array<{ label: string; prob: number }> = new Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const prob = logits[i] * invSum;
    probabilities[i] = { label: labels[i], prob };
    if (prob > probabilities[bestIdx].prob) bestIdx = i;
  }

  return {
    modelName: model.name,
    predictedIndex: bestIdx,
    predictedLabel: labels[bestIdx] ?? 'UNKNOWN',
    confidence: probabilities[bestIdx]?.prob ?? 0,
    probabilities,
    valAccuracy: model.metrics.valAccuracy,
  };
}

export interface OpticalAnalysisResult {
  prediction: MlPrediction;
  currLuma: Uint8Array;
  motionCells: Array<{ c: number; r: number; intensity: number }>;
  motionRatio: number;
}

export function analyzeOpticalVideoFrame(
  rgba: Uint8ClampedArray,
  prevLuma: Uint8Array | null,
  width: number,
  height: number
): OpticalAnalysisResult {
  const n = width * height;
  const currLuma = new Uint8Array(n);

  let lumaSum = 0;
  let satSum = 0;
  for (let i = 0, p = 0; i < rgba.length; i += 4, p++) {
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    const luma = (r * 77 + g * 150 + b * 29) >> 8;
    currLuma[p] = luma;
    lumaSum += luma;

    const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
    const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
    satSum += (maxC - minC) / 255;
  }

  const meanLuma = lumaSum / (n * 255);
  const colorSaturation = satSum / n;

  let varSum = 0;
  let edgeSum = 0;
  let hfSum = 0;
  let motionPixels = 0;

  for (let y = 1; y < height - 1; y++) {
    const rowOff = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = rowOff + x;
      const lNorm = currLuma[idx] / 255;
      varSum += (lNorm - meanLuma) ** 2;

      const gx = Math.abs(currLuma[idx + 1] - currLuma[idx - 1]);
      const gy = Math.abs(currLuma[idx + width] - currLuma[idx - width]);
      edgeSum += (gx + gy) / 510;
      hfSum += Math.abs(currLuma[idx] * 4 - currLuma[idx - 1] - currLuma[idx + 1] - currLuma[idx - width] - currLuma[idx + width]) / 1020;

      if (prevLuma && Math.abs(currLuma[idx] - prevLuma[idx]) > 18) {
        motionPixels++;
      }
    }
  }

  const innerCount = Math.max(1, (width - 2) * (height - 2));
  const lumaStd = Math.sqrt(varSum / innerCount);
  const edgeEnergy = Math.min(1, (edgeSum / innerCount) * 3.2);
  const highFreqTexture = Math.min(1, (hfSum / innerCount) * 4.5);
  const motionRatio = prevLuma ? Math.min(1, motionPixels / innerCount) : 0.04;

  // Spatial 10x6 block motion analysis
  const cols = 10;
  const rows = 6;
  const cellW = width / cols;
  const cellH = height / rows;
  const motionCells: Array<{ c: number; r: number; intensity: number }> = [];
  let peakBlockMotion = 0;
  let cSum = 0;
  let rSum = 0;

  if (prevLuma) {
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        let diffSum = 0;
        let samples = 0;
        const y0 = Math.floor(r * cellH);
        const x0 = Math.floor(c * cellW);
        for (let y = y0; y < y0 + cellH; y += 2) {
          for (let x = x0; x < x0 + cellW; x += 2) {
            const idx = y * width + x;
            diffSum += Math.abs(currLuma[idx] - prevLuma[idx]);
            samples++;
          }
        }
        const cellDelta = samples > 0 ? diffSum / (samples * 255) : 0;
        if (cellDelta > 0.055) {
          motionCells.push({ c, r, intensity: Math.min(1, cellDelta * 4.5) });
          cSum += c;
          rSum += r;
          if (cellDelta * 4.5 > peakBlockMotion) {
            peakBlockMotion = Math.min(1, cellDelta * 4.5);
          }
        }
      }
    }
  }

  const activeCellRatio = motionCells.length / (cols * rows);
  let motionSpread = 0;
  if (motionCells.length > 1) {
    const mc = cSum / motionCells.length;
    const mr = rSum / motionCells.length;
    let dSum = 0;
    for (const cell of motionCells) {
      dSum += Math.hypot((cell.c - mc) / cols, (cell.r - mr) / rows);
    }
    motionSpread = Math.min(1, (dSum / motionCells.length) * 2.4);
  }

  const nightFlag = meanLuma < 0.27 ? 1 : 0;

  const features = [
    meanLuma,
    lumaStd,
    edgeEnergy,
    motionRatio,
    activeCellRatio,
    motionSpread,
    peakBlockMotion,
    colorSaturation,
    nightFlag,
    highFreqTexture,
  ];

  return {
    prediction: runMlp(opticalModel, features),
    currLuma,
    motionCells,
    motionRatio,
  };
}

export function classifyEntityTelemetry(entity: TrackedEntity): MlPrediction {
  const normAlt =
    entity.layer === 'satellites'
      ? Math.min(1, Math.abs(entity.altitude) / 36_000_000)
      : Math.min(1, Math.abs(entity.altitude) / 20_000);

  const normSpeed =
    entity.speedUnit === 'M'
      ? Math.min(1, entity.speed / 7.5)
      : entity.speedUnit === 'km/s'
        ? Math.min(1, entity.speed / 10)
        : Math.min(1, entity.speed / 600);

  const vals = entity.sparkline.map((s) => s.value);
  const maxVal = Math.max(1, ...vals.map(Math.abs));
  const normVals = vals.map((v) => v / maxVal);
  const sparkMean = normVals.reduce((a, b) => a + b, 0) / Math.max(1, normVals.length);
  const sparkVolatility = Math.sqrt(
    normVals.reduce((a, v) => a + (v - sparkMean) ** 2, 0) / Math.max(1, normVals.length)
  );
  const sparkSlope =
    normVals.length >= 2 ? normVals[normVals.length - 1] - normVals[0] : 0;

  const isMilOrGov =
    entity.classification === 'MIL' || entity.classification === 'GOV' ? 1 : 0;
  const isHazardOrThreat =
    entity.classification === 'HAZARD' || entity.classification === 'THREAT' ? 1 : 0;
  const isElevatedOrCrit =
    entity.status === 'ELEVATED' || entity.status === 'CRITICAL' ? 1 : 0;

  return runMlp(telemetryModel, [
    normAlt,
    normSpeed,
    sparkMean,
    sparkVolatility,
    sparkSlope,
    isMilOrGov,
    isHazardOrThreat,
    isElevatedOrCrit,
  ]);
}
