import {
  CORNER_L_THICK_RATIO,
  LATTICE_PALETTES,
  MAX_HEADER_CELLS,
  RECT_ASPECT,
  bitsForColours,
  compactLumas,
  cornerTimingGeometry,
  decodeDualSamples,
  decodeSamples,
  denseCellTarget,
  dualPipFill,
  encodeLatticePayload,
  estimateCellWidthFromBarStarts,
  fieldCellCount,
  fieldShape,
  fitSquareGrid,
  frameBlackRuns,
  getFrameCache,
  getLatticePalette,
  headerMatchesAnyCandidate,
  headerMatchesAnyDualCandidate,
  isFastScanActive,
  itemPayloadBytes,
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
  type LatticeColours,
  type LatticeEcLevel,
  type LatticeItem,
  type LatticeOutcome,
  type LatticePalettePresetId,
  type LatticeRenderStyle,
  type LocatedFrame,
  type RgbRef,
} from './lattice';
import { VERSION_GRIDS } from './versions';

/**
 * Honeycomb lattice: gapless pointy-top hexagons, odd rows offset by half a
 * cell, no inter-row strips. Scale comes from a calibration strip of
 * alternating bars above the lattice, because a gapless tiling has no row
 * gaps to measure.
 */

export type HexColours = LatticeColours;
export type HexEcLevel = LatticeEcLevel;

export interface HexVersion {
  readonly version: number;
  readonly rows: number;
  readonly cols: number;
}

export const HEX_VERSIONS: readonly HexVersion[] = VERSION_GRIDS.hex;

export const HEX_PALETTES = LATTICE_PALETTES;

export const CELL_W = 20;
export const HEX_BAND_ROWS = 3;
export const MAX_HEX_BANDS = 24;
const ROOT3 = Math.sqrt(3);
const R = CELL_W / ROOT3;
const HEX_H = 2 * R;
const ROW_PITCH = 1.5 * R;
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

/** `rect` keeps every cell; a side count or `circle` trims the field to that outline. */
export type HexField = 'rect' | 'circle' | number;

/** Skill order for the decoder: common outlines first, then the rest of 3–12. */
const FIELD_SIDES: readonly number[] = [6, 8, 3, 5, 10, 12, 4, 7, 9, 11];

/**
 * A field is a subset of the hex lattice, not a new tiling: the cells stay
 * hexagons on the same pitch, and the outline of the whole field becomes a
 * regular polygon or a circle stretched to the grid. Encoder and decoder
 * derive the same mask from (rows, cols, field), so a shaped field costs no
 * header bytes — only the cells it drops.
 */
export function hexFieldMask(rows: number, cols: number, field: HexField): Uint8Array {
  const mask = new Uint8Array(rows * cols);
  if (field === 'rect') {
    mask.fill(1);
    return mask;
  }
  const bounds = quadEnvelopeRowBounds('hex', rows, cols, field);
  for (let row = 0; row < rows; row++) {
    const first = bounds[row * 2];
    const last = bounds[row * 2 + 1];
    if (last < first) continue;
    const base = row * cols;
    for (let col = first; col <= last; col++) mask[base + col] = 1;
  }
  return mask;
}

export function hexFieldCells(rows: number, cols: number, field: HexField): number {
  return fieldCellCount('hex', rows, cols, field);
}

export interface HexBarcode {
  readonly version: number;
  readonly rows: number;
  readonly cols: number;
  readonly colours: HexColours;
  readonly bits: LatticeBits;
  readonly ecLevel: HexEcLevel;
  readonly palette: readonly string[];
  readonly symbols: Uint8Array;
  readonly payloadBytes: number;
  readonly field: HexField;
  readonly dualChannel?: boolean;
}

export function encodeHexBarcode(
  text: string,
  options: {
    colours?: HexColours;
    ecLevel?: HexEcLevel;
    version?: number;
    shape?: BarcodeShape;
    palettePreset?: LatticePalettePresetId;
    customPalette?: readonly string[];
    preservePaletteOrder?: boolean;
    field?: HexField;
    cellScale?: number;
    dualChannel?: boolean;
    rows?: number;
    cols?: number;
  } = {},
): HexBarcode {
  if (typeof text !== 'string') throw new TypeError('text: expected a string');
  const colours: HexColours = resolveColours(options.colours);
  const bits: LatticeBits = bitsForColours(colours);
  const dualChannel = Boolean(options.dualChannel);
  const selfCalibrate = Boolean(options.customPalette && !options.preservePaletteOrder);
  const reserveCells = selfCalibrate ? colours : 0;
  const capBits = bits + (dualChannel ? 1 : 0);
  // Auto-sized grids ignore the dual bit: it adds capacity to the same grid
  // instead of shrinking the symbol below the single-channel one.
  const selectBits = options.version === undefined ? bits : capBits;
  const ecLevel = options.ecLevel ?? 'M';
  const field = options.field ?? 'rect';
  const payloadBytes = preparedPayloadBytes(text);
  const hasExplicitGrid = options.rows !== undefined || options.cols !== undefined;

  let chosen: HexVersion | undefined;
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
    const cells = hexFieldCells(rows, cols, field);
    if (latticeCapacity(rows, cols, capBits, ecLevel, cells, reserveCells) < payloadBytes) {
      throw new RangeError(`payload ${payloadBytes} byte(s) does not fit hex ${rows}×${cols}`);
    }
    chosen = { version: 0, rows, cols };
  } else {
    const naturalAspect =
      (options.shape === 'square' || field !== 'rect') && options.version === undefined
        ? 1
        : RECT_ASPECT;

    const trySelect = (bitsForFit: number): HexVersion | undefined => {
      if (naturalAspect === 1 && options.version === undefined) {
        return chooseSquareVersion(payloadBytes, bitsForFit, ecLevel, field, 1, 0, 2, 4, reserveCells);
      }
      const candidates = options.version
        ? HEX_VERSIONS.filter((v) => v.version === options.version)
        : HEX_VERSIONS;
      for (const version of candidates) {
        const cells = hexFieldCells(version.rows, version.cols, field);
        if (latticeCapacity(version.rows, version.cols, bitsForFit, ecLevel, cells, reserveCells) >= payloadBytes) {
          return version;
        }
      }
      if (options.version === undefined) {
        return chooseSquareVersion(payloadBytes, bitsForFit, ecLevel, field, RECT_ASPECT, 0, 2, 4, reserveCells);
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
          ? `payload ${payloadBytes} byte(s) does not fit a hex barcode`
          : `payload ${payloadBytes} byte(s) does not fit hex v${options.version}`,
      );
    }
    if (options.version === undefined) {
      const naturalCells = hexFieldCells(chosen.rows, chosen.cols, field);
      const targetCells = denseCellTarget(naturalCells, options.cellScale);
      if (targetCells > naturalCells) {
        const size = hexSymbolSize(chosen.rows, chosen.cols);
        const densityAspect = field === 'rect' ? size.width / size.height : 1;
        chosen = chooseSquareVersion(
          payloadBytes,
          selectBits,
          ecLevel,
          field,
          densityAspect,
          targetCells,
          chosen.rows,
          chosen.cols,
          reserveCells,
        );
      }
    }
  }

  const payload = encodeLatticePayload({
    text,
    bits,
    ecLevel,
    colours,
    version: chosen.version,
    rows: chosen.rows,
    cols: chosen.cols,
    mask: hexFieldMask(chosen.rows, chosen.cols, field),
    dualChannel,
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
    dualChannel,
    palette: getLatticePalette(colours, options.palettePreset, options.customPalette, options.preservePaletteOrder),
    symbols: payload.symbols,
    payloadBytes: payload.payloadBytes,
  };
}

function chooseSquareVersion(
  payloadBytes: number,
  bits: number,
  ecLevel: HexEcLevel,
  field: HexField,
  targetAspect = 1,
  minCells = 0,
  minRows = 2,
  minCols = 4,
  reserveCells = 0,
): HexVersion {
  const maxGridCells = hexFieldCells(128, 128, field);
  const targetCells = Math.min(minCells, maxGridCells);
  const grid = fitSquareGrid(
    (rows, cols) => {
      const cells = hexFieldCells(rows, cols, field);
      return cells >= targetCells && latticeCapacity(rows, cols, bits, ecLevel, cells, reserveCells) >= payloadBytes;
    },
    (rows, cols) => {
      if (field !== 'rect') {
        return (cols * CELL_W + CELL_W / 2) / (rows * ROW_PITCH);
      }
      const size = hexSymbolSize(rows, cols);
      return size.width / size.height / targetAspect;
    },
    { maxRows: 128, maxCols: 128, evenCols: true, minRows, minCols },
  );
  if (!grid) {
    throw new RangeError(`payload ${payloadBytes} byte(s) does not fit a square hex barcode`);
  }
  const known = HEX_VERSIONS.find((v) => v.rows === grid.rows && v.cols === grid.cols);
  return { version: known?.version ?? 0, rows: grid.rows, cols: grid.cols };
}

const fmt = (value: number): string => `${+value.toFixed(3)}`;

interface HexGeometry {
  readonly width: number;
  readonly height: number;
  readonly innerW: number;
  readonly innerH: number;
}

function hexGeometry(rows: number, cols: number): HexGeometry {
  const gridW = cols * CELL_W + CELL_W / 2;
  const gridH = (rows - 1) * ROW_PITCH + HEX_H;
  const innerW = gridW + 2 * TIMING_GUTTER;
  const innerH = gridH + 2 * TIMING_GUTTER;
  return {
    width: innerW + 2 * (FRAME + QUIET),
    height: innerH + 2 * (FRAME + QUIET),
    innerW,
    innerH,
  };
}

export function hexSymbolSize(rows: number, cols: number): { width: number; height: number } {
  const geometry = hexGeometry(rows, cols);
  return { width: geometry.width, height: geometry.height };
}

function renderHexLatticeSvg(
  rows: number,
  cols: number,
  symbols: Uint8Array,
  palette: readonly string[],
  attribute: string,
  field: HexField = 'rect',
  options: { pixelSize?: number } & LatticeRenderStyle = {},
  dualChannel = false,
): string {
  const { width, height } = hexGeometry(rows, cols);
  const innerX = QUIET + FRAME;
  const innerY = QUIET + FRAME;
  const gridX = innerX + TIMING_GUTTER;
  const gridY = innerY + TIMING_GUTTER;
  const background = options.background ?? '#FFFFFF';
  const finderColor = options.finderColor ?? '#000000';
  const cellStyle = options.cellStyle ?? 'sharp';
  const cellScale = Math.max(0.45, Math.min(1, options.cellScale ?? 1));
  const cellGap = Math.max(0, Math.min(0.4, options.cellGap ?? 0));
  const effectiveScale = Math.max(0.4, cellScale * (1 - cellGap));

  const gridW = cols * CELL_W + CELL_W / 2;
  const gridH = (rows - 1) * ROW_PITCH + HEX_H;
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
    gridW,
    gridH,
    cellW: CELL_W,
    barH: BAR_H,
    offset: timing.offset,
    clear: timing.clear,
    colour: finderColor,
  });

  const halfW = CELL_W / 2;
  const halfH = R / 2;
  const fieldMask = hexFieldMask(rows, cols, field);
  const cells: string[] = [];
  for (let row = 0; row < rows; row++) {
    const cy = gridY + R + row * ROW_PITCH;
    for (let col = 0; col < cols; col++) {
      if (!fieldMask[row * cols + col]) continue;
      const cx = gridX + (col + 0.5) * CELL_W + (row % 2 === 1 ? CELL_W / 2 : 0);
      const rawSym = symbols[row * cols + col];
      const colourIdx = dualChannel ? rawSym >> 1 : rawSym;
      const pipBit = dualChannel ? rawSym & 1 : 0;
      const fill = palette[colourIdx] ?? '#000000';
      const pipTag = pipBit
        ? `<circle cx="${fmt(cx)}" cy="${fmt(cy)}" r="${fmt(CELL_W * 0.16 * effectiveScale)}" fill="${dualPipFill(fill)}"/>`
        : '';
      const centered = renderCenteredModuleShape(cx, cy, halfW * effectiveScale, fill, cellStyle);
      if (centered) {
        cells.push(centered + pipTag);
        continue;
      }
      const scale = (cellStyle === 'inset' ? 0.96 : 1) * effectiveScale;
      const hw = halfW * scale;
      const rr = R * scale;
      const hh = halfH * scale;
      const pts: [number, number][] = [
        [cx, cy - rr],
        [cx + hw, cy - hh],
        [cx + hw, cy + hh],
        [cx, cy + rr],
        [cx - hw, cy + hh],
        [cx - hw, cy - hh],
      ];
      if (cellStyle === 'rounded' || cellStyle === 'squircle') {
        const t = latticeCornerFactor(cellStyle === 'squircle' ? 0.3 : 0.22, options.cellRadius);
        cells.push(`<path d="${roundedPolygonPath(pts, t)}" fill="${fill}"/>${pipTag}`);
      } else {
        cells.push(`<polygon points="${pts.map(([px, py]) => `${fmt(px)},${fmt(py)}`).join(' ')}" fill="${fill}"/>${pipTag}`);
      }
    }
  }

  const logo = renderLatticeLogo({
    text: options.logo,
    cx: gridX + gridW / 2,
    cy: gridY + gridH / 2,
    boxWidth: gridW,
    boxHeight: gridH,
    background,
    color: finderColor,
  });

  const painted = cells.join('') + logo;

  // A shaped field owns the silhouette: no rectangular card, finder quartet or
  // plate around it. The lattice fills its outline, timing marks ride every
  // edge, and each polygon vertex gets an angled V-chevron viewfinder.
  if (field !== 'rect') {
    return renderShapedFieldSvg({
      field,
      gridX,
      gridY,
      gridW,
      gridH,
      cellW: CELL_W,
      frame: FRAME,
      barH: BAR_H,
      cols,
      width,
      height,
      painted,
      finderColor,
      finderShape: options.finderShape,
      background,
      pixelSize: options.pixelSize,
      dataAttr: attribute,
      geometry: 'hex',
      rows,
      rowPitch: ROW_PITCH,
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
    painted;

  return wrapSvgWithPlate({
    width,
    height,
    background,
    innerSvg,
    pixelSize: options.pixelSize,
    dataAttr: attribute,
    plate: options.plate,
  });
}

export function renderHexBarcodeSvg(
  barcode: HexBarcode,
  options: { pixelSize?: number } & LatticeRenderStyle = {},
): string {
  return renderHexLatticeSvg(
    barcode.rows,
    barcode.cols,
    barcode.symbols,
    barcode.palette,
    `data-qrafix-hex-barcode="${barcode.colours}"`,
    barcode.field,
    options,
    Boolean(barcode.dualChannel),
  );
}

export interface StackedHexBarcode {
  readonly items: readonly LatticeItem[];
  readonly bands: readonly HexBarcode[];
}

export function encodeStackedHexBarcode(
  items: readonly LatticeItem[],
  options: {
    colours?: HexColours;
    ecLevel?: HexEcLevel;
    palettePreset?: LatticePalettePresetId;
    customPalette?: readonly string[];
    preservePaletteOrder?: boolean;
  } = {},
): StackedHexBarcode {
  if (items.length < 1 || items.length > MAX_HEX_BANDS) {
    throw new RangeError(`expected 1-${MAX_HEX_BANDS} items, got ${items.length}`);
  }
  const colours: HexColours = resolveColours(options.colours);
  const bits: LatticeBits = bitsForColours(colours);
  const ecLevel = options.ecLevel ?? 'M';

  let cols = 8;
  for (; cols <= 64; cols += 2) {
    const fits = items.every(
      (item) => latticeCapacity(HEX_BAND_ROWS, cols, bits, ecLevel) >= itemPayloadBytes([item]),
    );
    if (fits) break;
  }
  if (cols > 64) {
    throw new RangeError(`items do not fit a ${HEX_BAND_ROWS}-row hex band`);
  }

  const bands = items.map((item): HexBarcode => {
    const payload = encodeLatticePayload({
      text: item.text,
      items: [item],
      bits,
      ecLevel,
      colours,
      version: 0,
      rows: HEX_BAND_ROWS,
      cols,
    });
    return {
      version: 0,
      rows: HEX_BAND_ROWS,
      cols,
      colours,
      bits,
      ecLevel,
      field: 'rect',
      palette: getLatticePalette(colours, options.palettePreset, options.customPalette, options.preservePaletteOrder),
      symbols: payload.symbols,
      payloadBytes: payload.payloadBytes,
    };
  });

  return { items, bands };
}

export function renderStackedHexBarcodeSvg(
  stacked: StackedHexBarcode,
  options: { pixelSize?: number } & LatticeRenderStyle = {},
): string {
  const { cols, palette } = stacked.bands[0];
  const rows = stacked.bands.length * HEX_BAND_ROWS;
  const symbols = new Uint8Array(rows * cols);
  stacked.bands.forEach((band, index) => {
    symbols.set(band.symbols, index * HEX_BAND_ROWS * cols);
  });

  return renderHexLatticeSvg(
    rows,
    cols,
    symbols,
    palette,
    `data-qrafix-stacked-hex="${stacked.bands.length}"`,
    'rect',
    options,
  );
}

interface HexGrid {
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
}

function makeDualSampler(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  cols: number,
  gridX: number,
  cellW: number,
  latticeTop: number,
  white: RgbRef,
  black: RgbRef,
): {
  full: (rows: number) => { readonly ring: Float32Array; readonly centerLuma: Float32Array };
  header: (rows: number, mask?: Uint8Array) => { readonly ring: Float32Array; readonly centerLuma: Float32Array };
} {
  const hexH = (2 * cellW) / ROOT3;
  const rowPitch = (1.5 * cellW) / ROOT3;
  const sampleRadius = Math.max(1, Math.min(cellW, hexH) * 0.09);
  const ringRadius = Math.max(1.5, cellW * 0.24);
  const invSpanR = 255 / Math.max(1, white.r - black.r);
  const invSpanG = 255 / Math.max(1, white.g - black.g);
  const invSpanB = 255 / Math.max(1, white.b - black.b);
  const full = (rows: number) => {
    const ring = new Float32Array(rows * cols * 3);
    const centerLuma = new Float32Array(rows * cols);
    for (let row = 0; row < rows; row++) {
      const cy = latticeTop + hexH / 2 + row * rowPitch;
      const rowOffset = row % 2 === 1 ? cellW * 0.5 : 0;
      const baseIdx = row * cols;
      for (let col = 0; col < cols; col++) {
        const cx = gridX + (col + 0.5) * cellW + rowOffset;
        sampleRingAndCenterInto(
          rgba,
          width,
          height,
          cx,
          cy,
          ringRadius,
          sampleRadius,
          black,
          invSpanR,
          invSpanG,
          invSpanB,
          ring,
          centerLuma,
          baseIdx + col,
        );
      }
    }
    return { ring, centerLuma };
  };
  const header = (rows: number, mask?: Uint8Array) => {
    const fast = isFastScanActive();
    const limit = Math.min(MAX_HEADER_CELLS / 2, rows * cols);
    const ring = new Float32Array(limit * 3);
    const centerLuma = new Float32Array(limit);
    let written = 0;
    for (let row = 0; row < rows && written < limit; row++) {
      const cy = latticeTop + hexH / 2 + row * rowPitch;
      const rowOffset = row % 2 === 1 ? cellW * 0.5 : 0;
      const baseIdx = row * cols;
      for (let col = 0; col < cols && written < limit; col++) {
        if (mask && !mask[baseIdx + col]) continue;
        const cx = gridX + (col + 0.5) * cellW + rowOffset;
        if (fast) {
          sampleDualPointInto(rgba, width, height, cx, cy, ringRadius, black, invSpanR, invSpanG, invSpanB, ring, centerLuma, written++);
        } else {
          sampleRingAndCenterInto(rgba, width, height, cx, cy, ringRadius, sampleRadius, black, invSpanR, invSpanG, invSpanB, ring, centerLuma, written++);
        }
      }
    }
    return written === limit
      ? { ring, centerLuma }
      : { ring: ring.subarray(0, written * 3), centerLuma: centerLuma.subarray(0, written) };
  };
  return { full, header };
}

function makeSampler(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  cols: number,
  gridX: number,
  cellW: number,
  latticeTop: number,
  white: RgbRef,
  black: RgbRef,
): {
  full: (rows: number) => Float32Array;
  header: (rows: number, mask?: Uint8Array) => Float32Array;
} {
  const hexH = (2 * cellW) / ROOT3;
  const rowPitch = (1.5 * cellW) / ROOT3;
  const sampleRadius = Math.max(1, Math.min(cellW, hexH) * 0.12);
  const invSpanR = 255 / Math.max(1, white.r - black.r);
  const invSpanG = 255 / Math.max(1, white.g - black.g);
  const invSpanB = 255 / Math.max(1, white.b - black.b);
  const full = (rows: number): Float32Array => {
    const samples = new Float32Array(rows * cols * 3);
    for (let row = 0; row < rows; row++) {
      const cy = latticeTop + hexH / 2 + row * rowPitch;
      const rowOffset = row % 2 === 1 ? cellW * 0.5 : 0;
      const baseOff = row * cols * 3;
      for (let col = 0; col < cols; col++) {
        const cx = gridX + (col + 0.5) * cellW + rowOffset;
        sampleScaledInto(
          rgba,
          width,
          height,
          cx,
          cy,
          sampleRadius,
          black,
          invSpanR,
          invSpanG,
          invSpanB,
          samples,
          baseOff + col * 3,
        );
      }
    }
    return samples;
  };
  const header = (rows: number, mask?: Uint8Array): Float32Array => {
    const fast = isFastScanActive();
    const limit = Math.min(MAX_HEADER_CELLS, rows * cols);
    const out = new Float32Array(limit * 3);
    let written = 0;
    for (let row = 0; row < rows && written < limit; row++) {
      const cy = latticeTop + hexH / 2 + row * rowPitch;
      const rowOffset = row % 2 === 1 ? cellW * 0.5 : 0;
      const baseIdx = row * cols;
      for (let col = 0; col < cols && written < limit; col++) {
        if (mask && !mask[baseIdx + col]) continue;
        const cx = gridX + (col + 0.5) * cellW + rowOffset;
        if (fast) {
          samplePointScaledInto(rgba, width, height, cx, cy, black, invSpanR, invSpanG, invSpanB, out, written * 3);
        } else {
          sampleScaledInto(rgba, width, height, cx, cy, sampleRadius, black, invSpanR, invSpanG, invSpanB, out, written * 3);
        }
        written++;
      }
    }
    return written === limit ? out : out.subarray(0, written * 3);
  };
  return { full, header };
}

function locateGrid(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  legacy?: boolean,
): { ok: true; grid: HexGrid } | { ok: false; reason: string } {
  const located = locateFrame(rgba, width, height);
  if (!located.ok) return located;
  const cache = getFrameCache(rgba);
  const gridCacheKey = `hex:grid:${located.frame.luma.length > 0 ? 'f' : 'c'}:${legacy ?? 'a'}`;
  if (cache?.grids.has(gridCacheKey)) {
    return cache.grids.get(gridCacheKey) as { ok: true; grid: HexGrid } | { ok: false; reason: string };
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
  const cols = Math.round(frame.innerW / cellW - 0.5 - 2 * ratio);
  if (cols < 2 || cols > 128) {
    const miss = { ok: false as const, reason: `unexpected column count ${cols}` };
    cache?.grids.set(gridCacheKey, miss);
    return miss;
  }
  cellW = frame.innerW / (cols + 0.5 + 2 * ratio);
  const gutter = cellW * ratio;
  const gridX = frame.innerX + gutter;
  const latticeTop = frame.innerY + gutter;
  const hexH = (2 * cellW) / ROOT3;
  const rowPitch = (1.5 * cellW) / ROOT3;
  const estimate = Math.round((frame.innerH - 2 * gutter - hexH) / rowPitch) + 1;
  if (estimate < 2 || estimate > 128) {
    const miss = { ok: false as const, reason: `unexpected row count ${estimate}` };
    cache?.grids.set(gridCacheKey, miss);
    return miss;
  }

  const single = makeSampler(rgba, width, height, cols, gridX, cellW, latticeTop, frame.white, frame.black);
  const dual = makeDualSampler(rgba, width, height, cols, gridX, cellW, latticeTop, frame.white, frame.black);
  const result = {
    ok: true as const,
    grid: {
      key: `hex:${gutterUnits}:${cols}:${cellW.toFixed(3)}`,
      rows: estimate,
      cols,
      white: frame.white,
      cornerFrame: frame.finderKind === 'corner-l',
      legacyLayout: gutterUnits === LEGACY_TIMING_GUTTER,
      sample: single.full,
      sampleHeader: single.header,
      sampleDual: dual.full,
      sampleDualHeader: dual.header,
    },
  };
  cache?.grids.set(gridCacheKey, result);
  return result;
}

function locateFramelessGrid(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  legacy = false,
): { ok: true; grid: HexGrid } | { ok: false; reason: string } {
  const cache = getFrameCache(rgba);
  const gridCacheKey = `hex:fl:${legacy ? 1 : 0}`;
  if (cache?.grids.has(gridCacheKey)) {
    return cache.grids.get(gridCacheKey) as { ok: true; grid: HexGrid } | { ok: false; reason: string };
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
  const cols = Math.round(gridW / rawCellW - 0.5);
  if (cols < 2 || cols > 128) {
    const miss = { ok: false as const, reason: `unexpected column count ${cols}` };
    cache?.grids.set(gridCacheKey, miss);
    return miss;
  }
  const cellW = gridW / (cols + 0.5);
  const latticeTop =
    stripTop + cellW * ((legacy ? LEGACY_TIMING_STRIP_TO_GRID : TIMING_STRIP_TO_GRID) / CELL_W);
  const hexH = (2 * cellW) / ROOT3;
  const rowPitch = (1.5 * cellW) / ROOT3;
  const estimate = Math.round((bottom - latticeTop - hexH) / rowPitch) + 1;
  if (estimate < 2 || estimate > 128) {
    const miss = { ok: false as const, reason: `unexpected row count ${estimate}` };
    cache?.grids.set(gridCacheKey, miss);
    return miss;
  }

  const single = makeSampler(rgba, width, height, cols, ringGridX, cellW, latticeTop, white, black);
  const result = {
    ok: true as const,
    grid: {
      key: `hexfl:${legacy ? 1 : 0}:${cols}:${cellW.toFixed(3)}`,
      rows: estimate,
      cols,
      white,
      cornerFrame: false,
      legacyLayout: legacy,
      sample: single.full,
      sampleHeader: single.header,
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

/** Drops the samples of cells the field does not keep, in raster order. */
function compactSamples(samples: Float32Array, mask: Uint8Array): Float32Array {
  const kept = mask.reduce((sum, bit) => sum + (bit ? 1 : 0), 0);
  const out = new Float32Array(kept * 3);
  let write = 0;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    out[write++] = samples[i * 3];
    out[write++] = samples[i * 3 + 1];
    out[write++] = samples[i * 3 + 2];
  }
  return out;
}

const SHAPED_FIELDS: readonly HexField[] = [...FIELD_SIDES, 'circle'];

export type HexDecodeResult = Extract<LatticeOutcome, { ok: true }>['result'];

export function decodeHexBarcodeDetailed(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): LatticeOutcome {
  const cache = getFrameCache(rgba);
  const fast = isFastScanActive();
  const decodeShaped = (): LatticeOutcome => {
    const contoured = locateShapedContour(rgba, width, height);
    if (contoured.ok) {
      const { cx, cy, vertexCount, cols, ticks, white, black } = contoured.contour;
      const contourTag = `${Math.round(cx)}:${Math.round(cy)}:${vertexCount}:${cols}`;
      const allFields = shapedFieldCandidates(vertexCount);
      const fields = fast
        ? (vertexCount === 12 ? [allFields[0], 'circle' as const] : [allFields[0]])
        : allFields;
      const approxRowsFor = (gridCols: number) =>
        Math.max(4, Math.round((gridCols * CELL_W + CELL_W / 2) / ROW_PITCH));
      const rowDeltas = fast ? [0, -1, 1] : [0, -1, 1, -2, 2];
      const rowCandsFor = (gridCols: number) =>
        Array.from(
          new Set([
            ...HEX_VERSIONS.filter((v) => v.cols === gridCols).map((v) => v.rows),
            ...rowDeltas
              .map((d) => approxRowsFor(gridCols) + d)
              .filter((r) => r >= 4 && r <= 128),
          ]),
        );
      const colCands = (fast ? [0, 1, -1] : [0, 1, -1, 2, -2])
        .map((d) => cols + d)
        .filter((c) => c >= 4 && c <= 128);
      const whiteChroma = Math.max(white.r, white.g, white.b) - Math.min(white.r, white.g, white.b);
      const passes = fast ? [false] : whiteChroma > 18 ? [false, true] : [false];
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
      const reasons: string[] = [];

      const getScale = (field: Exclude<HexField, 'rect'>, rows: number, gridCols: number): number | null => {
        const sKey = `hex:${contourTag}:${field}:${rows}:${gridCols}`;
        if (scales.has(sKey)) return scales.get(sKey) ?? null;
        const gridWUnits = gridCols * CELL_W + CELL_W / 2;
        const gridHUnits = rows * ROW_PITCH;
        const { radX: radXUnits, radY: radYUnits } = shapedFieldRadii(gridWUnits, gridHUnits);
        const scale = timingTickScale(
          ticks,
          cx,
          cy,
          fieldShape(field).verts,
          radXUnits,
          radYUnits,
          shapedTickOffset(CELL_W, BAR_H, {
            geometry: 'hex',
            field,
            rows,
            cols: gridCols,
            cellW: CELL_W,
            gridW: gridWUnits,
            gridH: (rows - 1) * ROW_PITCH + HEX_H,
            rowPitch: ROW_PITCH,
          }),
        );
        scales.set(sKey, scale);
        return scale;
      };

      const invSpanR = 255 / Math.max(1, white.r - black.r);
      const invSpanG = 255 / Math.max(1, white.g - black.g);
      const invSpanB = 255 / Math.max(1, white.b - black.b);
      const sampleShapedHexHeader = (
        rows: number,
        gridCols: number,
        field: Exclude<HexField, 'rect'>,
        gridX: number,
        latticeTop: number,
        cellW: number,
      ): Float32Array => {
        const hexH = (2 * cellW) / ROOT3;
        const rowPitch = (1.5 * cellW) / ROOT3;
        const mask = hexFieldMask(rows, gridCols, field);
        const limit = Math.min(MAX_HEADER_CELLS, rows * gridCols);
        const out = new Float32Array(limit * 3);
        const sampleRadius = Math.max(1, Math.min(cellW, hexH) * 0.12);
        let written = 0;
        for (let row = 0; row < rows && written < limit; row++) {
          const cyCell = latticeTop + hexH / 2 + row * rowPitch;
          const rowPxOff = row % 2 === 1 ? cellW / 2 : 0;
          for (let col = 0; col < gridCols && written < limit; col++) {
            if (!mask[row * gridCols + col]) continue;
            const cxCell = gridX + (col + 0.5) * cellW + rowPxOff;
            if (fast) {
              samplePointScaledInto(rgba, width, height, cxCell, cyCell, black, invSpanR, invSpanG, invSpanB, out, written * 3);
            } else {
              sampleScaledInto(rgba, width, height, cxCell, cyCell, sampleRadius, black, invSpanR, invSpanG, invSpanB, out, written * 3);
            }
            written++;
          }
        }
        return written === limit ? out : out.subarray(0, written * 3);
      };
      const sampleShapedHexDualHeader = (
        rows: number,
        gridCols: number,
        field: Exclude<HexField, 'rect'>,
        gridX: number,
        latticeTop: number,
        cellW: number,
      ) => {
        const hexH = (2 * cellW) / ROOT3;
        const rowPitch = (1.5 * cellW) / ROOT3;
        const mask = hexFieldMask(rows, gridCols, field);
        const limit = Math.min(MAX_HEADER_CELLS / 2, rows * gridCols);
        const ring = new Float32Array(limit * 3);
        const centerLuma = new Float32Array(limit);
        const sampleRadius = Math.max(1, Math.min(cellW, hexH) * 0.09);
        const ringRadius = Math.max(1.5, cellW * 0.24);
        let written = 0;
        for (let row = 0; row < rows && written < limit; row++) {
          const cyCell = latticeTop + hexH / 2 + row * rowPitch;
          const rowPxOff = row % 2 === 1 ? cellW / 2 : 0;
          for (let col = 0; col < gridCols && written < limit; col++) {
            if (!mask[row * gridCols + col]) continue;
            const cxCell = gridX + (col + 0.5) * cellW + rowPxOff;
            if (fast) {
              sampleDualPointInto(rgba, width, height, cxCell, cyCell, ringRadius, black, invSpanR, invSpanG, invSpanB, ring, centerLuma, written++);
            } else {
              sampleRingAndCenterInto(rgba, width, height, cxCell, cyCell, ringRadius, sampleRadius, black, invSpanR, invSpanG, invSpanB, ring, centerLuma, written++);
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
            const gridWUnits = gridCols * CELL_W + CELL_W / 2;
            for (const rows of rowCandsFor(gridCols)) {
              const scale = getScale(field, rows, gridCols);
              if (scale === null) continue;
              const gridHUnits = rows * ROW_PITCH;
              const cellW = CELL_W * scale;
              const gridX = cx - (gridWUnits / 2) * scale;
              const latticeTop = cy - (gridHUnits / 2) * scale;
              const fullKey = `hex:sc:${contourTag}:${rows}:${gridCols}:${scale.toFixed(4)}`;
              if (!useAdaptive && fast) {
                const hKey = `hex:sch:${contourTag}:${field}:${rows}:${gridCols}:${scale.toFixed(4)}`;
                let hdr = headers.get(hKey);
                if (!hdr) {
                  hdr = sampleShapedHexHeader(rows, gridCols, field, gridX, latticeTop, cellW);
                  headers.set(hKey, hdr);
                }
                if (!headerMatchesAnyCandidate(hdr, rows, gridCols)) continue;
              }
              const mask = hexFieldMask(rows, gridCols, field);
              let samples = fullRows.get(fullKey);
              if (!samples) {
                samples = makeSampler(rgba, width, height, gridCols, gridX, cellW, latticeTop, white, black).full(rows);
                fullRows.set(fullKey, samples);
              }
              const kept = compactSamples(samples, mask);
              const outcome = attemptDecode(kept, rows, gridCols, useAdaptive);
              if (outcome.ok) return outcome;
              reasons.push(`${outcome.reason}@${rows}x${gridCols}/${scale.toFixed(3)}`);
            }
          }
        }
      }
      for (const field of fields) {
        for (const gridCols of colCands) {
          const gridWUnits = gridCols * CELL_W + CELL_W / 2;
          for (const rows of rowCandsFor(gridCols)) {
            const scale = getScale(field, rows, gridCols);
            if (scale === null) continue;
            const gridHUnits = rows * ROW_PITCH;
            const cellW = CELL_W * scale;
            const gridX = cx - (gridWUnits / 2) * scale;
            const latticeTop = cy - (gridHUnits / 2) * scale;
            if (fast) {
              const dhKey = `hex:scdh:${contourTag}:${field}:${rows}:${gridCols}:${scale.toFixed(4)}`;
              let dh = dualHeaders.get(dhKey);
              if (!dh) {
                dh = sampleShapedHexDualHeader(rows, gridCols, field, gridX, latticeTop, cellW);
                dualHeaders.set(dhKey, dh);
              }
              if (!headerMatchesAnyDualCandidate(dh.ring, dh.centerLuma, rows, gridCols)) continue;
            }
            const mask = hexFieldMask(rows, gridCols, field);
            const dualKey = `hex:scd:${contourTag}:${rows}:${gridCols}:${scale.toFixed(4)}`;
            let dual = duals.get(dualKey);
            if (!dual) {
              dual = makeDualSampler(rgba, width, height, gridCols, gridX, cellW, latticeTop, white, black).full(rows);
              duals.set(dualKey, dual);
            }
            const dualOutcome = decodeDualSamples(
              compactSamples(dual.ring, mask),
              compactLumas(dual.centerLuma, mask),
              rows,
              gridCols,
              !fast && whiteChroma > 18,
            );
            if (dualOutcome.ok) return dualOutcome;
          }
        }
      }
      return { ok: false, reason: `no shaped hex decode (${reasons.join(' ')})` };
    }
    return contoured;
  };
  const attemptGrid = (grid: HexGrid, rectFrame: boolean): LatticeOutcome | null => {
    const rowCandidates = [grid.rows, grid.rows - 1, grid.rows + 1].filter((rows) => rows >= 2);
    const shapedRowCandidates = [0, -1, -2, -3, -4, -5, -6, 1]
      .map((delta) => grid.rows + delta)
      .filter((rows) => rows >= 2);
    const attempts: { rows: number; field: HexField }[] = rowCandidates.map((rows) => ({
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
    const getHeader = (rows: number, field: HexField, mask?: Uint8Array) => {
      const k = `${grid.key}:h:${field}:${rows}`;
      let h = headers.get(k);
      if (!h) {
        h = grid.sampleHeader(rows, mask);
        headers.set(k, h);
      }
      return h;
    };
    const getDualHeader = (rows: number) => {
      const k = `${grid.key}:dh:${rows}`;
      let h = dualHeaders.get(k);
      if (!h && grid.sampleDualHeader) {
        h = grid.sampleDualHeader(rows);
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

    const whiteChroma = grid.white
      ? Math.max(grid.white.r, grid.white.g, grid.white.b) -
        Math.min(grid.white.r, grid.white.g, grid.white.b)
      : 0;
    const passes = fast ? [false] : whiteChroma > 18 ? [false, true] : [false];

    for (const useAdaptive of passes) {
      for (const { rows, field } of attempts) {
        if (useAdaptive && Math.abs(rows - grid.rows) > 3) continue;
        const mask = field === 'rect' ? undefined : hexFieldMask(rows, grid.cols, field);
        if (!useAdaptive) {
          const runSingle = !fast || headerMatchesAnyCandidate(getHeader(rows, field, mask), rows, grid.cols);
          if (runSingle) {
            const samples = getSamples(rows);
            const kept = mask ? compactSamples(samples, mask) : samples;
            const outcome = attemptDecode(kept, rows, grid.cols, false);
            if (outcome.ok) return outcome;
          }
          if (field === 'rect' && grid.sampleDual && grid.sampleDualHeader) {
            const runDual =
              !fast ||
              (() => {
                const dh = getDualHeader(rows);
                return Boolean(dh && headerMatchesAnyDualCandidate(dh.ring, dh.centerLuma, rows, grid.cols));
              })();
            if (runDual) {
              const dual = getDual(rows);
              if (dual) {
                const dualOutcome = decodeDualSamples(dual.ring, dual.centerLuma, rows, grid.cols, !fast);
                if (dualOutcome.ok) return dualOutcome;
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
  };

  const framed = locateGrid(rgba, width, height);
  const located = framed.ok ? framed : fast ? framed : locateFramelessGrid(rgba, width, height);
  if (!located.ok) return decodeShaped();
  const rectFrame = framed.ok && framed.grid.cornerFrame;
  const outcome = attemptGrid(located.grid, rectFrame);
  if (outcome) return outcome;
  if (rectFrame) {
    const alt = locateGrid(rgba, width, height, !located.grid.legacyLayout);
    if (alt.ok) {
      const altHit = attemptGrid(alt.grid, true);
      if (altHit) return altHit;
    }
    if (!fast) {
      for (const legacy of [false, true]) {
        const frameless = locateFramelessGrid(rgba, width, height, legacy);
        if (!frameless.ok) continue;
        const retry = attemptGrid(frameless.grid, true);
        if (retry) return retry;
      }
    }
    const isNearSquare = Math.abs(width - height) <= Math.max(width, height) * 0.15;
    if (!fast || isNearSquare) {
      const shaped = decodeShaped();
      if (shaped.ok) return shaped;
    }
    return { ok: false, reason: `no rect hex decode at ${located.grid.rows}x${located.grid.cols}` };
  }
  return decodeShaped();
}

export interface StackedHexDecodeResult {
  readonly items: readonly LatticeItem[];
  readonly bands: number;
}

export function decodeStackedHexBarcodeDetailed(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): { ok: true; result: StackedHexDecodeResult } | { ok: false; reason: string } {
  const located = locateGrid(rgba, width, height);
  if (!located.ok) return located;
  const { grid } = located;

  const rowCandidates = [-4, -3, -2, -1, 0, 1, 2, 3, 4]
    .map((delta) => grid.rows + delta)
    .filter(
      (value) =>
        value >= HEX_BAND_ROWS && value <= MAX_HEX_BANDS * HEX_BAND_ROWS && value % HEX_BAND_ROWS === 0,
    )
    .filter((value, index, list) => list.indexOf(value) === index)
    .sort((a, b) => b - a);

  for (const rows of rowCandidates) {
    const bands = rows / HEX_BAND_ROWS;
    if (bands > MAX_HEX_BANDS) continue;
    const samples = grid.sample(rows);
    const bandLength = HEX_BAND_ROWS * grid.cols * 3;
    const items: LatticeItem[] = [];
    let decoded = 0;
    for (let band = 0; band < bands; band++) {
      const slice = samples.subarray(band * bandLength, (band + 1) * bandLength);
      const outcome = attemptDecode(slice, HEX_BAND_ROWS, grid.cols);
      if (!outcome.ok) break;
      decoded++;
      items.push(...outcome.result.items);
    }
    if (decoded === bands) return { ok: true, result: { items, bands } };
  }
  return { ok: false, reason: `no stacked hex decode at ${grid.rows}x${grid.cols}` };
}

export function decodeHexBarcode(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): HexDecodeResult | null {
  const outcome = decodeHexBarcodeDetailed(rgba, width, height);
  return outcome.ok ? outcome.result : null;
}
