# BLACKWIRE — Global OSINT & Live Telemetry Command Console

A high-performance, full-viewport Open-Source Intelligence (OSINT) command console built with **React + TypeScript + Vite + MapLibre GL JS + WebGL**, **SGP4 orbital mechanics**, **ONNX Runtime Web**, and **HLS.js**.

## Core Capabilities

- **Global Aviation Tracking (`OpenSky Network` + `adsb.lol` + `adsb.fi`):** All live airborne flights worldwide (~5,000+ simultaneous targets) with dedicated **Military** (`MIL`) and **UAV/Drone** (`DRONE`) role detection, tail registrations, airframe types, and quick `ALL / MIL+UAV / DRONES` filtering.
- **Live Maritime AIS (`Finnish Digitraffic Open AIS` + Global Corridors):** Real-time vessel locations, MMSI/IMO metadata, destinations, speed/heading vectors, and 14 strategic global shipping lanes.
- **Live Orbital Tracking (`CelesTrak` + `satellite.js` SGP4):** Real-time satellite propagation, orbital ground tracks, and footprint sensor line-of-sight spotter.
- **Live Optical Surveillance (`HLS.js`):** Thousands of CORS-open 30fps live `.m3u8` CCTV streams with interactive PTZ controls, `1.0x–5.0x` zoom, fullscreen mode (`F`), 2×2 Quad Matrix Auto-Patrol (`M`), PNG frame snapshot, and automatic offline failover.
- **In-Browser ML Vehicle Tracker & Classifier (`onnxruntime-web` Web Worker):**
  - Connected-component multi-vehicle motion tracker (`V-01`, `V-02`, ...) with background subtraction and trajectory gating.
  - Dual neural heads (`BW-VEHICLE-TYPE-NET` & `BW-VEHICLE-MODEL-NET`) trained on real Hugging Face images (`tanganke/stanford_cars` + `aryadytm/vehicle-classification`) over quantized **MobileNetV2** ONNX embeddings (`ml/train_vehicle_models.py`).
  - CSV track log export and interactive image upload workbench (`VEH-ML` tab).
- **Seismic, Cyber/OSINT & Recon Tools:** Real-time USGS earthquakes, global cyber/geopolitical incident arcs, IP/Domain/WGS84 recon lookups, Proximity Radar (`150km / 500km / 1500km`), persistent operator Watchlist, geodesic range/bearing measurement (`L`), solar day/night terminator (`T`), and Markdown SITREP export.

## Local Development

```bash
npm install
npm run dev
```

To retrain the vehicle classification models on Hugging Face datasets:

```bash
npm run train:vehicles
```

## Production Build

```bash
npm run build
```
