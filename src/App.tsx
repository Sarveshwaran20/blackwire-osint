import { lazy, Suspense, useEffect } from 'react';
import { BootOverlay } from './components/hud/BootOverlay';
import { BottomTelemetryStrip } from './components/hud/BottomTelemetryStrip';
import { LeftLayerRail } from './components/hud/LeftLayerRail';
import { RightInspectorDrawer } from './components/hud/RightInspectorDrawer';
import { TopCommandBar } from './components/hud/TopCommandBar';
import { MapCameraControls } from './components/map/MapCameraControls';
import { MapViewport } from './components/map/MapViewport';

const CommandPalette = lazy(() =>
  import('./components/hud/CommandPalette').then((m) => ({ default: m.CommandPalette }))
);
const LiveCamMatrixModal = lazy(() =>
  import('./components/hud/LiveCamMatrixModal').then((m) => ({ default: m.LiveCamMatrixModal }))
);
const ApiSourcesModal = lazy(() =>
  import('./components/hud/ApiSourcesModal').then((m) => ({ default: m.ApiSourcesModal }))
);
import { useFeedEngine } from './services/feeds/useFeedEngine';
import { useOsintStore } from './store/useOsintStore';
import type { LayerId } from './types/osint';

const KEY_TO_LAYER: Record<string, LayerId> = {
  '1': 'aviation',
  '2': 'satellites',
  '3': 'maritime',
  '4': 'seismic',
  '5': 'cyber',
  '6': 'cameras',
  '7': 'recon',
};

export function App() {
  useFeedEngine();

  const showGridOverlay = useOsintStore((s) => s.showGridOverlay);
  const showVignette = useOsintStore((s) => s.showVignette);
  const hudVisible = useOsintStore((s) => s.hudVisible);
  const uiTheme = useOsintStore((s) => s.uiTheme);

  useEffect(() => {
    document.documentElement.dataset.theme = uiTheme;
  }, [uiTheme]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);

      // Cmd/Ctrl + K always toggles Command Palette
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        const curr = useOsintStore.getState().commandPaletteOpen;
        useOsintStore.getState().setCommandPaletteOpen(!curr);
        return;
      }

      if (e.key === 'Escape') {
        const state = useOsintStore.getState();
        if (state.sourcesModalOpen) {
          state.setSourcesModalOpen(false);
          return;
        }
        if (state.matrixOpen) {
          state.setMatrixOpen(false);
          return;
        }
        if (state.watchZoneDrawRadiusKm !== null) {
          state.setWatchZoneDrawRadiusKm(null);
          return;
        }
        if (state.measureMode) {
          state.clearMeasure();
          return;
        }
        if (state.commandPaletteOpen) {
          state.setCommandPaletteOpen(false);
          return;
        }
        if (state.followEntityId) {
          state.setFollowEntityId(null);
        }
        if (state.selectedEntityId) {
          state.selectEntity(null);
        }
        return;
      }

      if (isInput || e.metaKey || e.ctrlKey || e.altKey) return;

      const lower = e.key.toLowerCase();

      // Arrow keys pan the global map when not inside a camera feed (OpticalCameraViewer handles arrows when a camera is selected)
      if (
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight' ||
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown'
      ) {
        const st = useOsintStore.getState();
        const isCameraSelected =
          Boolean(st.selectedEntityId) &&
          st.entitiesByLayer.cameras.some((c) => c.id === st.selectedEntityId);
        if (!isCameraSelected) {
          e.preventDefault();
          const dx = e.key === 'ArrowLeft' ? -140 : e.key === 'ArrowRight' ? 140 : 0;
          const dy = e.key === 'ArrowUp' ? -140 : e.key === 'ArrowDown' ? 140 : 0;
          window.dispatchEvent(new CustomEvent('ge-map-pan', { detail: { dx, dy } }));
        }
        return;
      }

      if (KEY_TO_LAYER[lower]) {
        e.preventDefault();
        useOsintStore.getState().toggleLayer(KEY_TO_LAYER[lower]);
        return;
      }

      if (lower === 'g') {
        e.preventDefault();
        useOsintStore.getState().toggleProjection();
      } else if (lower === 'v') {
        e.preventDefault();
        useOsintStore.getState().toggle3D();
      } else if (lower === 'a') {
        e.preventDefault();
        useOsintStore.getState().toggleAutoRecenter();
      } else if (lower === 't') {
        e.preventDefault();
        useOsintStore.getState().toggleTerminator();
      } else if (lower === 'r') {
        e.preventDefault();
        useOsintStore.getState().resetCamera();
      } else if (lower === 'h') {
        e.preventDefault();
        useOsintStore.getState().toggleHudVisible();
      } else if (lower === 'm') {
        e.preventDefault();
        useOsintStore.getState().toggleMatrixOpen();
      } else if (lower === 'l') {
        e.preventDefault();
        useOsintStore.getState().toggleMeasureMode();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  return (
    <main className="relative w-screen h-screen overflow-hidden bg-[#06090D] text-[#D8E2EC]">
      {/* Full-viewport WebGL MapLibre Engine */}
      <MapViewport />

      {/* Optional Tactical Grid & Vignette Overlays */}
      {showGridOverlay && (
        <div className="fixed inset-0 z-10 pointer-events-none tactical-grid-overlay" />
      )}
      {showVignette && (
        <div className="fixed inset-0 z-10 pointer-events-none tactical-vignette" />
      )}

      {/* Floating HUD Chrome */}
      <TopCommandBar />
      <LeftLayerRail />
      {hudVisible && <MapCameraControls />}
      <RightInspectorDrawer />
      <BottomTelemetryStrip />

      {/* Global Command Palette, Quad Cam Matrix & Boot Sequence */}
      <Suspense fallback={null}>
        <CommandPalette />
        <LiveCamMatrixModal />
        <ApiSourcesModal />
      </Suspense>
      <BootOverlay />
    </main>
  );
}

export default App;
