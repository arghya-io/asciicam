import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Upload,
  Play,
  Pause,
  RotateCcw,
  Copy,
  Download,
  Film,
  Github,
  Sparkles,
  Sliders,
  Eye,
  Check,
  FileText,
  Contrast,
  Layers,
  X,
  Camera,
  VideoOff,
  FlipHorizontal2,
  Aperture,
  Trash2,
} from 'lucide-react';

// --- Constants & Presets ---
const ASCII_RAMPS = {
  classic: { label: 'Classic', chars: ' .:-=+*#%@' },
  dense: { label: 'Dense', chars: ' .\'`^",:;Il!i><~+_-?][}{1)(|/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$' },
  blocks: { label: 'Blocks', chars: ' ░▒▓█' },
  minimal: { label: 'Minimal', chars: ' .:+*#' },
  binary: { label: 'Binary', chars: ' 01' },
};

const COLOR_THEMES = {
  mono: { label: 'Classic Mono', bg: '#050505', fg: '#f0f0f0', preview: '#f0f0f0' },
  color: { label: 'Source RGB', bg: '#050505', fg: '#ffffff', preview: 'linear-gradient(135deg, #38bdf8, #f472b6, #facc15)' },
  matrix: { label: 'Phosphor', bg: '#030804', fg: '#4ade80', preview: '#4ade80' },
  cyan: { label: 'Cyan Ice', bg: '#03070c', fg: '#38bdf8', preview: '#38bdf8' },
  amber: { label: 'Amber CRT', bg: '#0a0702', fg: '#fbbf24', preview: '#fbbf24' },
};

const CELL_W = 8;
const CELL_H = 12;
const MAX_VIDEO_FRAMES = 150;

// --- Utility: Percentile Computation (mirrors np.percentile) ---
function computePercentiles(floatArrays, pLow = 5, pHigh = 95) {
  let totalLen = 0;
  for (let i = 0; i < floatArrays.length; i++) {
    totalLen += floatArrays[i].length;
  }
  if (totalLen === 0) return { lo: 0, hi: 255 };

  // Build 256-bin luminance histogram for fast, exact O(N) percentile calculation
  const hist = new Uint32Array(256);
  for (let f = 0; f < floatArrays.length; f++) {
    const arr = floatArrays[f];
    for (let i = 0; i < arr.length; i++) {
      const bin = Math.max(0, Math.min(255, Math.round(arr[i])));
      hist[bin]++;
    }
  }

  const targetLow = (pLow / 100) * totalLen;
  const targetHigh = (pHigh / 100) * totalLen;

  let lo = 0;
  let hi = 255;
  let acc = 0;
  let foundLo = false;

  for (let b = 0; b < 256; b++) {
    acc += hist[b];
    if (!foundLo && acc >= targetLow) {
      lo = b;
      foundLo = true;
    }
    if (acc >= targetHigh) {
      hi = b;
      break;
    }
  }

  if (hi - lo < 1) {
    hi = Math.min(255, lo + 1);
  }
  return { lo, hi };
}

// --- Utility: Convert Raw Luminance Frames -> ASCII Index Grids ---
function buildAsciiFrames(rawLumaFrames, rawColorFrames, rampChars, invert) {
  const { lo, hi } = computePercentiles(rawLumaFrames, 5, 95);
  const range = Math.max(1e-5, hi - lo);
  const maxIdx = Math.max(1, rampChars.length - 1);

  const frames = rawLumaFrames.map((luma, fIdx) => {
    const indices = new Uint8Array(luma.length);
    for (let i = 0; i < luma.length; i++) {
      let norm = (luma[i] - lo) / range;
      if (norm < 0) norm = 0;
      else if (norm > 1) norm = 1;
      if (invert) norm = 1 - norm;
      indices[i] = Math.round(norm * maxIdx);
    }
    return {
      indices,
      colors: rawColorFrames ? rawColorFrames[fIdx] : null,
    };
  });

  return { frames, contrastRange: { lo, hi } };
}

// --- Utility: Sample Pixels from any Canvas/Image/Video onto Offscreen Grid ---
function sampleSourceToGrid(source, srcW, srcH, cols, sampleCanvas, mirror = false) {
  const aspect = srcW > 0 ? srcH / srcW : 0.5625;
  const rows = Math.max(8, Math.round(aspect * cols * (CELL_W / CELL_H)));

  if (sampleCanvas.width !== cols) sampleCanvas.width = cols;
  if (sampleCanvas.height !== rows) sampleCanvas.height = rows;
  const ctx = sampleCanvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.clearRect(0, 0, cols, rows);
  if (mirror) {
    ctx.save();
    ctx.translate(cols, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(source, 0, 0, cols, rows);
    ctx.restore();
  } else {
    ctx.drawImage(source, 0, 0, cols, rows);
  }

  const imgData = ctx.getImageData(0, 0, cols, rows).data;
  const count = cols * rows;
  const luma = new Float32Array(count);
  const colors = new Uint8Array(count * 3);

  for (let i = 0; i < count; i++) {
    const p = i * 4;
    const r = imgData[p];
    const g = imgData[p + 1];
    const b = imgData[p + 2];
    const a = imgData[p + 3] / 255;
    // Standard Rec.601 luminance (same weighting as OpenCV BGR2GRAY)
    luma[i] = (0.299 * r + 0.587 * g + 0.114 * b) * a;
    colors[i * 3] = Math.round(r * a);
    colors[i * 3 + 1] = Math.round(g * a);
    colors[i * 3 + 2] = Math.round(b * a);
  }

  return { luma, colors, rows };
}

// --- Procedural Demo Generators (sampled pixel-by-pixel via the exact same pipeline) ---
function generateDemoFrames(presetId, cols) {
  const drawCanvas = document.createElement('canvas');
  const sampleCanvas = document.createElement('canvas');
  const W = 480;
  const H = 270;
  drawCanvas.width = W;
  drawCanvas.height = H;
  const ctx = drawCanvas.getContext('2d');

  const rawLumaFrames = [];
  const rawColorFrames = [];
  let rows = 0;

  if (presetId === 'eyes') {
    const totalFrames = 48;
    for (let f = 0; f < totalFrames; f++) {
      const t = f / totalFrames;
      const angle = t * Math.PI * 2;

      // Subtle gaze drift
      const lookX = Math.sin(angle) * 26;
      const lookY = Math.cos(angle * 2) * 7;

      // Natural blink near t = 0.72..0.84
      let blink = 0;
      if (t > 0.70 && t < 0.86) {
        const bt = (t - 0.70) / 0.16;
        blink = Math.sin(bt * Math.PI);
      }
      const openFactor = Math.max(0.04, 1 - blink * 0.96);

      ctx.fillStyle = '#040404';
      ctx.fillRect(0, 0, W, H);

      // Soft ambient brow/cheek shading
      const bgGlow = ctx.createRadialGradient(W / 2, H / 2, 20, W / 2, H / 2, 260);
      bgGlow.addColorStop(0, 'rgba(65, 72, 85, 0.35)');
      bgGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = bgGlow;
      ctx.fillRect(0, 0, W, H);

      const eyeCenters = [W * 0.31, W * 0.69];
      const eyeY = H * 0.52;
      const eyeRx = 72;
      const eyeRy = 38 * openFactor;

      eyeCenters.forEach((cx, idx) => {
        // Eyebrow arc
        ctx.save();
        ctx.strokeStyle = 'rgba(210, 215, 225, 0.55)';
        ctx.lineWidth = 10;
        ctx.lineCap = 'round';
        ctx.beginPath();
        const dir = idx === 0 ? -1 : 1;
        ctx.moveTo(cx - 72, eyeY - 58 + dir * 4);
        ctx.quadraticCurveTo(cx, eyeY - 82, cx + 72, eyeY - 58 - dir * 4);
        ctx.stroke();
        ctx.restore();

        // Eye socket shadow
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(cx - eyeRx, eyeY);
        ctx.quadraticCurveTo(cx, eyeY - eyeRy * 1.65, cx + eyeRx, eyeY);
        ctx.quadraticCurveTo(cx, eyeY + eyeRy * 1.45, cx - eyeRx, eyeY);
        ctx.closePath();

        // Sclera gradient
        const scleraGrad = ctx.createRadialGradient(cx, eyeY, 8, cx, eyeY, eyeRx);
        scleraGrad.addColorStop(0, '#eef2f6');
        scleraGrad.addColorStop(0.68, '#b8c2cf');
        scleraGrad.addColorStop(1, '#4b5563');
        ctx.fillStyle = scleraGrad;
        ctx.fill();
        ctx.clip();

        // Iris
        const ix = cx + lookX;
        const iy = eyeY + lookY;
        const irisR = 29;
        const irisGrad = ctx.createRadialGradient(ix, iy, 5, ix, iy, irisR);
        irisGrad.addColorStop(0, '#090d16');
        irisGrad.addColorStop(0.35, '#1e3a5f');
        irisGrad.addColorStop(0.75, '#60a5fa');
        irisGrad.addColorStop(1, '#0f172a');
        ctx.fillStyle = irisGrad;
        ctx.beginPath();
        ctx.arc(ix, iy, irisR, 0, Math.PI * 2);
        ctx.fill();

        // Radial iris fibers
        ctx.strokeStyle = 'rgba(186, 230, 253, 0.35)';
        ctx.lineWidth = 1.4;
        for (let k = 0; k < 18; k++) {
          const a = (k / 18) * Math.PI * 2;
          ctx.beginPath();
          ctx.moveTo(ix + Math.cos(a) * 11, iy + Math.sin(a) * 11);
          ctx.lineTo(ix + Math.cos(a) * (irisR - 2), iy + Math.sin(a) * (irisR - 2));
          ctx.stroke();
        }

        // Pupil
        ctx.fillStyle = '#020202';
        ctx.beginPath();
        ctx.arc(ix, iy, 12, 0, Math.PI * 2);
        ctx.fill();

        // Catchlight reflection
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(ix - 8, iy - 8, 5.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(ix + 6, iy + 5, 2.2, 0, Math.PI * 2);
        ctx.fill();

        // Upper lid shadow inside sclera
        const lidShadow = ctx.createLinearGradient(cx, eyeY - eyeRy, cx, eyeY - eyeRy + 20);
        lidShadow.addColorStop(0, 'rgba(0,0,0,0.65)');
        lidShadow.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = lidShadow;
        ctx.fillRect(cx - eyeRx, eyeY - eyeRy - 10, eyeRx * 2, 34);

        ctx.restore();

        // Eyelid rim highlights
        ctx.save();
        ctx.strokeStyle = '#f8fafc';
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.moveTo(cx - eyeRx, eyeY);
        ctx.quadraticCurveTo(cx, eyeY - eyeRy * 1.65, cx + eyeRx, eyeY);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(180, 190, 205, 0.5)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(cx - eyeRx, eyeY);
        ctx.quadraticCurveTo(cx, eyeY + eyeRy * 1.45, cx + eyeRx, eyeY);
        ctx.stroke();
        ctx.restore();
      });

      const sampled = sampleSourceToGrid(drawCanvas, W, H, cols, sampleCanvas);
      rows = sampled.rows;
      rawLumaFrames.push(sampled.luma);
      rawColorFrames.push(sampled.colors);
    }
    return { rawLumaFrames, rawColorFrames, rows, isVideo: true, name: 'Demo: Blinking Eyes (48 frames)' };
  }

  if (presetId === 'orbit') {
    const totalFrames = 48;
    for (let f = 0; f < totalFrames; f++) {
      const t = (f / totalFrames) * Math.PI * 2;
      ctx.fillStyle = '#030305';
      ctx.fillRect(0, 0, W, H);

      const cx = W / 2;
      const cy = H / 2;

      // Back ring
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-0.35);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.65)';
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.ellipse(0, 0, 160, 44, 0, Math.PI, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // Main 3D-lit sphere
      const lx = cx + Math.cos(t) * 55;
      const ly = cy + Math.sin(t) * 28 - 22;
      const sphereGrad = ctx.createRadialGradient(lx, ly, 10, cx, cy, 82);
      sphereGrad.addColorStop(0, '#ffffff');
      sphereGrad.addColorStop(0.32, '#93c5fd');
      sphereGrad.addColorStop(0.7, '#1d4ed8');
      sphereGrad.addColorStop(1, '#090d1a');
      ctx.fillStyle = sphereGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, 80, 0, Math.PI * 2);
      ctx.fill();

      // Front ring
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-0.35);
      ctx.strokeStyle = 'rgba(241, 245, 249, 0.92)';
      ctx.lineWidth = 12;
      ctx.beginPath();
      ctx.ellipse(0, 0, 160, 44, 0, 0, Math.PI);
      ctx.stroke();
      ctx.restore();

      // Orbiting moon
      const mx = cx + Math.cos(t) * 168;
      const my = cy + Math.sin(t) * 52;
      const moonGrad = ctx.createRadialGradient(mx - 5, my - 5, 2, mx, my, 18);
      moonGrad.addColorStop(0, '#fef08a');
      moonGrad.addColorStop(0.6, '#f97316');
      moonGrad.addColorStop(1, '#431407');
      ctx.fillStyle = moonGrad;
      ctx.beginPath();
      ctx.arc(mx, my, 18, 0, Math.PI * 2);
      ctx.fill();

      const sampled = sampleSourceToGrid(drawCanvas, W, H, cols, sampleCanvas);
      rows = sampled.rows;
      rawLumaFrames.push(sampled.luma);
      rawColorFrames.push(sampled.colors);
    }
    return { rawLumaFrames, rawColorFrames, rows, isVideo: true, name: 'Demo: Orbital Sphere (48 frames)' };
  }

  // Static photo demo: Geometric Lighthouse / Moonrise
  ctx.fillStyle = '#04060a';
  ctx.fillRect(0, 0, W, H);
  const sky = ctx.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#090d16');
  sky.addColorStop(0.65, '#1e293b');
  sky.addColorStop(1, '#020617');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);

  // Full moon
  const moonG = ctx.createRadialGradient(320, 78, 6, 320, 78, 54);
  moonG.addColorStop(0, '#ffffff');
  moonG.addColorStop(0.6, '#e2e8f0');
  moonG.addColorStop(0.85, 'rgba(148, 163, 184, 0.35)');
  moonG.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = moonG;
  ctx.beginPath();
  ctx.arc(320, 78, 54, 0, Math.PI * 2);
  ctx.fill();

  // Mountain layers
  const drawMountain = (points, color) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, H);
    points.forEach(([px, py]) => ctx.lineTo(px, py));
    ctx.lineTo(W, H);
    ctx.closePath();
    ctx.fill();
  };
  drawMountain([[0, 195], [90, 125], [185, 175], [295, 110], [410, 165], [480, 130]], '#64748b');
  drawMountain([[0, 215], [70, 165], [155, 200], [250, 145], [360, 198], [480, 160]], '#cbd5e1');
  drawMountain([[0, 235], [120, 190], [230, 222], [350, 185], [480, 225]], '#334155');

  // Water reflection shimmer
  for (let i = 0; i < 8; i++) {
    ctx.fillStyle = `rgba(248, 250, 252, ${0.7 - i * 0.07})`;
    const rw = 65 - i * 6;
    ctx.fillRect(320 - rw / 2, 230 + i * 5, rw, 2.5);
  }

  const sampled = sampleSourceToGrid(drawCanvas, W, H, cols, sampleCanvas);
  return {
    rawLumaFrames: [sampled.luma],
    rawColorFrames: [sampled.colors],
    rows: sampled.rows,
    isVideo: false,
    name: 'Demo: Moonlit Peaks (Photo)',
  };
}

// --- Helper: Copy Text to Clipboard with Fallback ---
async function copyTextSafe(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export default function App() {
  // --- Engine Settings ---
  const [cols, setCols] = useState(110);
  const [fps, setFps] = useState(30);
  const [introDuration, setIntroDuration] = useState(2.5);
  const [rampKey, setRampKey] = useState('classic');
  const [themeKey, setThemeKey] = useState('mono');
  const [invert, setInvert] = useState(false);

  // --- Media & Processing State ---
  const [activePreset, setActivePreset] = useState('eyes');
  const [uploadedFile, setUploadedFile] = useState(null); // { file, type: 'image'|'video', name, url }
  const [isCameraActive, setIsCameraActive] = useState(false);
  const [mirrorCam, setMirrorCam] = useState(true);
  const [camError, setCamError] = useState(null);
  const [mediaInfo, setMediaInfo] = useState({
    name: 'Demo: Blinking Eyes (48 frames)',
    isVideo: true,
    rows: 0,
    frameCount: 0,
    contrastRange: { lo: 0, hi: 255 },
  });
  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [progressLabel, setProgressLabel] = useState('');
  const [isDragging, setIsDragging] = useState(false);

  // --- Playback State ---
  const [isPlaying, setIsPlaying] = useState(true);
  const [currentFrame, setCurrentFrame] = useState(0);
  const [phase, setPhase] = useState('intro'); // 'intro' | 'playback'
  const [toast, setToast] = useState(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showGallery, setShowGallery] = useState(false);

  // --- Photo Snap & Video Recording State ---
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [shutterFlash, setShutterFlash] = useState(false);
  const [captures, setCaptures] = useState([]); // [{ id, type: 'photo'|'video', url, ext, label, createdAt }]

  // --- Refs for High-Speed Render Loop ---
  const canvasRef = useRef(null);
  const fileInputRef = useRef(null);
  const rawDataRef = useRef({ rawLumaFrames: [], rawColorFrames: [], rows: 0, isVideo: false });
  const asciiFramesRef = useRef([]);
  const particlesRef = useRef([]);
  const glyphSpritesRef = useRef([]);
  const animRef = useRef({
    rafId: null,
    lastTime: 0,
    elapsed: 0,
    frameAccumulator: 0,
    frameIdx: 0,
  });
  const cancelExtractionRef = useRef(false);
  const camVideoRef = useRef(null);
  const camStreamRef = useRef(null);
  const camSampleCanvasRef = useRef(null);
  const camContrastRef = useRef({ lo: 15, hi: 240, initialized: false });
  const mediaRecorderRef = useRef(null);
  const recordedChunksRef = useRef([]);
  const recordTimerRef = useRef(null);
  const capturesRef = useRef([]);

  const showToast = useCallback((msg) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2600);
  }, []);

  // --- Build Pre-Rendered Monochrome Glyph Sprites (like Pygame char_surfaces) ---
  const rebuildGlyphSprites = useCallback((rampChars, fgColor) => {
    const sprites = [];
    for (let i = 0; i < rampChars.length; i++) {
      const c = document.createElement('canvas');
      c.width = CELL_W;
      c.height = CELL_H;
      const gctx = c.getContext('2d');
      gctx.font = `bold ${CELL_H}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
      gctx.textBaseline = 'top';
      gctx.fillStyle = fgColor;
      gctx.fillText(rampChars[i], 0, 0);
      sprites.push(c);
    }
    glyphSpritesRef.current = sprites;
  }, []);

  // --- Build Scatter Particles from Frame 0 (exact port of Python script) ---
  const rebuildParticles = useCallback((firstFrame, gridCols, gridRows) => {
    if (!firstFrame) {
      particlesRef.current = [];
      return;
    }
    const winW = gridCols * CELL_W;
    const winH = gridRows * CELL_H;
    const list = [];
    const { indices, colors } = firstFrame;

    for (let r = 0; r < gridRows; r++) {
      for (let c = 0; c < gridCols; c++) {
        const flatIdx = r * gridCols + c;
        const charIdx = indices[flatIdx];
        if (charIdx === 0) continue; // Skip blank space characters
        const tx = c * CELL_W;
        const ty = r * CELL_H;
        const sx = Math.random() * (winW + 100) - 50;
        const sy = Math.random() * (winH + 100) - 50;
        const colorStr = colors
          ? `rgb(${colors[flatIdx * 3]},${colors[flatIdx * 3 + 1]},${colors[flatIdx * 3 + 2]})`
          : '#f0f0f0';
        list.push({ sx, sy, tx, ty, charIdx, colorStr });
      }
    }
    particlesRef.current = list;
  }, []);

  // --- Trigger Intro Animation ---
  const replayIntro = useCallback(() => {
    animRef.current.elapsed = 0;
    animRef.current.frameIdx = 0;
    animRef.current.frameAccumulator = 0;
    setCurrentFrame(0);
    setPhase('intro');
    setIsPlaying(true);
    const first = asciiFramesRef.current[0];
    if (first && rawDataRef.current.rows > 0) {
      rebuildParticles(first, cols, rawDataRef.current.rows);
    }
  }, [cols, rebuildParticles]);

  // --- Stop Live Camera Stream ---
  const stopCamera = useCallback(() => {
    if (camStreamRef.current) {
      camStreamRef.current.getTracks().forEach((track) => track.stop());
      camStreamRef.current = null;
    }
    if (camVideoRef.current) {
      camVideoRef.current.srcObject = null;
    }
    setIsCameraActive(false);
    setCamError(null);
  }, []);

  // --- Start Live Camera Stream ---
  const startCamera = useCallback(async () => {
    setCamError(null);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      const msg = 'Camera API is unavailable in this browser or context.';
      setCamError(msg);
      showToast(msg);
      return;
    }

    stopCamera();
    cancelExtractionRef.current = true;
    setIsProcessing(true);
    setProgress(40);
    setProgressLabel('Requesting camera access...');

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 640 },
          height: { ideal: 360 },
        },
        audio: false,
      });

      camStreamRef.current = stream;
      let vid = camVideoRef.current;
      if (!vid) {
        vid = document.createElement('video');
        vid.muted = true;
        vid.playsInline = true;
        camVideoRef.current = vid;
      }
      vid.srcObject = stream;

      await new Promise((resolve, reject) => {
        vid.onloadedmetadata = () => {
          vid.play().then(resolve).catch(reject);
        };
        vid.onerror = () => reject(new Error('Could not initialize camera video stream.'));
      });

      if (!camSampleCanvasRef.current) {
        camSampleCanvasRef.current = document.createElement('canvas');
      }

      const vw = vid.videoWidth || 640;
      const vh = vid.videoHeight || 360;
      const firstSample = sampleSourceToGrid(vid, vw, vh, cols, camSampleCanvasRef.current, mirrorCam);
      const { lo, hi } = computePercentiles([firstSample.luma], 5, 95);
      camContrastRef.current = { lo, hi, initialized: true };

      const rampChars = ASCII_RAMPS[rampKey].chars;
      const theme = COLOR_THEMES[themeKey];
      rebuildGlyphSprites(rampChars, theme.fg);

      const { frames, contrastRange } = buildAsciiFrames(
        [firstSample.luma],
        [firstSample.colors],
        rampChars,
        invert
      );

      rawDataRef.current = {
        rawLumaFrames: [firstSample.luma],
        rawColorFrames: [firstSample.colors],
        rows: firstSample.rows,
        isVideo: true,
        name: 'Live Camera Feed',
      };
      asciiFramesRef.current = frames;
      rebuildParticles(frames[0], cols, firstSample.rows);

      animRef.current.elapsed = 0;
      animRef.current.frameIdx = 0;
      animRef.current.frameAccumulator = 0;

      setActivePreset(null);
      setUploadedFile(null);
      setIsCameraActive(true);
      setPhase('intro');
      setCurrentFrame(0);
      setIsPlaying(true);
      setMediaInfo({
        name: `Live Camera (${vw}×${vh})`,
        isVideo: true,
        rows: firstSample.rows,
        frameCount: 1,
        contrastRange,
      });
      setProgress(100);
      setIsProcessing(false);
      showToast('Live camera feed active');
    } catch (err) {
      stopCamera();
      setIsProcessing(false);
      const msg =
        err?.name === 'NotAllowedError'
          ? 'Camera permission denied. Allow camera access and try again.'
          : err?.name === 'NotFoundError'
          ? 'No camera device found.'
          : err?.message || 'Could not start camera feed.';
      setCamError(msg);
      showToast(msg);
    }
  }, [cols, invert, mirrorCam, rampKey, themeKey, rebuildGlyphSprites, rebuildParticles, showToast, stopCamera]);

  // --- Recompute ASCII Mapping when Ramp / Invert / Theme Changes (without re-decoding video!) ---
  const applyAsciiMapping = useCallback(
    (rawLumaFrames, rawColorFrames, rows, isVideo, name, triggerIntro = false) => {
      const rampChars = ASCII_RAMPS[rampKey].chars;
      const theme = COLOR_THEMES[themeKey];
      rebuildGlyphSprites(rampChars, theme.fg);

      const { frames, contrastRange } = buildAsciiFrames(
        rawLumaFrames,
        rawColorFrames,
        rampChars,
        invert
      );
      asciiFramesRef.current = frames;
      setMediaInfo({
        name,
        isVideo,
        rows,
        frameCount: frames.length,
        contrastRange,
      });

      if (triggerIntro) {
        rebuildParticles(frames[0], cols, rows);
        animRef.current.elapsed = 0;
        animRef.current.frameIdx = 0;
        animRef.current.frameAccumulator = 0;
        setCurrentFrame(0);
        setPhase('intro');
        setIsPlaying(true);
      } else {
        // Update particles in place if currently in intro
        rebuildParticles(frames[0], cols, rows);
        if (animRef.current.frameIdx >= frames.length) {
          animRef.current.frameIdx = 0;
          setCurrentFrame(0);
        }
      }
    },
    [cols, invert, rampKey, themeKey, rebuildGlyphSprites, rebuildParticles]
  );

  // --- Process Uploaded Image Pixel-by-Pixel ---
  const processImageFile = useCallback(
    (fileUrl, fileName, targetCols) => {
      setIsProcessing(true);
      setProgress(25);
      setProgressLabel('Reading image pixels...');

      const img = new Image();
      img.onload = () => {
        const sampleCanvas = document.createElement('canvas');
        const sampled = sampleSourceToGrid(img, img.naturalWidth, img.naturalHeight, targetCols, sampleCanvas);
        rawDataRef.current = {
          rawLumaFrames: [sampled.luma],
          rawColorFrames: [sampled.colors],
          rows: sampled.rows,
          isVideo: false,
          name: fileName,
        };
        setProgress(100);
        setIsProcessing(false);
        applyAsciiMapping(
          [sampled.luma],
          [sampled.colors],
          sampled.rows,
          false,
          fileName,
          true
        );
      };
      img.onerror = () => {
        setIsProcessing(false);
        showToast('Could not decode that image file.');
      };
      img.src = fileUrl;
    },
    [applyAsciiMapping, showToast]
  );

  // --- Process Uploaded Video Frame-by-Frame & Pixel-by-Pixel ---
  const processVideoFile = useCallback(
    async (fileUrl, fileName, targetCols, targetFps) => {
      cancelExtractionRef.current = false;
      setIsProcessing(true);
      setProgress(5);
      setProgressLabel('Loading video metadata...');

      const video = document.createElement('video');
      video.src = fileUrl;
      video.muted = true;
      video.playsInline = true;
      video.crossOrigin = 'anonymous';
      video.preload = 'auto';

      try {
        await new Promise((resolve, reject) => {
          video.onloadedmetadata = resolve;
          video.onerror = () => reject(new Error('Failed to load video metadata.'));
        });

        const duration = video.duration;
        if (!duration || !Number.isFinite(duration) || duration <= 0) {
          throw new Error('Invalid video duration.');
        }

        // Cap total extracted frames so browser memory stays responsive
        const desiredFrames = Math.max(1, Math.floor(duration * Math.min(targetFps, 24)));
        const frameCount = Math.min(MAX_VIDEO_FRAMES, desiredFrames);
        const step = duration / frameCount;

        const sampleCanvas = document.createElement('canvas');
        const rawLumaFrames = [];
        const rawColorFrames = [];
        let rows = 0;

        for (let i = 0; i < frameCount; i++) {
          if (cancelExtractionRef.current) return;

          const seekTime = Math.min(duration - 0.001, i * step);
          await new Promise((resolve) => {
            const onSeeked = () => {
              video.removeEventListener('seeked', onSeeked);
              resolve();
            };
            video.addEventListener('seeked', onSeeked);
            video.currentTime = seekTime;
          });

          const sampled = sampleSourceToGrid(
            video,
            video.videoWidth || 640,
            video.videoHeight || 360,
            targetCols,
            sampleCanvas
          );
          rows = sampled.rows;
          rawLumaFrames.push(sampled.luma);
          rawColorFrames.push(sampled.colors);

          const pct = Math.round(((i + 1) / frameCount) * 95);
          setProgress(pct);
          setProgressLabel(`Sampling frame ${i + 1} / ${frameCount} (${targetCols}×${rows} px)...`);
        }

        if (cancelExtractionRef.current) return;

        rawDataRef.current = {
          rawLumaFrames,
          rawColorFrames,
          rows,
          isVideo: true,
          name: `${fileName} (${frameCount} frames)`,
        };

        setProgress(100);
        setIsProcessing(false);
        applyAsciiMapping(
          rawLumaFrames,
          rawColorFrames,
          rows,
          true,
          `${fileName} (${frameCount} frames)`,
          true
        );
      } catch (err) {
        if (!cancelExtractionRef.current) {
          setIsProcessing(false);
          showToast(err.message || 'Could not process video frames.');
        }
      } finally {
        video.src = '';
        video.load();
      }
    },
    [applyAsciiMapping, showToast]
  );

  // --- Load Demo or Re-Sample on `cols` or Source Change ---
  useEffect(() => {
    if (isCameraActive) return;
    cancelExtractionRef.current = true;
    const timer = setTimeout(() => {
      if (uploadedFile) {
        if (uploadedFile.type === 'image') {
          processImageFile(uploadedFile.url, uploadedFile.name, cols);
        } else {
          processVideoFile(uploadedFile.url, uploadedFile.name, cols, fps);
        }
      } else {
        setIsProcessing(true);
        setProgressLabel('Generating & sampling pixels...');
        setProgress(60);
        const demo = generateDemoFrames(activePreset, cols);
        rawDataRef.current = demo;
        setProgress(100);
        setIsProcessing(false);
        applyAsciiMapping(
          demo.rawLumaFrames,
          demo.rawColorFrames,
          demo.rows,
          demo.isVideo,
          demo.name,
          true
        );
      }
    }, 80);

    return () => {
      clearTimeout(timer);
      cancelExtractionRef.current = true;
    };
    // Intentionally omit `fps` & `applyAsciiMapping` so changing playback speed or theme doesn't re-extract video frames
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cols, activePreset, uploadedFile, isCameraActive]);

  // --- Live Re-Map when Ramp, Theme, or Invert Changes ---
  useEffect(() => {
    const raw = rawDataRef.current;
    if (raw.rawLumaFrames.length > 0) {
      applyAsciiMapping(
        raw.rawLumaFrames,
        raw.rawColorFrames,
        raw.rows,
        raw.isVideo,
        raw.name,
        false
      );
    }
  }, [rampKey, themeKey, invert, applyAsciiMapping]);

  // --- Cleanup Uploaded Object URL on Unmount ---
  useEffect(() => {
    return () => {
      if (uploadedFile?.url) {
        URL.revokeObjectURL(uploadedFile.url);
      }
    };
  }, [uploadedFile]);

  // --- Cleanup Camera Stream, Recorder & Capture URLs on Unmount ---
  useEffect(() => {
    return () => {
      if (camStreamRef.current) {
        camStreamRef.current.getTracks().forEach((track) => track.stop());
        camStreamRef.current = null;
      }
      if (recordTimerRef.current) {
        clearInterval(recordTimerRef.current);
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      capturesRef.current.forEach((item) => {
        if (item.url && item.url.startsWith('blob:')) {
          URL.revokeObjectURL(item.url);
        }
      });
    };
  }, []);

  useEffect(() => {
    capturesRef.current = captures;
  }, [captures]);

  // --- Main Canvas Render Loop (Scatter-to-Grid Intro + Looping Playback) ---
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');

    const renderFrame = (timestamp) => {
      const anim = animRef.current;
      if (!anim.lastTime) anim.lastTime = timestamp;
      const dt = Math.min(0.1, (timestamp - anim.lastTime) / 1000);
      anim.lastTime = timestamp;

      const theme = COLOR_THEMES[themeKey];
      const rampChars = ASCII_RAMPS[rampKey].chars;
      const sprites = glyphSpritesRef.current;

      // Live Camera Frame Sampling (pixel-by-pixel with smoothed P5-P95 contrast)
      if (isCameraActive && isPlaying && camVideoRef.current && camVideoRef.current.readyState >= 2) {
        const frameInterval = 1 / Math.max(1, fps);
        anim.frameAccumulator += dt;
        if (anim.frameAccumulator >= frameInterval || asciiFramesRef.current.length === 0) {
          anim.frameAccumulator %= frameInterval;
          const vid = camVideoRef.current;
          if (!camSampleCanvasRef.current) {
            camSampleCanvasRef.current = document.createElement('canvas');
          }
          const vw = vid.videoWidth || 640;
          const vh = vid.videoHeight || 360;
          const sampled = sampleSourceToGrid(vid, vw, vh, cols, camSampleCanvasRef.current, mirrorCam);
          const { lo: fLo, hi: fHi } = computePercentiles([sampled.luma], 5, 95);

          const cc = camContrastRef.current;
          if (!cc.initialized) {
            cc.lo = fLo;
            cc.hi = fHi;
            cc.initialized = true;
          } else {
            cc.lo = cc.lo * 0.85 + fLo * 0.15;
            cc.hi = cc.hi * 0.85 + fHi * 0.15;
          }

          const range = Math.max(1e-5, cc.hi - cc.lo);
          const maxIdx = Math.max(1, rampChars.length - 1);
          const indices = new Uint8Array(sampled.luma.length);
          for (let i = 0; i < sampled.luma.length; i++) {
            let norm = (sampled.luma[i] - cc.lo) / range;
            if (norm < 0) norm = 0;
            else if (norm > 1) norm = 1;
            if (invert) norm = 1 - norm;
            indices[i] = Math.round(norm * maxIdx);
          }

          const liveFrame = { indices, colors: sampled.colors };
          asciiFramesRef.current = [liveFrame];
          if (rawDataRef.current.rows !== sampled.rows) {
            rawDataRef.current.rows = sampled.rows;
            setMediaInfo((prev) => ({
              ...prev,
              rows: sampled.rows,
              contrastRange: { lo: Math.round(cc.lo), hi: Math.round(cc.hi) },
            }));
          }
          rawDataRef.current.rawLumaFrames = [sampled.luma];
          rawDataRef.current.rawColorFrames = [sampled.colors];
        }
      }

      const frames = asciiFramesRef.current;
      const rows = rawDataRef.current.rows;

      if (frames.length > 0 && rows > 0) {
        const winW = cols * CELL_W;
        const winH = rows * CELL_H;
        if (canvas.width !== winW || canvas.height !== winH) {
          canvas.width = winW;
          canvas.height = winH;
        }

        ctx.fillStyle = theme.bg;
        ctx.fillRect(0, 0, winW, winH);

        if (isPlaying) {
          anim.elapsed += dt;
        }

        const inIntro = anim.elapsed < introDuration;
        if (inIntro) {
          const t = Math.min(1, anim.elapsed / Math.max(0.05, introDuration));
          const ease = 1 - Math.pow(1 - t, 3); // Exact cubic ease-out
          const particles = particlesRef.current;

          if (themeKey === 'color') {
            ctx.font = `bold ${CELL_H}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
            ctx.textBaseline = 'top';
            for (let i = 0; i < particles.length; i++) {
              const p = particles[i];
              const x = p.sx + (p.tx - p.sx) * ease;
              const y = p.sy + (p.ty - p.sy) * ease;
              ctx.fillStyle = p.colorStr;
              ctx.fillText(rampChars[p.charIdx] || '', x, y);
            }
          } else {
            for (let i = 0; i < particles.length; i++) {
              const p = particles[i];
              const sprite = sprites[p.charIdx];
              if (!sprite) continue;
              const x = (p.sx + (p.tx - p.sx) * ease) | 0;
              const y = (p.sy + (p.ty - p.sy) * ease) | 0;
              ctx.drawImage(sprite, x, y);
            }
          }
        } else {
          if (phase !== 'playback') setPhase('playback');

          // Advance video frame at target FPS
          if (isPlaying && frames.length > 1) {
            const frameInterval = 1 / Math.max(1, fps);
            anim.frameAccumulator += dt;
            if (anim.frameAccumulator >= frameInterval) {
              const steps = Math.floor(anim.frameAccumulator / frameInterval);
              anim.frameAccumulator %= frameInterval;
              anim.frameIdx = (anim.frameIdx + steps) % frames.length;
              setCurrentFrame(anim.frameIdx);
            }
          }

          const frame = frames[anim.frameIdx] || frames[0];
          const { indices, colors } = frame;

          if (themeKey === 'color' && colors) {
            ctx.font = `bold ${CELL_H}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
            ctx.textBaseline = 'top';
            for (let r = 0; r < rows; r++) {
              const y = r * CELL_H;
              const rowOffset = r * cols;
              for (let c = 0; c < cols; c++) {
                const idx = rowOffset + c;
                const charIdx = indices[idx];
                if (charIdx === 0) continue;
                const cp = idx * 3;
                ctx.fillStyle = `rgb(${colors[cp]},${colors[cp + 1]},${colors[cp + 2]})`;
                ctx.fillText(rampChars[charIdx] || '', c * CELL_W, y);
              }
            }
          } else {
            for (let r = 0; r < rows; r++) {
              const y = r * CELL_H;
              const rowOffset = r * cols;
              for (let c = 0; c < cols; c++) {
                const charIdx = indices[rowOffset + c];
                if (charIdx === 0) continue;
                const sprite = sprites[charIdx];
                if (sprite) {
                  ctx.drawImage(sprite, c * CELL_W, y);
                }
              }
            }
          }
        }
      }

      anim.rafId = requestAnimationFrame(renderFrame);
    };

    animRef.current.lastTime = 0;
    animRef.current.rafId = requestAnimationFrame(renderFrame);

    return () => {
      if (animRef.current.rafId) {
        cancelAnimationFrame(animRef.current.rafId);
      }
    };
  }, [cols, fps, introDuration, invert, isCameraActive, isPlaying, mirrorCam, phase, rampKey, themeKey]);

  // --- File Upload Handlers ---
  const handleFileSelect = (file) => {
    if (!file) return;
    const nameLower = (file.name || '').toLowerCase();
    const imgExts = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.svg', '.avif', '.heic', '.heif', '.tif', '.tiff'];
    const vidExts = ['.mp4', '.webm', '.mov', '.m4v', '.mkv', '.avi', '.ogv', '.3gp'];
    const isImg = file.type.startsWith('image/') || imgExts.some((ext) => nameLower.endsWith(ext));
    const isVid = file.type.startsWith('video/') || vidExts.some((ext) => nameLower.endsWith(ext));
    if (!isImg && !isVid) {
      showToast('Unsupported file type. Choose any image or video.');
      return;
    }

    stopCamera();
    if (uploadedFile?.url) {
      URL.revokeObjectURL(uploadedFile.url);
    }
    const url = URL.createObjectURL(file);
    setActivePreset(null);
    setUploadedFile({
      file,
      type: isImg ? 'image' : 'video',
      name: file.name,
      url,
    });
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) handleFileSelect(file);
  };

  const selectPreset = (presetId) => {
    stopCamera();
    if (uploadedFile?.url) {
      URL.revokeObjectURL(uploadedFile.url);
    }
    setUploadedFile(null);
    setActivePreset(presetId);
  };

  // --- Export Current Frame ---
  const getCurrentAsciiText = () => {
    const frames = asciiFramesRef.current;
    const rows = rawDataRef.current.rows;
    if (!frames.length || !rows) return '';
    const frame = frames[animRef.current.frameIdx] || frames[0];
    const rampChars = ASCII_RAMPS[rampKey].chars;
    const lines = [];
    for (let r = 0; r < rows; r++) {
      let line = '';
      const rowOffset = r * cols;
      for (let c = 0; c < cols; c++) {
        line += rampChars[frame.indices[rowOffset + c]] || ' ';
      }
      lines.push(line);
    }
    return lines.join('\n');
  };

  const handleCopyAscii = async () => {
    const txt = getCurrentAsciiText();
    if (!txt) return;
    const ok = await copyTextSafe(txt);
    showToast(ok ? 'ASCII frame copied to clipboard!' : 'Could not access clipboard.');
  };

  const handleDownloadTxt = () => {
    const txt = getCurrentAsciiText();
    if (!txt) return;
    const blob = new Blob([txt], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ascii-frame-${currentFrame + 1}.txt`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Downloaded ASCII .txt file');
  };

  const handleDownloadPng = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = `ascii-vision-frame-${currentFrame + 1}.png`;
    a.click();
    showToast('Downloaded rendered PNG');
  };

  // --- Click Photo (Snap current ASCII canvas with shutter flash + save to gallery) ---
  const handleClickPhoto = () => {
    const canvas = canvasRef.current;
    if (!canvas || canvas.width === 0 || canvas.height === 0) {
      showToast('Nothing rendered to capture yet.');
      return;
    }

    setShutterFlash(true);
    setTimeout(() => setShutterFlash(false), 180);

    const dataUrl = canvas.toDataURL('image/png');
    const stamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const id = `photo-${Date.now()}`;
    const filename = `ascii-photo-${Date.now()}.png`;

    setCaptures((prev) => [
      { id, type: 'photo', url: dataUrl, filename, label: `Photo · ${stamp}` },
      ...prev.slice(0, 7),
    ]);

    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = filename;
    a.click();
    showToast('Photo captured & saved!');
  };

  // --- Start / Stop Canvas Video Recording ---
  const stopRecording = useCallback(() => {
    if (recordTimerRef.current) {
      clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    setIsRecording(false);
  }, []);

  const startRecording = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof canvas.captureStream !== 'function' || typeof MediaRecorder === 'undefined') {
      showToast('Video recording is not supported in this browser.');
      return;
    }

    try {
      const stream = canvas.captureStream(Math.max(15, Math.min(60, fps)));
      const mimeCandidates = [
        'video/webm;codecs=vp9',
        'video/webm;codecs=vp8',
        'video/webm',
        'video/mp4',
      ];
      const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
      const options = mimeType ? { mimeType, videoBitsPerSecond: 4_000_000 } : { videoBitsPerSecond: 4_000_000 };
      const recorder = new MediaRecorder(stream, options);

      recordedChunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          recordedChunksRef.current.push(e.data);
        }
      };

      recorder.onstop = () => {
        const chunks = recordedChunksRef.current;
        if (!chunks.length) return;
        const outMime = recorder.mimeType || mimeType || 'video/webm';
        const ext = outMime.includes('mp4') ? 'mp4' : 'webm';
        const blob = new Blob(chunks, { type: outMime });
        const url = URL.createObjectURL(blob);
        const filename = `ascii-recording-${Date.now()}.${ext}`;
        const stamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

        setCaptures((prev) => [
          { id: `video-${Date.now()}`, type: 'video', url, filename, label: `Video · ${stamp}` },
          ...prev.slice(0, 7),
        ]);

        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.click();
        showToast(`Recording saved as .${ext.toUpperCase()}!`);
      };

      mediaRecorderRef.current = recorder;
      recorder.start(250);
      setRecordSeconds(0);
      setIsRecording(true);
      setIsPlaying(true);

      recordTimerRef.current = setInterval(() => {
        setRecordSeconds((s) => s + 1);
      }, 1000);
      showToast('Recording ASCII canvas...');
    } catch (err) {
      showToast(err?.message || 'Could not start video recording.');
    }
  }, [fps, showToast]);

  const removeCapture = (id) => {
    setCaptures((prev) => {
      const target = prev.find((c) => c.id === id);
      if (target?.url?.startsWith('blob:')) {
        URL.revokeObjectURL(target.url);
      }
      return prev.filter((c) => c.id !== id);
    });
  };

  const formatDuration = (secs) => {
    const m = String(Math.floor(secs / 60)).padStart(2, '0');
    const s = String(secs % 60).padStart(2, '0');
    return `${m}:${s}`;
  };

  const handleScrub = (val) => {
    const idx = Number(val);
    animRef.current.elapsed = introDuration + 0.1;
    animRef.current.frameIdx = idx;
    setPhase('playback');
    setCurrentFrame(idx);
  };

  // --- Single-Page Clean Studio UI ---
  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDragging(false);
      }}
      onDrop={handleDrop}
      className="fixed inset-0 overflow-hidden bg-[#050505] text-zinc-100 font-sans select-none"
      style={{ height: '100dvh', width: '100vw' }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*,video/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleFileSelect(f);
          e.target.value = '';
        }}
      />

      {/* Full-Bleed Canvas Stage */}
      <div className="absolute inset-0 flex items-center justify-center p-3 sm:p-6 pt-14 pr-[4.25rem] sm:pr-20 pb-24">
        <canvas
          ref={canvasRef}
          className="max-h-full max-w-full h-auto w-auto object-contain block rounded-lg"
        />
      </div>

      {/* Top-Right GitHub Attribution Capsule */}
      <a
        href="https://github.com/arghya-io/asciicam"
        target="_blank"
        rel="noopener noreferrer"
        className="fixed top-3 right-3 z-40 flex items-center gap-1.5 rounded-full border border-white/15 bg-zinc-950/75 px-2.5 py-1 text-[10px] font-medium tracking-tight text-zinc-300 backdrop-blur-xl shadow-lg hover:border-white/30 hover:text-white transition"
      >
        <Github className="h-3 w-3 shrink-0" />
        <span>Enhanced by Arghya</span>
      </a>

      {/* Shutter Flash Overlay */}
      {shutterFlash && (
        <div className="pointer-events-none fixed inset-0 z-50 bg-white/85 transition-opacity duration-150" />
      )}

      {/* Drag & Drop Overlay */}
      {isDragging && !isProcessing && (
        <div className="pointer-events-none fixed inset-4 z-50 flex items-center justify-center rounded-3xl border-2 border-dashed border-white/60 bg-black/75 backdrop-blur-md">
          <div className="flex h-16 w-16 items-center justify-center rounded-full bg-white/10 text-white">
            <Upload className="h-7 w-7" />
          </div>
        </div>
      )}

      {/* Minimal Processing Progress Overlay */}
      {isProcessing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm">
          <div className="w-56 space-y-2.5 text-center">
            <div className="h-1 w-full overflow-hidden rounded-full bg-zinc-800">
              <div
                className="h-full bg-white transition-all duration-150"
                style={{ width: `${progress}%` }}
              />
            </div>
            <div className="font-mono text-[11px] text-zinc-400">{progress}%</div>
          </div>
        </div>
      )}

      {/* Top-Left Live REC Badge (Only when recording) */}
      {isRecording && (
        <div className="pointer-events-none fixed top-3 left-3 z-40 flex items-center gap-2 rounded-full border border-rose-500/40 bg-black/80 px-3 py-1 font-mono text-[11px] text-rose-300 backdrop-blur-xl">
          <span className="h-2 w-2 rounded-full bg-rose-500 animate-pulse" />
          {formatDuration(recordSeconds)}
        </div>
      )}

      {/* Both Vertical Floating Menus Stacked on the Right Side */}
      <div className="fixed right-2.5 sm:right-4 top-1/2 -translate-y-1/2 z-40 flex flex-col items-center gap-2 max-h-[calc(100dvh-9rem)] overflow-y-auto py-1">
        {/* Vertical Source Menu (5th & 6th buttons removed) */}
        <div className="flex flex-col items-center gap-1 rounded-full border border-white/10 bg-zinc-950/80 p-1.5 backdrop-blur-xl shadow-2xl">
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={isProcessing}
            title="Upload Photo or Video"
            aria-label="Upload Photo or Video"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-white/5 text-zinc-200 hover:bg-white/15 hover:text-white transition disabled:opacity-40"
          >
            <Upload className="h-4 w-4" />
          </button>

          <button
            onClick={() => {
              if (isCameraActive) {
                stopCamera();
                setActivePreset('eyes');
              } else {
                startCamera();
              }
            }}
            disabled={isProcessing}
            title={isCameraActive ? 'Stop Live Camera' : 'Start Live Camera'}
            aria-label={isCameraActive ? 'Stop Live Camera' : 'Start Live Camera'}
            className={`flex h-9 w-9 items-center justify-center rounded-full transition disabled:opacity-40 ${
              isCameraActive
                ? 'bg-rose-500/25 text-rose-300 ring-1 ring-rose-500/60 hover:bg-rose-500/35'
                : 'bg-white/5 text-zinc-200 hover:bg-white/15 hover:text-white'
            }`}
          >
            {isCameraActive ? <VideoOff className="h-4 w-4" /> : <Camera className="h-4 w-4" />}
          </button>

          {isCameraActive && (
            <button
              onClick={() => setMirrorCam((m) => !m)}
              title="Mirror Camera"
              aria-label="Mirror Camera"
              className={`flex h-9 w-9 items-center justify-center rounded-full transition ${
                mirrorCam
                  ? 'bg-white text-black'
                  : 'bg-white/5 text-zinc-300 hover:bg-white/15'
              }`}
            >
              <FlipHorizontal2 className="h-4 w-4" />
            </button>
          )}

          <div className="my-0.5 h-px w-5 bg-white/10" />

          <button
            onClick={() => selectPreset('eyes')}
            title="Eyes Demo"
            aria-label="Eyes Demo"
            className={`flex h-9 w-9 items-center justify-center rounded-full transition ${
              !uploadedFile && !isCameraActive && activePreset === 'eyes'
                ? 'bg-white text-black shadow'
                : 'text-zinc-400 hover:bg-white/10 hover:text-white'
            }`}
          >
            <Eye className="h-4 w-4" />
          </button>
        </div>

        {/* Vertical Utility Menu */}
        <div className="flex flex-col items-center gap-1 rounded-full border border-white/10 bg-zinc-950/80 p-1.5 backdrop-blur-xl shadow-2xl">
          <button
            onClick={replayIntro}
            disabled={isProcessing}
            title="Replay Scatter Intro"
            aria-label="Replay Scatter Intro"
            className="flex h-9 w-9 items-center justify-center rounded-full text-zinc-300 hover:bg-white/10 hover:text-white transition disabled:opacity-40"
          >
            <RotateCcw className="h-4 w-4" />
          </button>

          <button
            onClick={handleCopyAscii}
            disabled={isProcessing}
            title="Copy ASCII Frame"
            aria-label="Copy ASCII Frame"
            className="flex h-9 w-9 items-center justify-center rounded-full text-zinc-300 hover:bg-white/10 hover:text-white transition disabled:opacity-40"
          >
            <Copy className="h-4 w-4" />
          </button>

          <button
            onClick={handleDownloadTxt}
            disabled={isProcessing}
            title="Download .TXT"
            aria-label="Download .TXT"
            className="flex h-9 w-9 items-center justify-center rounded-full text-zinc-300 hover:bg-white/10 hover:text-white transition disabled:opacity-40"
          >
            <FileText className="h-4 w-4" />
          </button>

          <button
            onClick={() => {
              setShowGallery((v) => !v);
              setShowSettings(false);
            }}
            title="Download & Captures"
            aria-label="Download & Captures"
            className={`relative flex h-9 w-9 items-center justify-center rounded-full transition ${
              showGallery
                ? 'bg-white text-black'
                : 'text-zinc-300 hover:bg-white/10 hover:text-white'
            }`}
          >
            <Download className="h-4 w-4" />
            {captures.length > 0 && (
              <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-emerald-400 px-1 font-mono text-[10px] font-bold text-black">
                {captures.length}
              </span>
            )}
          </button>

          <button
            onClick={() => {
              setShowSettings((v) => !v);
              setShowGallery(false);
            }}
            title="Studio Controls"
            aria-label="Studio Controls"
            className={`flex h-9 w-9 items-center justify-center rounded-full transition ${
              showSettings
                ? 'bg-white text-black'
                : 'text-zinc-300 hover:bg-white/10 hover:text-white'
            }`}
          >
            <Sliders className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Floating Settings Popover */}
      {showSettings && (
        <div className="fixed top-1/2 -translate-y-1/2 right-[4.25rem] sm:right-[5rem] z-40 w-64 sm:w-72 max-h-[calc(100dvh-10rem)] overflow-y-auto rounded-2xl border border-white/10 bg-zinc-950/90 p-4 backdrop-blur-2xl shadow-2xl space-y-4">
          {/* Grid Width */}
          <div>
            <div className="flex items-center justify-between text-[11px] font-mono text-zinc-400 mb-1.5">
              <Layers className="h-3.5 w-3.5" />
              <span>{cols}</span>
            </div>
            <input
              type="range"
              min="48"
              max="160"
              step="4"
              value={cols}
              onChange={(e) => setCols(Number(e.target.value))}
              aria-label="Grid Width"
              className="w-full accent-white cursor-pointer h-1.5 bg-zinc-800 rounded-lg"
            />
          </div>

          {/* Scatter Intro Duration */}
          <div>
            <div className="flex items-center justify-between text-[11px] font-mono text-zinc-400 mb-1.5">
              <Sparkles className="h-3.5 w-3.5" />
              <span>{introDuration.toFixed(1)}s</span>
            </div>
            <input
              type="range"
              min="0.5"
              max="5.0"
              step="0.5"
              value={introDuration}
              onChange={(e) => setIntroDuration(Number(e.target.value))}
              aria-label="Intro Duration"
              className="w-full accent-white cursor-pointer h-1.5 bg-zinc-800 rounded-lg"
            />
          </div>

          {/* FPS */}
          {mediaInfo.isVideo && (
            <div>
              <div className="flex items-center justify-between text-[11px] font-mono text-zinc-400 mb-1.5">
                <Film className="h-3.5 w-3.5" />
                <span>{fps} fps</span>
              </div>
              <input
                type="range"
                min="8"
                max="60"
                step="2"
                value={fps}
                onChange={(e) => setFps(Number(e.target.value))}
                aria-label="FPS"
                className="w-full accent-white cursor-pointer h-1.5 bg-zinc-800 rounded-lg"
              />
            </div>
          )}

          {/* ASCII Ramp Chips */}
          <div className="border-t border-white/10 pt-3 flex flex-wrap gap-1.5">
            {Object.entries(ASCII_RAMPS).map(([key, r]) => (
              <button
                key={key}
                onClick={() => setRampKey(key)}
                title={r.label}
                className={`rounded-lg border px-2 py-1 font-mono text-[11px] transition ${
                  rampKey === key
                    ? 'border-white bg-white text-black font-semibold'
                    : 'border-white/10 bg-white/5 text-zinc-400 hover:text-white'
                }`}
              >
                {r.chars.trim().slice(0, 5)}
              </button>
            ))}
          </div>

          {/* Color Swatches + Invert */}
          <div className="border-t border-white/10 pt-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              {Object.entries(COLOR_THEMES).map(([key, th]) => (
                <button
                  key={key}
                  onClick={() => setThemeKey(key)}
                  title={th.label}
                  aria-label={th.label}
                  className={`h-6 w-6 rounded-full border-2 transition ${
                    themeKey === key
                      ? 'border-white scale-110'
                      : 'border-white/20 opacity-75 hover:opacity-100'
                  }`}
                  style={{ background: th.preview }}
                />
              ))}
            </div>

            <button
              onClick={() => setInvert((v) => !v)}
              title="Invert Brightness"
              aria-label="Invert Brightness"
              className={`flex h-7 w-7 items-center justify-center rounded-full border transition ${
                invert
                  ? 'border-white bg-white text-black'
                  : 'border-white/15 bg-white/5 text-zinc-300 hover:border-white/40'
              }`}
            >
              <Contrast className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Floating Download & Captures Popover */}
      {showGallery && (
        <div className="fixed top-1/2 -translate-y-1/2 right-[4.25rem] sm:right-[5rem] z-40 w-64 sm:w-80 max-h-[calc(100dvh-10rem)] overflow-y-auto rounded-2xl border border-white/10 bg-zinc-950/90 p-3 backdrop-blur-2xl shadow-2xl space-y-3">
          {/* Quick Direct Download Buttons for Current Converted Output */}
          <div className="grid grid-cols-3 gap-1.5">
            <button
              onClick={handleDownloadPng}
              disabled={isProcessing}
              title="Download Current PNG"
              aria-label="Download Current PNG"
              className="flex items-center justify-center rounded-xl border border-white/15 bg-white/5 py-2 text-zinc-200 hover:bg-white/15 transition"
            >
              <Aperture className="h-4 w-4" />
            </button>
            <button
              onClick={isRecording ? stopRecording : startRecording}
              disabled={isProcessing}
              title={isRecording ? 'Stop Recording Video' : 'Record & Download Video'}
              aria-label={isRecording ? 'Stop Recording Video' : 'Record & Download Video'}
              className={`flex items-center justify-center rounded-xl border py-2 transition ${
                isRecording
                  ? 'border-rose-500 bg-rose-500/25 text-rose-300'
                  : 'border-white/15 bg-white/5 text-zinc-200 hover:bg-white/15'
              }`}
            >
              <Film className="h-4 w-4" />
            </button>
            <button
              onClick={handleDownloadTxt}
              disabled={isProcessing}
              title="Download .TXT"
              aria-label="Download .TXT"
              className="flex items-center justify-center rounded-xl border border-white/15 bg-white/5 py-2 text-zinc-200 hover:bg-white/15 transition"
            >
              <FileText className="h-4 w-4" />
            </button>
          </div>

          {captures.length > 0 && (
            <div className="border-t border-white/10 pt-2.5 space-y-2">
              <div className="flex justify-end">
                <button
                  onClick={() => {
                    captures.forEach((c) => {
                      if (c.url?.startsWith('blob:')) URL.revokeObjectURL(c.url);
                    });
                    setCaptures([]);
                  }}
                  title="Clear all"
                  aria-label="Clear all captures"
                  className="rounded-lg p-1 text-zinc-500 hover:bg-white/10 hover:text-rose-400 transition"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {captures.map((cap) => (
                  <div
                    key={cap.id}
                    className="overflow-hidden rounded-xl border border-white/10 bg-black flex flex-col"
                  >
                    <div className="aspect-video bg-[#050505] flex items-center justify-center overflow-hidden">
                      {cap.type === 'photo' ? (
                        <img
                          src={cap.url}
                          alt={cap.label}
                          className="h-full w-full object-contain"
                        />
                      ) : (
                        <video
                          src={cap.url}
                          controls
                          playsInline
                          className="h-full w-full object-contain"
                        />
                      )}
                    </div>
                    <div className="flex items-center justify-end gap-1 border-t border-white/10 bg-zinc-950 px-1.5 py-1">
                      <a
                        href={cap.url}
                        download={cap.filename}
                        title="Download"
                        aria-label="Download"
                        className="rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-white transition"
                      >
                        <Download className="h-3 w-3" />
                      </a>
                      <button
                        onClick={() => removeCapture(cap.id)}
                        title="Remove"
                        aria-label="Remove"
                        className="rounded p-1 text-zinc-500 hover:bg-white/10 hover:text-rose-400 transition"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Always-Visible Bottom Camera Shutter Dock (Fixed to visible viewport!) */}
      <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-40 flex flex-col items-center gap-2 w-full max-w-xs px-4 pointer-events-none">
        {/* Slim Scrubber for Multi-Frame Videos */}
        {mediaInfo.frameCount > 1 && !isCameraActive && (
          <div className="pointer-events-auto flex w-full items-center gap-2 rounded-full border border-white/10 bg-zinc-950/75 px-3 py-1.5 backdrop-blur-xl">
            <input
              type="range"
              min="0"
              max={Math.max(0, mediaInfo.frameCount - 1)}
              value={currentFrame}
              onChange={(e) => handleScrub(e.target.value)}
              aria-label="Seek frame"
              className="flex-1 accent-white cursor-pointer h-1 bg-zinc-700 rounded-lg"
            />
          </div>
        )}

        {/* Primary Photo & Video Shutter Pill */}
        <div className="pointer-events-auto flex items-center gap-4 rounded-full border border-white/15 bg-zinc-950/85 px-5 py-2 backdrop-blur-2xl shadow-2xl">
          {/* Play / Pause */}
          <button
            onClick={() => setIsPlaying((p) => !p)}
            disabled={isProcessing}
            title={isPlaying ? 'Pause' : 'Play'}
            aria-label={isPlaying ? 'Pause' : 'Play'}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 transition disabled:opacity-40"
          >
            {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 translate-x-0.5" />}
          </button>

          {/* Click Photo Shutter Button (White Ring) */}
          <button
            onClick={handleClickPhoto}
            disabled={isProcessing}
            title="Click Photo"
            aria-label="Click Photo"
            className="group flex h-12 w-12 items-center justify-center rounded-full border-2 border-white p-1 transition active:scale-90 disabled:opacity-40"
          >
            <span className="h-8 w-8 rounded-full bg-white group-hover:scale-95 transition-transform" />
          </button>

          {/* Record Video Button (Red Dot -> Stop Square) */}
          <button
            onClick={isRecording ? stopRecording : startRecording}
            disabled={isProcessing}
            title={isRecording ? 'Stop Recording' : 'Record Video'}
            aria-label={isRecording ? 'Stop Recording' : 'Record Video'}
            className={`group flex h-12 w-12 items-center justify-center rounded-full border-2 p-1 transition active:scale-90 disabled:opacity-40 ${
              isRecording ? 'border-rose-500' : 'border-white/40 hover:border-rose-400'
            }`}
          >
            <span
              className={`bg-rose-500 transition-all duration-200 ${
                isRecording
                  ? 'h-4 w-4 rounded-[4px]'
                  : 'h-8 w-8 rounded-full group-hover:scale-95'
              }`}
            />
          </button>
        </div>
      </div>

      {/* Camera Error Banner */}
      {camError && (
        <div className="fixed bottom-24 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 rounded-full border border-rose-500/40 bg-zinc-950/90 px-4 py-2 text-xs text-rose-300 backdrop-blur-xl shadow-xl">
          <span>{camError}</span>
          <button
            onClick={() => setCamError(null)}
            aria-label="Dismiss error"
            className="rounded-full p-0.5 hover:bg-white/10"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Minimal Toast */}
      {toast && (
        <div className="pointer-events-none fixed top-12 left-1/2 -translate-x-1/2 z-50 flex items-center gap-1.5 rounded-full border border-white/15 bg-zinc-950/90 px-3.5 py-1.5 text-xs text-white shadow-xl backdrop-blur-xl">
          <Check className="h-3.5 w-3.5 text-emerald-400" />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
}
