import {
  CORNER_L_THICK_RATIO,
  LATTICE_PALETTES,
  MAX_HEADER_CELLS,
  RECT_ASPECT,
  SHAPED_FIELDS,
  bitsForColours,
  compactLumas,
  compactSamples,
  cornerTimingGeometry,
  decodeDualSamples,
  decodeSamples,
  denseCellTarget,
  dualPipFill,
  encodeLatticePayload,
  estimateCellWidthFromBarStarts,
  fieldCellCount,
  fieldPocketCount,
  fieldShape,
  fitSquareGrid,
  frameBlackRuns,
  getFrameCache,
  getLatticePalette,
  headerMatchesAnyCandidate,
  headerMatchesAnyDualCandidate,
  isFastScanActive,
  latticeCapacity,
  latticeCornerFactor,
  locateFrame,
  locateFramelessBarStrip,
  locateShapedContour,
  preparedPayloadBytes,
  quadEnvelopeRowBounds,
  renderCenteredModuleShape,
  renderCornerLFindersSvg,
  renderLatticeLogo,
  renderShapedFieldSvg,
  renderTimingBarsSvg,
  resolveColours,
  resolveSampleScale,
  roundedPolygonPath,
  sampleDualPointInto,
  samplePointScaledInto,
  sampleRingAndCenterInto,
  sampleScaledInto,
  shapedFieldCandidates,
  shapedFieldRadii,
  shapedTickOffset,
  timingBarSlice,
  timingTickScale,
  wrapSvgWithPlate,
  type BarcodeShape,
  type LatticeBits,
  type LatticeCellStyle,
  type LatticeColours,
  type LatticeEcLevel,
  type LatticeField,
  type LatticeOutcome,
  type LatticePalettePresetId,
  type LatticeRenderStyle,
  type LocatedFrame,
  type RgbRef,
} from './lattice';
import { VERSION_GRIDS } from './versions';

export type SquareColours = LatticeColours;
export type SquareEcLevel = LatticeEcLevel;

export interface SquareVersion {
  readonly version: number;
  readonly rows: number;
  readonly cols: number;
}

export const SQUARE_VERSIONS: readonly SquareVersion[] = VERSION_GRIDS.square;

export const SQUARE_PALETTES = LATTICE_PALETTES;

export const CELL_W = 20;
const BAR_H = 0.5 * CELL_W;
const BAR_GAP = 0.08 * CELL_W;
/**
 * Gutter between the finder frame and the lattice. Dotless layout: the grid
 * sits at the frame's inner edge, leaving only the bar gap, so the outer
 * module ring reaches the finders. `LEGACY_*` is the pre-dotless gutter
 * (one timing bar plus its gap), kept so legacy symbols still decode.
 */
const TIMING_GUTTER = BAR_GAP;
const LEGACY_TIMING_GUTTER = BAR_H + BAR_GAP;
const FRAME = 0.8 * CELL_W;
const QUIET = 1.2 * CELL_W;
/** Timing-ring outer edge to lattice edge, matching `cornerTimingGeometry`. */
const TIMING_STRIP_TO_GRID = FRAME + TIMING_GUTTER - (FRAME * CORNER_L_THICK_RATIO) / 2 + BAR_H / 2;
const LEGACY_TIMING_STRIP_TO_GRID =
  FRAME + LEGACY_TIMING_GUTTER - (FRAME * CORNER_L_THICK_RATIO) / 2 + BAR_H / 2;

/** Layout gutter: explicit override, else legacy iff the finder pip is present. */
function gutterForLayout(frame: LocatedFrame, legacy?: boolean): number {
  if (legacy !== undefined) return legacy ? LEGACY_TIMING_GUTTER : TIMING_GUTTER;
  return frame.finderKind === 'corner-l' && frame.finderPip ? LEGACY_TIMING_GUTTER : TIMING_GUTTER;
}

export function squareFieldMask(rows: number, cols: number, field: LatticeField): Uint8Array {
  const mask = new Uint8Array(rows * cols);
  if (field === 'rect') {
    mask.fill(1);
    return mask;
  }
  const bounds = quadEnvelopeRowBounds('square', rows, cols, field);
  for (let row = 0; row < rows; row++) {
    const first = bounds[row * 2];
    const last = bounds[row * 2 + 1];
    if (last < first) continue;
    const base = row * cols;
    for (let col = first; col <= last; col++) mask[base + col] = 1;
  }
  return mask;
}

export function squareFieldCells(rows: number, cols: number, field: LatticeField): number {
  return fieldCellCount('square', rows, cols, field);
}

export interface SquareBarcode {
  readonly version: number;
  readonly rows: number;
  readonly cols: number;
  readonly colours: SquareColours;
  readonly bits: LatticeBits;
  readonly ecLevel: SquareEcLevel;
  readonly field: LatticeField;
  readonly palette: readonly string[];
  readonly symbols: Uint8Array;
  readonly extraSymbols?: Uint8Array;
  readonly payloadBytes: number;
  readonly dualChannel?: boolean;
  readonly interstitial?: boolean;
}

export function squarePocketMask(rows: number, cols: number, field: LatticeField): Uint8Array | null {
  if (field === 'rect') return null;
  const mask = squareFieldMask(rows, cols, field);
  const pCols = Math.max(0, cols - 1);
  const pRows = Math.max(0, rows - 1);
  const out = new Uint8Array(pRows * pCols);
  for (let r = 0; r < pRows; r++) {
    for (let c = 0; c < pCols; c++) {
      if (
        mask[r * cols + c] &&
        mask[r * cols + c + 1] &&
        mask[(r + 1) * cols + c] &&
        mask[(r + 1) * cols + c + 1]
      ) {
        out[r * pCols + c] = 1;
      }
    }
  }
  return out;
}

export function squareTotalCells(rows: number, cols: number, field: LatticeField, interstitial: boolean): number {
  const main = squareFieldCells(rows, cols, field);
  if (!interstitial) return main;
  return main + fieldPocketCount(rows, cols, field);
}

function chooseSquareGrid(
  payloadBytes: number,
  bits: number,
  ecLevel: SquareEcLevel,
  field: LatticeField,
  targetAspect = 1,
  minCells = 0,
  interstitial = false,
  minRows = 2,
  minCols = 4,
  reserveCells = 0,
): SquareVersion {
  const maxGridCells = squareTotalCells(80, 128, field, interstitial);
  const targetCells = Math.min(minCells, maxGridCells);
  const best = fitSquareGrid(
    (rows, cols) => {
      const cells = squareTotalCells(rows, cols, field, interstitial);
      return cells >= targetCells && latticeCapacity(rows, cols, bits, ecLevel, cells, reserveCells) >= payloadBytes;
    },
    (rows, cols) => {
      if (field !== 'rect') return cols / rows;
      const g = squareGeometry(rows, cols);
      return g.width / g.height / targetAspect;
    },
    { maxRows: 80, maxCols: 128, evenCols: true, minRows, minCols },
  );
  if (best) return { version: 0, rows: best.rows, cols: best.cols };
  throw new RangeError(`payload ${payloadBytes} byte(s) does not fit a square COSMAC barcode`);
}

export function encodeSquareBarcode(
  text: string,
  options: {
    colours?: SquareColours;
    ecLevel?: SquareEcLevel;
    version?: number;
    shape?: BarcodeShape;
    palettePreset?: LatticePalettePresetId;
    customPalette?: readonly string[];
    preservePaletteOrder?: boolean;
    field?: LatticeField;
    cellScale?: number;
    dualChannel?: boolean;
    interstitial?: boolean;
    rows?: number;
    cols?: number;
  } = {},
): SquareBarcode {
  if (typeof text !== 'string') throw new TypeError('text: expected a string');
  const colours: SquareColours = resolveColours(options.colours);
  const bits: LatticeBits = bitsForColours(colours);
  const dualChannel = Boolean(options.dualChannel);
  const selfCalibrate = Boolean(options.customPalette && !options.preservePaletteOrder);
  const reserveCells = selfCalibrate ? colours : 0;
  const field: LatticeField = options.field ?? 'rect';
  const interstitial = Boolean(options.interstitial);
  const capBits = bits + (dualChannel ? 1 : 0);
  // Auto-sized grids ignore the dual bit: it adds capacity to the same grid
  // instead of shrinking the symbol below the single-channel one.
  const selectBits = options.version === undefined ? bits : capBits;
  const ecLevel = options.ecLevel ?? 'M';
  const payloadBytes = preparedPayloadBytes(text);
  const hasExplicitGrid = options.rows !== undefined || options.cols !== undefined;

  let chosen: SquareVersion | undefined;
  if (hasExplicitGrid) {
    if (options.rows === undefined || options.cols === undefined) {
      throw new RangeError('rows and cols must both be provided');
    }
    const rows = Math.trunc(options.rows);
    const cols = Math.trunc(options.cols);
    if (!Number.isInteger(options.rows) || rows < 2 || rows > 128) {
      throw new RangeError(`rows must be an integer between 2 and 128 (got ${options.rows})`);
    }
    if (!Number.isInteger(options.cols) || cols < 2 || cols > 128) {
      throw new RangeError(`cols must be an integer between 2 and 128 (got ${options.cols})`);
    }
    const cells = squareTotalCells(rows, cols, field, interstitial);
    if (latticeCapacity(rows, cols, capBits, ecLevel, cells, reserveCells) < payloadBytes) {
      throw new RangeError(`payload ${payloadBytes} byte(s) does not fit square ${rows}×${cols}`);
    }
    chosen = { version: 0, rows, cols };
  } else {
    const naturalAspect =
      (options.shape === 'square' || field !== 'rect') && options.version === undefined
        ? 1
        : RECT_ASPECT;

    const trySelect = (bitsForFit: number): SquareVersion | undefined => {
      if (naturalAspect === 1 && options.version === undefined) {
        return chooseSquareGrid(payloadBytes, bitsForFit, ecLevel, field, 1, 0, interstitial, 2, 4, reserveCells);
      }
      const candidates = options.version
        ? SQUARE_VERSIONS.filter((v) => v.version === options.version)
        : SQUARE_VERSIONS;
      for (const version of candidates) {
        const cells = squareTotalCells(version.rows, version.cols, field, interstitial);
        if (latticeCapacity(version.rows, version.cols, bitsForFit, ecLevel, cells, reserveCells) >= payloadBytes) {
          return version;
        }
      }
      if (options.version === undefined) {
        return chooseSquareGrid(payloadBytes, bitsForFit, ecLevel, field, RECT_ASPECT, 0, interstitial, 2, 4, reserveCells);
      }
      return undefined;
    };

    try {
      chosen = trySelect(selectBits);
    } catch (err) {
      if (options.version === undefined && capBits > selectBits) {
        chosen = trySelect(capBits);
      } else {
        throw err;
      }
    }
    if (!chosen) {
      throw new RangeError(
        options.version === undefined
          ? `payload ${payloadBytes} byte(s) does not fit a square COSMAC barcode`
          : `payload ${payloadBytes} byte(s) does not fit square v${options.version}`,
      );
    }
    if (options.version === undefined) {
      const naturalCells = squareTotalCells(chosen.rows, chosen.cols, field, interstitial);
      const targetCells = denseCellTarget(naturalCells, options.cellScale);
      if (targetCells > naturalCells) {
        const size = squareGeometry(chosen.rows, chosen.cols);
        const densityAspect = field === 'rect' ? size.width / size.height : 1;
        chosen = chooseSquareGrid(
          payloadBytes,
          selectBits,
          ecLevel,
          field,
          densityAspect,
          targetCells,
          interstitial,
          chosen.rows,
          chosen.cols,
          reserveCells,
        );
      }
    }
  }

  const mask = field === 'rect' ? undefined : squareFieldMask(chosen.rows, chosen.cols, field);
  const extraCells = interstitial ? squareTotalCells(chosen.rows, chosen.cols, field, true) - squareFieldCells(chosen.rows, chosen.cols, field) : 0;
  const payload = encodeLatticePayload({
    text,
    bits,
    ecLevel,
    colours,
    version: chosen.version,
    rows: chosen.rows,
    cols: chosen.cols,
    mask,
    dualChannel,
    extraCells,
    selfCalibrate,
  });

  return {
    version: chosen.version,
    rows: chosen.rows,
    cols: chosen.cols,
    colours,
    bits,
    ecLevel,
    field,
    palette: getLatticePalette(colours, options.palettePreset, options.customPalette, options.preservePaletteOrder),
    symbols: payload.symbols,
    extraSymbols: payload.extraSymbols,
    payloadBytes: payload.payloadBytes,
    dualChannel,
    interstitial,
  };
}

const fmt = (value: number): string => `${+value.toFixed(3)}`;

interface SquareGeometry {
  readonly width: number;
  readonly height: number;
  readonly innerW: number;
  readonly innerH: number;
}

function squareGeometry(rows: number, cols: number): SquareGeometry {
  const gridW = cols * CELL_W;
  const gridH = rows * CELL_W;
  const innerW = gridW + 2 * TIMING_GUTTER;
  const innerH = gridH + 2 * TIMING_GUTTER;
  return {
    width: innerW + 2 * (FRAME + QUIET),
    height: innerH + 2 * (FRAME + QUIET),
    innerW,
    innerH,
  };
}

export function squareSymbolSize(rows: number, cols: number): { width: number; height: number } {
  const g = squareGeometry(rows, cols);
  return { width: g.width, height: g.height };
}

function renderSquareCell(
  cx: number,
  cy: number,
  size: number,
  fill: string,
  cellShape: LatticeCellStyle,
  cellStyle: 'sharp' | 'rounded' | 'inset',
  cellRadius?: number,
): string {
  const half = size / 2;
  const centered = renderCenteredModuleShape(cx, cy, half, fill, cellShape, cellStyle, cellRadius);
  if (centered) return centered;
  if (cellStyle === 'rounded') {
    const t = latticeCornerFactor(0.22, cellRadius);
    const pts: [number, number][] = [
      [cx - half, cy - half],
      [cx + half, cy - half],
      [cx + half, cy + half],
      [cx - half, cy + half],
    ];
    return `<path d="${roundedPolygonPath(pts, t)}" fill="${fill}"/>`;
  }
  const s = cellStyle === 'inset' ? size * 0.96 : size;
  const h = s / 2;
  return `<rect x="${fmt(cx - h)}" y="${fmt(cy - h)}" width="${fmt(s)}" height="${fmt(s)}" fill="${fill}"/>`;
}

export function renderSquareBarcodeSvg(
  barcode: SquareBarcode,
  options: { pixelSize?: number } & LatticeRenderStyle = {},
): string {
  const { width, height } = squareGeometry(barcode.rows, barcode.cols);
  const innerX = QUIET + FRAME;
  const innerY = QUIET + FRAME;
  const gridX = innerX + TIMING_GUTTER;
  const gridY = innerY + TIMING_GUTTER;
  const background = options.background ?? '#FFFFFF';
  const finderColor = options.finderColor ?? '#000000';
  const rawStyle = options.cellStyle ?? 'sharp';
  const cellShape: LatticeCellStyle = options.cellShape ?? (rawStyle === 'rounded' || rawStyle === 'inset' || rawStyle === 'sharp' ? 'sharp' : rawStyle);
  const cellStyle: 'sharp' | 'rounded' | 'inset' =
    rawStyle === 'rounded' || rawStyle === 'inset' ? rawStyle : 'sharp';
  const cellScale = Math.max(0.45, Math.min(1, options.cellScale ?? 1));
  const cellGap = Math.max(0, Math.min(0.4, options.cellGap ?? 0));
  const effectiveScale = Math.max(0.4, cellScale * (1 - cellGap));

  const timing = cornerTimingGeometry({
    frame: FRAME,
    gutter: TIMING_GUTTER,
    innerW: width - 2 * QUIET,
    innerH: height - 2 * QUIET,
    cellW: CELL_W,
    barH: BAR_H,
  });
  const bars = renderTimingBarsSvg({
    gridX,
    gridY,
    gridW: barcode.cols * CELL_W,
    gridH: barcode.rows * CELL_W,
    cellW: CELL_W,
    barH: BAR_H,
    offset: timing.offset,
    clear: timing.clear,
    colour: finderColor,
  });

  const fieldMask = squareFieldMask(barcode.rows, barcode.cols, barcode.field);
  const cells: string[] = [];
  const size = CELL_W * effectiveScale;
  for (let row = 0; row < barcode.rows; row++) {
    const cy = gridY + (row + 0.5) * CELL_W;
    for (let col = 0; col < barcode.cols; col++) {
      if (!fieldMask[row * barcode.cols + col]) continue;
      const cx = gridX + (col + 0.5) * CELL_W;
      const rawSym = barcode.symbols[row * barcode.cols + col];
      const colourIdx = barcode.dualChannel ? rawSym >> 1 : rawSym;
      const pipBit = barcode.dualChannel ? rawSym & 1 : 0;
      const fill = barcode.palette[colourIdx] ?? '#000000';
      const pipTag = pipBit
        ? `<circle cx="${fmt(cx)}" cy="${fmt(cy)}" r="${fmt(CELL_W * 0.16 * effectiveScale)}" fill="${dualPipFill(fill)}"/>`
        : '';
      cells.push(renderSquareCell(cx, cy, size, fill, cellShape, cellStyle, options.cellRadius) + pipTag);
    }
  }
  if (barcode.interstitial && barcode.extraSymbols) {
    const pocketCols = barcode.cols - 1;
    const pMask = squarePocketMask(barcode.rows, barcode.cols, barcode.field);
    const pRatio = cellShape === 'diamond' ? 0.42 : cellShape === 'cross' || cellShape === 'star' ? 0.24 : 0.19;
    const pr = CELL_W * pRatio * effectiveScale;
    let nextExtra = 0;
    for (let row = 0; row < barcode.rows - 1; row++) {
      const py = gridY + (row + 1) * CELL_W;
      for (let col = 0; col < pocketCols; col++) {
        if (pMask && !pMask[row * pocketCols + col]) continue;
        const px = gridX + (col + 1) * CELL_W;
        const rawSym = barcode.extraSymbols[nextExtra++];
        const colourIdx = barcode.dualChannel ? rawSym >> 1 : rawSym;
        const pipBit = barcode.dualChannel ? rawSym & 1 : 0;
        const pFill = barcode.palette[colourIdx] ?? '#000000';
        const pPipTag = pipBit
          ? `<circle cx="${fmt(px)}" cy="${fmt(py)}" r="${fmt(CELL_W * 0.06 * effectiveScale)}" fill="${dualPipFill(pFill)}"/>`
          : '';
        if (cellShape === 'diamond' || cellShape === 'cross' || cellShape === 'star') {
          cells.push(
            `<polygon points="${fmt(px)},${fmt(py - pr)} ${fmt(px + pr)},${fmt(py)} ${fmt(px)},${fmt(py + pr)} ${fmt(px - pr)},${fmt(py)}" fill="${pFill}"/>${pPipTag}`,
          );
        } else {
          cells.push(`<circle cx="${fmt(px)}" cy="${fmt(py)}" r="${fmt(pr)}" fill="${pFill}"/>${pPipTag}`);
        }
      }
    }
  }

  const gridW = barcode.cols * CELL_W;
  const gridH = barcode.rows * CELL_W;
  const logo = renderLatticeLogo({
    text: options.logo,
    cx: gridX + gridW / 2,
    cy: gridY + gridH / 2,
    boxWidth: gridW,
    boxHeight: gridH,
    background,
    color: finderColor,
  });

  if (barcode.field !== 'rect') {
    return renderShapedFieldSvg({
      field: barcode.field,
      gridX,
      gridY,
      gridW,
      gridH,
      cellW: CELL_W,
      frame: FRAME,
      barH: BAR_H,
      cols: barcode.cols,
      width,
      height,
      painted: cells.join('') + logo,
      finderColor,
      finderShape: options.finderShape,
      background,
      pixelSize: options.pixelSize,
      dataAttr: `data-qrafix-square-barcode="${barcode.colours}"`,
      geometry: 'square',
      rows: barcode.rows,
      mask: fieldMask,
    });
  }

  const innerSvg =
    `<rect width="${fmt(width)}" height="${fmt(height)}" fill="${background}"/>` +
    renderCornerLFindersSvg({
      width,
      height,
      quiet: QUIET,
      frame: FRAME,
      finderColor,
      finderShape: options.finderShape,
    }) +
    bars +
    cells.join('') +
    logo;

  return wrapSvgWithPlate({
    width,
    height,
    background,
    innerSvg,
    pixelSize: options.pixelSize,
    dataAttr: `data-qrafix-square-barcode="${barcode.colours}"`,
    plate: options.plate,
  });
}

interface SquareGrid {
  readonly key: string;
  readonly rows: number;
  readonly cols: number;
  readonly white?: RgbRef;
  readonly cornerFrame: boolean;
  readonly legacyLayout?: boolean;
  readonly sample: (rows: number) => Float32Array;
  readonly sampleHeader: (rows: number, mask?: Uint8Array) => Float32Array;
  readonly sampleDual?: (rows: number) => { readonly ring: Float32Array; readonly centerLuma: Float32Array };
  readonly sampleDualHeader?: (rows: number, mask?: Uint8Array) => { readonly ring: Float32Array; readonly centerLuma: Float32Array };
  readonly samplePockets?: (rows: number) => Float32Array;
  readonly sampleDualPockets?: (rows: number) => { readonly ring: Float32Array; readonly centerLuma: Float32Array };
}

function locateGrid(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  legacy?: boolean,
): { ok: true; grid: SquareGrid } | { ok: false; reason: string } {
  const located = locateFrame(rgba, width, height);
  if (!located.ok) return located;
  const cache = getFrameCache(rgba);
  const gridCacheKey = `sq:grid:${located.frame.luma.length > 0 ? 'f' : 'c'}:${legacy ?? 'a'}`;
  if (cache?.grids.has(gridCacheKey)) {
    return cache.grids.get(gridCacheKey) as { ok: true; grid: SquareGrid } | { ok: false; reason: string };
  }
  const frame = located.frame;

  let stripTop = -1;
  let cellW = 0;
  for (let y = Math.max(0, frame.minY); y < frame.innerY + frame.innerH; y++) {
    const candidate = frameBlackRuns(frame, rgba, width, y, frame.innerX, frame.innerX + frame.innerW);
    if (candidate.length < 4) continue;
    const slice = timingBarSlice(candidate);
    if (slice.length < 4) continue;
    const starts = slice.map((run) => run.start);
    const barW = estimateCellWidthFromBarStarts(starts);
    if (!(barW > 3)) continue;
    stripTop = y;
    cellW = barW;
    break;
  }
  if (stripTop < 0) {
    const miss = { ok: false as const, reason: 'no calibration strip' };
    cache?.grids.set(gridCacheKey, miss);
    return miss;
  }

  const gutterUnits = gutterForLayout(frame, legacy);
  const ratio = gutterUnits / CELL_W;
  const cols = Math.round(frame.innerW / cellW - 2 * ratio);
  if (cols < 2 || cols > 128) {
    const miss = { ok: false as const, reason: `unexpected column count ${cols}` };
    cache?.grids.set(gridCacheKey, miss);
    return miss;
  }
  cellW = frame.innerW / (cols + 2 * ratio);
  const gutter = cellW * ratio;
  const gridX = frame.innerX + gutter;
  const latticeTop = frame.innerY + gutter;
  const estimate = Math.round((frame.innerH - 2 * gutter) / cellW);
  if (estimate < 2 || estimate > 128) {
    const miss = { ok: false as const, reason: `unexpected row count ${estimate}` };
    cache?.grids.set(gridCacheKey, miss);
    return miss;
  }

  const sampleRadius = Math.max(1, cellW * 0.12);
  const { black: scaleBlack, invSpanR, invSpanG, invSpanB } = resolveSampleScale(frame.black, frame.white);

  const sampleRows = (rows: number): Float32Array => {
    const samples = new Float32Array(rows * cols * 3);
    for (let row = 0; row < rows; row++) {
      const cy = latticeTop + (row + 0.5) * cellW;
      const baseOff = row * cols * 3;
      for (let col = 0; col < cols; col++) {
        const cx = gridX + (col + 0.5) * cellW;
        sampleScaledInto(rgba, width, height, cx, cy, sampleRadius, scaleBlack, invSpanR, invSpanG, invSpanB, samples, baseOff + col * 3);
      }
    }
    return samples;
  };

  const sampleHeader = (rows: number, mask?: Uint8Array): Float32Array => {
    const fast = isFastScanActive();
    const limit = Math.min(MAX_HEADER_CELLS, rows * cols);
    const out = new Float32Array(limit * 3);
    let written = 0;
    for (let row = 0; row < rows && written < limit; row++) {
      const cy = latticeTop + (row + 0.5) * cellW;
      const baseIdx = row * cols;
      for (let col = 0; col < cols && written < limit; col++) {
        if (mask && !mask[baseIdx + col]) continue;
        const cx = gridX + (col + 0.5) * cellW;
        if (fast) {
          samplePointScaledInto(rgba, width, height, cx, cy, scaleBlack, invSpanR, invSpanG, invSpanB, out, written * 3);
        } else {
          sampleScaledInto(rgba, width, height, cx, cy, sampleRadius, scaleBlack, invSpanR, invSpanG, invSpanB, out, written * 3);
        }
        written++;
      }
    }
    return written === limit ? out : out.subarray(0, written * 3);
  };

  const rRad = Math.max(1.5, cellW * 0.24);
  const sRad = Math.max(1, cellW * 0.06);

  const sampleDualRows = (rows: number) => {
    const ring = new Float32Array(rows * cols * 3);
    const centerLuma = new Float32Array(rows * cols);
    for (let row = 0; row < rows; row++) {
      const cy = latticeTop + (row + 0.5) * cellW;
      const baseIdx = row * cols;
      for (let col = 0; col < cols; col++) {
        const cx = gridX + (col + 0.5) * cellW;
        sampleRingAndCenterInto(rgba, width, height, cx, cy, rRad, sRad, scaleBlack, invSpanR, invSpanG, invSpanB, ring, centerLuma, baseIdx + col);
      }
    }
    return { ring, centerLuma };
  };

  const sampleDualHeader = (rows: number, mask?: Uint8Array) => {
    const fast = isFastScanActive();
    const limit = Math.min(MAX_HEADER_CELLS / 2, rows * cols);
    const ring = new Float32Array(limit * 3);
    const centerLuma = new Float32Array(limit);
    let written = 0;
    for (let row = 0; row < rows && written < limit; row++) {
      const cy = latticeTop + (row + 0.5) * cellW;
      const baseIdx = row * cols;
      for (let col = 0; col < cols && written < limit; col++) {
        if (mask && !mask[baseIdx + col]) continue;
        const cx = gridX + (col + 0.5) * cellW;
        if (fast) {
          sampleDualPointInto(rgba, width, height, cx, cy, rRad, scaleBlack, invSpanR, invSpanG, invSpanB, ring, centerLuma, written++);
        } else {
          sampleRingAndCenterInto(rgba, width, height, cx, cy, rRad, sRad, scaleBlack, invSpanR, invSpanG, invSpanB, ring, centerLuma, written++);
        }
      }
    }
    return written === limit
      ? { ring, centerLuma }
      : { ring: ring.subarray(0, written * 3), centerLuma: centerLuma.subarray(0, written) };
  };

  const samplePocketRows = (rows: number): Float32Array => {
    const pocketRows = Math.max(0, rows - 1);
    const pocketCols = Math.max(0, cols - 1);
    const out = new Float32Array(pocketRows * pocketCols * 3);
    const pRad = Math.max(1, cellW * 0.08);
    for (let row = 0; row < pocketRows; row++) {
      const py = latticeTop + (row + 1) * cellW;
      const baseOff = row * pocketCols * 3;
      for (let col = 0; col < pocketCols; col++) {
        const px = gridX + (col + 1) * cellW;
        sampleScaledInto(rgba, width, height, px, py, pRad, scaleBlack, invSpanR, invSpanG, invSpanB, out, baseOff + col * 3);
      }
    }
    return out;
  };

  const sampleDualPocketRows = (rows: number) => {
    const pocketRows = Math.max(0, rows - 1);
    const pocketCols = Math.max(0, cols - 1);
    const ring = new Float32Array(pocketRows * pocketCols * 3);
    const centerLuma = new Float32Array(pocketRows * pocketCols);
    const prRad = Math.max(1.2, cellW * 0.11);
    const psRad = Math.max(1, cellW * 0.02);
    for (let row = 0; row < pocketRows; row++) {
      const py = latticeTop + (row + 1) * cellW;
      const baseIdx = row * pocketCols;
      for (let col = 0; col < pocketCols; col++) {
        const px = gridX + (col + 1) * cellW;
        sampleRingAndCenterInto(rgba, width, height, px, py, prRad, psRad, scaleBlack, invSpanR, invSpanG, invSpanB, ring, centerLuma, baseIdx + col);
      }
    }
    return { ring, centerLuma };
  };

  const result = {
    ok: true as const,
    grid: {
      key: `sq:${gutterUnits}:${cols}:${cellW.toFixed(3)}`,
      rows: estimate,
      cols,
      white: frame.white,
      cornerFrame: frame.finderKind === 'corner-l',
      legacyLayout: gutterUnits === LEGACY_TIMING_GUTTER,
      sample: sampleRows,
      sampleHeader,
      sampleDual: sampleDualRows,
      sampleDualHeader,
      samplePockets: samplePocketRows,
      sampleDualPockets: sampleDualPocketRows,
    },
  };
  cache?.grids.set(gridCacheKey, result);
  return result;
}

function attemptDecode(
  samples: Float32Array,
  rows: number,
  cols: number,
  useAdaptive = true,
): LatticeOutcome {
  return decodeSamples(samples, rows, cols, useAdaptive);
}

export type SquareDecodeResult = Extract<LatticeOutcome, { ok: true }>['result'];

function locateFramelessGrid(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  legacy = false,
): { ok: true; grid: SquareGrid } | { ok: false; reason: string } {
  const cache = getFrameCache(rgba);
  const gridCacheKey = `sq:fl:${legacy ? 1 : 0}`;
  if (cache?.grids.has(gridCacheKey)) {
    return cache.grids.get(gridCacheKey) as { ok: true; grid: SquareGrid } | { ok: false; reason: string };
  }
  const gutter = legacy ? LEGACY_TIMING_GUTTER : TIMING_GUTTER;
  const located = locateFramelessBarStrip(rgba, width, height, (FRAME + gutter) / CELL_W);
  if (!located.ok) {
    cache?.grids.set(gridCacheKey, located);
    return located;
  }
  const { stripTop, ringGridX, ringGridRight, cellW: rawCellW, bottom, white, black } = located.strip;
  if (ringGridX < 0) {
    const miss = { ok: false as const, reason: 'no centred timing ring' };
    cache?.grids.set(gridCacheKey, miss);
    return miss;
  }
  const gridW = ringGridRight - ringGridX;
  const cols = Math.round(gridW / rawCellW);
  if (cols < 2 || cols > 128) {
    const miss = { ok: false as const, reason: `unexpected column count ${cols}` };
    cache?.grids.set(gridCacheKey, miss);
    return miss;
  }
  const cellW = gridW / cols;
  const gridX = ringGridX;
  const latticeTop =
    stripTop + cellW * ((legacy ? LEGACY_TIMING_STRIP_TO_GRID : TIMING_STRIP_TO_GRID) / CELL_W);
  const estimate = Math.round((bottom - latticeTop) / cellW);
  if (estimate < 2 || estimate > 128) {
    const miss = { ok: false as const, reason: `unexpected row count ${estimate}` };
    cache?.grids.set(gridCacheKey, miss);
    return miss;
  }

  const sampleRadius = Math.max(1, cellW * 0.12);
  const { black: scaleBlack, invSpanR, invSpanG, invSpanB } = resolveSampleScale(black, white);

  const sampleRows = (rows: number): Float32Array => {
    const samples = new Float32Array(rows * cols * 3);
    for (let row = 0; row < rows; row++) {
      const cy = latticeTop + (row + 0.5) * cellW;
      const baseOff = row * cols * 3;
      for (let col = 0; col < cols; col++) {
        const cx = gridX + (col + 0.5) * cellW;
        sampleScaledInto(rgba, width, height, cx, cy, sampleRadius, scaleBlack, invSpanR, invSpanG, invSpanB, samples, baseOff + col * 3);
      }
    }
    return samples;
  };

  const sampleHeader = (rows: number, mask?: Uint8Array): Float32Array => {
    const limit = Math.min(MAX_HEADER_CELLS, rows * cols);
    const out = new Float32Array(limit * 3);
    let written = 0;
    for (let row = 0; row < rows && written < limit; row++) {
      const cy = latticeTop + (row + 0.5) * cellW;
      const baseIdx = row * cols;
      for (let col = 0; col < cols && written < limit; col++) {
        if (mask && !mask[baseIdx + col]) continue;
        const cx = gridX + (col + 0.5) * cellW;
        sampleScaledInto(rgba, width, height, cx, cy, sampleRadius, scaleBlack, invSpanR, invSpanG, invSpanB, out, written * 3);
        written++;
      }
    }
    return written === limit ? out : out.subarray(0, written * 3);
  };

  const rRad = Math.max(1.5, cellW * 0.24);
  const sRad = Math.max(1, cellW * 0.06);
  const sampleDualRows = (rows: number) => {
    const ring = new Float32Array(rows * cols * 3);
    const centerLuma = new Float32Array(rows * cols);
    for (let row = 0; row < rows; row++) {
      const cy = latticeTop + (row + 0.5) * cellW;
      const baseIdx = row * cols;
      for (let col = 0; col < cols; col++) {
        const cx = gridX + (col + 0.5) * cellW;
        sampleRingAndCenterInto(rgba, width, height, cx, cy, rRad, sRad, scaleBlack, invSpanR, invSpanG, invSpanB, ring, centerLuma, baseIdx + col);
      }
    }
    return { ring, centerLuma };
  };
  const sampleDualHeader = (rows: number, mask?: Uint8Array) => {
    const fast = isFastScanActive();
    const limit = Math.min(MAX_HEADER_CELLS / 2, rows * cols);
    const ring = new Float32Array(limit * 3);
    const centerLuma = new Float32Array(limit);
    let written = 0;
    for (let row = 0; row < rows && written < limit; row++) {
      const cy = latticeTop + (row + 0.5) * cellW;
      const baseIdx = row * cols;
      for (let col = 0; col < cols && written < limit; col++) {
        if (mask && !mask[baseIdx + col]) continue;
        const cx = gridX + (col + 0.5) * cellW;
        if (fast) {
          sampleDualPointInto(rgba, width, height, cx, cy, rRad, scaleBlack, invSpanR, invSpanG, invSpanB, ring, centerLuma, written++);
        } else {
          sampleRingAndCenterInto(rgba, width, height, cx, cy, rRad, sRad, scaleBlack, invSpanR, invSpanG, invSpanB, ring, centerLuma, written++);
        }
      }
    }
    return written === limit
      ? { ring, centerLuma }
      : { ring: ring.subarray(0, written * 3), centerLuma: centerLuma.subarray(0, written) };
  };
  const samplePocketRows = (rows: number): Float32Array => {
    const pocketRows = Math.max(0, rows - 1);
    const pocketCols = Math.max(0, cols - 1);
    const out = new Float32Array(pocketRows * pocketCols * 3);
    const pRad = Math.max(1, cellW * 0.08);
    for (let row = 0; row < pocketRows; row++) {
      const py = latticeTop + (row + 1) * cellW;
      const baseOff = row * pocketCols * 3;
      for (let col = 0; col < pocketCols; col++) {
        const px = gridX + (col + 1) * cellW;
        sampleScaledInto(rgba, width, height, px, py, pRad, scaleBlack, invSpanR, invSpanG, invSpanB, out, baseOff + col * 3);
      }
    }
    return out;
  };
  const sampleDualPocketRows = (rows: number) => {
    const pocketRows = Math.max(0, rows - 1);
    const pocketCols = Math.max(0, cols - 1);
    const ring = new Float32Array(pocketRows * pocketCols * 3);
    const centerLuma = new Float32Array(pocketRows * pocketCols);
    const prRad = Math.max(1.2, cellW * 0.11);
    const psRad = Math.max(1, cellW * 0.02);
    for (let row = 0; row < pocketRows; row++) {
      const py = latticeTop + (row + 1) * cellW;
      const baseIdx = row * pocketCols;
      for (let col = 0; col < pocketCols; col++) {
        const px = gridX + (col + 1) * cellW;
        sampleRingAndCenterInto(rgba, width, height, px, py, prRad, psRad, scaleBlack, invSpanR, invSpanG, invSpanB, ring, centerLuma, baseIdx + col);
      }
    }
    return { ring, centerLuma };
  };

  const result = {
    ok: true as const,
    grid: {
      key: `sqfl:${legacy ? 1 : 0}:${cols}:${cellW.toFixed(3)}`,
      rows: estimate,
      cols,
      white,
      cornerFrame: false,
      legacyLayout: legacy,
      sample: sampleRows,
      sampleHeader,
      sampleDual: sampleDualRows,
      sampleDualHeader,
      samplePockets: samplePocketRows,
      sampleDualPockets: sampleDualPocketRows,
    },
  };
  cache?.grids.set(gridCacheKey, result);
  return result;
}

function attemptSquareGrid(
  grid: SquareGrid,
  rectFrame: boolean,
  rgba: Uint8ClampedArray,
): LatticeOutcome | null {
  const cache = getFrameCache(rgba);
  const fast = isFastScanActive();
  const rowCandidates = [grid.rows, grid.rows - 1, grid.rows + 1].filter((rows) => rows >= 2);
  const shapedRowCandidates = [0, -1, -2, -3, -4, -5, -6, 1]
    .map((delta) => grid.rows + delta)
    .filter((rows) => rows >= 2);
  const attempts: { rows: number; field: LatticeField }[] = rowCandidates.map((rows) => ({
    rows,
    field: 'rect',
  }));
  if (!rectFrame) {
    for (const field of SHAPED_FIELDS) {
      for (const rows of shapedRowCandidates) attempts.push({ rows, field });
    }
  }

  const localHeaders = new Map<string, Float32Array>();
  const localRows = new Map<string, Float32Array>();
  const localDualHeaders = new Map<string, { readonly ring: Float32Array; readonly centerLuma: Float32Array }>();
  const localDuals = new Map<string, { readonly ring: Float32Array; readonly centerLuma: Float32Array }>();
  const headers = cache?.headers ?? localHeaders;
  const fullRows = cache?.samples ?? localRows;
  const dualHeaders = cache?.dualHeaders ?? localDualHeaders;
  const duals = cache?.duals ?? localDuals;

  const getSamples = (rows: number) => {
    const k = `${grid.key}:s:${rows}`;
    let s = fullRows.get(k);
    if (!s) {
      s = grid.sample(rows);
      fullRows.set(k, s);
    }
    return s;
  };
  const getHeader = (rows: number, field: LatticeField, mask?: Uint8Array) => {
    const k = `${grid.key}:h:${field}:${rows}`;
    let h = headers.get(k);
    if (!h) {
      h = grid.sampleHeader(rows, mask);
      headers.set(k, h);
    }
    return h;
  };
  const getDualHeader = (rows: number, field: LatticeField, mask?: Uint8Array) => {
    const k = `${grid.key}:dh:${field}:${rows}`;
    let h = dualHeaders.get(k);
    if (!h && grid.sampleDualHeader) {
      h = grid.sampleDualHeader(rows, mask);
      dualHeaders.set(k, h);
    }
    return h;
  };
  const getDual = (rows: number) => {
    const k = `${grid.key}:d:${rows}`;
    let d = duals.get(k);
    if (!d && grid.sampleDual) {
      d = grid.sampleDual(rows);
      duals.set(k, d);
    }
    return d;
  };

  const passes = fast ? [false] : [false, true];

  for (const useAdaptive of passes) {
    for (const { rows, field } of attempts) {
      if (useAdaptive && Math.abs(rows - grid.rows) > 3) continue;
      const mask = field === 'rect' ? undefined : squareFieldMask(rows, grid.cols, field);
      if (!useAdaptive) {
        const runSingle = !fast || headerMatchesAnyCandidate(getHeader(rows, field, mask), rows, grid.cols);
        if (runSingle) {
          const samples = getSamples(rows);
          const kept = mask ? compactSamples(samples, mask) : samples;
          const outcome = attemptDecode(kept, rows, grid.cols, false);
          if (outcome.ok) return outcome;
          if (grid.samplePockets) {
            const pKey = `${grid.key}:p:${rows}`;
            let pockets = fullRows.get(pKey);
            if (!pockets) {
              pockets = grid.samplePockets(rows);
              fullRows.set(pKey, pockets);
            }
            const pMask = mask ? squarePocketMask(rows, grid.cols, field) : null;
            const keptPockets = pMask ? compactSamples(pockets, pMask) : pockets;
            const combined = new Float32Array(kept.length + keptPockets.length);
            combined.set(kept, 0);
            combined.set(keptPockets, kept.length);
            const pocketOutcome = attemptDecode(combined, rows, grid.cols, !fast);
            if (pocketOutcome.ok) return pocketOutcome;
          }
        }
        if (grid.sampleDual && grid.sampleDualHeader) {
          const runDual =
            !fast ||
            (() => {
              const dh = getDualHeader(rows, field, mask);
              return Boolean(dh && headerMatchesAnyDualCandidate(dh.ring, dh.centerLuma, rows, grid.cols));
            })();
          if (runDual) {
            const dual = getDual(rows);
            if (dual) {
              const keptRing = mask ? compactSamples(dual.ring, mask) : dual.ring;
              const keptLuma = mask ? compactLumas(dual.centerLuma, mask) : dual.centerLuma;
              const dualOutcome = decodeDualSamples(keptRing, keptLuma, rows, grid.cols, !fast);
              if (dualOutcome.ok) return dualOutcome;
              if (grid.sampleDualPockets) {
                const dpKey = `${grid.key}:dp:${rows}`;
                let pDual = duals.get(dpKey);
                if (!pDual) {
                  pDual = grid.sampleDualPockets(rows);
                  duals.set(dpKey, pDual);
                }
                const pMask = mask ? squarePocketMask(rows, grid.cols, field) : null;
                const keptPRing = pMask ? compactSamples(pDual.ring, pMask) : pDual.ring;
                const keptPLuma = pMask ? compactLumas(pDual.centerLuma, pMask) : pDual.centerLuma;
                const combRing = new Float32Array(keptRing.length + keptPRing.length);
                combRing.set(keptRing, 0);
                combRing.set(keptPRing, keptRing.length);
                const combLuma = new Float32Array(keptLuma.length + keptPLuma.length);
                combLuma.set(keptLuma, 0);
                combLuma.set(keptPLuma, keptLuma.length);
                const bothOutcome = decodeDualSamples(combRing, combLuma, rows, grid.cols, !fast);
                if (bothOutcome.ok) return bothOutcome;
              }
            }
          }
        }
      } else {
        const samples = getSamples(rows);
        const kept = mask ? compactSamples(samples, mask) : samples;
        const outcome = attemptDecode(kept, rows, grid.cols, true);
        if (outcome.ok) return outcome;
      }
    }
  }
  return null;
}

export function decodeSquareBarcodeDetailed(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): LatticeOutcome {
  const cache = getFrameCache(rgba);
  const fast = isFastScanActive();
  const tryShapedContour = (): { ok: true; result: SquareDecodeResult } | { ok: false; reason: string } | null => {
    const contoured = locateShapedContour(rgba, width, height);
    if (!contoured.ok) return null;
      const { cx, cy, vertexCount, cols, ticks, white, black } = contoured.contour;
      const contourTag = `${Math.round(cx)}:${Math.round(cy)}:${vertexCount}:${cols}`;
      const allFields = shapedFieldCandidates(vertexCount);
      const fields = fast
        ? (vertexCount === 12 ? [allFields[0], 'circle' as const] : [allFields[0]])
        : allFields;
      const rowDeltas = fast ? [0, -1, 1] : [0, -1, 1, -2, 2];
      const rowCandsFor = (gridCols: number) =>
        Array.from(
          new Set([
            ...SQUARE_VERSIONS.filter((v) => v.cols === gridCols).map((v) => v.rows),
            ...rowDeltas.map((d) => gridCols + d).filter((r) => r >= 4 && r <= 128),
          ]),
        );
      const colCands = (fast ? [0, 1, -1] : [0, 1, -1, 2, -2])
        .map((d) => cols + d)
        .filter((c) => c >= 4 && c <= 128);
      const passes = fast ? [false] : [false, true];
      const localHeaders = new Map<string, Float32Array>();
      const localRows = new Map<string, Float32Array>();
      const localDualHeaders = new Map<string, { readonly ring: Float32Array; readonly centerLuma: Float32Array }>();
      const localDuals = new Map<string, { readonly ring: Float32Array; readonly centerLuma: Float32Array }>();
      const localScales = new Map<string, number | null>();
      const headers = cache?.headers ?? localHeaders;
      const fullRows = cache?.samples ?? localRows;
      const dualHeaders = cache?.dualHeaders ?? localDualHeaders;
      const duals = cache?.duals ?? localDuals;
      const scales = cache?.scales ?? localScales;
      const { black: scaleBlack, invSpanR, invSpanG, invSpanB } = resolveSampleScale(black, white);
      const reasons: string[] = [];

      const getScale = (field: Exclude<LatticeField, 'rect'>, rows: number, gridCols: number): number | null => {
        const sKey = `sq:${contourTag}:${field}:${rows}:${gridCols}`;
        if (scales.has(sKey)) return scales.get(sKey) ?? null;
        const gridWUnits = gridCols * CELL_W;
        const gridHUnits = rows * CELL_W;
        const { radX: radXUnits, radY: radYUnits } = shapedFieldRadii(gridWUnits, gridHUnits);
        const scale = timingTickScale(
          ticks,
          cx,
          cy,
          fieldShape(field).verts,
          radXUnits,
          radYUnits,
          shapedTickOffset(CELL_W, BAR_H, {
            geometry: 'square',
            field,
            rows,
            cols: gridCols,
            cellW: CELL_W,
            gridW: gridWUnits,
            gridH: gridHUnits,
          }),
        );
        scales.set(sKey, scale);
        return scale;
      };

      const sampleShapedHeader = (
        rows: number,
        gridCols: number,
        field: Exclude<LatticeField, 'rect'>,
        gridX: number,
        latticeTop: number,
        cellW: number,
      ): Float32Array => {
        const mask = squareFieldMask(rows, gridCols, field);
        const limit = Math.min(MAX_HEADER_CELLS, rows * gridCols);
        const out = new Float32Array(limit * 3);
        const sampleRadius = Math.max(1, cellW * 0.12);
        let written = 0;
        for (let row = 0; row < rows && written < limit; row++) {
          const sy = latticeTop + (row + 0.5) * cellW;
          for (let col = 0; col < gridCols && written < limit; col++) {
            if (!mask[row * gridCols + col]) continue;
            const sx = gridX + (col + 0.5) * cellW;
            if (fast) {
              samplePointScaledInto(rgba, width, height, sx, sy, scaleBlack, invSpanR, invSpanG, invSpanB, out, written * 3);
            } else {
              sampleScaledInto(rgba, width, height, sx, sy, sampleRadius, scaleBlack, invSpanR, invSpanG, invSpanB, out, written * 3);
            }
            written++;
          }
        }
        return written === limit ? out : out.subarray(0, written * 3);
      };

      const sampleShapedFull = (
        rows: number,
        gridCols: number,
        gridX: number,
        latticeTop: number,
        cellW: number,
      ): Float32Array => {
        const sampleRadius = Math.max(1, cellW * 0.12);
        const out = new Float32Array(rows * gridCols * 3);
        for (let row = 0; row < rows; row++) {
          const sy = latticeTop + (row + 0.5) * cellW;
          const baseOff = row * gridCols * 3;
          for (let col = 0; col < gridCols; col++) {
            const sx = gridX + (col + 0.5) * cellW;
            sampleScaledInto(rgba, width, height, sx, sy, sampleRadius, scaleBlack, invSpanR, invSpanG, invSpanB, out, baseOff + col * 3);
          }
        }
        return out;
      };

      const sampleShapedDualHeader = (
        rows: number,
        gridCols: number,
        field: Exclude<LatticeField, 'rect'>,
        gridX: number,
        latticeTop: number,
        cellW: number,
      ) => {
        const mask = squareFieldMask(rows, gridCols, field);
        const limit = Math.min(MAX_HEADER_CELLS / 2, rows * gridCols);
        const ring = new Float32Array(limit * 3);
        const centerLuma = new Float32Array(limit);
        const rRad = Math.max(1.5, cellW * 0.24);
        const sRad = Math.max(1, cellW * 0.06);
        let written = 0;
        for (let row = 0; row < rows && written < limit; row++) {
          const sy = latticeTop + (row + 0.5) * cellW;
          for (let col = 0; col < gridCols && written < limit; col++) {
            if (!mask[row * gridCols + col]) continue;
            const sx = gridX + (col + 0.5) * cellW;
            if (fast) {
              sampleDualPointInto(rgba, width, height, sx, sy, rRad, scaleBlack, invSpanR, invSpanG, invSpanB, ring, centerLuma, written++);
            } else {
              sampleRingAndCenterInto(rgba, width, height, sx, sy, rRad, sRad, scaleBlack, invSpanR, invSpanG, invSpanB, ring, centerLuma, written++);
            }
          }
        }
        return written === limit
          ? { ring, centerLuma }
          : { ring: ring.subarray(0, written * 3), centerLuma: centerLuma.subarray(0, written) };
      };

      for (const useAdaptive of passes) {
        for (const field of fields) {
          for (const gridCols of colCands) {
            const gridWUnits = gridCols * CELL_W;
            for (const rows of rowCandsFor(gridCols)) {
              const scale = getScale(field, rows, gridCols);
              if (scale === null) continue;
              const gridHUnits = rows * CELL_W;
              const cellW = CELL_W * scale;
              const gridX = cx - (gridWUnits / 2) * scale;
              const latticeTop = cy - (gridHUnits / 2) * scale;
              const fullKey = `sq:sc:${contourTag}:${rows}:${gridCols}:${scale.toFixed(4)}`;
              if (!useAdaptive && fast) {
                const hKey = `sq:sch:${contourTag}:${field}:${rows}:${gridCols}:${scale.toFixed(4)}`;
                let hdr = headers.get(hKey);
                if (!hdr) {
                  hdr = sampleShapedHeader(rows, gridCols, field, gridX, latticeTop, cellW);
                  headers.set(hKey, hdr);
                }
                if (!headerMatchesAnyCandidate(hdr, rows, gridCols)) continue;
              }
              const mask = squareFieldMask(rows, gridCols, field);
              let samples = fullRows.get(fullKey);
              if (!samples) {
                samples = sampleShapedFull(rows, gridCols, gridX, latticeTop, cellW);
                fullRows.set(fullKey, samples);
              }
              const kept = compactSamples(samples, mask);
              const outcome = attemptDecode(kept, rows, gridCols, useAdaptive);
              if (outcome.ok) return outcome;
              reasons.push(`${outcome.reason}@${rows}x${gridCols}/${scale.toFixed(3)}`);
              if (!useAdaptive) {
                const pMask = squarePocketMask(rows, gridCols, field);
                if (pMask) {
                  const pRows = rows - 1;
                  const pCols = gridCols - 1;
                  const pRad = Math.max(1, cellW * 0.08);
                  const pocketSamples = new Float32Array(pRows * pCols * 3);
                  for (let r = 0; r < pRows; r++) {
                    const py = latticeTop + (r + 1) * cellW;
                    const baseOff = r * pCols * 3;
                    for (let c = 0; c < pCols; c++) {
                      const px = gridX + (c + 1) * cellW;
                      sampleScaledInto(rgba, width, height, px, py, pRad, scaleBlack, invSpanR, invSpanG, invSpanB, pocketSamples, baseOff + c * 3);
                    }
                  }
                  const keptPockets = compactSamples(pocketSamples, pMask);
                  const combined = new Float32Array(kept.length + keptPockets.length);
                  combined.set(kept, 0);
                  combined.set(keptPockets, kept.length);
                  const pOut = attemptDecode(combined, rows, gridCols, !fast);
                  if (pOut.ok) return pOut;
                }
              }
            }
          }
        }
      }
      for (const field of fields) {
        for (const gridCols of colCands) {
          const gridWUnits = gridCols * CELL_W;
          for (const rows of rowCandsFor(gridCols)) {
            const scale = getScale(field, rows, gridCols);
            if (scale === null) continue;
            const gridHUnits = rows * CELL_W;
            const cellW = CELL_W * scale;
            const gridX = cx - (gridWUnits / 2) * scale;
            const latticeTop = cy - (gridHUnits / 2) * scale;
            if (fast) {
              const dhKey = `sq:scdh:${contourTag}:${field}:${rows}:${gridCols}:${scale.toFixed(4)}`;
              let dh = dualHeaders.get(dhKey);
              if (!dh) {
                dh = sampleShapedDualHeader(rows, gridCols, field, gridX, latticeTop, cellW);
                dualHeaders.set(dhKey, dh);
              }
              if (!headerMatchesAnyDualCandidate(dh.ring, dh.centerLuma, rows, gridCols)) continue;
            }
            const mask = squareFieldMask(rows, gridCols, field);
            const dualKey = `sq:scd:${contourTag}:${rows}:${gridCols}:${scale.toFixed(4)}`;
            let dual = duals.get(dualKey);
            if (!dual) {
              const rRad = Math.max(1.5, cellW * 0.24);
              const sRad = Math.max(1, cellW * 0.06);
              const ring = new Float32Array(rows * gridCols * 3);
              const centerLuma = new Float32Array(rows * gridCols);
              for (let row = 0; row < rows; row++) {
                const sy = latticeTop + (row + 0.5) * cellW;
                const baseIdx = row * gridCols;
                for (let col = 0; col < gridCols; col++) {
                  const sx = gridX + (col + 0.5) * cellW;
                  sampleRingAndCenterInto(rgba, width, height, sx, sy, rRad, sRad, scaleBlack, invSpanR, invSpanG, invSpanB, ring, centerLuma, baseIdx + col);
                }
              }
              dual = { ring, centerLuma };
              duals.set(dualKey, dual);
            }
            const keptRing = compactSamples(dual.ring, mask);
            const keptLuma = compactLumas(dual.centerLuma, mask);
            const dualOutcome = decodeDualSamples(keptRing, keptLuma, rows, gridCols, !fast);
            if (dualOutcome.ok) return dualOutcome;
            const pMask = squarePocketMask(rows, gridCols, field);
            if (pMask) {
              const pRows = rows - 1;
              const pCols = gridCols - 1;
              const prRad = Math.max(1.2, cellW * 0.11);
              const psRad = Math.max(1, cellW * 0.02);
              const pRing = new Float32Array(pRows * pCols * 3);
              const pLuma = new Float32Array(pRows * pCols);
              for (let r = 0; r < pRows; r++) {
                const py = latticeTop + (r + 1) * cellW;
                const baseIdx = r * pCols;
                for (let c = 0; c < pCols; c++) {
                  const px = gridX + (c + 1) * cellW;
                  sampleRingAndCenterInto(rgba, width, height, px, py, prRad, psRad, scaleBlack, invSpanR, invSpanG, invSpanB, pRing, pLuma, baseIdx + c);
                }
              }
              const keptPRing = compactSamples(pRing, pMask);
              const keptPLuma = compactLumas(pLuma, pMask);
              const combRing = new Float32Array(keptRing.length + keptPRing.length);
              combRing.set(keptRing, 0);
              combRing.set(keptPRing, keptRing.length);
              const combLuma = new Float32Array(keptLuma.length + keptPLuma.length);
              combLuma.set(keptLuma, 0);
              combLuma.set(keptPLuma, keptLuma.length);
              const bothOut = decodeDualSamples(combRing, combLuma, rows, gridCols, !fast);
              if (bothOut.ok) return bothOut;
            }
          }
        }
      }
      return { ok: false, reason: `no shaped square decode (${reasons.join(' ')})` };
  };

  const framed = locateGrid(rgba, width, height);
  if (!framed.ok) {
    const shaped = tryShapedContour();
    if (shaped) return shaped;
  }
  if (framed.ok) {
    const hit = attemptSquareGrid(framed.grid, framed.grid.cornerFrame, rgba);
    if (hit) return hit;
    if (framed.grid.cornerFrame) {
      const alt = locateGrid(rgba, width, height, !framed.grid.legacyLayout);
      if (alt.ok) {
        const altHit = attemptSquareGrid(alt.grid, true, rgba);
        if (altHit) return altHit;
      }
      if (!fast) {
        for (const legacy of [false, true]) {
          const frameless = locateFramelessGrid(rgba, width, height, legacy);
          if (!frameless.ok) continue;
          const retry = attemptSquareGrid(frameless.grid, true, rgba);
          if (retry) return retry;
        }
        const shaped = tryShapedContour();
        if (shaped?.ok) return shaped;
      }
      return { ok: false, reason: `no decode at ${framed.grid.rows}x${framed.grid.cols}` };
    }
    if (!fast) {
      for (const legacy of [false, true]) {
        const frameless = locateFramelessGrid(rgba, width, height, legacy);
        if (!frameless.ok) continue;
        const retry = attemptSquareGrid(frameless.grid, false, rgba);
        if (retry) return retry;
      }
    }
    const shaped = tryShapedContour();
    if (shaped?.ok) return shaped;
    return { ok: false, reason: `no decode at ${framed.grid.rows}x${framed.grid.cols}` };
  }
  if (fast) return framed;
  const frameless = locateFramelessGrid(rgba, width, height);
  if (!frameless.ok) return frameless;
  const hit = attemptSquareGrid(frameless.grid, false, rgba);
  return hit ?? { ok: false, reason: `no decode at ${frameless.grid.rows}x${frameless.grid.cols}` };
}

export function decodeSquareBarcode(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): SquareDecodeResult | null {
  const outcome = decodeSquareBarcodeDetailed(rgba, width, height);
  return outcome.ok ? outcome.result : null;
}
