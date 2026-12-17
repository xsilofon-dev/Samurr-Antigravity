import * as THREE from 'three';
import { BRUSH_MATERIALS } from '../world/mapSchema.js';

/**
 * Paintable ground canvas texture mapped to the 60×60 world ground plane.
 * Replays vector strokes from map.groundPaint.strokes so maps stay compact & AI-editable.
 */
export function createBrushEngine(arenaWidth = 60, arenaDepth = 60) {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;

  // Deterministic pseudo-random specks so base ground always looks crisp in ASCII
  function seededNoise(i) {
    const x = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
    return x - Math.floor(x);
  }

  function worldToCanvas(wx, wz) {
    const u = (wx / arenaWidth) + 0.5;
    const v = (wz / arenaDepth) + 0.5;
    return [u * size, v * size];
  }

  function drawBase(baseColor = '#2d3544') {
    ctx.globalAlpha = 1.0;
    ctx.fillStyle = baseColor;
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 2200; i++) {
      const v = 38 + Math.floor(seededNoise(i * 3) * 58);
      ctx.fillStyle = `rgb(${v},${v + 6},${v + 14})`;
      const x = seededNoise(i * 3 + 1) * size;
      const y = seededNoise(i * 3 + 2) * size;
      const w = 4 + seededNoise(i * 5) * 10;
      const h = 2 + seededNoise(i * 7) * 5;
      ctx.fillRect(x, y, w, h);
    }
  }

  function drawStroke(stroke, seedOffset = 0) {
    if (!stroke || !stroke.points || stroke.points.length === 0) return;
    const mat = BRUSH_MATERIALS[stroke.material] || BRUSH_MATERIALS.stone_road;
    const pxRadius = Math.max(2, (stroke.radius / arenaWidth) * size);

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = mat.color;
    ctx.fillStyle = mat.color;
    ctx.globalAlpha = stroke.opacity ?? 0.85;
    ctx.lineWidth = pxRadius * 2;

    if (stroke.points.length === 1) {
      const [cx, cy] = worldToCanvas(stroke.points[0][0], stroke.points[0][1]);
      ctx.beginPath();
      ctx.arc(cx, cy, pxRadius, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      stroke.points.forEach((pt, idx) => {
        const [cx, cy] = worldToCanvas(pt[0], pt[1]);
        if (idx === 0) ctx.moveTo(cx, cy);
        else ctx.lineTo(cx, cy);
      });
      ctx.stroke();
    }

    // Subtle texture grain along stroke so ASCII Sobel reads roads/water/grass distinctly
    ctx.fillStyle = mat.speck;
    ctx.globalAlpha = (stroke.opacity ?? 0.85) * 0.55;
    for (let i = 0; i < stroke.points.length; i++) {
      const [cx, cy] = worldToCanvas(stroke.points[i][0], stroke.points[i][1]);
      for (let k = 0; k < 6; k++) {
        const idx = seedOffset + i * 11 + k * 7;
        const ang = seededNoise(idx) * Math.PI * 2;
        const rad = seededNoise(idx + 1) * pxRadius * 0.88;
        const sx = cx + Math.cos(ang) * rad;
        const sy = cy + Math.sin(ang) * rad;
        ctx.fillRect(sx, sy, 3 + seededNoise(idx + 2) * 5, 2 + seededNoise(idx + 3) * 3);
      }
    }
    ctx.restore();
  }

  function redrawAll(groundPaint) {
    drawBase(groundPaint?.baseColor || '#2d3544');
    const strokes = groundPaint?.strokes || [];
    for (let i = 0; i < strokes.length; i++) {
      drawStroke(strokes[i], i * 97);
    }
    texture.needsUpdate = true;
  }

  function paintIncremental(stroke) {
    drawStroke(stroke, Math.floor(Math.random() * 10000));
    texture.needsUpdate = true;
  }

  return { texture, redrawAll, paintIncremental };
}
