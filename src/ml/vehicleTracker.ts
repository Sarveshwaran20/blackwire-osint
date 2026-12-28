import type { NormalizedCropRect } from './vehicleClassifier';

export interface VehicleTrackClassification {
  vehicleType: string;
  typeConf: number;
  makeModel: string;
  modelConf: number;
  topTypes: Array<{ label: string; prob: number }>;
}

export interface VehicleTrack {
  id: string;
  xRatio: number;
  yRatio: number;
  wRatio: number;
  hRatio: number;
  cropRect: NormalizedCropRect;
  originX: number;
  originY: number;
  cx: number;
  cy: number;
  vx: number;
  vy: number;
  netDisp: number;
  confirmed: boolean;
  areaRatio: number;
  hits: number;
  missed: number;
  firstSeenAt: number;
  lastSeenAt: number;
  active: boolean;
  flowLabel: string;
  classification?: VehicleTrackClassification;
  lastClassifiedAt?: number;
}

export interface TrackerState {
  bgLuma: Float32Array | null;
  prevLuma: Float32Array | null;
  scratchLuma: Float32Array | null;
  scratchFg: Uint8Array | null;
  scratchClosed: Uint8Array | null;
  scratchVisited: Uint8Array | null;
  scratchStack: Int32Array | null;
  nextConfirmId: number;
  candSeq: number;
  tracks: VehicleTrack[];
}

export function createTrackerState(): TrackerState {
  return {
    bgLuma: null,
    prevLuma: null,
    scratchLuma: null,
    scratchFg: null,
    scratchClosed: null,
    scratchVisited: null,
    scratchStack: null,
    nextConfirmId: 1,
    candSeq: 1,
    tracks: [],
  };
}

interface RawBlob {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  cx: number;
  cy: number;
  area: number;
}

function buildPaddedCrop(
  xRatio: number,
  yRatio: number,
  wRatio: number,
  hRatio: number
): NormalizedCropRect {
  const cx = xRatio + wRatio * 0.5;
  const cy = yRatio + hRatio * 0.5;
  const side = Math.max(0.085, Math.min(0.4, Math.max(wRatio * 1.25, hRatio * 1.25)));
  const x = Math.max(0, Math.min(1 - side, cx - side * 0.5));
  const y = Math.max(0, Math.min(1 - side, cy - side * 0.5));
  return { xRatio: x, yRatio: y, wRatio: side, hRatio: side };
}

function deriveFlowLabel(vx: number, vy: number): string {
  if (Math.abs(vy) >= Math.abs(vx)) {
    if (vy > 0.0025) return 'APPROACH';
    if (vy < -0.0025) return 'RECEDE';
  } else {
    if (vx > 0.0025) return 'E-BOUND';
    if (vx < -0.0025) return 'W-BOUND';
  }
  return 'MOVING';
}

export function updateVehicleTracks(
  state: TrackerState,
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  now: number
): VehicleTrack[] {
  const n = width * height;
  if (!state.scratchLuma || state.scratchLuma.length !== n) {
    state.scratchLuma = new Float32Array(n);
    state.scratchFg = new Uint8Array(n);
    state.scratchClosed = new Uint8Array(n);
    state.scratchVisited = new Uint8Array(n);
    state.scratchStack = new Int32Array(n);
  }
  const luma = state.scratchLuma;
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    luma[i] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
  }

  // First frame warms background + previous luma
  if (!state.bgLuma || !state.prevLuma || state.bgLuma.length !== n) {
    state.bgLuma = new Float32Array(luma);
    state.prevLuma = new Float32Array(luma);
    return state.tracks;
  }

  const fg = state.scratchFg!;
  fg.fill(0);
  const topCut = Math.floor(height * 0.14);
  const botCut = Math.floor(height * 0.91);
  let activePixelCount = 0;

  for (let y = 0; y < height; y++) {
    const rowOff = y * width;
    const insideBand = y >= topCut && y <= botCut;
    for (let x = 0; x < width; x++) {
      const idx = rowOff + x;
      const cur = luma[idx];
      const bg = state.bgLuma[idx];
      const prev = state.prevLuma[idx];

      const bgDiff = Math.abs(cur - bg);
      const stepDiff = Math.abs(cur - prev);

      // Update background ONLY on stationary pixels (zero ghost trails behind moving vehicles)
      if (stepDiff < 6) {
        state.bgLuma[idx] = bg * 0.92 + cur * 0.08;
      }

      // Require active temporal frame delta so empty-road background errors never trigger boxes
      if (insideBand && ((bgDiff > 16 && stepDiff > 9) || stepDiff > 17)) {
        fg[idx] = 1;
        activePixelCount++;
      }
    }
  }

  // Swap pooled luma buffers instead of allocating Float32Array every frame
  state.scratchLuma = state.prevLuma;
  state.prevLuma = luma;

  // Reject sudden auto-exposure / camera-cut global flashes (>35% pixels changing)
  if (activePixelCount > n * 0.35) {
    state.bgLuma.set(luma);
    return state.tracks;
  }

  // 3x3 morphological closing/dilation to keep car silhouettes solid
  const closed = state.scratchClosed!;
  closed.fill(0);
  for (let y = topCut; y < botCut; y++) {
    const rowOff = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = rowOff + x;
      if (
        fg[idx] ||
        fg[idx - 1] ||
        fg[idx + 1] ||
        fg[idx - width] ||
        fg[idx + width]
      ) {
        closed[idx] = 1;
      }
    }
  }

  // Connected-component flood-fill
  const visited = state.scratchVisited!;
  visited.fill(0);
  const stack = state.scratchStack!;
  const blobs: RawBlob[] = [];
  const minArea = Math.max(12, Math.floor(n * 0.00042));
  const maxArea = Math.floor(n * 0.22);

  for (let y = topCut; y < botCut; y++) {
    const rowOff = y * width;
    for (let x = 1; x < width - 1; x++) {
      const start = rowOff + x;
      if (!closed[start] || visited[start]) continue;

      let sp = 0;
      stack[sp++] = start;
      visited[start] = 1;

      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let sumX = 0;
      let sumY = 0;
      let area = 0;

      while (sp > 0) {
        const cur = stack[--sp];
        const cy = Math.floor(cur / width);
        const cx = cur - cy * width;

        area++;
        sumX += cx;
        sumY += cy;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        const n1 = cur - 1;
        if (n1 >= 0 && closed[n1] && !visited[n1]) {
          visited[n1] = 1;
          stack[sp++] = n1;
        }
        const n2 = cur + 1;
        if (n2 < n && closed[n2] && !visited[n2]) {
          visited[n2] = 1;
          stack[sp++] = n2;
        }
        const n3 = cur - width;
        if (n3 >= 0 && closed[n3] && !visited[n3]) {
          visited[n3] = 1;
          stack[sp++] = n3;
        }
        const n4 = cur + width;
        if (n4 < n && closed[n4] && !visited[n4]) {
          visited[n4] = 1;
          stack[sp++] = n4;
        }
      }

      if (area >= minArea && area <= maxArea) {
        const bw = maxX - minX + 1;
        const bh = maxY - minY + 1;
        if (bw < width * 0.45 && bh < height * 0.45) {
          blobs.push({
            minX,
            minY,
            maxX,
            maxY,
            cx: sumX / area / width,
            cy: sumY / area / height,
            area,
          });
        }
      }
    }
  }

  // Keep largest 12 moving silhouettes
  blobs.sort((a, b) => b.area - a.area);
  const topBlobs = blobs.slice(0, 12);

  // Greedy nearest-predicted-centroid matching with ZERO position lag on bbox
  const matchedBlobIdx = new Set<number>();
  for (const track of state.tracks) {
    if (!track.active && track.missed > 2) continue;
    let bestIdx = -1;
    let bestDist = 0.095;

    for (let i = 0; i < topBlobs.length; i++) {
      if (matchedBlobIdx.has(i)) continue;
      const b = topBlobs[i];
      const predX = track.cx + track.vx * 0.85;
      const predY = track.cy + track.vy * 0.85;
      const dist = Math.hypot(b.cx - predX, b.cy - predY);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }

    if (bestIdx >= 0) {
      matchedBlobIdx.add(bestIdx);
      const b = topBlobs[bestIdx];
      const xRatio = b.minX / width;
      const yRatio = b.minY / height;
      const wRatio = (b.maxX - b.minX + 1) / width;
      const hRatio = (b.maxY - b.minY + 1) / height;

      const dx = b.cx - track.cx;
      const dy = b.cy - track.cy;
      track.vx = track.vx * 0.4 + dx * 0.6;
      track.vy = track.vy * 0.4 + dy * 0.6;
      track.cx = b.cx;
      track.cy = b.cy;

      // Snap tight bounding box directly to live car position (zero trailing lag)
      track.xRatio = xRatio;
      track.yRatio = yRatio;
      track.wRatio = wRatio;
      track.hRatio = hRatio;
      track.cropRect = buildPaddedCrop(xRatio, yRatio, wRatio, hRatio);

      track.areaRatio = b.area / n;
      track.hits += 1;
      track.missed = 0;
      track.active = true;
      track.lastSeenAt = now;
      track.netDisp = Math.hypot(track.cx - track.originX, track.cy - track.originY);

      if (!track.confirmed && track.hits >= 3 && track.netDisp >= 0.015) {
        track.confirmed = true;
        track.id = `V-${String(state.nextConfirmId++).padStart(2, '0')}`;
      }
      track.flowLabel = deriveFlowLabel(track.vx, track.vy);
    } else {
      track.missed += 1;
      if (track.missed > 2) {
        track.active = false;
      }
    }
  }

  // Spawn candidate tracks (numbered cleanly upon confirmation)
  for (let i = 0; i < topBlobs.length; i++) {
    if (matchedBlobIdx.has(i)) continue;
    const b = topBlobs[i];
    const xRatio = b.minX / width;
    const yRatio = b.minY / height;
    const wRatio = (b.maxX - b.minX + 1) / width;
    const hRatio = (b.maxY - b.minY + 1) / height;
    state.tracks.unshift({
      id: `C-${state.candSeq++}`,
      xRatio,
      yRatio,
      wRatio,
      hRatio,
      cropRect: buildPaddedCrop(xRatio, yRatio, wRatio, hRatio),
      originX: b.cx,
      originY: b.cy,
      cx: b.cx,
      cy: b.cy,
      vx: 0,
      vy: 0,
      netDisp: 0,
      confirmed: false,
      areaRatio: b.area / n,
      hits: 1,
      missed: 0,
      firstSeenAt: now,
      lastSeenAt: now,
      active: true,
      flowLabel: 'DETECTED',
    });
  }

  // Keep active candidates/confirmed + classified history (drop stationary shimmer)
  const kept: VehicleTrack[] = [];
  for (const t of state.tracks) {
    if (!t.confirmed && !t.active) continue;
    if (!t.confirmed && t.hits >= 8 && t.netDisp < 0.014) continue;
    if (t.active) {
      kept.push(t);
    } else if (t.confirmed && t.classification && now - t.lastSeenAt < 180_000) {
      kept.push(t);
    } else if (t.confirmed && now - t.lastSeenAt < 15_000) {
      kept.push(t);
    }
  }
  state.tracks = kept.slice(0, 24);
  return state.tracks;
}
