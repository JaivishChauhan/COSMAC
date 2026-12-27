export const LATTICE_WAVE_DURATION = 1.35;
export const LATTICE_FLIP_SECONDS = 0.16;
export const LATTICE_FLIP_SWITCH_MS = (LATTICE_FLIP_SECONDS * 1000) / 2;
const LATTICE_FLIP_MAX_STAGGER = 0.06;
const SQRT3 = Math.sqrt(3);

export interface WaveOrigin {
  x: number;
  y: number;
}

export type ThemeWaveOrder = "ignore" | "restart" | "start";

export const themeWaveOrder = (
  next: "light" | "dark",
  current: "light" | "dark",
  active: boolean
): ThemeWaveOrder => {
  if (next === current) return "ignore";
  return active ? "restart" : "start";
};

export interface HexWaveTiming {
  total: number;
  maxRing: number;
  ringDelay: number;
  ci: number;
  cj: number;
  ringAt: (i: number, j: number) => number;
  delayAt: (x: number, y: number) => number;
}

export const hexWaveTiming = (
  width: number,
  height: number,
  cellSize: number,
  offsetX = 0,
  offsetY = 0,
  originX = width / 2,
  originY = height / 2
): HexWaveTiming => {
  const stepX = (cellSize / SQRT3) * 1.5;
  const stepY = cellSize;
  const i0 = Math.floor((offsetX - cellSize) / stepX) - 1;
  const i1 = Math.ceil((offsetX + width + cellSize) / stepX) + 1;
  const j0 = Math.floor((offsetY - cellSize) / stepY) - 1;
  const j1 = Math.ceil((offsetY + height + cellSize) / stepY) + 1;
  const centerX = originX + offsetX;
  const centerY = originY + offsetY;
  const ci = Math.round(centerX / stepX);
  const rowShift = (Math.abs(ci) % 2) * (stepY / 2);
  const cj = Math.round((centerY - rowShift) / stepY);
  const centerCy = cj * stepY + rowShift;
  const ringAt = (i: number, j: number) => {
    const dc = i - ci;
    const cy = j * stepY + (Math.abs(i) % 2) * (stepY / 2);
    const dr = Math.round((cy - centerCy) / stepY - dc / 2);
    return Math.max(Math.abs(dc), Math.abs(dr), Math.abs(dc + dr));
  };
  const maxRing = Math.max(
    1,
    ringAt(i0, j0),
    ringAt(i1, j0),
    ringAt(i0, j1),
    ringAt(i1, j1)
  );
  const ringDelay = Math.min(
    LATTICE_FLIP_MAX_STAGGER,
    (LATTICE_WAVE_DURATION - LATTICE_FLIP_SECONDS) / maxRing
  );
  const total = LATTICE_FLIP_SECONDS + maxRing * ringDelay;
  const delayAt = (x: number, y: number) => {
    const wx = x + offsetX;
    const wy = y + offsetY;
    let bestRing = 0;
    let bestDistance = Infinity;
    const baseI = Math.round(wx / stepX);
    for (let i = baseI - 1; i <= baseI + 1; i++) {
      const shift = (Math.abs(i) % 2) * (stepY / 2);
      const baseJ = Math.round((wy - shift) / stepY);
      for (let j = baseJ - 1; j <= baseJ + 1; j++) {
        const cx = i * stepX;
        const cy = j * stepY + shift;
        const distance = (cx - wx) ** 2 + (cy - wy) ** 2;
        if (distance < bestDistance) {
          bestDistance = distance;
          bestRing = ringAt(i, j);
        }
      }
    }
    return Math.min(maxRing, bestRing) * ringDelay;
  };
  return { total, maxRing, ringDelay, ci, cj, ringAt, delayAt };
};

const RING_DIRS = [
  [0, -1],
  [-1, 0],
  [-1, 1],
  [0, 1],
  [1, 0],
  [1, -1]
] as const;

export const hexRingCells = (
  timing: Pick<HexWaveTiming, 'ci' | 'cj'>,
  ring: number
): [number, number][] => {
  if (ring <= 0) return [[timing.ci, timing.cj]];
  const cells: [number, number][] = [];
  const ciParity = Math.abs(timing.ci) % 2;
  let q = ring;
  let r = 0;
  for (const [dq, dr] of RING_DIRS) {
    for (let step = 0; step < ring; step++) {
      const i = timing.ci + q;
      const j = timing.cj + r + q / 2 - (Math.abs(i) % 2 - ciParity) / 2;
      cells.push([i, j]);
      q += dq;
      r += dr;
    }
  }
  return cells;
};
