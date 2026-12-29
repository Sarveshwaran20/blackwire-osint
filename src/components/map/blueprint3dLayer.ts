import maplibregl from 'maplibre-gl';
import type { TrackedEntity } from '../../types/osint';

export interface Blueprint3dInput {
  enabled: boolean;
  aircraft: TrackedEntity[];
  satellites: TrackedEntity[];
  selectedId: string | null;
}

export interface Blueprint3dLayerController {
  layer: maplibregl.CustomLayerInterface;
  updateData: (data: Blueprint3dInput) => void;
}

interface ProgramEntry {
  program: WebGLProgram;
  aPosLoc: number;
  aAltLoc: number;
  aColorLoc: number;
  uProjMatrix: WebGLUniformLocation | null;
  uTileMerc: WebGLUniformLocation | null;
  uClipPlane: WebGLUniformLocation | null;
  uProjTrans: WebGLUniformLocation | null;
  uFallbackMatrix: WebGLUniformLocation | null;
}

const FRAG_SHADER = `#version 300 es
precision highp float;
in vec4 v_color;
out vec4 fragColor;
void main() {
  fragColor = v_color;
}
`;

function compileProgram(
  gl: WebGL2RenderingContext,
  vertexPrelude: string,
  define: string
): ProgramEntry | null {
  const vertSource = `#version 300 es
precision highp float;
const float PI = 3.141592653589793;
uniform mat4 u_projection_matrix;
${vertexPrelude}
${define}
in vec2 a_pos;
in float a_alt;
in vec4 a_color;
out vec4 v_color;
void main() {
  gl_Position = projectTileFor3D(a_pos, a_alt);
  v_color = a_color;
}
`;

  const vs = gl.createShader(gl.VERTEX_SHADER);
  const fs = gl.createShader(gl.FRAGMENT_SHADER);
  if (!vs || !fs) return null;

  gl.shaderSource(vs, vertSource);
  gl.compileShader(vs);
  if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }

  gl.shaderSource(fs, FRAG_SHADER);
  gl.compileShader(fs);
  if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }

  const program = gl.createProgram();
  if (!program) return null;
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }

  return {
    program,
    aPosLoc: gl.getAttribLocation(program, 'a_pos'),
    aAltLoc: gl.getAttribLocation(program, 'a_alt'),
    aColorLoc: gl.getAttribLocation(program, 'a_color'),
    uProjMatrix: gl.getUniformLocation(program, 'u_projection_matrix'),
    uTileMerc: gl.getUniformLocation(program, 'u_projection_tile_mercator_coords'),
    uClipPlane: gl.getUniformLocation(program, 'u_projection_clipping_plane'),
    uProjTrans: gl.getUniformLocation(program, 'u_projection_transition'),
    uFallbackMatrix: gl.getUniformLocation(program, 'u_projection_fallback_matrix'),
  };
}

// Local swept-wing 3D aircraft triangles (local X = right wing, Y = nose forward (+), Z = meters)
const JET_TRIS: ReadonlyArray<[number, number, number]> = [
  [0, 0.95, 0],
  [-0.95, -0.35, -1500],
  [0, -0.15, 1200],
  [0, 0.95, 0],
  [0, -0.15, 1200],
  [0.95, -0.35, -1500],
  [0, 1.05, 800],
  [-0.18, -0.82, 0],
  [0.18, -0.82, 0],
  [0, -0.48, 400],
  [-0.45, -0.92, -600],
  [0.45, -0.92, -600],
  [0, -0.38, 1200],
  [0, -0.95, 1200],
  [0, -0.92, 9500],
];

const DRONE_TRIS: ReadonlyArray<[number, number, number]> = [
  [0, 0.9, 500],
  [-1.35, 0.05, 0],
  [1.35, 0.05, 0],
  [0, 0.98, 800],
  [-0.15, -0.85, 0],
  [0.15, -0.85, 0],
  [0, -0.58, 400],
  [-0.42, -0.95, 3800],
  [0.42, -0.95, 3800],
];

const SAT_TRIS: ReadonlyArray<[number, number, number]> = [
  [-1.25, 0.25, 0],
  [-0.3, 0.25, 0],
  [-1.25, -0.25, 0],
  [-0.3, 0.25, 0],
  [-0.3, -0.25, 0],
  [-1.25, -0.25, 0],
  [0.3, 0.25, 0],
  [1.25, 0.25, 0],
  [0.3, -0.25, 0],
  [1.25, 0.25, 0],
  [1.25, -0.25, 0],
  [0.3, -0.25, 0],
  [-0.25, 0.35, 6000],
  [0.25, 0.35, 6000],
  [0, -0.35, -4000],
];

const FLOATS_PER_VERT = 7; // x, y, alt, r, g, b, a
const DEG_TO_RAD = Math.PI / 180;

class GrowFloatBuffer {
  data: Float32Array;
  len = 0;

  constructor(initialFloats: number) {
    this.data = new Float32Array(initialFloats);
  }

  reset() {
    this.len = 0;
  }

  private ensure(extra: number) {
    const needed = this.len + extra;
    if (needed <= this.data.length) return;
    let nextCap = this.data.length * 2;
    while (nextCap < needed) nextCap *= 2;
    const grown = new Float32Array(nextCap);
    grown.set(this.data.subarray(0, this.len));
    this.data = grown;
  }

  pushVert(x: number, y: number, alt: number, r: number, g: number, b: number, a: number) {
    this.ensure(FLOATS_PER_VERT);
    const d = this.data;
    const i = this.len;
    d[i] = x;
    d[i + 1] = y;
    d[i + 2] = alt;
    d[i + 3] = r;
    d[i + 4] = g;
    d[i + 5] = b;
    d[i + 6] = a;
    this.len = i + FLOATS_PER_VERT;
  }
}

export function createBlueprint3dLayer(map: maplibregl.Map): Blueprint3dLayerController {
  let state: Blueprint3dInput = {
    enabled: false,
    aircraft: [],
    satellites: [],
    selectedId: null,
  };

  let dirty = true;
  let lastZoomBucket = -1;
  let lastCenterLngBucket = Number.POSITIVE_INFINITY;
  let lastCenterLatBucket = Number.POSITIVE_INFINITY;

  const lineScratch = new GrowFloatBuffer(120_000);
  const triScratch = new GrowFloatBuffer(360_000);
  let lineCount = 0;
  let triCount = 0;
  let lineVboCapBytes = 0;
  let triVboCapBytes = 0;

  let lineVbo: WebGLBuffer | null = null;
  let triVbo: WebGLBuffer | null = null;
  const programCache = new Map<string, ProgramEntry>();

  function rebuildGeometry(zoom: number) {
    lineScratch.reset();
    triScratch.reset();

    const clampedZoom = Math.max(0.8, Math.min(13, zoom));
    const planeRadiusMerc = 0.0044 / Math.pow(2, clampedZoom * 0.72);
    const groundCrossMerc = planeRadiusMerc * 0.45;
    const vecLenMerc = planeRadiusMerc * 2.2;

    const useBounds = zoom >= 2.5;
    const bounds = useBounds ? map.getBounds() : null;
    const west = bounds ? bounds.getWest() - 8 : -180;
    const east = bounds ? bounds.getEast() + 8 : 180;
    const south = bounds ? bounds.getSouth() - 6 : -85;
    const north = bounds ? bounds.getNorth() + 6 : 85;
    const civilStride =
      zoom < 2.5 && state.aircraft.length > 2800
        ? Math.ceil(state.aircraft.length / 2800)
        : 1;

    for (let i = 0; i < state.aircraft.length; i++) {
      const ac = state.aircraft[i];
      const role = ac.metadata.aircraftRole as string | undefined;
      const isSelected = ac.id === state.selectedId;
      const isPriority = isSelected || role === 'MIL' || role === 'DRONE';

      if (!isPriority) {
        if (civilStride > 1 && i % civilStride !== 0) continue;
        if (bounds) {
          if (ac.lat < south || ac.lat > north) continue;
          if (east - west < 340 && (ac.lon < west || ac.lon > east)) continue;
        }
      }

      const mc = maplibregl.MercatorCoordinate.fromLngLat([ac.lon, ac.lat], 0);
      const altM = Math.max(18_000, Math.min(260_000, ac.altitude * 14));

      let r = 0.0;
      let g = 0.88;
      let b = 1.0;
      if (isSelected) {
        r = 1.0;
        g = 1.0;
        b = 1.0;
      } else if (role === 'DRONE') {
        r = 1.0;
        g = 0.3;
        b = 0.43;
      } else if (role === 'MIL' || ac.classification === 'MIL' || ac.classification === 'GOV') {
        r = 1.0;
        g = 0.69;
        b = 0.13;
      } else if (ac.metadata.aviationKind === 'PLANE') {
        r = 0.18;
        g = 0.83;
        b = 0.75;
      }

      const stemAlpha = isSelected ? 0.95 : role === 'CIVIL' ? 0.28 : 0.62;
      lineScratch.pushVert(mc.x, mc.y, 0, r * 0.55, g * 0.65, b * 0.85, stemAlpha * 0.5);
      lineScratch.pushVert(mc.x, mc.y, altM, r, g, b, stemAlpha);

      const crossAlpha = isSelected ? 0.9 : 0.32;
      lineScratch.pushVert(mc.x - groundCrossMerc, mc.y, 0, r, g, b, crossAlpha);
      lineScratch.pushVert(mc.x + groundCrossMerc, mc.y, 0, r, g, b, crossAlpha);
      lineScratch.pushVert(mc.x, mc.y - groundCrossMerc, 0, r, g, b, crossAlpha);
      lineScratch.pushVert(mc.x, mc.y + groundCrossMerc, 0, r, g, b, crossAlpha);

      const hdgRad = ac.heading * DEG_TO_RAD;
      const sinH = Math.sin(hdgRad);
      const cosH = Math.cos(hdgRad);

      if (isSelected || role !== 'CIVIL' || zoom >= 4.2) {
        const vx = sinH * vecLenMerc;
        const vy = -cosH * vecLenMerc;
        lineScratch.pushVert(mc.x, mc.y, altM, r, g, b, isSelected ? 0.95 : 0.58);
        lineScratch.pushVert(mc.x + vx, mc.y + vy, altM, r, g, b, 0.12);
      }

      const mesh = role === 'DRONE' ? DRONE_TRIS : JET_TRIS;
      const scale = isSelected
        ? planeRadiusMerc * 1.45
        : role !== 'CIVIL'
          ? planeRadiusMerc * 1.15
          : planeRadiusMerc;
      const triAlpha = isSelected ? 0.98 : 0.92;
      for (let t = 0; t < mesh.length; t++) {
        const [lx, ly, lz] = mesh[t];
        const wx = mc.x + (lx * cosH + ly * sinH) * scale;
        const wy = mc.y + (lx * sinH - ly * cosH) * scale;
        const wz = altM + lz;
        const shade = lz > 0 ? 1.0 : 0.82;
        triScratch.pushVert(wx, wy, wz, r * shade, g * shade, b * shade, triAlpha);
      }
    }

    const satScale = planeRadiusMerc * 1.45;
    for (let i = 0; i < state.satellites.length; i++) {
      const sat = state.satellites[i];
      const mc = maplibregl.MercatorCoordinate.fromLngLat([sat.lon, sat.lat], 0);
      const isSelected = sat.id === state.selectedId;
      const satAltM = Math.max(420_000, Math.min(820_000, sat.altitude * 0.65));

      const origin = (sat.metadata.originCode as string | undefined) ?? 'OTHER';
      let r = 0.75;
      let g = 0.52;
      let b = 1.0;
      if (isSelected) {
        r = 1.0;
        g = 1.0;
        b = 1.0;
      } else if (origin === 'US') {
        r = 0.22;
        g = 0.74;
        b = 0.97;
      } else if (origin === 'CN') {
        r = 1.0;
        g = 0.3;
        b = 0.43;
      } else if (origin === 'EU') {
        r = 0.0;
        g = 0.82;
        b = 0.52;
      } else if (origin === 'RU') {
        r = 1.0;
        g = 0.69;
        b = 0.13;
      } else if (origin === 'IN') {
        r = 0.98;
        g = 0.57;
        b = 0.24;
      } else if (origin === 'JP') {
        r = 0.96;
        g = 0.45;
        b = 0.71;
      }

      lineScratch.pushVert(mc.x, mc.y, 0, r * 0.5, g * 0.5, b * 0.8, 0.2);
      lineScratch.pushVert(mc.x, mc.y, satAltM, r, g, b, isSelected ? 0.9 : 0.5);

      const hdgRad = sat.heading * DEG_TO_RAD;
      const sinH = Math.sin(hdgRad);
      const cosH = Math.cos(hdgRad);
      for (let t = 0; t < SAT_TRIS.length; t++) {
        const [lx, ly, lz] = SAT_TRIS[t];
        const wx = mc.x + (lx * cosH + ly * sinH) * satScale;
        const wy = mc.y + (lx * sinH - ly * cosH) * satScale;
        triScratch.pushVert(wx, wy, satAltM + lz, r, g, b, 0.95);
      }
    }

    lineCount = lineScratch.len / FLOATS_PER_VERT;
    triCount = triScratch.len / FLOATS_PER_VERT;
    dirty = true;
    lastZoomBucket = Math.round(zoom * 4);
  }

  function uploadBuffer(
    gl: WebGL2RenderingContext,
    vbo: WebGLBuffer | null,
    scratch: GrowFloatBuffer,
    prevCapBytes: number
  ): number {
    if (!vbo || scratch.len === 0) return prevCapBytes;
    const byteLength = scratch.len * 4;
    const view = scratch.data.subarray(0, scratch.len);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    if (byteLength <= prevCapBytes) {
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, view);
      return prevCapBytes;
    }
    gl.bufferData(gl.ARRAY_BUFFER, view, gl.DYNAMIC_DRAW);
    return byteLength;
  }

  const layer: maplibregl.CustomLayerInterface = {
    id: 'blueprint-3d-flight',
    type: 'custom',
    renderingMode: '3d',

    onAdd(_map, gl) {
      lineVbo = gl.createBuffer();
      triVbo = gl.createBuffer();
    },

    onRemove(_map, gl) {
      if (lineVbo) gl.deleteBuffer(lineVbo);
      if (triVbo) gl.deleteBuffer(triVbo);
      for (const p of programCache.values()) {
        gl.deleteProgram(p.program);
      }
      programCache.clear();
      lineVbo = null;
      triVbo = null;
      lineVboCapBytes = 0;
      triVboCapBytes = 0;
    },

    render(glRaw, options) {
      if (!state.enabled) return;
      const gl = glRaw as WebGL2RenderingContext;
      const zoom = map.getZoom();
      const zoomBucket = Math.round(zoom * 4);
      let lngBucket = 9999;
      let latBucket = 9999;
      if (zoom >= 2.5) {
        const ctr = map.getCenter();
        lngBucket = Math.round(ctr.lng);
        latBucket = Math.round(ctr.lat);
      }

      if (
        dirty ||
        zoomBucket !== lastZoomBucket ||
        lngBucket !== lastCenterLngBucket ||
        latBucket !== lastCenterLatBucket
      ) {
        lastCenterLngBucket = lngBucket;
        lastCenterLatBucket = latBucket;
        rebuildGeometry(zoom);
        lineVboCapBytes = uploadBuffer(gl, lineVbo, lineScratch, lineVboCapBytes);
        triVboCapBytes = uploadBuffer(gl, triVbo, triScratch, triVboCapBytes);
        dirty = false;
      }

      if (lineCount === 0 && triCount === 0) return;

      const sd = options.shaderData;
      const progKey = `${sd.define}|${sd.vertexShaderPrelude.slice(0, 24)}`;
      let entry = programCache.get(progKey);
      if (!entry) {
        const compiled = compileProgram(gl, sd.vertexShaderPrelude, sd.define);
        if (!compiled) return;
        entry = compiled;
        programCache.set(progKey, entry);
      }

      gl.useProgram(entry.program);
      const pd = options.defaultProjectionData;
      if (entry.uProjMatrix) gl.uniformMatrix4fv(entry.uProjMatrix, false, pd.mainMatrix);
      if (entry.uTileMerc) gl.uniform4fv(entry.uTileMerc, pd.tileMercatorCoords);
      if (entry.uClipPlane) gl.uniform4fv(entry.uClipPlane, pd.clippingPlane);
      if (entry.uProjTrans) gl.uniform1f(entry.uProjTrans, pd.projectionTransition);
      if (entry.uFallbackMatrix) {
        gl.uniformMatrix4fv(entry.uFallbackMatrix, false, pd.fallbackMatrix);
      }

      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(true);

      const stride = FLOATS_PER_VERT * 4;
      const bindAttributes = () => {
        if (entry!.aPosLoc >= 0) {
          gl.enableVertexAttribArray(entry!.aPosLoc);
          gl.vertexAttribPointer(entry!.aPosLoc, 2, gl.FLOAT, false, stride, 0);
        }
        if (entry!.aAltLoc >= 0) {
          gl.enableVertexAttribArray(entry!.aAltLoc);
          gl.vertexAttribPointer(entry!.aAltLoc, 1, gl.FLOAT, false, stride, 8);
        }
        if (entry!.aColorLoc >= 0) {
          gl.enableVertexAttribArray(entry!.aColorLoc);
          gl.vertexAttribPointer(entry!.aColorLoc, 4, gl.FLOAT, false, stride, 12);
        }
      };

      if (lineCount > 0 && lineVbo) {
        gl.bindBuffer(gl.ARRAY_BUFFER, lineVbo);
        bindAttributes();
        gl.drawArrays(gl.LINES, 0, lineCount);
      }

      if (triCount > 0 && triVbo) {
        gl.bindBuffer(gl.ARRAY_BUFFER, triVbo);
        bindAttributes();
        gl.drawArrays(gl.TRIANGLES, 0, triCount);
      }
    },
  };

  return {
    layer,
    updateData(next: Blueprint3dInput) {
      state = next;
      dirty = true;
      map.triggerRepaint();
    },
  };
}
