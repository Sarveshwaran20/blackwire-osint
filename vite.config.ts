import { defineConfig, type ProxyOptions } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

function quietProxy(
  target: string,
  rewritePrefix: RegExp,
  extra?: Partial<ProxyOptions>
): ProxyOptions {
  return {
    target,
    changeOrigin: true,
    proxyTimeout: 9000,
    timeout: 9000,
    rewrite: (p: string) => p.replace(rewritePrefix, ''),
    configure: (proxy) => {
      proxy.on('error', (_err, _req, res) => {
        if (res && 'writeHead' in res && !res.headersSent) {
          res.writeHead(503, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Upstream proxy timeout/unavailable' }));
        }
      });
    },
    ...extra,
  };
}

const ADSB_PROXIES: Record<string, ProxyOptions> = {
  '/api/opensky': quietProxy('https://opensky-network.org/api', /^\/api\/opensky/, {
    proxyTimeout: 12000,
    timeout: 12000,
  }),
  '/api/opensky-auth': quietProxy(
    'https://auth.opensky-network.org',
    /^\/api\/opensky-auth/
  ),
  '/api/adsb-lol': quietProxy('https://api.adsb.lol/v2', /^\/api\/adsb-lol/),
  '/api/adsb-fi': quietProxy('https://opendata.adsb.fi/api/v2', /^\/api\/adsb-fi/),
  '/api/airlabs': quietProxy('https://airlabs.co/api/v9', /^\/api\/airlabs/),
  '/api/hexdb': quietProxy('https://hexdb.io/api/v1', /^\/api\/hexdb/),
  '/api/metar': quietProxy('https://aviationweather.gov/api/data', /^\/api\/metar/),
  '/api/satnogs': quietProxy('https://db.satnogs.org/api', /^\/api\/satnogs/),
  '/api/tle-api': quietProxy('https://tle.ivanstanojevic.me/api/tle', /^\/api\/tle-api/),
  '/api/digitraffic': quietProxy(
    'https://meri.digitraffic.fi/api/ais/v1',
    /^\/api\/digitraffic/
  ),
  '/api/aisstream': {
    target: 'wss://stream.aisstream.io',
    ws: true,
    changeOrigin: true,
    secure: true,
    rewrite: (p: string) => p.replace(/^\/api\/aisstream/, '/v0/stream'),
    configure: (proxy) => {
      proxy.on('proxyReqWs', (proxyReq) => {
        proxyReq.removeHeader('origin');
      });
      proxy.on('error', () => {
        // Ignore transient WS disconnects silently
      });
    },
  },
  '/api/feodo': quietProxy('https://feodotracker.abuse.ch/downloads', /^\/api\/feodo/),
};

export default defineConfig(({ command }) => ({
  base: command === 'serve' ? '/' : './',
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
}));
