import type maplibregl from 'maplibre-gl';

function makeCanvas(size = 48): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function drawAircraftIcon(color: string, glowColor: string): HTMLCanvasElement {
  const [canvas, ctx] = makeCanvas(48);
  ctx.translate(24, 24);
  ctx.shadowColor = glowColor;
  ctx.shadowBlur = 6;
  ctx.fillStyle = color;

  // Sleek tactical swept-wing aircraft pointing North (0 deg)
  ctx.beginPath();
  ctx.moveTo(0, -17);
  ctx.lineTo(3.2, -5);
  ctx.lineTo(16, 4);
  ctx.lineTo(16, 7.5);
  ctx.lineTo(3.2, 3.5);
  ctx.lineTo(2.4, 12);
  ctx.lineTo(7.5, 16);
  ctx.lineTo(7.5, 18);
  ctx.lineTo(0, 15.5);
  ctx.lineTo(-7.5, 18);
  ctx.lineTo(-7.5, 16);
  ctx.lineTo(-2.4, 12);
  ctx.lineTo(-3.2, 3.5);
  ctx.lineTo(-16, 7.5);
  ctx.lineTo(-16, 4);
  ctx.lineTo(-3.2, -5);
  ctx.closePath();
  ctx.fill();

  return canvas;
}

function drawLightPlaneIcon(color: string, glowColor: string): HTMLCanvasElement {
  const [canvas, ctx] = makeCanvas(48);
  ctx.translate(24, 24);
  ctx.shadowColor = glowColor;
  ctx.shadowBlur = 5;
  ctx.fillStyle = color;

  // Straight-wing general aviation / private plane silhouette pointing North (0 deg)
  ctx.beginPath();
  ctx.moveTo(0, -17);
  ctx.lineTo(2.4, -10);
  ctx.lineTo(2.4, -4);
  ctx.lineTo(17, -3);
  ctx.lineTo(17, 2);
  ctx.lineTo(2.2, 2);
  ctx.lineTo(1.8, 11);
  ctx.lineTo(7, 13);
  ctx.lineTo(7, 16);
  ctx.lineTo(0, 15);
  ctx.lineTo(-7, 16);
  ctx.lineTo(-7, 13);
  ctx.lineTo(-1.8, 11);
  ctx.lineTo(-2.2, 2);
  ctx.lineTo(-17, 2);
  ctx.lineTo(-17, -3);
  ctx.lineTo(-2.4, -4);
  ctx.lineTo(-2.4, -10);
  ctx.closePath();
  ctx.fill();

  return canvas;
}

function drawDroneIcon(color: string, glowColor: string): HTMLCanvasElement {
  const [canvas, ctx] = makeCanvas(48);
  ctx.translate(24, 24);
  ctx.shadowColor = glowColor;
  ctx.shadowBlur = 7;
  ctx.fillStyle = color;

  // High-aspect-ratio UAV / Reaper / Global Hawk silhouette pointing North
  ctx.beginPath();
  ctx.moveTo(0, -16);
  ctx.lineTo(2.4, -7);
  ctx.lineTo(21, -2.5);
  ctx.lineTo(21, 0.8);
  ctx.lineTo(2.4, -0.8);
  ctx.lineTo(1.8, 10);
  ctx.lineTo(7, 15.5);
  ctx.lineTo(7, 17.5);
  ctx.lineTo(0, 14);
  ctx.lineTo(-7, 17.5);
  ctx.lineTo(-7, 15.5);
  ctx.lineTo(-1.8, 10);
  ctx.lineTo(-2.4, -0.8);
  ctx.lineTo(-21, 0.8);
  ctx.lineTo(-21, -2.5);
  ctx.lineTo(-2.4, -7);
  ctx.closePath();
  ctx.fill();

  return canvas;
}

function drawVesselIcon(color: string): HTMLCanvasElement {
  const [canvas, ctx] = makeCanvas(48);
  ctx.translate(24, 24);
  ctx.shadowColor = color;
  ctx.shadowBlur = 5;
  ctx.fillStyle = color;

  // Pointed ship silhouette pointing North
  ctx.beginPath();
  ctx.moveTo(0, -15);
  ctx.lineTo(6.5, -3);
  ctx.lineTo(6.5, 13);
  ctx.lineTo(0, 16);
  ctx.lineTo(-6.5, 13);
  ctx.lineTo(-6.5, -3);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = '#05080D';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(0, -10);
  ctx.lineTo(0, 11);
  ctx.stroke();

  return canvas;
}

function drawSatelliteIcon(color: string): HTMLCanvasElement {
  const [canvas, ctx] = makeCanvas(48);
  ctx.translate(24, 24);
  ctx.shadowColor = color;
  ctx.shadowBlur = 7;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2;

  // Solar arrays
  ctx.fillRect(-18, -4.5, 11, 9);
  ctx.fillRect(7, -4.5, 11, 9);
  ctx.beginPath();
  ctx.moveTo(-7, 0);
  ctx.lineTo(7, 0);
  ctx.stroke();

  // Bus core
  ctx.fillStyle = '#E6EEF8';
  ctx.fillRect(-4.5, -6, 9, 12);
  ctx.strokeRect(-4.5, -6, 9, 12);

  return canvas;
}

function drawDiamondIcon(color: string): HTMLCanvasElement {
  const [canvas, ctx] = makeCanvas(48);
  ctx.translate(24, 24);
  ctx.shadowColor = color;
  ctx.shadowBlur = 7;

  ctx.strokeStyle = color;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(0, -14);
  ctx.lineTo(14, 0);
  ctx.lineTo(0, 14);
  ctx.lineTo(-14, 0);
  ctx.closePath();
  ctx.stroke();

  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(0, 0, 4.2, 0, Math.PI * 2);
  ctx.fill();

  return canvas;
}

function drawReconPinIcon(color: string): HTMLCanvasElement {
  const [canvas, ctx] = makeCanvas(48);
  ctx.translate(24, 24);
  ctx.shadowColor = color;
  ctx.shadowBlur = 6;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.2;

  ctx.beginPath();
  ctx.arc(0, 0, 11, 0, Math.PI * 2);
  ctx.stroke();

  // Crosshair ticks
  ctx.beginPath();
  ctx.moveTo(0, -17);
  ctx.lineTo(0, -7);
  ctx.moveTo(0, 7);
  ctx.lineTo(0, 17);
  ctx.moveTo(-17, 0);
  ctx.lineTo(-7, 0);
  ctx.moveTo(7, 0);
  ctx.lineTo(17, 0);
  ctx.stroke();

  ctx.fillStyle = '#E6EEF8';
  ctx.beginPath();
  ctx.arc(0, 0, 3, 0, Math.PI * 2);
  ctx.fill();

  return canvas;
}

function drawCameraIcon(color: string): HTMLCanvasElement {
  const [canvas, ctx] = makeCanvas(48);
  ctx.translate(24, 24);
  ctx.shadowColor = color;
  ctx.shadowBlur = 7;

  // Outer optical node housing
  ctx.fillStyle = '#05080D';
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.roundRect(-12, -8, 18, 16, 3);
  ctx.fill();
  ctx.stroke();

  // Lens hood / direction pointing East-ish or lens circle
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(6, -5);
  ctx.lineTo(16, -9);
  ctx.lineTo(16, 9);
  ctx.lineTo(6, 5);
  ctx.closePath();
  ctx.fill();

  // Active iris dot
  ctx.fillStyle = '#E6EEF8';
  ctx.beginPath();
  ctx.arc(-3, 0, 3.2, 0, Math.PI * 2);
  ctx.fill();

  return canvas;
}

function registerCanvasImage(
  map: maplibregl.Map,
  name: string,
  canvas: HTMLCanvasElement
) {
  if (map.hasImage(name)) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  map.addImage(
    name,
    { width: canvas.width, height: canvas.height, data: imageData.data },
    { pixelRatio: 2 }
  );
}

export function registerTacticalMapIcons(map: maplibregl.Map) {
  registerCanvasImage(
    map,
    'icon-aircraft',
    drawAircraftIcon('#00E5FF', 'rgba(0, 229, 255, 0.75)')
  );
  registerCanvasImage(
    map,
    'icon-plane',
    drawLightPlaneIcon('#2DD4BF', 'rgba(45, 212, 191, 0.75)')
  );
  registerCanvasImage(
    map,
    'icon-aircraft-mil',
    drawAircraftIcon('#FFB020', 'rgba(255, 176, 32, 0.75)')
  );
  registerCanvasImage(
    map,
    'icon-drone',
    drawDroneIcon('#FF4D6D', 'rgba(255, 77, 109, 0.82)')
  );
  registerCanvasImage(map, 'icon-vessel', drawVesselIcon('#00FF9C'));
  registerCanvasImage(map, 'icon-vessel-mil', drawVesselIcon('#FFB020'));
  registerCanvasImage(map, 'icon-satellite', drawSatelliteIcon('#C084FC'));
  registerCanvasImage(map, 'icon-sat-US', drawSatelliteIcon('#38BDF8'));
  registerCanvasImage(map, 'icon-sat-CN', drawSatelliteIcon('#FF4D6D'));
  registerCanvasImage(map, 'icon-sat-EU', drawSatelliteIcon('#00D084'));
  registerCanvasImage(map, 'icon-sat-RU', drawSatelliteIcon('#FFB020'));
  registerCanvasImage(map, 'icon-sat-IN', drawSatelliteIcon('#FB923C'));
  registerCanvasImage(map, 'icon-sat-JP', drawSatelliteIcon('#F472B6'));
  registerCanvasImage(map, 'icon-sat-OTHER', drawSatelliteIcon('#C084FC'));
  registerCanvasImage(map, 'icon-cyber-crit', drawDiamondIcon('#FF3B5C'));
  registerCanvasImage(map, 'icon-cyber-elev', drawDiamondIcon('#FFB020'));
  registerCanvasImage(map, 'icon-cyber-info', drawDiamondIcon('#00E5FF'));
  registerCanvasImage(map, 'icon-recon', drawReconPinIcon('#38BDF8'));
  registerCanvasImage(map, 'icon-camera', drawCameraIcon('#64748B'));
  registerCanvasImage(map, 'icon-camera-live', drawCameraIcon('#00FF9C'));
}
