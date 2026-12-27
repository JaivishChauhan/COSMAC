'use client';

import { useEffect, useImperativeHandle, useLayoutEffect, useRef, type CSSProperties, type Ref } from 'react';

import './ShapeGrid.css';
import {
  hexRingCells,
  hexWaveTiming,
  LATTICE_FLIP_SECONDS,
  type HexWaveTiming,
  type WaveOrigin
} from '@/utils/themeWave';
import {
  createMotionField,
  resetMotionField,
  stepMotionField,
  type MotionField,
  type MotionShock
} from '@/utils/hexMotion';

export interface HexFace {
  line: string;
  surface: string;
  ink: string;
}

export interface ShapeGridHandle {
  prepare: (face: HexFace, origin?: WaveOrigin) => void;
  flipTo: (face: HexFace, origin?: WaveOrigin) => void;
  snapTo: (face: HexFace) => void;
}

export interface ShapeGridProps {
  shape?: 'square' | 'tile' | 'hexagon' | 'triangle' | 'diamond' | 'circle' | 'cross' | 'dot';
  cellSize?: number;
  lineWidth?: number;
  direction?: 'diagonal' | 'up' | 'down' | 'left' | 'right' | 'none';
  speed?: number;
  lineColor?: string;
  surfaceColor?: string;
  inkColor?: string;
  hoverColor?: string;
  hoverFillColor?: string;
  fillOpacity?: number;
  rainbow?: boolean;
  tiltX?: number;
  tiltY?: number;
  radius?: number;
  trail?: number;
  glow?: number;
  twinkle?: number;
  fade?: number;
  clickCascade?: boolean;
  clickShock?: boolean;
  intro?: boolean;
  opacity?: number;
  backgroundColor?: string;
  paused?: boolean;
  dpr?: number;
  proximity?: number;
  strength?: number;
  bounce?: number;
  tension?: number;
  returnDuration?: number;
  shockRadius?: number;
  shockStrength?: number;
  swell?: number;
  stretch?: number;
  className?: string;
  style?: CSSProperties;
  ref?: Ref<ShapeGridHandle>;
}

interface Layout {
  stepX: number;
  stepY: number;
  radius?: number;
  side?: number;
}

interface View {
  x0: number;
  y0: number;
  width: number;
  height: number;
  inverse: number[] | null;
  transform: string;
  mist: number[] | null;
  far: number;
  reach: number;
}

interface Settings {
  shape: string;
  cellSize: number;
  lineWidth: number;
  direction: string;
  speed: number;
  lineColor: string;
  surfaceColor: string;
  inkColor: string;
  hoverColor: string;
  hoverFillColor: string;
  fillOpacity: number;
  rainbow: boolean;
  tone: number;
  tiltX: number;
  tiltY: number;
  radius: number;
  trail: number;
  glow: number;
  twinkle: number;
  clickCascade: boolean;
  clickShock: boolean;
  intro: boolean;
  paused: boolean;
  dpr?: number;
  proximity: number;
  strength: number;
  bounce: number;
  tension: number;
  returnDuration: number;
  shockRadius: number;
  shockStrength: number;
  swell: number;
  stretch: number;
}

interface Cascade {
  x: number;
  y: number;
  time: number;
  power: number;
  reach: number;
  hue: number;
}

interface Engine extends ShapeGridHandle {
  redraw: () => void;
}

const SHAPES = ['square', 'tile', 'hexagon', 'triangle', 'diamond', 'circle', 'cross', 'dot'];
const DIRECTIONS: Record<string, number[]> = {
  right: [1, 0],
  left: [-1, 0],
  up: [0, -1],
  down: [0, 1],
  diagonal: [Math.SQRT1_2, -Math.SQRT1_2],
  none: [0, 0]
};
const SQRT3 = Math.sqrt(3);
const HEX_COS = [1, 0.5, -0.5, -1, -0.5, 0.5];
const HEX_SIN = [0, SQRT3 / 2, SQRT3 / 2, 0, -SQRT3 / 2, -SQRT3 / 2];
const OFFSET = 32768;
const FAR = 2.5;
const MAX_PIXELS = 8e6;
const LATTICE_FLIP_MIN_SCALE = 0.04;
const opaqueColor = (value: string) => /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value);

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

const smoothstep = (edge0: number, edge1: number, value: number) => {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};

const smootherstep = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

const hash = (i: number, j: number) => {
  const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

const keyOf = (i: number, j: number) => (i + OFFSET) * 65536 + (j + OFFSET);

const fadeMask = (amount: number) => {
  if (amount <= 0) return 'none';
  const edge = amount * 26;
  const stops: string[] = [];
  for (let k = 0; k <= 8; k++) {
    const t = k / 8;
    stops.push(`rgba(0, 0, 0, ${smootherstep(t).toFixed(3)}) ${(t * edge).toFixed(2)}%`);
  }
  const inner = stops.join(', ');
  const outer = [...stops]
    .reverse()
    .map(stop => stop.replace(/ ([\d.]+)%$/, (_: string, value: string) => ` ${(100 - parseFloat(value)).toFixed(2)}%`))
    .join(', ');
  const axis = (direction: string) => `linear-gradient(${direction}, ${inner}, ${outer})`;
  return `${axis('to right')}, ${axis('to bottom')}`;
};

const lightnessOf = (color: string) => {
  let hex = String(color).trim().replace(/^#/, '');
  if (hex.length === 3 || hex.length === 4) hex = hex.replace(/./g, '$&$&');
  hex = hex.slice(0, 6);
  if (!/^[0-9a-f]{6}$/i.test(hex)) return 0.6;
  const value = parseInt(hex, 16);
  const channels = [value >> 16, (value >> 8) & 255, value & 255];
  return (Math.max(...channels) + Math.min(...channels)) / 510;
};

const tint = (hue: number, lightness: number) =>
  `hsl(${(((hue % 360) + 360) % 360).toFixed(1)}, 90%, ${(lightness * 100).toFixed(1)}%)`;

const multiply = (a: number[], b: number[]) =>
  [0, 1, 2, 3, 4, 5, 6, 7, 8].map(k => {
    const r = k - (k % 3);
    const c = k % 3;
    return a[r] * b[c] + a[r + 1] * b[c + 3] + a[r + 2] * b[c + 6];
  });

const invert = (m: number[]) => {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = f * g - d * i;
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map(
    value => value / det
  );
};

const project = (m: number[], x: number, y: number) => {
  const w = m[6] * x + m[7] * y + m[8];
  return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w];
};

const flatView = (width: number, height: number): View => ({
  x0: 0,
  y0: 0,
  width,
  height,
  inverse: null,
  transform: 'none',
  mist: null,
  far: FAR,
  reach: Math.hypot(width, height) / 2
});

const viewFor = (tiltX: number, tiltY: number, width: number, height: number, cellSize: number): View => {
  if (!tiltX && !tiltY) return flatView(width, height);
  const ax = (tiltX * Math.PI) / 180;
  const ay = (tiltY * Math.PI) / 180;
  const depth = Math.max(width, height) * 1.25;
  const cx = width / 2;
  const cy = height / 2;
  const tilt = [
    Math.cos(ay),
    0,
    0,
    Math.sin(ax) * Math.sin(ay),
    Math.cos(ax),
    0,
    (Math.sin(ay) * Math.cos(ax)) / depth,
    -Math.sin(ax) / depth,
    1
  ];
  const forward = multiply(multiply([1, 0, cx, 0, 1, cy, 0, 0, 1], tilt), [1, 0, -cx, 0, 1, -cy, 0, 0, 1]);
  const inverse = invert(forward);
  const facing = Math.cos(ax) * Math.cos(ay);
  const far = clamp(Math.sqrt((facing * cellSize) / 5), 1.15, FAR);
  const near = Math.min(Math.sqrt((facing * cellSize) / 14), far - 0.35);
  const nearness = (x: number, y: number) => inverse[6] * x + inverse[7] * y + inverse[8] - 1 / far;
  const corners = [
    [0, 0],
    [width, 0],
    [width, height],
    [0, height]
  ];
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const include = (x: number, y: number) => {
    const [px, py] = project(inverse, x, y);
    x0 = Math.min(x0, px);
    y0 = Math.min(y0, py);
    x1 = Math.max(x1, px);
    y1 = Math.max(y1, py);
  };
  corners.forEach((a, k) => {
    const b = corners[(k + 1) % 4];
    const na = nearness(a[0], a[1]);
    const nb = nearness(b[0], b[1]);
    if (na >= 0) include(a[0], a[1]);
    if (na >= 0 !== nb >= 0) {
      const t = na / (na - nb);
      include(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t);
    }
  });
  if (!(x1 > x0 && y1 > y0)) return flatView(width, height);
  x0 = Math.floor(x0 / 16) * 16;
  y0 = Math.floor(y0 / 16) * 16;
  x1 = Math.ceil(x1 / 16) * 16;
  y1 = Math.ceil(y1 / 16) * 16;
  const m = multiply(forward, [1, 0, x0, 0, 1, y0, 0, 0, 1]);
  const transform = `matrix3d(${[m[0], m[3], 0, m[6], m[1], m[4], 0, m[7], 0, 0, 1, 0, m[2], m[5], 0, m[8]].join(', ')})`;
  const gx = forward[6];
  const gy = forward[7];
  const slope = Math.hypot(gx, gy);
  const mist =
    slope > 1e-9
      ? [
          cx + (gx / slope) * ((near - 1) / slope),
          cy + (gy / slope) * ((near - 1) / slope),
          cx + (gx / slope) * ((far - 1) / slope),
          cy + (gy / slope) * ((far - 1) / slope)
        ]
      : null;
  const reach = Math.max(
    Math.hypot(x0 - cx, y0 - cy),
    Math.hypot(x1 - cx, y0 - cy),
    Math.hypot(x1 - cx, y1 - cy),
    Math.hypot(x0 - cx, y1 - cy)
  );
  return { x0, y0, width: x1 - x0, height: y1 - y0, inverse, transform, mist, far, reach };
};

const layoutFor = (shape: string, size: number): Layout => {
  if (shape === 'hexagon') {
    const radius = size / SQRT3;
    return { stepX: radius * 1.5, stepY: size, radius };
  }
  if (shape === 'triangle') {
    const side = (size * 2) / SQRT3;
    return { stepX: side / 2, stepY: size, side };
  }
  return { stepX: size, stepY: size };
};

const centerOf = (shape: string, layout: Layout, i: number, j: number): number[] => {
  const { stepX, stepY } = layout;
  if (shape === 'hexagon') return [i * stepX, j * stepY + (Math.abs(i) % 2 === 1 ? stepY / 2 : 0)];
  if (shape === 'triangle') {
    const up = (((i + j) % 2) + 2) % 2 === 0;
    return [i * stepX, j * stepY + (up ? stepY * (2 / 3) : stepY / 3)];
  }
  if (shape === 'cross' || shape === 'dot') return [i * stepX, j * stepY];
  return [(i + 0.5) * stepX, (j + 0.5) * stepY];
};

const traceCell = (
  ctx: CanvasRenderingContext2D,
  shape: string,
  layout: Layout,
  size: number,
  i: number,
  j: number,
  x: number,
  y: number,
  inset: number
) => {
  if (shape === 'hexagon') {
    const r = (layout.radius ?? 0) - inset;
    for (let k = 0; k < 6; k++) {
      const angle = (Math.PI / 3) * k;
      const px = x + r * Math.cos(angle);
      const py = y + r * Math.sin(angle);
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
  } else if (shape === 'triangle') {
    const up = (((i + j) % 2) + 2) % 2 === 0;
    const half = (layout.side ?? 0) / 2 - inset * 1.7;
    const height = size - inset * 2.6;
    const top = up ? y - height * (2 / 3) : y + height * (2 / 3);
    const base = up ? y + height / 3 : y - height / 3;
    ctx.moveTo(x, top);
    ctx.lineTo(x + half, base);
    ctx.lineTo(x - half, base);
    ctx.closePath();
  } else if (shape === 'diamond') {
    const r = size / 2 - inset;
    ctx.moveTo(x, y - r);
    ctx.lineTo(x + r, y);
    ctx.lineTo(x, y + r);
    ctx.lineTo(x - r, y);
    ctx.closePath();
  } else if (shape === 'circle') {
    ctx.moveTo(x + size / 2 - inset, y);
    ctx.arc(x, y, Math.max(0.5, size / 2 - inset), 0, Math.PI * 2);
  } else if (shape === 'tile') {
    const half = size / 2 - Math.max(inset, size * 0.06);
    const r = Math.min(half, size * 0.22);
    ctx.roundRect(x - half, y - half, half * 2, half * 2, r);
  } else if (shape === 'cross') {
    const arm = size * 0.16 + inset;
    ctx.moveTo(x - arm, y);
    ctx.lineTo(x + arm, y);
    ctx.moveTo(x, y - arm);
    ctx.lineTo(x, y + arm);
  } else if (shape === 'dot') {
    const r = size * 0.05 + inset;
    ctx.moveTo(x + r, y);
    ctx.arc(x, y, r, 0, Math.PI * 2);
  } else {
    const half = size / 2 - inset;
    ctx.rect(x - half, y - half, half * 2, half * 2);
  }
};

const traceHexAt = (
  ctx: CanvasRenderingContext2D,
  radius: number,
  x: number,
  y: number,
  scale: number,
  ux: number,
  uy: number,
  stretch: number,
  inset: number
) => {
  const r = Math.max(0.01, radius - inset);
  const stretchDelta = stretch - 1;
  for (let k = 0; k < 6; k++) {
    let vx = HEX_COS[k] * r;
    let vy = HEX_SIN[k] * r;
    if (stretchDelta !== 0) {
      const along = (vx * ux + vy * uy) * stretchDelta;
      vx += along * ux;
      vy += along * uy;
    }
    vx *= scale;
    vy *= scale;
    if (k === 0) ctx.moveTo(x + vx, y + vy);
    else ctx.lineTo(x + vx, y + vy);
  }
  ctx.closePath();
};

const appendHexPath = (
  d: string,
  radius: number,
  x: number,
  y: number,
  scale: number,
  ux: number,
  uy: number,
  stretch: number,
  scaleY = 1
) => {
  const stretchDelta = stretch - 1;
  for (let k = 0; k < 6; k++) {
    let vx = HEX_COS[k] * radius;
    let vy = HEX_SIN[k] * radius;
    if (stretchDelta !== 0) {
      const along = (vx * ux + vy * uy) * stretchDelta;
      vx += along * ux;
      vy += along * uy;
    }
    vx *= scale;
    vy *= scale * scaleY;
    d += (k === 0 ? 'M' : 'L') + (x + vx).toFixed(1) + ' ' + (y + vy).toFixed(1);
  }
  return d + 'Z';
};

export default function ShapeGrid({
  shape = 'square',
  cellSize = 40,
  lineWidth = 1,
  direction = 'diagonal',
  speed = 0.5,
  lineColor = '#2a2734',
  surfaceColor = 'transparent',
  inkColor = lineColor,
  hoverColor = '#ffffff',
  hoverFillColor,
  fillOpacity = 0.15,
  rainbow = false,
  tiltX = 0,
  tiltY = 0,
  radius = 1.5,
  trail = 0.6,
  glow = 0.35,
  twinkle = 0,
  fade = 1,
  clickCascade = true,
  clickShock = true,
  intro = true,
  opacity = 1,
  backgroundColor = 'transparent',
  paused = false,
  dpr,
  proximity = 140,
  strength = 1,
  bounce = 0.6,
  tension = 0.4,
  returnDuration = 0.8,
  shockRadius = 320,
  shockStrength = 5,
  swell = 0.8,
  stretch = 0.5,
  className = '',
  style,
  ref
}: ShapeGridProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<Engine | null>(null);
  const settingsRef = useRef<Settings>(null as unknown as Settings);

  settingsRef.current = {
    shape: SHAPES.includes(shape) ? shape : 'square',
    cellSize: Math.max(8, cellSize),
    lineWidth: Math.max(0.25, lineWidth),
    direction: DIRECTIONS[direction] ? direction : 'diagonal',
    speed: Math.max(0, speed),
    lineColor,
    surfaceColor,
    inkColor,
    hoverColor,
    hoverFillColor: hoverFillColor ?? hoverColor,
    fillOpacity: clamp(fillOpacity, 0, 1),
    rainbow,
    tone: clamp(lightnessOf(hoverColor), 0.45, 0.68),
    tiltX: clamp(tiltX, -70, 70),
    tiltY: clamp(tiltY, -70, 70),
    radius: clamp(radius, 0, 12),
    trail: Math.max(0.05, trail),
    glow: clamp(glow, 0, 1),
    twinkle: clamp(twinkle, 0, 1),
    clickCascade,
    clickShock,
    intro,
    paused,
    dpr,
    proximity: Math.max(1, proximity),
    strength: Math.max(0, strength),
    bounce: clamp(bounce, 0, 1),
    tension: Math.max(0, tension),
    returnDuration: Math.max(0.2, returnDuration),
    shockRadius: Math.max(1, shockRadius),
    shockStrength: Math.max(0, shockStrength),
    swell: Math.max(0, swell),
    stretch: Math.max(0, stretch)
  };

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return undefined;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

    const state = {
      alive: true,
      raf: 0,
      last: 0,
      time: 0,
      visible: true,
      width: 1,
      height: 1,
      ratio: 1,
      clock: 0,
      view: flatView(1, 1),
      offsetX: 0,
      offsetY: 0,
      started: false,
      startedAt: 0,
      inside: false,
      pointerX: 0,
      pointerY: 0,
      spotX: 0,
      spotY: 0,
      spotVX: 0,
      spotVY: 0,
      spotPower: 0,
      motionAwake: false,
      moveVX: 0,
      moveVY: 0,
      moveTime: 0,
      lit: new Map<number, number>(),
      hues: new Map<number, number>(),
      cascades: [] as Cascade[],
      cascadeHue: 0,
      latticeColor: null as string | null,
      latticeSurface: null as string | null,
      latticeInk: null as string | null,
      pending: null as HexFace | null,
      flip: null as {
        fromLine: string;
        fromSurface: string;
        fromInk: string;
        toLine: string;
        toSurface: string;
        toInk: string;
        startWall: number | null;
        originX: number;
        originY: number;
        waveStarted: boolean;
        fromFace: HTMLCanvasElement | null;
        toFace: HTMLCanvasElement | null;
      } | null,
      tile: null as HTMLCanvasElement | null,
      pattern: null as CanvasPattern | null,
      tileW: 1,
      tileH: 1,
      tileCache: new Map<
        string,
        { pattern: CanvasPattern; tile: HTMLCanvasElement; tileW: number; tileH: number }
      >(),
      faceCache: new Map<string, HTMLCanvasElement>(),
      hexSprites: new Map<string, { canvas: HTMLCanvasElement; side: number }>(),
      ringCells: new Map<number, { i: number; j: number; x: number; y: number }[]>(),
      ringBoundaries: new Map<string, Path2D>(),
      ringCellsKey: ''
    };

    let motion: MotionField | null = null;
    let motionKey = '';
    let motionI0 = 0;
    let motionJ0 = 0;
    const shocks: MotionShock[] = [];

    const resize = () => {
      const s = settingsRef.current;
      const width = Math.max(1, container.clientWidth);
      const height = Math.max(1, container.clientHeight);
      const view = viewFor(s.tiltX, s.tiltY, width, height, s.cellSize);
      let ratio = s.dpr ?? Math.min(window.devicePixelRatio || 1, 2);
      const pixels = view.width * view.height * ratio * ratio;
      if (pixels > MAX_PIXELS) ratio *= Math.sqrt(MAX_PIXELS / pixels);
      state.width = width;
      state.height = height;
      state.ratio = ratio;
      state.view = view;
      state.ringCellsKey = '';
      state.ringCells.clear();
      state.ringBoundaries.clear();
      state.faceCache.clear();
      state.hexSprites.clear();
      if (state.flip) {
        state.flip.fromFace = null;
        state.flip.toFace = null;
      }
      const pixelWidth = Math.max(1, Math.round(view.width * ratio));
      const pixelHeight = Math.max(1, Math.round(view.height * ratio));
      if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;
      }
      const cssWidth = `${view.width}px`;
      const cssHeight = `${view.height}px`;
      if (canvas.style.width !== cssWidth) canvas.style.width = cssWidth;
      if (canvas.style.height !== cssHeight) canvas.style.height = cssHeight;
      if (canvas.style.transform !== view.transform) canvas.style.transform = view.transform;
      motion = null;
      motionKey = '';
      shocks.length = 0;
      state.motionAwake = false;
      state.moveVX = 0;
      state.moveVY = 0;
    };

    const toPlane = (x: number, y: number): number[] | null => {
      const { inverse, far } = state.view;
      if (!inverse) return [x, y];
      if (inverse[6] * x + inverse[7] * y + inverse[8] < 1 / far) return null;
      return project(inverse, x, y);
    };

    const range = (layout: Layout, margin: number) => {
      const { stepX, stepY } = layout;
      const { view } = state;
      return [
        Math.floor((state.offsetX + view.x0 - margin) / stepX) - 1,
        Math.ceil((state.offsetX + view.x0 + view.width + margin) / stepX) + 1,
        Math.floor((state.offsetY + view.y0 - margin) / stepY) - 1,
        Math.ceil((state.offsetY + view.y0 + view.height + margin) / stepY) + 1
      ];
    };

    const ensureMotion = (s: Settings, layout: Layout): MotionField => {
      const [i0, i1, j0, j1] = range(layout, s.cellSize);
      const cols = i1 - i0 + 1;
      const rows = j1 - j0 + 1;
      const key = `${i0}|${i1}|${j0}|${j1}|${s.cellSize}`;
      if (motion && motionKey === key) return motion;
      const rest = new Float32Array(cols * rows * 2);
      for (let ci = 0; ci < cols; ci++) {
        const ciI = i0 + ci;
        for (let rj = 0; rj < rows; rj++) {
          const [cx, cy] = centerOf('hexagon', layout, ciI, j0 + rj);
          const index = (ci * rows + rj) * 2;
          rest[index] = cx;
          rest[index + 1] = cy;
        }
      }
      motion = createMotionField(cols, rows, rest);
      motionKey = key;
      motionI0 = i0;
      motionJ0 = j0;
      return motion;
    };

    const nearestCell = (s: Settings, layout: Layout, wx: number, wy: number) => {
      const { stepX, stepY } = layout;
      const ci = Math.round(wx / stepX);
      const cj = Math.round(wy / stepY);
      let best = Infinity;
      let cell = [ci, cj];
      for (let i = ci - 2; i <= ci + 2; i++) {
        for (let j = cj - 2; j <= cj + 2; j++) {
          const [x, y] = centerOf(s.shape, layout, i, j);
          const d = (x - wx) ** 2 + (y - wy) ** 2;
          if (d < best) {
            best = d;
            cell = [i, j];
          }
        }
      }
      return cell;
    };

    const illuminate = (s: Settings, layout: Layout, dt: number) => {
      const decay = Math.exp(-dt / s.trail);
      for (const [key, value] of state.lit) {
        const next = value * decay;
        if (next < 0.004) {
          state.lit.delete(key);
          state.hues.delete(key);
        } else state.lit.set(key, next);
      }
      if (s.radius <= 0) {
        if (state.lit.size > 0) {
          state.lit.clear();
          state.hues.clear();
        }
        return;
      }
      if (state.spotPower < 0.01) return;
      const wx = state.spotX + state.offsetX;
      const wy = state.spotY + state.offsetY;
      const reach = Math.max(s.radius, 0.5) * s.cellSize;
      const [hi, hj] = nearestCell(s, layout, wx, wy);
      const spanI = Math.ceil(reach / layout.stepX) + 2;
      const spanJ = Math.ceil(reach / layout.stepY) + 2;
      const hue = state.time * 60;
      for (let i = hi - spanI; i <= hi + spanI; i++) {
        for (let j = hj - spanJ; j <= hj + spanJ; j++) {
          const [x, y] = centerOf(s.shape, layout, i, j);
          const distance = Math.hypot(x - wx, y - wy);
          let value = s.radius > 0 ? smoothstep(reach, reach * 0.15, distance) : 0;
          if (i === hi && j === hj) value = Math.max(value, 1);
          value *= state.spotPower;
          if (value <= 0.004) continue;
          const key = keyOf(i, j);
          if (value > (state.lit.get(key) ?? 0)) {
            state.lit.set(key, value);
            const angle = (Math.atan2(y - wy, x - wx) * 180) / Math.PI;
            state.hues.set(key, hue + angle);
          }
        }
      }
    };

    const stepMotion = (s: Settings, layout: Layout, dt: number, now: number) => {
      if (s.shape !== 'hexagon') {
        state.motionAwake = false;
        return;
      }
      if (reduce || s.radius <= 0) {
        if (motion?.awake) resetMotionField(motion);
        shocks.length = 0;
        state.moveVX = 0;
        state.moveVY = 0;
        state.motionAwake = false;
        return;
      }
      const field = ensureMotion(s, layout);
      const pointer = {
        x: state.pointerX + state.offsetX,
        y: state.pointerY + state.offsetY,
        vx: state.moveVX,
        vy: state.moveVY,
        inside: state.inside
      };
      state.motionAwake = stepMotionField(field, dt, now, pointer, shocks, s);
      state.moveVX = pointer.vx;
      state.moveVY = pointer.vy;
    };

    const cascadeAt = (s: Settings, x: number, y: number) => {
      let value = 0;
      for (const cascade of state.cascades) {
        const ring = Math.round(Math.hypot(x - cascade.x, y - cascade.y) / s.cellSize);
        const local = state.time - cascade.time - ring * 0.055;
        if (local < 0) continue;
        const pulse = Math.exp(-((local / 0.085) ** 2)) * cascade.power * Math.max(0, 1 - ring / cascade.reach);
        if (pulse > value) {
          value = pulse;
          state.cascadeHue = cascade.hue + ring * 16;
        }
      }
      return value;
    };

    const tileFor = (s: Settings, layout: Layout, line: string, surface: string) => {
      const key = `${s.shape}|${s.cellSize}|${s.lineWidth}|${line}|${surface}|${state.ratio}`;
      const cached = state.tileCache.get(key);
      if (cached) return cached;
      if (state.tileCache.size > 8) state.tileCache.clear();
      const tileW = layout.stepX * 2;
      const tileH = layout.stepY * 2;
      const pixelW = Math.max(1, Math.round(tileW * state.ratio));
      const pixelH = Math.max(1, Math.round(tileH * state.ratio));
      const tile = document.createElement('canvas');
      tile.width = pixelW;
      tile.height = pixelH;
      const tctx = tile.getContext('2d');
      if (!tctx) return null;
      tctx.setTransform(pixelW / tileW, 0, 0, pixelH / tileH, 0, 0);
      if (s.shape === 'hexagon' && surface !== 'transparent') {
        tctx.fillStyle = surface;
        tctx.fillRect(0, 0, tileW, tileH);
      }
      tctx.lineWidth = s.lineWidth;
      tctx.lineJoin = 'round';
      tctx.lineCap = 'round';
      tctx.strokeStyle = line;
      tctx.fillStyle = line;
      tctx.beginPath();
      for (let i = -2; i <= Math.ceil(tileW / layout.stepX) + 1; i++) {
        for (let j = -2; j <= Math.ceil(tileH / layout.stepY) + 1; j++) {
          const [cx, cy] = centerOf(s.shape, layout, i, j);
          traceCell(tctx, s.shape, layout, s.cellSize, i, j, cx, cy, 0);
        }
      }
      if (s.shape === 'dot') tctx.fill();
      else tctx.stroke();
      const pattern = ctx.createPattern(tile, 'repeat');
      if (!pattern) return null;
      const entry = { pattern, tile, tileW, tileH };
      state.tileCache.set(key, entry);
      return entry;
    };

    const ensureTile = (s: Settings, layout: Layout) => {
      const entry = tileFor(s, layout, s.lineColor, s.surfaceColor);
      if (!entry) return;
      state.tile = entry.tile;
      state.tileW = entry.tileW;
      state.tileH = entry.tileH;
      state.pattern = entry.pattern;
    };

    const fillTile = (pattern: CanvasPattern, tileW: number, tileH: number) => {
      const { view } = state;
      const ox = -(((state.offsetX % tileW) + tileW) % tileW);
      const oy = -(((state.offsetY % tileH) + tileH) % tileH);
      ctx.save();
      ctx.translate(ox, oy);
      ctx.fillStyle = pattern;
      ctx.fillRect(
        view.x0 - ox - tileW,
        view.y0 - oy - tileH,
        view.width + tileW * 2,
        view.height + tileH * 2
      );
      ctx.restore();
    };

    const faceFor = (s: Settings, layout: Layout, line: string, surface: string) => {
      const { view, ratio } = state;
      const key = `${s.cellSize}|${s.lineWidth}|${line}|${surface}|${ratio}|${canvas.width}x${canvas.height}|${view.x0}|${view.y0}|${view.width}|${view.height}|${state.offsetX}|${state.offsetY}`;
      const cached = state.faceCache.get(key);
      if (cached) return cached;
      const tile = tileFor(s, layout, line, surface);
      if (!tile) return null;
      const face = document.createElement('canvas');
      face.width = canvas.width;
      face.height = canvas.height;
      const fctx = face.getContext('2d');
      if (!fctx) return null;
      fctx.setTransform(ratio, 0, 0, ratio, -view.x0 * ratio, -view.y0 * ratio);
      const pattern = fctx.createPattern(tile.tile, 'repeat');
      if (!pattern) return null;
      const ox = -(((state.offsetX % tile.tileW) + tile.tileW) % tile.tileW);
      const oy = -(((state.offsetY % tile.tileH) + tile.tileH) % tile.tileH);
      fctx.save();
      fctx.translate(ox, oy);
      fctx.fillStyle = pattern;
      fctx.fillRect(
        view.x0 - ox - tile.tileW,
        view.y0 - oy - tile.tileH,
        view.width + tile.tileW * 2,
        view.height + tile.tileH * 2
      );
      fctx.restore();
      if (state.faceCache.size > 4) state.faceCache.clear();
      state.faceCache.set(key, face);
      return face;
    };

    const paintLattice = (s: Settings, layout: Layout) => {
      const size = s.cellSize;
      ensureTile(s, layout);
      if (state.pattern) {
        fillTile(state.pattern, state.tileW, state.tileH);
        return;
      }
      const [i0, i1, j0, j1] = range(layout, size);
      ctx.beginPath();
      for (let i = i0; i <= i1; i++) {
        for (let j = j0; j <= j1; j++) {
          const [cx, cy] = centerOf(s.shape, layout, i, j);
          traceCell(ctx, s.shape, layout, size, i, j, cx - state.offsetX, cy - state.offsetY, 0);
        }
      }
      if (s.shape === 'dot') ctx.fill();
      else ctx.stroke();
    };

    const paintHexMotion = (
      s: Settings,
      layout: Layout,
      i0: number,
      i1: number,
      j0: number,
      j1: number,
      mi0: number,
      mj0: number,
    ) => {
      const { view } = state;
      ensureTile(s, layout);
      if (state.pattern) {
        fillTile(state.pattern, state.tileW, state.tileH);
      } else if (opaqueColor(s.surfaceColor)) {
        ctx.fillStyle = s.surfaceColor;
        ctx.fillRect(view.x0, view.y0, view.width, view.height);
      } else {
        ctx.clearRect(view.x0, view.y0, view.width, view.height);
      }
      if (!motion?.awake || s.shape !== 'hexagon') return;
      const hexRadius = layout.radius ?? 0;
      const { cols, rows, offset, wave } = motion;
      const moved: number[] = [];
      for (let i = i0; i <= i1; i++) {
        const ci = i - mi0;
        if (ci < 0 || ci >= cols) continue;
        for (let j = j0; j <= j1; j++) {
          const rj = j - mj0;
          if (rj < 0 || rj >= rows) continue;
          const k = ci * rows + rj;
          const ox = offset[k * 2] + wave[k * 4];
          const oy = offset[k * 2 + 1] + wave[k * 4 + 1];
          if (Math.abs(ox) + Math.abs(oy) <= 0.2) continue;
          moved.push(i, j, ox, oy);
        }
      }
      if (moved.length === 0) return;

      // Clear rest footprints of displaced cells only (keeps static tile fast & ghost-free).
      const clearR = hexRadius + s.lineWidth;
      ctx.beginPath();
      for (let n = 0; n < moved.length; n += 4) {
        const [cx, cy] = centerOf(s.shape, layout, moved[n], moved[n + 1]);
        const x = cx - state.offsetX;
        const y = cy - state.offsetY;
        for (let v = 0; v < 6; v++) {
          const vx = x + HEX_COS[v] * clearR;
          const vy = y + HEX_SIN[v] * clearR;
          if (v === 0) ctx.moveTo(vx, vy);
          else ctx.lineTo(vx, vy);
        }
        ctx.closePath();
      }
      if (opaqueColor(s.surfaceColor)) {
        ctx.fillStyle = s.surfaceColor;
        ctx.fill();
      } else {
        ctx.save();
        ctx.globalCompositeOperation = 'destination-out';
        ctx.fillStyle = '#000';
        ctx.fill();
        ctx.restore();
      }

      // Re-stroke only the displaced cells at their moved positions.
      ctx.beginPath();
      for (let n = 0; n < moved.length; n += 4) {
        const [cx, cy] = centerOf(s.shape, layout, moved[n], moved[n + 1]);
        const x = cx + moved[n + 2] - state.offsetX;
        const y = cy + moved[n + 3] - state.offsetY;
        for (let v = 0; v < 6; v++) {
          const vx = x + HEX_COS[v] * hexRadius;
          const vy = y + HEX_SIN[v] * hexRadius;
          if (v === 0) ctx.moveTo(vx, vy);
          else ctx.lineTo(vx, vy);
        }
        ctx.closePath();
      }
      ctx.save();
      ctx.globalAlpha = 0.6;
      ctx.strokeStyle = s.lineColor;
      ctx.lineWidth = s.lineWidth;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.restore();
    };

    const applyFace = (next: HexFace) => {
      settingsRef.current.lineColor = next.line;
      settingsRef.current.surfaceColor = next.surface;
      settingsRef.current.inkColor = next.ink;
    };

    const originFor = (origin?: WaveOrigin): [number, number] => {
      if (!origin) return [state.width / 2, state.height / 2];
      const rect = container.getBoundingClientRect();
      return [origin.x - rect.left, origin.y - rect.top];
    };

    const addFlipShock = (flip: NonNullable<typeof state.flip>) => {
      if (flip.waveStarted) return;
      flip.waveStarted = true;
      const s = settingsRef.current;
      if (s.shape !== 'hexagon' || reduce) return;
      const layout = layoutFor(s.shape, s.cellSize);
      ensureMotion(s, layout);
      const timing = hexWaveTiming(
        state.width,
        state.height,
        s.cellSize,
        state.offsetX,
        state.offsetY,
        flip.originX,
        flip.originY
      );
      shocks.push({
        x: flip.originX + state.offsetX,
        y: flip.originY + state.offsetY,
        start: state.time,
        delayAt: (wx, wy) => timing.delayAt(wx - state.offsetX, wy - state.offsetY),
        band: LATTICE_FLIP_SECONDS * 0.6,
        duration: timing.total + LATTICE_FLIP_SECONDS
      });
      if (shocks.length > 6) shocks.shift();
    };

    const startFlip = (
      next: HexFace,
      startWall: number | null = performance.now(),
      origin?: WaveOrigin
    ): NonNullable<typeof state.flip> => {
      const [originX, originY] = originFor(origin);
      const flip: NonNullable<typeof state.flip> = {
        fromLine: state.latticeColor ?? next.line,
        fromSurface: state.latticeSurface ?? next.surface,
        fromInk: state.latticeInk ?? next.ink,
        toLine: next.line,
        toSurface: next.surface,
        toInk: next.ink,
        startWall,
        originX,
        originY,
        waveStarted: false,
        fromFace: null,
        toFace: null
      };
      state.flip = flip;
      state.latticeColor = next.line;
      state.latticeSurface = next.surface;
      state.latticeInk = next.ink;
      if (startWall !== null) addFlipShock(flip);
      return flip;
    };

    const ensureRingCells = (layout: Layout, timing: HexWaveTiming) => {
      const s = settingsRef.current;
      const [i0, i1, j0, j1] = range(layout, s.cellSize);
      const key = `${i0}|${i1}|${j0}|${j1}|${timing.ci}|${timing.cj}|${s.cellSize}`;
      if (state.ringCellsKey === key) return;
      state.ringCellsKey = key;
      state.ringCells.clear();
      state.ringBoundaries.clear();
      for (let i = i0; i <= i1; i++) {
        for (let j = j0; j <= j1; j++) {
          const ring = timing.ringAt(i, j);
          let cells = state.ringCells.get(ring);
          if (!cells) {
            cells = [];
            state.ringCells.set(ring, cells);
          }
          const [cx, cy] = centerOf('hexagon', layout, i, j);
          cells.push({ i, j, x: cx, y: cy });
        }
      }
    };

    const hexSprite = (
      s: Settings,
      radius: number,
      surface: string,
      ink: string,
      outlined: boolean
    ) => {
      const key = `${radius}|${s.lineWidth}|${surface}|${ink}|${outlined ? 1 : 0}|${state.ratio}`;
      const cached = state.hexSprites.get(key);
      if (cached) return cached;
      const pad = s.lineWidth / 2 + 1;
      const side = (radius + pad) * 2;
      const px = Math.max(2, Math.ceil(side * state.ratio));
      const sprite = document.createElement('canvas');
      sprite.width = px;
      sprite.height = px;
      const c = sprite.getContext('2d');
      if (!c) return null;
      c.setTransform(px / side, 0, 0, px / side, px / 2, px / 2);
      c.beginPath();
      for (let k = 0; k < 6; k++) {
        const angle = (Math.PI / 3) * k;
        const x = radius * Math.cos(angle);
        const y = radius * Math.sin(angle);
        if (k === 0) c.moveTo(x, y);
        else c.lineTo(x, y);
      }
      c.closePath();
      if (outlined) {
        c.lineWidth = s.lineWidth;
        c.lineJoin = 'round';
        c.lineCap = 'round';
        c.strokeStyle = ink;
        c.stroke();
      } else {
        c.fillStyle = surface;
        c.fill();
      }
      const entry = { canvas: sprite, side };
      if (state.hexSprites.size > 16) state.hexSprites.clear();
      state.hexSprites.set(key, entry);
      return entry;
    };

    const ringBoundary = (layout: Layout, timing: HexWaveTiming, ring: number) => {
      const radius = layout.radius ?? 0;
      const offsetX = state.offsetX;
      const offsetY = state.offsetY;
      const key = `${radius}|${offsetX.toFixed(2)}|${offsetY.toFixed(2)}|${timing.ci}|${timing.cj}|${ring}`;
      const cached = state.ringBoundaries.get(key);
      if (cached) return cached;
      const pointKey = (x: number, y: number) => `${Math.round(x * 100)},${Math.round(y * 100)}`;
      const edges = new Map<string, [number, number, string]>();
      for (const [i, j] of hexRingCells(timing, ring)) {
        const [cx, cy] = centerOf('hexagon', layout, i, j);
        const x = cx - offsetX;
        const y = cy - offsetY;
        const odd = Math.abs(i) % 2 === 1;
        const neighbours = odd
          ? [
              [i + 1, j + 1],
              [i, j + 1],
              [i - 1, j + 1],
              [i - 1, j],
              [i, j - 1],
              [i + 1, j]
            ]
          : [
              [i + 1, j],
              [i, j + 1],
              [i - 1, j],
              [i - 1, j - 1],
              [i, j - 1],
              [i + 1, j - 1]
            ];
        for (let e = 0; e < 6; e++) {
          const [ni, nj] = neighbours[e];
          if (timing.ringAt(ni, nj) <= ring) continue;
          const a = (Math.PI / 3) * e;
          const b = (Math.PI / 3) * ((e + 1) % 6);
          const ax = x + radius * Math.cos(a);
          const ay = y + radius * Math.sin(a);
          const bx = x + radius * Math.cos(b);
          const by = y + radius * Math.sin(b);
          edges.set(pointKey(ax, ay), [ax, ay, pointKey(bx, by)]);
        }
      }
      const path = new Path2D();
      if (edges.size) {
        const first = edges.keys().next().value as string;
        let cursor = first;
        let started = false;
        for (let n = 0; n <= edges.size; n++) {
          const edge = edges.get(cursor);
          if (!edge) break;
          if (!started) {
            path.moveTo(edge[0], edge[1]);
            started = true;
          } else {
            path.lineTo(edge[0], edge[1]);
          }
          cursor = edge[2];
          if (cursor === first) break;
        }
        path.closePath();
      }
      if (state.ringBoundaries.size > 96) state.ringBoundaries.clear();
      state.ringBoundaries.set(key, path);
      return path;
    };

    const drawHexFlip = (
      s: Settings,
      layout: Layout,
      flip: NonNullable<typeof state.flip>,
      elapsed: number,
      timing: HexWaveTiming,
      field: MotionField | null
    ) => {
      const radius = layout.radius ?? 0;
      const { view } = state;
      ctx.lineWidth = s.lineWidth;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';

      ensureRingCells(layout, timing);
      const front = elapsed / timing.ringDelay;
      const span = LATTICE_FLIP_SECONDS / timing.ringDelay;
      const lastStarted = Math.min(timing.maxRing, Math.ceil(front) - 1);

      if (field) {
        const offsetX = state.offsetX;
        const offsetY = state.offsetY;
        if (!opaqueColor(flip.fromSurface) || !opaqueColor(flip.toSurface)) {
          ctx.clearRect(view.x0, view.y0, view.width, view.height);
        }
        ctx.fillStyle = flip.fromSurface;
        ctx.fillRect(view.x0, view.y0, view.width, view.height);
        if (lastStarted >= timing.maxRing) {
          ctx.fillStyle = flip.toSurface;
          ctx.fillRect(view.x0, view.y0, view.width, view.height);
        } else if (lastStarted >= 0) {
          ctx.save();
          ctx.clip(ringBoundary(layout, timing, lastStarted));
          ctx.fillStyle = flip.toSurface;
          ctx.fillRect(view.x0, view.y0, view.width, view.height);
          ctx.restore();
        }
        let oldD = '';
        let newD = '';
        const flipping = new Map<number, { d: string; old: boolean; alpha: number }>();
        const { cols, rows, rest, offset, velocity, wave, energy } = field;
        for (let ci = 0; ci < cols; ci++) {
          const i = motionI0 + ci;
          for (let rj = 0; rj < rows; rj++) {
            const j = motionJ0 + rj;
            const k = ci * rows + rj;
            const index = k * 2;
            const target = k * 4;
            const x = rest[index] + offset[index] + wave[target] - offsetX;
            const y = rest[index + 1] + offset[index + 1] + wave[target + 1] - offsetY;
            const velX = velocity[index] + wave[target + 2];
            const velY = velocity[index + 1] + wave[target + 3];
            const speed = Math.hypot(velX, velY);
            const scale = 1 + s.swell * energy[k];
            const stretchPx = speed > 0.001 ? Math.min(s.cellSize, speed * s.stretch * 0.02) : 0;
            const stretch = radius > 0 ? 1 + stretchPx / radius : 1;
            const ux = speed > 0.001 ? velX / speed : 0;
            const uy = speed > 0.001 ? velY / speed : 0;
            const ring = timing.ringAt(i, j);
            const progress = (elapsed - ring * timing.ringDelay) / LATTICE_FLIP_SECONDS;
            if (progress <= 0) {
              oldD = appendHexPath(oldD, radius, x, y, scale, ux, uy, stretch);
            } else if (progress >= 1) {
              newD = appendHexPath(newD, radius, x, y, scale, ux, uy, stretch);
            } else {
              const scaleY = Math.abs(Math.cos(progress * Math.PI));
              if (scaleY < LATTICE_FLIP_MIN_SCALE) continue;
              const old = progress < 0.5;
              let bucket = flipping.get(ring);
              if (!bucket) {
                bucket = {
                  d: '',
                  old,
                  alpha: old ? smoothstep(0, 0.18, progress) : 1 - smoothstep(0.72, 1, progress)
                };
                flipping.set(ring, bucket);
              }
              bucket.d = appendHexPath(bucket.d, radius, x, y, scale, ux, uy, stretch, scaleY);
            }
          }
        }
        const oldPath = oldD ? new Path2D(oldD) : null;
        const newPath = newD ? new Path2D(newD) : null;
        const ringPaths = [...flipping.values()].map(bucket => ({
          old: bucket.old,
          alpha: bucket.alpha,
          path: bucket.d ? new Path2D(bucket.d) : null
        }));
        if (oldPath) {
          ctx.fillStyle = flip.fromSurface;
          ctx.fill(oldPath);
        }
        if (newPath) {
          ctx.fillStyle = flip.toSurface;
          ctx.fill(newPath);
        }
        for (const bucket of ringPaths) {
          if (!bucket.path) continue;
          ctx.fillStyle = bucket.old ? flip.fromSurface : flip.toSurface;
          ctx.fill(bucket.path);
        }
        if (oldPath) {
          ctx.strokeStyle = flip.fromLine;
          ctx.stroke(oldPath);
        }
        if (newPath) {
          ctx.strokeStyle = flip.toLine;
          ctx.stroke(newPath);
        }
        for (const bucket of ringPaths) {
          if (!bucket.path || bucket.alpha <= 0.01) continue;
          ctx.globalAlpha = bucket.alpha;
          ctx.strokeStyle = bucket.old ? flip.fromInk : flip.toInk;
          ctx.stroke(bucket.path);
        }
        ctx.globalAlpha = 1;
        return;
      }

      if (!flip.fromFace) flip.fromFace = faceFor(s, layout, flip.fromLine, flip.fromSurface);
      if (!flip.toFace) flip.toFace = faceFor(s, layout, flip.toLine, flip.toSurface);
      const paintFace = (face: HTMLCanvasElement | null, surface: string) => {
        if (face) {
          ctx.drawImage(face, view.x0, view.y0, view.width, view.height);
        } else {
          ctx.fillStyle = surface;
          ctx.fillRect(view.x0, view.y0, view.width, view.height);
        }
      };
      paintFace(flip.fromFace, flip.fromSurface);
      if (lastStarted >= timing.maxRing) {
        paintFace(flip.toFace, flip.toSurface);
      } else if (lastStarted >= 0) {
        ctx.save();
        ctx.clip(ringBoundary(layout, timing, lastStarted));
        paintFace(flip.toFace, flip.toSurface);
        ctx.restore();
      }

      const offsetX = state.offsetX;
      const offsetY = state.offsetY;
      const firstRing = Math.max(0, Math.floor(front - span) - 1);
      const lastRing = Math.min(timing.maxRing, Math.floor(front) + 1);
      for (let ring = firstRing; ring <= lastRing; ring++) {
        const progress = (elapsed - ring * timing.ringDelay) / LATTICE_FLIP_SECONDS;
        if (progress <= 0 || progress >= 1) continue;
        const scale = Math.abs(Math.cos(progress * Math.PI));
        if (scale < LATTICE_FLIP_MIN_SCALE) continue;
        const cells = state.ringCells.get(ring);
        if (!cells || cells.length === 0) continue;
        const frontFace = progress < 0.5;
        const surface = frontFace ? flip.fromSurface : flip.toSurface;
        const ink = frontFace ? flip.fromInk : flip.toInk;
        const fill = hexSprite(s, radius, surface, ink, false);
        const stroke = hexSprite(s, radius, surface, ink, true);
        if (!fill || !stroke) continue;
        const half = fill.side / 2;
        const height = fill.side * scale;
        const top = -half * scale;
        ctx.globalAlpha = 1;
        for (const cell of cells) {
          ctx.drawImage(fill.canvas, cell.x - offsetX - half, cell.y - offsetY + top, fill.side, height);
        }
        const edgeAlpha = frontFace
          ? smoothstep(0, 0.18, progress)
          : 1 - smoothstep(0.72, 1, progress);
        if (edgeAlpha > 0.01) {
          ctx.globalAlpha = edgeAlpha;
          for (const cell of cells) {
            ctx.drawImage(stroke.canvas, cell.x - offsetX - half, cell.y - offsetY + top, fill.side, height);
          }
        }
      }
      ctx.globalAlpha = 1;
    };

    const draw = () => {
      const s = settingsRef.current;
      const { view, ratio } = state;
      const layout = layoutFor(s.shape, s.cellSize);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      if (s.shape !== 'hexagon' || !opaqueColor(s.surfaceColor)) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
      ctx.setTransform(ratio, 0, 0, ratio, -view.x0 * ratio, -view.y0 * ratio);

      const left = view.x0;
      const top = view.y0;
      const right = view.x0 + view.width;
      const bottom = view.y0 + view.height;
      const size = s.cellSize;
      const [i0, i1, j0, j1] = range(layout, size);
      const markers = s.shape === 'cross' || s.shape === 'dot';
      const elapsed = state.time - state.startedAt;
      const introRadius = s.intro && !reduce ? elapsed * view.reach * 1.8 : Infinity;
      const originX = state.width / 2;
      const originY = state.height / 2;
      const centerX = originX + state.offsetX;
      const centerY = originY + state.offsetY;

      ctx.lineWidth = s.lineWidth;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.strokeStyle = s.lineColor;
      ctx.fillStyle = s.lineColor;

      // A theme change flips the hex lattice ring by ring from the viewport centre.
      const face = { line: s.lineColor, surface: s.surfaceColor, ink: s.inkColor };
      if (state.latticeColor === null) {
        state.latticeColor = face.line;
        state.latticeSurface = face.surface;
        state.latticeInk = face.ink;
      }
      const latched = state.pending ?? {
        line: state.latticeColor,
        surface: state.latticeSurface,
        ink: state.latticeInk
      };
      const faceChanged =
        face.line !== latched.line || face.surface !== latched.surface || face.ink !== latched.ink;
      if (reduce) {
        state.latticeColor = face.line;
        state.latticeSurface = face.surface;
        state.latticeInk = face.ink;
        state.pending = null;
        state.flip = null;
      } else if (faceChanged) {
        if (state.flip) {
          state.pending = face;
        } else if (s.shape === 'hexagon') {
          startFlip(face);
        } else {
          state.latticeColor = face.line;
          state.latticeSurface = face.surface;
          state.latticeInk = face.ink;
        }
      }
      if (s.shape !== 'hexagon') {
        state.flip = null;
        state.pending = null;
      }
      const activeField = s.shape === 'hexagon' && motion?.awake ? motion : null;

      if (s.shape === 'square') {
        ctx.beginPath();
        for (let i = i0; i <= i1; i++) {
          const x = i * layout.stepX - state.offsetX;
          ctx.moveTo(x, top - size);
          ctx.lineTo(x, bottom + size);
        }
        for (let j = j0; j <= j1; j++) {
          const y = j * layout.stepY - state.offsetY;
          ctx.moveTo(left - size, y);
          ctx.lineTo(right + size, y);
        }
        ctx.stroke();
      } else if (state.flip) {
        const wallNow = state.clock || performance.now();
        let flip: NonNullable<typeof state.flip> | null = state.flip;
        if (flip.startWall === null) {
          flip.startWall = wallNow;
          addFlipShock(flip);
        }
        const timingFor = (active: NonNullable<typeof state.flip>) =>
          hexWaveTiming(
            state.width,
            state.height,
            s.cellSize,
            state.offsetX,
            state.offsetY,
            active.originX,
            active.originY
          );
        let elapsed = (wallNow - flip.startWall) / 1000;
        let timing = timingFor(flip);
        if (elapsed >= timing.total) {
          state.flip = null;
          flip = null;
          if (state.pending) {
            const next = state.pending;
            state.pending = null;
            if (
              next.line !== state.latticeColor ||
              next.surface !== state.latticeSurface ||
              next.ink !== state.latticeInk
            ) {
              flip = startFlip(next);
            }
          }
          if (flip) {
            if (flip.startWall === null) {
              flip.startWall = wallNow;
              addFlipShock(flip);
            }
            elapsed = Math.max(0, (wallNow - flip.startWall) / 1000);
            timing = timingFor(flip);
          }
        }
        if (flip) {
          drawHexFlip(s, layout, flip, elapsed, timing, activeField);
        } else if (activeField) {
          paintHexMotion(s, layout, i0, i1, j0, j1, motionI0, motionJ0);
        } else {
          paintLattice(s, layout);
        }
      } else if (activeField) {
        paintHexMotion(s, layout, i0, i1, j0, j1, motionI0, motionJ0);
      } else {
        paintLattice(s, layout);
      }

      if (introRadius !== Infinity) {
        const gradient = ctx.createRadialGradient(originX, originY, 0, originX, originY, Math.max(1, introRadius));
        gradient.addColorStop(0, 'rgba(0, 0, 0, 1)');
        gradient.addColorStop(0.82, 'rgba(0, 0, 0, 1)');
        gradient.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.globalCompositeOperation = 'destination-in';
        ctx.fillStyle = gradient;
        ctx.fillRect(left, top, view.width, view.height);
        ctx.globalCompositeOperation = 'source-over';
      }

      const glowing = s.glow > 0;
      const hexRadius = layout.radius ?? 0;
      for (let i = i0; i <= i1; i++) {
        for (let j = j0; j <= j1; j++) {
          const [cx, cy] = centerOf(s.shape, layout, i, j);
          const key = keyOf(i, j);
          let value = state.lit.get(key) ?? 0;
          let hue = state.hues.get(key) ?? 0;
          let energy = 0;
          let ox = 0;
          let oy = 0;
          let velX = 0;
          let velY = 0;
          if (activeField) {
            const ci = i - motionI0;
            const rj = j - motionJ0;
            if (ci >= 0 && ci < activeField.cols && rj >= 0 && rj < activeField.rows) {
              const k = ci * activeField.rows + rj;
              const index = k * 2;
              const target = k * 4;
              energy = activeField.energy[k];
              ox = activeField.offset[index] + activeField.wave[target];
              oy = activeField.offset[index + 1] + activeField.wave[target + 1];
              velX = activeField.velocity[index] + activeField.wave[target + 2];
              velY = activeField.velocity[index + 1] + activeField.wave[target + 3];
            }
          }
          if (state.cascades.length) {
            const pulse = cascadeAt(s, cx, cy);
            if (pulse > value) {
              value = pulse;
              hue = state.cascadeHue;
            }
          }
          if (s.twinkle > 0 && !reduce) {
            const seed = hash(i, j);
            const wave = Math.sin(state.time * (0.35 + seed * 0.5) + seed * 40);
            const sparkle = s.twinkle * 0.7 * Math.max(0, wave) ** 18;
            if (sparkle > value) {
              value = sparkle;
              hue = seed * 360;
            }
          }
          if (introRadius !== Infinity) {
            const front = introRadius - Math.hypot(cx - centerX, cy - centerY);
            if (front < 0) continue;
            const wave = Math.exp(-((front / (size * 1.4)) ** 2)) * 0.85;
            if (wave > value) {
              value = wave;
              hue = (Math.atan2(cy - centerY, cx - centerX) * 180) / Math.PI + state.time * 120;
            }
          }
          if (energy > 0.01 && energy > value) {
            value = Math.min(1, energy);
            const angle = Math.atan2(
              cy - (state.pointerY + state.offsetY),
              cx - (state.pointerX + state.offsetX)
            );
            hue = state.time * 60 + (angle * 180) / Math.PI;
          }
          if (value <= 0.01) continue;
          const color = s.rainbow ? tint(hue, s.tone) : s.hoverColor;
          const x = cx + ox - state.offsetX;
          const y = cy + oy - state.offsetY;
          const speed = Math.hypot(velX, velY);
          const scale = 1 + s.swell * energy;
          const stretchPx = speed > 0.001 ? Math.min(size, speed * s.stretch * 0.02) : 0;
          const stretch = hexRadius > 0 ? 1 + stretchPx / hexRadius : 1;
          const ux = speed > 0.001 ? velX / speed : 0;
          const uy = speed > 0.001 ? velY / speed : 0;
          ctx.beginPath();
          if (s.shape === 'hexagon') {
            traceHexAt(
              ctx,
              hexRadius,
              x,
              y,
              scale,
              ux,
              uy,
              stretch,
              markers ? value * size * 0.08 : s.lineWidth * 0.5
            );
          } else {
            traceCell(ctx, s.shape, layout, size, i, j, x, y, markers ? value * size * 0.08 : s.lineWidth * 0.5);
          }
          if (markers) {
            ctx.globalAlpha = Math.min(1, value);
            if (glowing) {
              ctx.shadowColor = color;
              ctx.shadowBlur = s.glow * 14 * value;
            }
            if (s.shape === 'dot') {
              ctx.fillStyle = color;
              ctx.fill();
            } else {
              ctx.strokeStyle = color;
              ctx.lineWidth = s.lineWidth * (1 + value * 0.6);
              ctx.stroke();
            }
            ctx.shadowBlur = 0;
            continue;
          }
          if (s.fillOpacity > 0) {
            ctx.globalAlpha = Math.min(1, value) * s.fillOpacity;
            ctx.fillStyle = s.rainbow ? color : s.hoverFillColor;
            ctx.fill();
          }
          ctx.globalAlpha = Math.min(1, value) * 0.85;
          if (glowing) {
            ctx.shadowColor = color;
            ctx.shadowBlur = s.glow * 16 * value;
          }
          ctx.strokeStyle = color;
          ctx.lineWidth = s.lineWidth;
          ctx.stroke();
          ctx.shadowBlur = 0;
        }
      }
      ctx.globalAlpha = 1;

      if (view.mist) {
        const [mx0, my0, mx1, my1] = view.mist;
        const gradient = ctx.createLinearGradient(mx0, my0, mx1, my1);
        for (let k = 0; k <= 8; k++) {
          const t = k / 8;
          gradient.addColorStop(t, `rgba(0, 0, 0, ${(1 - smootherstep(t)).toFixed(3)})`);
        }
        ctx.globalCompositeOperation = 'destination-in';
        ctx.fillStyle = gradient;
        ctx.fillRect(left, top, view.width, view.height);
        ctx.globalCompositeOperation = 'source-over';
      }
    };

    const frame = (now: number) => {
      state.raf = 0;
      if (!state.alive) return;
      const s = settingsRef.current;
      const dt = state.last ? Math.min(0.05, (now - state.last) / 1000) : 1 / 60;
      state.last = now;
      state.clock = now;
      if (!state.started) {
        state.started = true;
        state.startedAt = state.time;
      }
      if (!s.paused) {
        state.time += dt;
        if (!reduce) {
          const [dx, dy] = DIRECTIONS[s.direction];
          state.offsetX -= dx * s.speed * 60 * dt;
          state.offsetY -= dy * s.speed * 60 * dt;
        }
        const want = state.inside ? 1 : 0;
        state.spotPower += (want - state.spotPower) * (1 - Math.exp(-(want ? 10 : 5) * dt));
        const stiffness = 220;
        const damping = 2 * Math.sqrt(stiffness) * 0.85;
        state.spotVX += (stiffness * (state.pointerX - state.spotX) - damping * state.spotVX) * dt;
        state.spotVY += (stiffness * (state.pointerY - state.spotY) - damping * state.spotVY) * dt;
        state.spotX += state.spotVX * dt;
        state.spotY += state.spotVY * dt;
        const layout = layoutFor(s.shape, s.cellSize);
        stepMotion(s, layout, dt, state.time);
        illuminate(s, layout, dt);
        state.cascades = state.cascades.filter(cascade => state.time - cascade.time < cascade.reach * 0.055 + 0.4);
      }
      if (state.flip && state.flip.startWall === null) {
        state.flip.startWall = now;
        addFlipShock(state.flip);
      }
      draw();
      const settled =
        s.paused ||
        (s.speed === 0 || s.direction === 'none' || reduce
          ? state.lit.size === 0 &&
            state.cascades.length === 0 &&
            !state.flip &&
            s.twinkle === 0 &&
            !state.motionAwake &&
            state.spotPower < 0.005 &&
            state.time - state.startedAt > 3
          : false);
      if (!settled && state.visible) state.raf = requestAnimationFrame(frame);
      else state.last = 0;
    };

    const wake = () => {
      if (!state.raf && state.alive && state.visible) state.raf = requestAnimationFrame(frame);
    };

    const pointFrom = (event: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      if (x < 0 || y < 0 || x > rect.width || y > rect.height) return null;
      return toPlane(x, y);
    };

    const onMove = (event: PointerEvent) => {
      const point = pointFrom(event);
      const wasInside = state.inside;
      if (point && !state.inside && state.spotPower < 0.02) {
        state.spotX = point[0];
        state.spotY = point[1];
        state.spotVX = 0;
        state.spotVY = 0;
      }
      const time = event.timeStamp || performance.now();
      if (point && state.inside && state.moveTime) {
        const elapsed = Math.max(4, time - state.moveTime) / 1000;
        const vx = (point[0] - state.pointerX) / elapsed;
        const vy = (point[1] - state.pointerY) / elapsed;
        state.moveVX += (vx - state.moveVX) * 0.6;
        state.moveVY += (vy - state.moveVY) * 0.6;
      } else {
        state.moveVX = 0;
        state.moveVY = 0;
      }
      state.inside = point !== null;
      if (point) {
        state.pointerX = point[0];
        state.pointerY = point[1];
        state.moveTime = time;
      } else {
        state.moveTime = 0;
      }
      if (point || wasInside) wake();
    };

    const onLeave = () => {
      state.inside = false;
      state.moveTime = 0;
      state.moveVX = 0;
      state.moveVY = 0;
      wake();
    };

    const onDown = (event: PointerEvent) => {
      const s = settingsRef.current;
      if (!s.clickCascade && !s.clickShock) return;
      const point = pointFrom(event);
      if (!point) return;
      const wx = point[0] + state.offsetX;
      const wy = point[1] + state.offsetY;
      if (s.clickCascade) {
        state.cascades.push({
          x: wx,
          y: wy,
          time: state.time,
          power: 1,
          reach: Math.hypot(state.view.width, state.view.height) / s.cellSize,
          hue: state.time * 120
        });
        if (state.cascades.length > 6) state.cascades.shift();
      }
      if (s.clickShock && !reduce) {
        shocks.push({ x: wx, y: wy, start: state.time });
        if (shocks.length > 6) shocks.shift();
      }
      wake();
    };

    const resizeObserver = new ResizeObserver(() => {
      resize();
      draw();
      wake();
    });
    resizeObserver.observe(container);

    const visibility = new IntersectionObserver(entries => {
      state.visible = entries.some(entry => entry.isIntersecting);
      if (state.visible) wake();
    });
    visibility.observe(container);

    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerdown', onDown, { passive: true });
    document.documentElement.addEventListener('pointerleave', onLeave);
    window.addEventListener('blur', onLeave);

    engineRef.current = {
      redraw: () => {
        resize();
        draw();
        wake();
      },
      prepare: (next, origin) => {
        const s = settingsRef.current;
        if (s.shape !== 'hexagon') return;
        const [originX, originY] = originFor(origin);
        const layout = layoutFor(s.shape, s.cellSize);
        faceFor(
          s,
          layout,
          state.latticeColor ?? s.lineColor,
          state.latticeSurface ?? s.surfaceColor
        );
        faceFor(s, layout, next.line, next.surface);
        const timing = hexWaveTiming(
          state.width,
          state.height,
          s.cellSize,
          state.offsetX,
          state.offsetY,
          originX,
          originY
        );
        ensureRingCells(layout, timing);
        const radius = layout.radius ?? 0;
        const faces: [string, string][] = [
          [state.latticeSurface ?? s.surfaceColor, state.latticeInk ?? s.inkColor],
          [next.surface, next.ink]
        ];
        for (const [surface, ink] of faces) {
          hexSprite(s, radius, surface, ink, false);
          hexSprite(s, radius, surface, ink, true);
        }
      },
      flipTo: (next, origin) => {
        applyFace(next);
        state.pending = null;
        startFlip(next, null, origin);
        wake();
      },
      snapTo: next => {
        applyFace(next);
        state.pending = null;
        state.flip = null;
        if (motion?.awake) resetMotionField(motion);
        shocks.length = 0;
        state.motionAwake = false;
        state.moveVX = 0;
        state.moveVY = 0;
        state.latticeColor = next.line;
        state.latticeSurface = next.surface;
        state.latticeInk = next.ink;
        draw();
      }
    };

    resize();
    wake();

    return () => {
      state.alive = false;
      cancelAnimationFrame(state.raf);
      resizeObserver.disconnect();
      visibility.disconnect();
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerdown', onDown);
      document.documentElement.removeEventListener('pointerleave', onLeave);
      window.removeEventListener('blur', onLeave);
      engineRef.current = null;
    };
  }, []);

  // Parent re-renders (theme switches) must not repaint the whole lattice.
  const drawKey = `${shape}|${cellSize}|${lineWidth}|${lineColor}|${surfaceColor}|${inkColor}|${tiltX}|${tiltY}|${fade}|${dpr}|${paused}`;
  const drawnKey = useRef<string | null>(null);

  useImperativeHandle(
    ref,
    () => ({
      prepare: (face, origin) => engineRef.current?.prepare(face, origin),
      flipTo: (face, origin) => engineRef.current?.flipTo(face, origin),
      snapTo: face => engineRef.current?.snapTo(face)
    }),
    []
  );

  // Layout effect so the flip starts on the same frame as the CSS content wave.
  useLayoutEffect(() => {
    if (drawnKey.current === drawKey) return;
    drawnKey.current = drawKey;
    engineRef.current?.redraw();
  }, [drawKey]);

  const mask = fadeMask(clamp(fade, 0, 1));

  return (
    <div
      ref={containerRef}
      className={`shape-grid ${className}`.trim()}
      style={{
        opacity: clamp(opacity, 0, 1),
        backgroundColor,
        ...(mask === 'none'
          ? null
          : { maskImage: mask, WebkitMaskImage: mask, maskComposite: 'intersect', WebkitMaskComposite: 'source-in' }),
        ...style
      }}
    >
      <canvas ref={canvasRef} className="shape-grid-canvas" />
    </div>
  );
}
