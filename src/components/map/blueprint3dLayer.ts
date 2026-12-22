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
// Each triangle triplet is [dx, dy, dzOffset]
const JET_TRIS: Array<[number, number, number]> = [
  // Left & Right main swept wings
  [0, 0.95, 0],
  [-0.95, -0.35, -1500],
  [0, -0.15, 1200],
  [0, 0.95, 0],
  [0, -0.15, 1200],
  [0.95, -0.35, -1500],
  // Fuselage center spine
  [0, 1.05, 800],
  [-0.18, -0.82, 0],
  [0.18, -0.82, 0],
  // Horizontal tailplane
  [0, -0.48, 400],
  [-0.45, -0.92, -600],
  [0.45, -0.92, -600],
  // Vertical tailfin rising in Z
  [0, -0.38, 1200],
  [0, -0.95, 1200],
  [0, -0.92, 9500],
];

// High-aspect UAV / Drone silhouette
const DRONE_TRIS: Array<[number, number, number]> = [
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

// Satellite solar arrays + bus
const SAT_TRIS: Array<[number, number, number]> = [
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

function pushVert(
  arr: number[],
  x: number,
  y: number,
  alt: number,
  r: number,
  g: number,
  b: number,
  a: number
) {
  arr.push(x, y, alt, r, g, b, a);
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
  let lastCenterBucket = '';
  let lineVerts = new Float32Array(0);
  let triVerts = new Float32Array(0);
  let lineCount = 0;
  let triCount = 0;

  let lineVbo: WebGLBuffer | null = null;
  let triVbo: WebGLBuffer | null = null;
  const programCache = new Map<string, ProgramEntry>();

  function rebuildGeometry(zoom: number) {
    const lines: number[] = [];
    const tris: number[] = [];

    // Scale icon size in Mercator world coords [0..1] smoothly across zoom levels
    const clampedZoom = Math.max(0.8, Math.min(13, zoom));
    const planeRadiusMerc = 0.0044 / Math.pow(2, clampedZoom * 0.72);
    const groundCrossMerc = planeRadiusMerc * 0.45;
    const vecLenMerc = planeRadiusMerc * 2.2;

    // Smart viewport culling & LOD so 10,500+ flights render at 60fps in 3D Blueprint mode
    const useBounds = zoom >= 2.5;
    const bounds = useBounds ? map.getBounds() : null;
    const west = bounds ? bounds.getWest() - 8 : -180;
    const east = bounds ? bounds.getEast() + 8 : 180;
    const south = bounds ? bounds.getSouth() - 6 : -85;
    const north = bounds ? bounds.getNorth() + 6 : 85;
    const civilStride = zoom < 2.5 && state.aircraft.length > 3200
      ? Math.ceil(state.aircraft.length / 3200)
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

      // Exaggerated readable blueprint flight altitude in meters
      const altM = Math.max(18_000, Math.min(260_000, ac.altitude * 14));

      // Color tuple [r, g, b]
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
      }

      // 1. Vertical blueprint altitude tether (ground -> flying aircraft)
      const stemAlpha = isSelected ? 0.95 : role === 'CIVIL' ? 0.28 : 0.62;
      pushVert(lines, mc.x, mc.y, 0, r * 0.55, g * 0.65, b * 0.85, stemAlpha * 0.5);
      pushVert(lines, mc.x, mc.y, altM, r, g, b, stemAlpha);

      // 2. Ground footprint shadow '+' crosshair at z=0
      const crossAlpha = isSelected ? 0.9 : 0.32;
      pushVert(lines, mc.x - groundCrossMerc, mc.y, 0, r, g, b, crossAlpha);
      pushVert(lines, mc.x + groundCrossMerc, mc.y, 0, r, g, b, crossAlpha);
      pushVert(lines, mc.x, mc.y - groundCrossMerc, 0, r, g, b, crossAlpha);
      pushVert(lines, mc.x, mc.y + groundCrossMerc, 0, r, g, b, crossAlpha);

      // Heading rotation in Mercator space (0 deg = North = -Y in Mercator!)
      const hdgRad = (ac.heading * Math.PI) / 180;
      const sinH = Math.sin(hdgRad);
      const cosH = Math.cos(hdgRad);

      // 3. Elevated 3D heading vector at flight altitude (MIL/DRONE/Selected or zoomed in)
      if (isSelected || role !== 'CIVIL' || zoom >= 4.2) {
        const vx = sinH * vecLenMerc;
        const vy = -cosH * vecLenMerc;
        pushVert(lines, mc.x, mc.y, altM, r, g, b, isSelected ? 0.95 : 0.58);
        pushVert(lines, mc.x + vx, mc.y + vy, altM, r, g, b, 0.12);
      }

      // 4. 3D Aircraft Mesh at altitude altM
      const mesh = role === 'DRONE' ? DRONE_TRIS : JET_TRIS;
      const scale = isSelected ? planeRadiusMerc * 1.45 : role !== 'CIVIL' ? planeRadiusMerc * 1.15 : planeRadiusMerc;
      for (let t = 0; t < mesh.length; t++) {
        const [lx, ly, lz] = mesh[t];
        // Local forward (+ly) maps along heading (sinH, -cosH); right (+lx) maps (cosH, sinH)
        const wx = mc.x + (lx * cosH + ly * sinH) * scale;
        const wy = mc.y + (lx * sinH - ly * cosH) * scale;
        const wz = altM + lz;
        const shade = lz > 0 ? 1.0 : 0.82;
        pushVert(tris, wx, wy, wz, r * shade, g * shade, b * shade, isSelected ? 0.98 : 0.92);
      }
    }

    // 3D Orbiting Satellites higher above aircraft layer
    const satScale = planeRadiusMerc * 1.45;
    for (let i = 0; i < state.satellites.length; i++) {
      const sat = state.satellites[i];
      const mc = maplibregl.MercatorCoordinate.fromLngLat([sat.lon, sat.lat], 0);
      const isSelected = sat.id === state.selectedId;
      const satAltM = Math.max(420_000, Math.min(820_000, sat.altitude * 0.65));

      const r = isSelected ? 1.0 : 0.75;
      const g = isSelected ? 1.0 : 0.52;
      const b = 1.0;

      // Nadir telemetry line from orbital bus down to sub-satellite point
      pushVert(lines, mc.x, mc.y, 0, r * 0.5, g * 0.5, b * 0.8, 0.2);
      pushVert(lines, mc.x, mc.y, satAltM, r, g, b, isSelected ? 0.9 : 0.5);

      const hdgRad = (sat.heading * Math.PI) / 180;
      const sinH = Math.sin(hdgRad);
      const cosH = Math.cos(hdgRad);
      for (let t = 0; t < SAT_TRIS.length; t++) {
        const [lx, ly, lz] = SAT_TRIS[t];
        const wx = mc.x + (lx * cosH + ly * sinH) * satScale;
        const wy = mc.y + (lx * sinH - ly * cosH) * satScale;
        pushVert(tris, wx, wy, satAltM + lz, r, g, b, 0.95);
      }
    }

    lineVerts = new Float32Array(lines);
    triVerts = new Float32Array(tris);
    lineCount = lines.length / FLOATS_PER_VERT;
    triCount = tris.length / FLOATS_PER_VERT;
    dirty = true;
    lastZoomBucket = Math.round(zoom * 4);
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
    },

    render(glRaw, options) {
      if (!state.enabled) return;
      const gl = glRaw as WebGL2RenderingContext;
      const zoom = map.getZoom();
      const zoomBucket = Math.round(zoom * 4);
      const centerBucket = zoom >= 2.5
        ? `${Math.round(map.getCenter().lng)}:${Math.round(map.getCenter().lat)}`
        : 'global';

      if (dirty || zoomBucket !== lastZoomBucket || centerBucket !== lastCenterBucket) {
        lastCenterBucket = centerBucket;
        rebuildGeometry(zoom);
        if (lineVbo && lineVerts.length > 0) {
          gl.bindBuffer(gl.ARRAY_BUFFER, lineVbo);
          gl.bufferData(gl.ARRAY_BUFFER, lineVerts, gl.DYNAMIC_DRAW);
        }
        if (triVbo && triVerts.length > 0) {
          gl.bindBuffer(gl.ARRAY_BUFFER, triVbo);
          gl.bufferData(gl.ARRAY_BUFFER, triVerts, gl.DYNAMIC_DRAW);
        }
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
