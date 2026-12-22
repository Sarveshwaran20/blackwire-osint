import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const ADSB_PROXIES = {
  '/api/opensky': {
    target: 'https://opensky-network.org/api',
    changeOrigin: true,
    rewrite: (p: string) => p.replace(/^\/api\/opensky/, ''),
  },
  '/api/adsb-lol': {
    target: 'https://api.adsb.lol/v2',
    changeOrigin: true,
    rewrite: (p: string) => p.replace(/^\/api\/adsb-lol/, ''),
  },
  '/api/adsb-fi': {
    target: 'https://opendata.adsb.fi/api/v2',
    changeOrigin: true,
    rewrite: (p: string) => p.replace(/^\/api\/adsb-fi/, ''),
  },
};

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    proxy: ADSB_PROXIES,
  },
  preview: {
    proxy: ADSB_PROXIES,
  },
  worker: {
    format: 'es',
  },
  optimizeDeps: {
    exclude: ['onnxruntime-web', 'onnxruntime-web/wasm'],
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        manualChunks: {
          maplibre: ['maplibre-gl'],
          recharts: ['recharts'],
          orbital: ['satellite.js'],
          hls: ['hls.js'],
        },
      },
    },
  },
});
