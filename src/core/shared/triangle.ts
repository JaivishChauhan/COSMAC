import {
  LATTICE_PALETTES,
  MAX_HEADER_CELLS,
  MAX_ITEMS,
  RECT_ASPECT,
  SHAPED_FIELDS,
  bitsForColours,
  compactLumas,
  compactSamples,
  contentFraction,
  decodeDualSamples,
  decodeSamples,
  denseCellTarget,
  dualPipFill,
  encodeLatticePayload,
  equilateralTriangleLocalVerts,
  fieldCellCount,
  fieldShape,
  fitSquareGrid,
  getFrameCache,
  getLatticePalette,
  headerMatchesAnyCandidate,
  headerMatchesAnyDualCandidate,
  isFastScanActive,
  isTriangleUp,
  itemPayloadBytes,
  latticeCapacity,
  latticeCornerFactor,
  locateFrame,
  locateFramelessBarStrip,
  locateShapedContour,
  luma,
  preparedPayloadBytes,
  renderCenteredModuleShape,
  renderCornerLFindersSvg,
  renderLatticeLogo,
  renderShapedFieldSvg,
  resolveColours,
  roundedPolygonPath,
  sampleDualPointInto,
  samplePointScaledInto,
  sampleRingAndCenterInto,
  sampleScaledInto,
  shapedFieldCandidates,
  shapedFieldRadii,
  shapedTickOffset,
  timingTickScale,
  triangleShapedFieldMask,
  wrapSvgWithPlate,
  type BarcodeShape,
  type LatticeBits,
  type LatticeCellStyle,
  type LatticeColours,
  type LatticeEcLevel,
  type LatticeField,
  type LatticeItem,
  type LatticeOutcome,
  type LatticePalettePresetId,
  type LatticeRenderStyle,
  type LocatedFrame,
} from './lattice';
import { VERSION_GRIDS } from './versions';

/**
 * Triangle lattice: `cols` triangles per row, pitch cellW/2, flush rows with
 * alternating (row + col) parity so adjacent triangles share every edge.
 */

export { isTriangleUp };

export type TriangleColours = LatticeColours;
export type TriangleEcLevel = LatticeEcLevel;

export interface TriangleVersion {
  readonly version: number;
  readonly rows: number;
  readonly cols: number;
}

export const TRIANGLE_VERSIONS: readonly TriangleVersion[] = VERSION_GRIDS.triangle;

export const TRIANGLE_PALETTES = LATTICE_PALETTES;

export const CELL_W_RATIO = 1.2;
export const GAP_RATIO = 0;
/** Pre-flush row gap, kept so legacy gapped triangle symbols still decode. */
const LEGACY_GAP_RATIO = 0.3;
/** Dotless layout: the grid sits at the finder frame's inner edge. */
export const PAD_RATIO = 0.08;
/** Pre-dotless pad, kept so legacy symbols still decode. */
export const LEGACY_PAD_RATIO = 0.6;
export const FRAME_RATIO = 0.8;
export const QUIET_RATIO = 1.2;

const CELL_H_UNITS = 20;
const CELL_W_UNITS = CELL_H_UNITS * CELL_W_RATIO;

export function triangleFieldMask(rows: number, cols: number, field: LatticeField): Uint8Array {
  return triangleShapedFieldMask(rows, cols, field);
}

export function triangleFieldCells(rows: number, cols: number, field: LatticeField): number {
  return fieldCellCount('triangle', rows, cols, field);
}

export interface TriangleBarcode {
  readonly version: number;
  readonly rows: number;
  readonly cols: number;
  readonly colours: TriangleColours;
  readonly bits: LatticeBits;
  readonly ecLevel: TriangleEcLevel;
  readonly field: LatticeField;
  readonly palette: readonly string[];
  readonly symbols: Uint8Array;
  readonly payloadBytes: number;
  readonly dualChannel?: boolean;
}

function chooseVersion(
  payloadBytes: number,
  bits: number,
  ecLevel: TriangleEcLevel,
  version: number | undefined,
  field: LatticeField,
  reserveCells = 0,
): TriangleVersion {
  const candidates = version ? TRIANGLE_VERSIONS.filter((v) => v.version === version) : TRIANGLE_VERSIONS;
  for (const candidate of candidates) {
    const cells = triangleFieldCells(candidate.rows, candidate.cols, field);
    if (latticeCapacity(candidate.rows, candidate.cols, bits, ecLevel, cells, reserveCells) >= payloadBytes) {
      return candidate;
    }
  }
  if (version === undefined) {
    return chooseSquareVersion(payloadBytes, bits, ecLevel, field, RECT_ASPECT, 0, 2, 4, reserveCells);
  }
  throw new RangeError(`payload ${payloadBytes} byte(s) does not fit triangle v${version}`);
}

function chooseSquareVersion(
  payloadBytes: number,
  bits: number,
  ecLevel: TriangleEcLevel,
  field: LatticeField = 'rect',
  targetAspect = 1,
  minCells = 0,
  minRows = 2,
  minCols = 4,
  reserveCells = 0,
): TriangleVersion {
  const maxGridCells = triangleFieldCells(64, 128, field);
  const targetCells = Math.min(minCells, maxGridCells);
  const grid = fitSquareGrid(
    (rows, cols) => {
      const cells = triangleFieldCells(rows, cols, field);
      return cells >= targetCells && latticeCapacity(rows, cols, bits, ecLevel, cells, reserveCells) >= payloadBytes;
    },
    (rows, cols) => {
      if (field !== 'rect') {
        const gridW = ((cols + 1) * CELL_W_UNITS) / 2;
        const gridH = rows * CELL_H_UNITS + (rows - 1) * CELL_H_UNITS * GAP_RATIO;
        return gridW / gridH;
      }
      const size = triangleSymbolSize(rows, cols);
      return size.width / size.height / targetAspect;
    },
    { maxRows: 64, maxCols: 128, evenCols: true, minRows, minCols },
  );
  if (!grid) {
    throw new RangeError(`payload ${payloadBytes} byte(s) does not fit a square triangle barcode`);
  }
  const known = TRIANGLE_VERSIONS.find((v) => v.rows === grid.rows && v.cols === grid.cols);
  return { version: known?.version ?? 0, rows: grid.rows, cols: grid.cols };
}

function buildTriangleBarcode(
  text: string,
  items: readonly LatticeItem[] | undefined,
  payloadBytes: number,
  options: {
    colours?: TriangleColours;
    ecLevel?: TriangleEcLevel;
    version?: number;
    shape?: BarcodeShape;
    palettePreset?: LatticePalettePresetId;
    customPalette?: readonly string[];
    preservePaletteOrder?: boolean;
    field?: LatticeField;
    cellScale?: number;
    dualChannel?: boolean;
    rows?: number;
    cols?: number;
  },
): TriangleBarcode {
  const colours: TriangleColours = resolveColours(options.colours);
  const bits: LatticeBits = bitsForColours(colours);
  const dualChannel = Boolean(options.dualChannel);
  const selfCalibrate = Boolean(options.customPalette && !options.preservePaletteOrder);
  const reserveCells = selfCalibrate ? colours : 0;
  const capBits = bits + (dualChannel ? 1 : 0);
  // Auto-sized grids ignore the dual bit: it adds capacity to the same grid
  // instead of shrinking the symbol below the single-channel one.
  const selectBits = options.version === undefined ? bits : capBits;
  const ecLevel = options.ecLevel ?? 'M';
  const field: LatticeField = options.field ?? 'rect';
  const hasExplicitGrid = options.rows !== undefined || options.cols !== undefined;

  let chosen: TriangleVersion;
  if (hasExplicitGrid) {
    if (options.rows === undefined || options.cols === undefined) {
      throw new RangeError('rows and cols must both be provided');
    }
    const rows = Math.trunc(options.rows);
    const cols = Math.trunc(options.cols);
    if (!Number.isInteger(options.rows) || rows < 2 || rows > 64) {
      throw new RangeError(`rows must be an integer between 2 and 64 (got ${options.rows})`);
    }
    if (!Number.isInteger(options.cols) || cols < 4 || cols > 128 || cols % 2 !== 0) {
      throw new RangeError(`cols must be an even integer between 4 and 128 (got ${options.cols})`);
    }
    const cells = triangleFieldCells(rows, cols, field);
    if (latticeCapacity(rows, cols, capBits, ecLevel, cells, reserveCells) < payloadBytes) {
      throw new RangeError(`payload ${payloadBytes} byte(s) does not fit triangle ${rows}×${cols}`);
    }
    chosen = { version: 0, rows, cols };
  } else {
    const naturalAspect =
      (options.shape === 'square' || field !== 'rect') && options.version === undefined ? 1 : RECT_ASPECT;
    const trySelect = (bitsForFit: number): TriangleVersion =>
      naturalAspect === 1 && options.version === undefined
        ? chooseSquareVersion(payloadBytes, bitsForFit, ecLevel, field, 1, 0, 2, 4, reserveCells)
        : chooseVersion(payloadBytes, bitsForFit, ecLevel, options.version, field, reserveCells);

    try {
      chosen = trySelect(selectBits);
    } catch (err) {
      if (options.version === undefined && capBits > selectBits) {
        chosen = trySelect(capBits);
      } else {
        throw err;
      }
    }
    if (options.version === undefined) {
      const naturalCells = triangleFieldCells(chosen.rows, chosen.cols, field);
      const targetCells = denseCellTarget(naturalCells, options.cellScale);
      if (targetCells > naturalCells) {
        const size = triangleSymbolSize(chosen.rows, chosen.cols);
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
  const mask = field === 'rect' ? undefined : triangleFieldMask(chosen.rows, chosen.cols, field);
  const payload = encodeLatticePayload({
    text,
    items,
    bits,
    ecLevel,
    colours,
    version: chosen.version,
    rows: chosen.rows,
    cols: chosen.cols,
    mask,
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
    palette: getLatticePalette(colours, options.palettePreset, options.customPalette, options.preservePaletteOrder),
    symbols: payload.symbols,
    payloadBytes: payload.payloadBytes,
    dualChannel,
  };
}

export function encodeTriangleBarcode(
  text: string,
  options: {
    colours?: TriangleColours;
    ecLevel?: TriangleEcLevel;
    version?: number;
    shape?: BarcodeShape;
    palettePreset?: LatticePalettePresetId;
    customPalette?: readonly string[];
    preservePaletteOrder?: boolean;
    field?: LatticeField;
    cellScale?: number;
    dualChannel?: boolean;
    rows?: number;
    cols?: number;
  } = {},
): TriangleBarcode {
  if (typeof text !== 'string') throw new TypeError('text: expected a string');
  return buildTriangleBarcode(text, undefined, preparedPayloadBytes(text), options);
}

export function encodeTriangleBarcodeItems(
  items: readonly LatticeItem[],
  options: { colours?: TriangleColours; ecLevel?: TriangleEcLevel; version?: number; shape?: BarcodeShape } = {},
): TriangleBarcode {
  const payloadBytes = itemPayloadBytes(items);
  return buildTriangleBarcode(items[0].text, items, payloadBytes, options);
}

const fmt = (value: number): string => `${+value.toFixed(3)}`;

interface TriangleGeometry {
  readonly cellH: number;
  readonly cellW: number;
  readonly gap: number;
  readonly pad: number;
  readonly frame: number;
  readonly quiet: number;
  readonly width: number;
  readonly height: number;
  readonly innerX: number;
  readonly innerY: number;
  readonly innerW: number;
  readonly innerH: number;
  readonly gridX: number;
  readonly gridY: number;
}

function triangleGeometry(rows: number, cols: number): TriangleGeometry {
  const cellH = CELL_H_UNITS;
  const cellW = CELL_W_UNITS;
  const gap = cellH * GAP_RATIO;
  const pad = cellW * PAD_RATIO;
  const frame = cellW * FRAME_RATIO;
  const quiet = cellW * QUIET_RATIO;

  const gridW = ((cols + 1) * cellW) / 2;
  const gridH = rows * cellH + (rows - 1) * gap;
  const innerW = gridW + 2 * pad;
  const innerH = gridH + 2 * pad;
  const width = innerW + 2 * (frame + quiet);
  const height = innerH + 2 * (frame + quiet);
  const innerX = quiet + frame;
  const innerY = quiet + frame;

  return {
    cellH,
    cellW,
    gap,
    pad,
    frame,
    quiet,
    width,
    height,
    innerX,
    innerY,
    innerW,
    innerH,
    gridX: innerX + pad,
    gridY: innerY + pad,
  };
}

export function triangleSymbolSize(rows: number, cols: number): { width: number; height: number } {
  const geometry = triangleGeometry(rows, cols);
  return { width: geometry.width, height: geometry.height };
}

function triangleCells(
  barcode: TriangleBarcode,
  gridX: number,
  gridY: number,
  cellStyle: LatticeCellStyle = 'sharp',
  cellScale = 1,
  cellRadius?: number,
  cellGap = 0,
): string {
  const cellH = CELL_H_UNITS;
  const cellW = CELL_W_UNITS;
  const gap = cellH * GAP_RATIO;
  const baseScale = Math.max(0.45, Math.min(1, cellScale));
  const clampedGap = Math.max(0, Math.min(0.4, cellGap));
  const scaleFactor = Math.max(0.4, baseScale * (1 - clampedGap));
  const mask = triangleFieldMask(barcode.rows, barcode.cols, barcode.field);
  const polygons: string[] = [];
  for (let row = 0; row < barcode.rows; row++) {
    const y = gridY + row * (cellH + gap);
    for (let col = 0; col < barcode.cols; col++) {
      if (!mask[row * barcode.cols + col]) continue;
      const x = gridX + (col * cellW) / 2;
      const rawSym = barcode.symbols[row * barcode.cols + col];
      const colourIdx = barcode.dualChannel ? rawSym >> 1 : rawSym;
      const pipBit = barcode.dualChannel ? rawSym & 1 : 0;
      const fill = barcode.palette[colourIdx] ?? '#000000';
      const up = isTriangleUp(row, col);
      const rawPts: [number, number][] = up
        ? [[x, y + cellH], [x + cellW, y + cellH], [x + cellW / 2, y]]
        : [[x, y], [x + cellW, y], [x + cellW / 2, y + cellH]];
      const cx = (rawPts[0][0] + rawPts[1][0] + rawPts[2][0]) / 3;
      const cy = (rawPts[0][1] + rawPts[1][1] + rawPts[2][1]) / 3;
      const pipTag = pipBit
        ? `<circle cx="${fmt(cx)}" cy="${fmt(cy)}" r="${fmt(cellH * 0.12 * scaleFactor)}" fill="${dualPipFill(fill)}"/>`
        : '';
      const pts: [number, number][] =
        scaleFactor < 0.999
          ? rawPts.map(([px, py]) => [cx + (px - cx) * scaleFactor, cy + (py - cy) * scaleFactor])
          : rawPts;

      const centered = renderCenteredModuleShape(cx, cy, cellH * 0.3 * scaleFactor, fill, cellStyle);
      if (centered) {
        polygons.push(centered + pipTag);
      } else if (cellStyle === 'rounded' || cellStyle === 'squircle') {
        const factor = latticeCornerFactor(cellStyle === 'squircle' ? 0.28 : 0.2, cellRadius);
        polygons.push(`<path d="${roundedPolygonPath(pts, factor)}" fill="${fill}"/>${pipTag}`);
      } else if (cellStyle === 'inset') {
        const s = 0.84;
        const scaled = pts.map(([px, py]) => `${fmt(cx + (px - cx) * s)},${fmt(cy + (py - cy) * s)}`).join(' ');
        polygons.push(`<polygon points="${scaled}" fill="${fill}"/>${pipTag}`);
      } else {
        polygons.push(`<polygon points="${pts.map(([px, py]) => `${fmt(px)},${fmt(py)}`).join(' ')}" fill="${fill}"/>${pipTag}`);
      }
    }
  }
  return polygons.join('');
}

function triangleBody(
  barcode: TriangleBarcode,
  geometry: TriangleGeometry,
  frameStyle: 'corners' | 'solid' = 'corners',
  style: LatticeRenderStyle = {},
): string {
  const { quiet, frame, innerX, innerY, innerW, innerH, gridX, gridY, width, height } = geometry;
  const background = style.background ?? '#FFFFFF';
  const cellStyle = style.cellStyle ?? 'sharp';
  const cellScale = style.cellScale ?? 1;
  const cellGap = style.cellGap ?? 0;
  const gridW = ((barcode.cols + 1) * CELL_W_UNITS) / 2;
  const gridH = barcode.rows * CELL_H_UNITS + (barcode.rows - 1) * CELL_H_UNITS * GAP_RATIO;
  const logo = renderLatticeLogo({
    text: style.logo,
    cx: gridX + gridW / 2,
    cy: gridY + gridH / 2,
    boxWidth: gridW,
    boxHeight: gridH,
    background,
    color: style.finderColor ?? '#000000',
  });

  if (frameStyle === 'solid') {
    return (
      `<rect width="${fmt(width)}" height="${fmt(height)}" fill="${background}"/>` +
      `<rect x="${fmt(quiet)}" y="${fmt(quiet)}" width="${fmt(width - 2 * quiet)}" height="${fmt(height - 2 * quiet)}" fill="#000000"/>` +
      `<rect x="${fmt(innerX)}" y="${fmt(innerY)}" width="${fmt(innerW)}" height="${fmt(innerH)}" fill="${background}"/>` +
      triangleCells(barcode, gridX, gridY, cellStyle, cellScale, style.cellRadius, cellGap) +
      logo
    );
  }

  return (
    `<rect width="${fmt(width)}" height="${fmt(height)}" fill="${background}"/>` +
    renderCornerLFindersSvg({
      width,
      height,
      quiet,
      frame,
      finderColor: style.finderColor,
      finderShape: style.finderShape,
    }) +
    triangleCells(barcode, gridX, gridY, cellStyle, cellScale, style.cellRadius) +
    logo
  );
}

export function renderTriangleBarcodeSvg(
  barcode: TriangleBarcode,
  options: { pixelSize?: number } & LatticeRenderStyle = {},
): string {
  const geometry = triangleGeometry(barcode.rows, barcode.cols);
  const background = options.background ?? '#FFFFFF';
  if (barcode.field !== 'rect') {
    const { gridX, gridY, frame, width, height } = geometry;
    const gridW = ((barcode.cols + 1) * CELL_W_UNITS) / 2;
    const gridH = barcode.rows * CELL_H_UNITS + (barcode.rows - 1) * CELL_H_UNITS * GAP_RATIO;
    const barW = CELL_W_UNITS / 2;
    const barH = barW * 0.65;
    const finderColor = options.finderColor ?? '#000000';
    const painted =
      triangleCells(
        barcode,
        gridX,
        gridY,
        options.cellStyle ?? 'sharp',
        options.cellScale ?? 1,
        options.cellRadius,
        options.cellGap ?? 0,
      ) +
      renderLatticeLogo({
        text: options.logo,
        cx: gridX + gridW / 2,
        cy: gridY + gridH / 2,
        boxWidth: gridW,
        boxHeight: gridH,
        background,
        color: finderColor,
      });
    return renderShapedFieldSvg({
      field: barcode.field,
      gridX,
      gridY,
      gridW,
      gridH,
      cellW: barW,
      frame,
      barH,
      cols: barcode.cols,
      width,
      height,
      painted,
      finderColor,
      finderShape: options.finderShape,
      background,
      pixelSize: options.pixelSize,
      dataAttr: `data-qrafix-triangle-barcode="${barcode.colours}"`,
      geometry: 'triangle',
      rows: barcode.rows,
      rowPitch: CELL_H_UNITS * (1 + GAP_RATIO),
      cellH: CELL_H_UNITS,
    });
  }
  return wrapSvgWithPlate({
    width: geometry.width,
    height: geometry.height,
    background,
    innerSvg: triangleBody(barcode, geometry, 'corners', options),
    pixelSize: options.pixelSize,
    dataAttr: `data-qrafix-triangle-barcode="${barcode.colours}"`,
    plate: options.plate,
  });
}

export interface BandedBarcode {
  readonly items: readonly LatticeItem[];
  readonly symbols: readonly TriangleBarcode[];
}

export function encodeBandedBarcode(
  items: readonly LatticeItem[],
  options: { colours?: TriangleColours; ecLevel?: TriangleEcLevel } = {},
): BandedBarcode {
  if (items.length < 1 || items.length > MAX_ITEMS) {
    throw new RangeError(`expected 1-${MAX_ITEMS} items, got ${items.length}`);
  }
  return { items, symbols: items.map((item) => encodeTriangleBarcodeItems([item], options)) };
}

export function renderBandedBarcodeSvg(
  banded: BandedBarcode,
  options: { pixelSize?: number } = {},
): string {
  const geometries = banded.symbols.map((symbol) => triangleGeometry(symbol.rows, symbol.cols));
  const totalW = geometries.reduce((sum, geometry) => sum + geometry.width, 0);
  const totalH = Math.max(...geometries.map((geometry) => geometry.height));
  let x = 0;
  const parts: string[] = [];
  for (let i = 0; i < banded.symbols.length; i++) {
    const geometry = geometries[i];
    const y = (totalH - geometry.height) / 2;
    parts.push(
      `<g transform="translate(${fmt(x)},${fmt(y)})">${triangleBody(banded.symbols[i], geometry, 'solid')}</g>`,
    );
    x += geometry.width;
  }
  const size = options.pixelSize
    ? ` width="${options.pixelSize}" height="${fmt((options.pixelSize * totalH) / totalW)}"`
    : '';

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${fmt(totalW)} ${fmt(totalH)}"${size} data-qrafix-banded-barcode="${banded.symbols.length}">` +
    `<rect width="${fmt(totalW)}" height="${fmt(totalH)}" fill="#FFFFFF"/>` +
    parts.join('') +
    '</svg>'
  );
}

export const STACK_BAND_ROWS = 3;
export const STACK_GAP_RATIO = GAP_RATIO;

const STACK_BAND_H = STACK_BAND_ROWS + GAP_RATIO * (STACK_BAND_ROWS - 1);

export interface StackedBarcode {
  readonly items: readonly LatticeItem[];
  readonly bands: readonly TriangleBarcode[];
}

function stackBand(
  item: LatticeItem,
  colours: TriangleColours,
  bits: LatticeBits,
  ecLevel: TriangleEcLevel,
  cols: number,
): TriangleBarcode {
  const payload = encodeLatticePayload({
    text: item.text,
    items: [item],
    bits,
    ecLevel,
    colours,
    version: 0,
    rows: STACK_BAND_ROWS,
    cols,
  });
  return {
    version: 0,
    rows: STACK_BAND_ROWS,
    cols,
    colours,
    bits,
    ecLevel,
    field: 'rect',
    palette: TRIANGLE_PALETTES[colours],
    symbols: payload.symbols,
    payloadBytes: payload.payloadBytes,
  };
}

export function encodeStackedBarcode(
  items: readonly LatticeItem[],
  options: { colours?: TriangleColours; ecLevel?: TriangleEcLevel } = {},
): StackedBarcode {
  if (items.length < 1 || items.length > MAX_ITEMS) {
    throw new RangeError(`expected 1-${MAX_ITEMS} items, got ${items.length}`);
  }
  const colours: TriangleColours = resolveColours(options.colours);
  const bits: LatticeBits = bitsForColours(colours);
  const ecLevel = options.ecLevel ?? 'M';
  let cols = 0;
  for (const item of items) {
    const bytes = itemPayloadBytes([item]);
    let fit = 0;
    for (let candidate = 4; candidate <= 64; candidate += 2) {
      if (latticeCapacity(STACK_BAND_ROWS, candidate, bits, ecLevel) >= bytes) {
        fit = candidate;
        break;
      }
    }
    if (!fit) {
      const max = latticeCapacity(STACK_BAND_ROWS, 64, bits, ecLevel);
      throw new RangeError(`item ${item.type} ${bytes} byte(s) does not fit a ${STACK_BAND_ROWS}-row band (max ${max})`);
    }
    if (fit > cols) cols = fit;
  }
  return {
    items,
    bands: items.map((item) => stackBand(item, colours, bits, ecLevel, cols)),
  };
}

export function renderStackedBarcodeSvg(
  stacked: StackedBarcode,
  options: { pixelSize?: number } = {},
): string {
  const count = stacked.bands.length;
  const cols = stacked.bands[0].cols;
  const cellH = CELL_H_UNITS;
  const cellW = CELL_W_UNITS;
  const pad = cellW * PAD_RATIO;
  const frame = cellW * FRAME_RATIO;
  const quiet = cellW * QUIET_RATIO;
  const gridW = ((cols + 1) * cellW) / 2;
  const gridH = cellH * STACK_BAND_H;
  const stackGap = cellH * STACK_GAP_RATIO;
  const innerW = gridW + 2 * pad;
  const innerH = count * gridH + (count - 1) * stackGap + 2 * pad;
  const width = innerW + 2 * (frame + quiet);
  const height = innerH + 2 * (frame + quiet);
  const innerX = quiet + frame;
  const innerY = quiet + frame;
  const gridX = innerX + pad;
  const gridY = innerY + pad;
  const cells = stacked.bands
    .map((band, index) => triangleCells(band, gridX, gridY + index * (gridH + stackGap)))
    .join('');
  const size = options.pixelSize
    ? ` width="${options.pixelSize}" height="${fmt((options.pixelSize * height) / width)}"`
    : '';

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${fmt(width)} ${fmt(height)}"${size} data-qrafix-stacked-barcode="${count}">` +
    `<rect width="${fmt(width)}" height="${fmt(height)}" fill="#FFFFFF"/>` +
    `<rect x="${fmt(quiet)}" y="${fmt(quiet)}" width="${fmt(width - 2 * quiet)}" height="${fmt(height - 2 * quiet)}" fill="#000000"/>` +
    `<rect x="${fmt(innerX)}" y="${fmt(innerY)}" width="${fmt(innerW)}" height="${fmt(innerH)}" fill="#FFFFFF"/>` +
    cells +
    '</svg>'
  );
}

export type TriangleDecodeResult = Extract<LatticeOutcome, { ok: true }>['result'];
export type TriangleDecodeOutcome = LatticeOutcome;

function rowPeriod(profile: ArrayLike<number>): number | null {
  const n = profile.length;
  if (n < 12) return null;
  let total = 0;
  for (let i = 0; i < n; i++) total += profile[i];
  const mean = total / n;
  const centred = new Float32Array(n);
  let energy = 0;
  for (let i = 0; i < n; i++) {
    const v = profile[i] - mean;
    centred[i] = v;
    energy += v * v;
  }
  if (energy < 1e-6) return null;
  const maxLag = Math.floor(n / 3);
  if (maxLag < 4) return null;
  const scoreLen = maxLag - 2;
  const scores = new Float32Array(scoreLen);
  const invEnergy = 1 / energy;
  let best = 0;
  let bestIdx = 0;
  for (let lag = 3; lag <= maxLag; lag++) {
    let sum = 0;
    for (let i = 0, limit = n - lag; i < limit; i++) sum += centred[i] * centred[i + lag];
    const score = sum * invEnergy;
    const idx = lag - 3;
    scores[idx] = score;
    if (score > best) {
      best = score;
      bestIdx = idx;
    }
  }
  if (best < 0.35) return null;
  const threshold = 0.6 * best;
  for (let i = 1; i < scoreLen - 1; i++) {
    if (scores[i] >= scores[i - 1] && scores[i] >= scores[i + 1] && scores[i] >= threshold) {
      return i + 3;
    }
  }
  return bestIdx + 3;
}

function rowEdgeProfile(
  rgba: Uint8ClampedArray,
  width: number,
  innerX: number,
  innerW: number,
  innerY: number,
  innerH: number,
): Float32Array {
  const len = Math.max(0, innerH - 1);
  const profile = new Float32Array(len);
  const stepX = Math.max(2, Math.floor(innerW / 96));
  const invSamples = 1 / Math.max(1, Math.ceil(innerW / stepX));
  const endX = innerX + innerW;
  for (let i = 0; i < len; i++) {
    const y = innerY + 1 + i;
    const rowOff = y * width;
    const prevOff = rowOff - width;
    let sum = 0;
    for (let x = innerX; x < endX; x += stepX) {
      const idx = (rowOff + x) * 4;
      const prev = (prevOff + x) * 4;
      const dr = rgba[idx] - rgba[prev];
      const dg = rgba[idx + 1] - rgba[prev + 1];
      const db = rgba[idx + 2] - rgba[prev + 2];
      sum += (dr < 0 ? -dr : dr) + (dg < 0 ? -dg : dg) + (db < 0 ? -db : db);
    }
    profile[i] = sum * invSamples;
  }
  return profile;
}

function sampleGrid(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  frame: LocatedFrame,
  rows: number,
  cols: number,
  padRatio: number = PAD_RATIO,
  gapRatio: number = GAP_RATIO,
  legacyParity: boolean = false,
): Float32Array {
  const cellH = frame.innerH / ((1 + gapRatio) * rows + (2 * CELL_W_RATIO * padRatio - gapRatio));
  const cellW = frame.innerW / ((cols + 1) / 2 + 2 * padRatio);
  const pad = cellW * padRatio;
  const gridX = frame.innerX + pad;
  const gridY = frame.innerY + (cellH * CELL_W_RATIO) * padRatio;
  const rowPitch = cellH * (1 + gapRatio);
  const sampleRadius = Math.max(1, Math.min(cellW, cellH) * 0.1);
  const invSpanR = 255 / Math.max(1, frame.white.r - frame.black.r);
  const invSpanG = 255 / Math.max(1, frame.white.g - frame.black.g);
  const invSpanB = 255 / Math.max(1, frame.white.b - frame.black.b);
  const samples = new Float32Array(rows * cols * 3);

  for (let row = 0; row < rows; row++) {
    const bandTop = gridY + row * rowPitch;
    const baseOff = row * cols * 3;
    for (let col = 0; col < cols; col++) {
      const up = legacyParity ? col % 2 === 0 : isTriangleUp(row, col);
      const cx = gridX + ((col + 1) * cellW) / 2;
      const cy = bandTop + (up ? 2 / 3 : 1 / 3) * cellH;
      sampleScaledInto(rgba, width, height, cx, cy, sampleRadius, frame.black, invSpanR, invSpanG, invSpanB, samples, baseOff + col * 3);
    }
  }
  return samples;
}

function sampleGridHeader(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  frame: LocatedFrame,
  rows: number,
  cols: number,
  padRatio: number = PAD_RATIO,
  gapRatio: number = GAP_RATIO,
  legacyParity: boolean = false,
): Float32Array {
  const cellH = frame.innerH / ((1 + gapRatio) * rows + (2 * CELL_W_RATIO * padRatio - gapRatio));
  const cellW = frame.innerW / ((cols + 1) / 2 + 2 * padRatio);
  const pad = cellW * padRatio;
  const gridX = frame.innerX + pad;
  const gridY = frame.innerY + (cellH * CELL_W_RATIO) * padRatio;
  const rowPitch = cellH * (1 + gapRatio);
  const sampleRadius = Math.max(1, Math.min(cellW, cellH) * 0.1);
  const invSpanR = 255 / Math.max(1, frame.white.r - frame.black.r);
  const invSpanG = 255 / Math.max(1, frame.white.g - frame.black.g);
  const invSpanB = 255 / Math.max(1, frame.white.b - frame.black.b);
  const limit = Math.min(MAX_HEADER_CELLS, rows * cols);
  const fast = isFastScanActive();
  const out = new Float32Array(limit * 3);
  let written = 0;
  for (let row = 0; row < rows && written < limit; row++) {
    const bandTop = gridY + row * rowPitch;
    for (let col = 0; col < cols && written < limit; col++) {
      const up = legacyParity ? col % 2 === 0 : isTriangleUp(row, col);
      const cx = gridX + ((col + 1) * cellW) / 2;
      const cy = bandTop + (up ? 2 / 3 : 1 / 3) * cellH;
      if (fast) {
        samplePointScaledInto(rgba, width, height, cx, cy, frame.black, invSpanR, invSpanG, invSpanB, out, written * 3);
      } else {
        sampleScaledInto(rgba, width, height, cx, cy, sampleRadius, frame.black, invSpanR, invSpanG, invSpanB, out, written * 3);
      }
      written++;
    }
  }
  return written === limit ? out : out.subarray(0, written * 3);
}

interface TriangleGrid {
  readonly frame: LocatedFrame;
  readonly rows: number;
  readonly cols: number;
}

function triangleGridGeometry(
  rgba: Uint8ClampedArray,
  width: number,
  frame: LocatedFrame,
  padRatio: number,
  gapRatio: number = GAP_RATIO,
  useContentProfile: boolean = false,
): { ok: true; grid: TriangleGrid } | { ok: false; reason: string } {
  const cache = getFrameCache(rgba);
  const gKey = `tri:geom:${padRatio}:${gapRatio}:${useContentProfile ? 1 : 0}`;
  if (cache?.grids.has(gKey)) {
    return cache.grids.get(gKey) as { ok: true; grid: TriangleGrid } | { ok: false; reason: string };
  }
  const profile = useContentProfile
    ? Array.from({ length: frame.innerH }, (_, i) =>
        contentFraction(rgba, width, frame.innerX, frame.innerW, frame.innerY + i, frame.white),
      )
    : rowEdgeProfile(rgba, width, frame.innerX, frame.innerW, frame.innerY, frame.innerH);
  const period = rowPeriod(profile);
  if (period === null) {
    const miss = { ok: false as const, reason: 'no row period' };
    cache?.grids.set(gKey, miss);
    return miss;
  }
  const heightOffset = 2 * CELL_W_RATIO * padRatio - gapRatio;
  const rows = Math.round(frame.innerH / period - heightOffset / (1 + gapRatio));
  if (rows < 2 || rows > 128) {
    const miss = { ok: false as const, reason: `unexpected row count ${rows}` };
    cache?.grids.set(gKey, miss);
    return miss;
  }

  const cellH = frame.innerH / ((1 + gapRatio) * rows + heightOffset);
  const cellW = cellH * CELL_W_RATIO;
  const cols = Math.round(2 * (frame.innerW / cellW - (2 * padRatio + 0.5)));
  if (cols < 4 || cols > 128) {
    const miss = { ok: false as const, reason: `unexpected column count ${cols}` };
    cache?.grids.set(gKey, miss);
    return miss;
  }

  const hit = { ok: true as const, grid: { frame, rows, cols } };
  cache?.grids.set(gKey, hit);
  return hit;
}

function locateShapedTriangle(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): TriangleDecodeOutcome {
  const cache = getFrameCache(rgba);
  const fast = isFastScanActive();
  const contoured = locateShapedContour(rgba, width, height);
  if (contoured.ok) {
    const { cx, cy, vertexCount, cols, ticks, white, black } = contoured.contour;
    const contourTag = `${Math.round(cx)}:${Math.round(cy)}:${vertexCount}:${cols}`;
    const allFields = shapedFieldCandidates(vertexCount);
    const fields = fast
      ? (vertexCount === 12 ? [allFields[0], 'circle' as const] : [allFields[0]])
      : allFields;
    const barWUnits = CELL_W_UNITS / 2;
    const rowPitchUnits = CELL_H_UNITS * (1 + GAP_RATIO);
    const rowDeltas = fast ? [0, -1, 1] : [0, -1, 1, -2, 2];
    const legacyRowPitchUnits = CELL_H_UNITS * (1 + LEGACY_GAP_RATIO);
    let tickMinX = Infinity;
    let tickMaxX = -Infinity;
    let tickMinY = Infinity;
    let tickMaxY = -Infinity;
    for (const t of ticks) {
      if (t.x < tickMinX) tickMinX = t.x;
      if (t.x > tickMaxX) tickMaxX = t.x;
      if (t.y < tickMinY) tickMinY = t.y;
      if (t.y > tickMaxY) tickMaxY = t.y;
    }
    const tickAspect =
      ticks.length >= 6 && tickMaxX - tickMinX > 20 && tickMaxY - tickMinY > 20
        ? (tickMaxY - tickMinY) / (tickMaxX - tickMinX)
        : 1;
    const rowCandsFor = (gridCols: number) => {
      const gridWUnits = ((gridCols + 1) * CELL_W_UNITS) / 2;
      const aspectRows = Math.max(4, Math.round((gridWUnits * tickAspect) / rowPitchUnits));
      const approxRows = Math.max(4, Math.round(gridWUnits / rowPitchUnits));
      const legacyApproxRows = Math.max(4, Math.round(gridWUnits / legacyRowPitchUnits));
      return Array.from(
        new Set([
          ...TRIANGLE_VERSIONS.filter((v) => v.cols === gridCols).map((v) => v.rows),
          ...rowDeltas.map((d) => aspectRows + d).filter((r) => r >= 4 && r <= 128),
          ...rowDeltas.map((d) => legacyApproxRows + d).filter((r) => r >= 4 && r <= 128),
          ...rowDeltas.map((d) => approxRows + d).filter((r) => r >= 4 && r <= 128),
        ]),
      );
    };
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
    const invSpanR = 255 / Math.max(1, white.r - black.r);
    const invSpanG = 255 / Math.max(1, white.g - black.g);
    const invSpanB = 255 / Math.max(1, white.b - black.b);
    const reasons: string[] = [];

    const gridOriginFor = (field: Exclude<LatticeField, 'rect'>, rows: number, gridCols: number, scale: number) => {
      const gridWUnits = ((gridCols + 1) * CELL_W_UNITS) / 2;
      const gridHUnits = rows * CELL_H_UNITS + (rows - 1) * CELL_H_UNITS * GAP_RATIO;
      if (field === 3) {
        const local = equilateralTriangleLocalVerts(rows, gridCols, CELL_W_UNITS, CELL_H_UNITS, rowPitchUnits);
        if (local) {
          const centX = (local[0][0] + local[1][0] + local[2][0]) / 3;
          const centY = (local[0][1] + local[1][1] + local[2][1]) / 3;
          return { gridX: cx - centX * scale, gridY: cy - centY * scale };
        }
      }
      return { gridX: cx - (gridWUnits / 2) * scale, gridY: cy - (gridHUnits / 2) * scale };
    };

    const getScale = (field: Exclude<LatticeField, 'rect'>, rows: number, gridCols: number): number | null => {
      const sKey = `tri:${contourTag}:${field}:${rows}:${gridCols}`;
      if (scales.has(sKey)) return scales.get(sKey) ?? null;
      const gridWUnits = ((gridCols + 1) * CELL_W_UNITS) / 2;
      const gridHUnits = rows * CELL_H_UNITS + (rows - 1) * CELL_H_UNITS * GAP_RATIO;
      let scaleVerts = fieldShape(field).verts;
      let radXUnits = shapedFieldRadii(gridWUnits, gridHUnits).radX;
      let radYUnits = shapedFieldRadii(gridWUnits, gridHUnits).radY;
      if (field === 3) {
        const local = equilateralTriangleLocalVerts(rows, gridCols, CELL_W_UNITS, CELL_H_UNITS, rowPitchUnits);
        if (local) {
          const centX = (local[0][0] + local[1][0] + local[2][0]) / 3;
          const centY = (local[0][1] + local[1][1] + local[2][1]) / 3;
          scaleVerts = local.map(([lx, ly]) => [lx - centX, ly - centY] as const);
          radXUnits = 1;
          radYUnits = 1;
        }
      }
      const scale = timingTickScale(
        ticks,
        cx,
        cy,
        scaleVerts,
        radXUnits,
        radYUnits,
        shapedTickOffset(barWUnits, barWUnits * 0.65, {
          geometry: 'triangle',
          field,
          rows,
          cols: gridCols,
          cellW: barWUnits,
          gridW: gridWUnits,
          gridH: gridHUnits,
          rowPitch: rowPitchUnits,
          cellH: CELL_H_UNITS,
        }),
      );
      scales.set(sKey, scale);
      return scale;
    };

    for (const useAdaptive of passes) {
      for (const field of fields) {
        for (const gridCols of colCands) {
          for (const rows of rowCandsFor(gridCols)) {
            const scale = getScale(field, rows, gridCols);
            if (scale === null) continue;
            const cellW = CELL_W_UNITS * scale;
            const cellH = CELL_H_UNITS * scale;
            const rowPitch = rowPitchUnits * scale;
            const { gridX, gridY } = gridOriginFor(field, rows, gridCols, scale);
            const sampleRadius = Math.max(1, Math.min(cellW, cellH) * 0.1);
            if (!useAdaptive && fast) {
              const hKey = `tri:sch:${contourTag}:${field}:${rows}:${gridCols}:${scale.toFixed(4)}`;
              let hdr = headers.get(hKey);
              if (!hdr) {
                const limit = Math.min(MAX_HEADER_CELLS, rows * gridCols);
                const probeMask = triangleFieldMask(rows, gridCols, field);
                const buf = new Float32Array(limit * 3);
                let written = 0;
                for (let row = 0; row < rows && written < limit; row++) {
                  const bandTop = gridY + row * rowPitch;
                  const base = row * gridCols;
                  for (let col = 0; col < gridCols && written < limit; col++) {
                    if (!probeMask[base + col]) continue;
                    const up = isTriangleUp(row, col);
                    const sx = gridX + ((col + 1) * cellW) / 2;
                    const sy = bandTop + (up ? 2 / 3 : 1 / 3) * cellH;
                    if (fast) {
                      samplePointScaledInto(rgba, width, height, sx, sy, black, invSpanR, invSpanG, invSpanB, buf, written * 3);
                    } else {
                      sampleScaledInto(rgba, width, height, sx, sy, sampleRadius, black, invSpanR, invSpanG, invSpanB, buf, written * 3);
                    }
                    written++;
                  }
                }
                hdr = written === limit ? buf : buf.subarray(0, written * 3);
                headers.set(hKey, hdr);
              }
              if (!headerMatchesAnyCandidate(hdr, rows, gridCols)) continue;
            }
            const mask = triangleFieldMask(rows, gridCols, field);
            const fullKey = `tri:sc:${contourTag}:${rows}:${gridCols}:${scale.toFixed(4)}`;
            let samples = fullRows.get(fullKey);
            if (!samples) {
              samples = new Float32Array(rows * gridCols * 3);
              for (let row = 0; row < rows; row++) {
                const bandTop = gridY + row * rowPitch;
                const baseOff = row * gridCols * 3;
                for (let col = 0; col < gridCols; col++) {
                  const up = isTriangleUp(row, col);
                  const sx = gridX + ((col + 1) * cellW) / 2;
                  const sy = bandTop + (up ? 2 / 3 : 1 / 3) * cellH;
                  sampleScaledInto(rgba, width, height, sx, sy, sampleRadius, black, invSpanR, invSpanG, invSpanB, samples, baseOff + col * 3);
                }
              }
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
        for (const rows of rowCandsFor(gridCols)) {
          const scale = getScale(field, rows, gridCols);
          if (scale === null) continue;
          const cellW = CELL_W_UNITS * scale;
          const cellH = CELL_H_UNITS * scale;
          const rowPitch = rowPitchUnits * scale;
          const { gridX, gridY } = gridOriginFor(field, rows, gridCols, scale);
          const sRad = Math.max(1, Math.min(cellW, cellH) * 0.07);
          const rRad = Math.max(1.5, cellH * 0.16);
          if (fast) {
            const dhKey = `tri:scdh:${contourTag}:${field}:${rows}:${gridCols}:${scale.toFixed(4)}`;
            let dh = dualHeaders.get(dhKey);
            if (!dh) {
              const limit = Math.min(MAX_HEADER_CELLS / 2, rows * gridCols);
              const ring = new Float32Array(limit * 3);
              const probeMask = triangleFieldMask(rows, gridCols, field);
              const centerLuma = new Float32Array(limit);
              let written = 0;
              for (let row = 0; row < rows && written < limit; row++) {
                const bandTop = gridY + row * rowPitch;
                const base = row * gridCols;
                for (let col = 0; col < gridCols && written < limit; col++) {
                  if (!probeMask[base + col]) continue;
                  const up = isTriangleUp(row, col);
                  const sx = gridX + ((col + 1) * cellW) / 2;
                  const sy = bandTop + (up ? 2 / 3 : 1 / 3) * cellH;
                  sampleDualPointInto(rgba, width, height, sx, sy, rRad, black, invSpanR, invSpanG, invSpanB, ring, centerLuma, written++);
                }
              }
              dh = written === limit
                ? { ring, centerLuma }
                : { ring: ring.subarray(0, written * 3), centerLuma: centerLuma.subarray(0, written) };
              dualHeaders.set(dhKey, dh);
            }
            if (!headerMatchesAnyDualCandidate(dh.ring, dh.centerLuma, rows, gridCols)) continue;
          }
          const mask = triangleFieldMask(rows, gridCols, field);
          const dualKey = `tri:scd:${contourTag}:${rows}:${gridCols}:${scale.toFixed(4)}`;
          let dual = duals.get(dualKey);
          if (!dual) {
            const ring = new Float32Array(rows * gridCols * 3);
            const centerLuma = new Float32Array(rows * gridCols);
            for (let row = 0; row < rows; row++) {
              const bandTop = gridY + row * rowPitch;
              const baseIdx = row * gridCols;
              for (let col = 0; col < gridCols; col++) {
                const up = isTriangleUp(row, col);
                const sx = gridX + ((col + 1) * cellW) / 2;
                const sy = bandTop + (up ? 2 / 3 : 1 / 3) * cellH;
                sampleRingAndCenterInto(rgba, width, height, sx, sy, rRad, sRad, black, invSpanR, invSpanG, invSpanB, ring, centerLuma, baseIdx + col);
              }
            }
            dual = { ring, centerLuma };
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
    return { ok: false, reason: `no shaped triangle decode (${reasons.join(' ')})` };
  }

  if (fast) return { ok: false, reason: 'no shaped contour in fast pass' };
  const located = locateFramelessBarStrip(rgba, width, height);
  if (!located.ok) return located;
  const { stripTop, gridX, cols, cellW: barW, bottom, white, black } = located.strip;
  const cellW = barW * 2;
  const cellH = cellW / CELL_W_RATIO;
  const rowPitch = cellH * (1 + GAP_RATIO);
  const gridY = stripTop + barW * (0.65 + 0.45);
  const estimate = Math.round((bottom - gridY - cellH) / rowPitch) + 1;
  if (estimate < 2 || estimate > 128) return { ok: false, reason: `unexpected row count ${estimate}` };

  const sampleRadius = Math.max(1, Math.min(cellW, cellH) * 0.1);
  const invSpanR = 255 / Math.max(1, white.r - black.r);
  const invSpanG = 255 / Math.max(1, white.g - black.g);
  const invSpanB = 255 / Math.max(1, white.b - black.b);

  const sampleRows = (rows: number): Float32Array => {
    const samples = new Float32Array(rows * cols * 3);
    for (let row = 0; row < rows; row++) {
      const bandTop = gridY + row * rowPitch;
      const baseOff = row * cols * 3;
      for (let col = 0; col < cols; col++) {
        const up = isTriangleUp(row, col);
        const cx = gridX + ((col + 1) * cellW) / 2;
        const cy = bandTop + (up ? 2 / 3 : 1 / 3) * cellH;
        sampleScaledInto(rgba, width, height, cx, cy, sampleRadius, black, invSpanR, invSpanG, invSpanB, samples, baseOff + col * 3);
      }
    }
    return samples;
  };

  const shapedRowCandidates = [0, -1, -2, -3, -4, -5, -6, 1]
    .map((delta) => estimate + delta)
    .filter((rows) => rows >= 2 && rows <= 128);

  const cachedRows = new Map<number, Float32Array>();
  const getSamples = (rows: number) => {
    let s = cachedRows.get(rows);
    if (!s) {
      s = sampleRows(rows);
      cachedRows.set(rows, s);
    }
    return s;
  };

  const whiteChroma =
    Math.max(white.r, white.g, white.b) - Math.min(white.r, white.g, white.b);
  const passes = whiteChroma > 18 ? [false, true] : [false];

  for (const useAdaptive of passes) {
    for (const field of SHAPED_FIELDS) {
      for (const rows of shapedRowCandidates) {
        if (useAdaptive && Math.abs(rows - estimate) > 3) continue;
        const samples = getSamples(rows);
        const kept = compactSamples(samples, triangleFieldMask(rows, cols, field));
        const outcome = attemptDecode(kept, rows, cols, useAdaptive);
        if (outcome.ok) return outcome;
      }
    }
  }
  return { ok: false, reason: `no shaped triangle decode at ${estimate}x${cols}` };
}

function locateGrid(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): TriangleDecodeOutcome {
  const locatedFrame = locateFrame(rgba, width, height);
  if (!locatedFrame.ok) {
    return locateShapedTriangle(rgba, width, height);
  }
  const cache = getFrameCache(rgba);
  const fast = isFastScanActive();
  const frame = locatedFrame.frame;
  const layouts = frame.finderPip
    ? [
        { padRatio: LEGACY_PAD_RATIO, gapRatio: LEGACY_GAP_RATIO, legacyParity: true },
        { padRatio: LEGACY_PAD_RATIO, gapRatio: GAP_RATIO, legacyParity: false },
        { padRatio: PAD_RATIO, gapRatio: GAP_RATIO, legacyParity: false },
      ]
    : [
        { padRatio: PAD_RATIO, gapRatio: GAP_RATIO, legacyParity: false },
        { padRatio: LEGACY_PAD_RATIO, gapRatio: LEGACY_GAP_RATIO, legacyParity: true },
        { padRatio: LEGACY_PAD_RATIO, gapRatio: GAP_RATIO, legacyParity: false },
      ];
  let lastReason = 'no decode';
  let geometryFailure: string | null = null;
  const invSpanR = 255 / Math.max(1, frame.white.r - frame.black.r);
  const invSpanG = 255 / Math.max(1, frame.white.g - frame.black.g);
  const invSpanB = 255 / Math.max(1, frame.white.b - frame.black.b);
  for (const { padRatio, gapRatio, legacyParity } of layouts) {
    const located = triangleGridGeometry(rgba, width, frame, padRatio, gapRatio, legacyParity);
    if (!located.ok) {
      geometryFailure ??= located.reason;
      continue;
    }
    const { rows, cols } = located.grid;
    const layoutTag = `${padRatio}:${gapRatio}:${legacyParity ? 1 : 0}`;

    const rowCandidates = [rows, rows - 1, rows + 1].filter((value) => value >= 2 && value <= 128);
    const evenCols = cols % 2 === 0 ? cols : cols + 1;
    const colCandidates = [evenCols, evenCols - 2, evenCols + 2].filter((value) => value >= 4 && value <= 128 && value % 2 === 0);
    for (const rowCount of rowCandidates) {
      for (const colCount of colCandidates) {
        const runSingle =
          !fast ||
          (() => {
            const hKey = `tri:h:${layoutTag}:${rowCount}:${colCount}`;
            let hdr = cache?.headers.get(hKey);
            if (!hdr) {
              hdr = sampleGridHeader(rgba, width, height, frame, rowCount, colCount, padRatio, gapRatio, legacyParity);
              cache?.headers.set(hKey, hdr);
            }
            return headerMatchesAnyCandidate(hdr, rowCount, colCount);
          })();
        if (runSingle) {
          const sKey = `tri:s:${layoutTag}:${rowCount}:${colCount}`;
          let samples = cache?.samples.get(sKey);
          if (!samples) {
            samples = sampleGrid(rgba, width, height, frame, rowCount, colCount, padRatio, gapRatio, legacyParity);
            cache?.samples.set(sKey, samples);
          }
          const outcome = attemptDecode(samples, rowCount, colCount, !fast);
          if (outcome.ok) return outcome;
          lastReason = outcome.reason;
        }
      }
    }
    const cellH = frame.innerH / ((1 + gapRatio) * rows + (2 * CELL_W_RATIO * padRatio - gapRatio));
    const cellW = frame.innerW / ((cols + 1) / 2 + 2 * padRatio);
    const pad = cellW * padRatio;
    const gridX = frame.innerX + pad;
    const gridY = frame.innerY + (cellH * CELL_W_RATIO) * padRatio;
    const rowPitch = cellH * (1 + gapRatio);
    const sRad = Math.max(1, Math.min(cellW, cellH) * 0.07);
    const rRad = Math.max(1.5, cellH * 0.16);
    const runDual =
      !fast ||
      (() => {
        const dhKey = `tri:dh:${layoutTag}:${rows}:${cols}`;
        let dh = cache?.dualHeaders.get(dhKey);
        if (!dh) {
          const limit = Math.min(MAX_HEADER_CELLS / 2, rows * cols);
          const ring = new Float32Array(limit * 3);
          const centerLuma = new Float32Array(limit);
          let written = 0;
          for (let row = 0; row < rows && written < limit; row++) {
            const bandTop = gridY + row * rowPitch;
            for (let col = 0; col < cols && written < limit; col++) {
              const up = legacyParity ? col % 2 === 0 : isTriangleUp(row, col);
              const cx = gridX + ((col + 1) * cellW) / 2;
              const cy = bandTop + (up ? 2 / 3 : 1 / 3) * cellH;
              sampleDualPointInto(rgba, width, height, cx, cy, rRad, frame.black, invSpanR, invSpanG, invSpanB, ring, centerLuma, written++);
            }
          }
          dh = written === limit
            ? { ring, centerLuma }
            : { ring: ring.subarray(0, written * 3), centerLuma: centerLuma.subarray(0, written) };
          cache?.dualHeaders.set(dhKey, dh);
        }
        return headerMatchesAnyDualCandidate(dh.ring, dh.centerLuma, rows, cols);
      })();
    if (runDual) {
      const dKey = `tri:d:${layoutTag}:${rows}:${cols}`;
      let dual = cache?.duals.get(dKey);
      if (!dual) {
        const ring = new Float32Array(rows * cols * 3);
        const centerLuma = new Float32Array(rows * cols);
        for (let row = 0; row < rows; row++) {
          const bandTop = gridY + row * rowPitch;
          const baseIdx = row * cols;
          for (let col = 0; col < cols; col++) {
            const up = legacyParity ? col % 2 === 0 : isTriangleUp(row, col);
            const cx = gridX + ((col + 1) * cellW) / 2;
            const cy = bandTop + (up ? 2 / 3 : 1 / 3) * cellH;
            sampleRingAndCenterInto(rgba, width, height, cx, cy, rRad, sRad, frame.black, invSpanR, invSpanG, invSpanB, ring, centerLuma, baseIdx + col);
          }
        }
        dual = { ring, centerLuma };
        cache?.duals.set(dKey, dual);
      }
      const dualOutcome = decodeDualSamples(dual.ring, dual.centerLuma, rows, cols, !fast);
      if (dualOutcome.ok) return dualOutcome;
    }
    if (!fast) {
      for (const rowCount of rowCandidates) {
        for (const colCount of colCandidates) {
          const sKey = `tri:s:${layoutTag}:${rowCount}:${colCount}`;
          let samples = cache?.samples.get(sKey);
          if (!samples) {
            samples = sampleGrid(rgba, width, height, frame, rowCount, colCount, padRatio, gapRatio, legacyParity);
            cache?.samples.set(sKey, samples);
          }
          const outcome = attemptDecode(samples, rowCount, colCount, true);
          if (outcome.ok) return outcome;
          lastReason = outcome.reason;
        }
      }
    }
  }
  const shaped = locateShapedTriangle(rgba, width, height);
  if (shaped.ok) return shaped;
  return { ok: false, reason: geometryFailure !== null && lastReason === 'no decode' ? shaped.reason : lastReason };
}

function attemptDecode(
  samples: Float32Array,
  rows: number,
  cols: number,
  useAdaptive = true,
): TriangleDecodeOutcome {
  return decodeSamples(samples, rows, cols, useAdaptive);
}

export function decodeTriangleBarcodeDetailed(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): TriangleDecodeOutcome {
  return locateGrid(rgba, width, height);
}

export function decodeTriangleBarcode(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): TriangleDecodeResult | null {
  const outcome = decodeTriangleBarcodeDetailed(rgba, width, height);
  return outcome.ok ? outcome.result : null;
}

interface FrameRect {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

function findFrameRects(rgba: Uint8ClampedArray, width: number, height: number): FrameRect[] {
  const lumaValues = new Uint8Array(width * height);
  let minLuma = 255;
  let maxLuma = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const value = luma(rgba[idx], rgba[idx + 1], rgba[idx + 2]);
      lumaValues[y * width + x] = value;
      if (value < minLuma) minLuma = value;
      if (value > maxLuma) maxLuma = value;
    }
  }
  if (maxLuma - minLuma < 40) return [];
  const darkThreshold = (minLuma + maxLuma) / 2;

  const seen = new Uint8Array(width * height);
  const stack: number[] = [];
  const rects: FrameRect[] = [];
  for (let start = 0; start < width * height; start++) {
    if (seen[start] || lumaValues[start] >= darkThreshold) continue;
    seen[start] = 1;
    stack.push(start);
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    let count = 0;
    while (stack.length) {
      const index = stack.pop() as number;
      const x = index % width;
      const y = (index / width) | 0;
      count++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (x > 0 && !seen[index - 1] && lumaValues[index - 1] < darkThreshold) {
        seen[index - 1] = 1;
        stack.push(index - 1);
      }
      if (x < width - 1 && !seen[index + 1] && lumaValues[index + 1] < darkThreshold) {
        seen[index + 1] = 1;
        stack.push(index + 1);
      }
      if (y > 0 && !seen[index - width] && lumaValues[index - width] < darkThreshold) {
        seen[index - width] = 1;
        stack.push(index - width);
      }
      if (y < height - 1 && !seen[index + width] && lumaValues[index + width] < darkThreshold) {
        seen[index + width] = 1;
        stack.push(index + width);
      }
    }
    const boxW = maxX - minX + 1;
    const boxH = maxY - minY + 1;
    if (boxW < 32 || boxH < 32) continue;
    if (count > boxW * boxH * 0.5) continue;
    if (boxW / boxH < 0.4 || boxW / boxH > 2.5) continue;
    rects.push({ minX, minY, maxX, maxY });
  }
  return rects.sort((a, b) => a.minX - b.minX);
}

function cropRect(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  rect: FrameRect,
  margin = 2,
): { rgba: Uint8ClampedArray; width: number; height: number } {
  const x0 = Math.max(0, rect.minX - margin);
  const y0 = Math.max(0, rect.minY - margin);
  const x1 = Math.min(width - 1, rect.maxX + margin);
  const y1 = Math.min(height - 1, rect.maxY + margin);
  const cropW = x1 - x0 + 1;
  const cropH = y1 - y0 + 1;
  const crop = new Uint8ClampedArray(cropW * cropH * 4);
  for (let y = 0; y < cropH; y++) {
    const src = ((y0 + y) * width + x0) * 4;
    crop.set(rgba.subarray(src, src + cropW * 4), y * cropW * 4);
  }
  return { rgba: crop, width: cropW, height: cropH };
}

export interface BandedDecodeResult {
  readonly items: readonly LatticeItem[];
  readonly frames: number;
}

export function decodeBandedBarcodeDetailed(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): { ok: true; result: BandedDecodeResult } | { ok: false; reason: string } {
  const rects = findFrameRects(rgba, width, height);
  if (!rects.length) return { ok: false, reason: 'no frames' };

  const items: LatticeItem[] = [];
  let decoded = 0;
  for (const rect of rects) {
    const crop = cropRect(rgba, width, height, rect);
    const outcome = decodeTriangleBarcodeDetailed(crop.rgba, crop.width, crop.height);
    if (!outcome.ok) continue;
    decoded++;
    items.push(...outcome.result.items);
  }
  if (!decoded) return { ok: false, reason: `no frame decoded (${rects.length} found)` };
  return { ok: true, result: { items, frames: rects.length } };
}

export function decodeBandedBarcode(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): BandedDecodeResult | null {
  const outcome = decodeBandedBarcodeDetailed(rgba, width, height);
  return outcome.ok ? outcome.result : null;
}

export interface StackedDecodeResult {
  readonly items: readonly LatticeItem[];
  readonly bands: number;
}

export function decodeStackedBarcodeDetailed(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): { ok: true; result: StackedDecodeResult } | { ok: false; reason: string } {
  const locatedFrame = locateFrame(rgba, width, height);
  if (!locatedFrame.ok) return locatedFrame;
  const frame = locatedFrame.frame;

  // Stacked symbols use a solid frame (no finder pip to select the layout),
  // so both pads are tried: dotless first, then legacy.
  for (const padRatio of [PAD_RATIO, LEGACY_PAD_RATIO]) {
    const located = triangleGridGeometry(rgba, width, frame, padRatio);
    if (!located.ok) continue;
    const { rows, cols } = located.grid;

    const rowCandidates = [0, -1, 1, -2, 2, -3, 3]
      .map((delta) => rows + delta)
      .filter(
        (value) =>
          value >= STACK_BAND_ROWS && value <= MAX_ITEMS * STACK_BAND_ROWS && value % STACK_BAND_ROWS === 0,
      )
      .filter((value, index, list) => list.indexOf(value) === index)
      .sort((a, b) => b - a);
    const evenCols = cols % 2 === 0 ? cols : cols + 1;
    const colCandidates = [evenCols, evenCols - 2, evenCols + 2].filter(
      (value) => value >= 4 && value <= 128 && value % 2 === 0,
    );

    for (const rowCount of rowCandidates) {
      const bands = rowCount / STACK_BAND_ROWS;
      if (bands > MAX_ITEMS) continue;
      for (const colCount of colCandidates) {
        const samples = sampleGrid(rgba, width, height, frame, rowCount, colCount, padRatio);
        const bandLength = STACK_BAND_ROWS * colCount * 3;
        const items: LatticeItem[] = [];
        let decoded = 0;
        for (let band = 0; band < bands; band++) {
          const slice = samples.subarray(band * bandLength, (band + 1) * bandLength);
          const outcome = attemptDecode(slice, STACK_BAND_ROWS, colCount);
          if (!outcome.ok) break;
          decoded++;
          items.push(...outcome.result.items);
        }
        if (decoded === bands) return { ok: true, result: { items, bands } };
      }
    }
  }
  return { ok: false, reason: 'no band layout decoded' };
}

export function decodeStackedBarcode(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): StackedDecodeResult | null {
  const outcome = decodeStackedBarcodeDetailed(rgba, width, height);
  return outcome.ok ? outcome.result : null;
}
