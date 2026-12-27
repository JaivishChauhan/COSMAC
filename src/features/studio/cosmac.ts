import {
  TRIANGLE_VERSIONS,
  encodeTriangleBarcode,
  renderTriangleBarcodeSvg,
  triangleFieldMask,
} from "@/core/shared/triangle";
import {
  HEX_VERSIONS,
  encodeHexBarcode,
  hexFieldCells,
  renderHexBarcodeSvg,
  type HexField,
} from "@/core/shared/hex";
import {
  SQUARE_VERSIONS,
  encodeSquareBarcode,
  renderSquareBarcodeSvg,
  squareTotalCells,
} from "@/core/shared/square";
import { decodeLatticeFrame, type LatticeScanHit } from "@/core/decoder/scan";
import {
  embedPaletteInPng,
  embedPaletteInSvg,
  extractPaletteFromPng,
  extractPaletteFromSvg,
} from "@/core/shared/palette-meta";
import { sortPaletteHexCanonical } from "@/core/shared/canonical-palette";
import {
  EC_BYTES,
  EC_LEVELS,
  LATTICE_PALETTES,
  LATTICE_PALETTE_PRESETS,
  MAGIC,
  MAGIC_COMPRESSED,
  MAGIC_DUAL,
  MAGIC_INTERSTITIAL,
  MAGIC_MAX,
  MAX_CODEWORD,
  PaletteError,
  bitsForColours,
  fieldCellCount,
  getLatticePalette,
  latticeCapacity,
  paletteSet,
  preparedPayloadBytes,
  type LatticeCellStyle,
  type LatticeColours,
  type LatticeEcLevel,
  type LatticeFinderShape,
  type LatticePalettePresetId,
  type PaletteSet,
} from "@/core/shared/lattice";

export type CellGeometry = "triangle" | "hex" | "square";

export type ModulePattern =
  | "triangle"
  | "hex"
  | "square"
  | "dot"
  | "octagon"
  | "diamond"
  | "star"
  | "squircle"
  | "cross";

export type ModuleStyle = "sharp" | "rounded" | "inset";

export type ExtensivePaletteId =
  | LatticePalettePresetId
  | "ocean"
  | "forest"
  | "sunset"
  | "berry"
  | "bauhaus"
  | "earth"
  | "cyber"
  | "ink"
  | "frosted-glass"
  | "hard-enamel"
  | "jewel"
  | "neon-material"
  | "paper"
  | "wireframe"
  | "cmyk"
  | "newsprint"
  | "screen-print";

export interface SymbolConfig {
  readonly text: string;
  readonly cells?: CellGeometry;
  readonly pattern?: ModulePattern;
  readonly colours: LatticeColours;
  readonly ecLevel: LatticeEcLevel;
  readonly field: HexField;
  readonly version?: 1 | 2 | 3;
  readonly customRows?: number;
  readonly customCols?: number;
  readonly palettePreset: ExtensivePaletteId;
  readonly customPalette?: readonly string[];
  readonly cellStyle: LatticeCellStyle;
  readonly cellScale: number;
  readonly autoCellScale?: boolean;
  readonly cellGap?: number;
  readonly cellRadius: number;
  readonly finderShape: LatticeFinderShape;
  readonly dualChannel?: boolean;
  readonly interstitial?: boolean;
  readonly background: string;
  readonly finderColor: string;
  readonly logo?: string;
}

/**
 * Physically 1:1 aspect-ratio grid dimensions for non-rectangular shapes on fixed
 * versions v1–v3, preventing circles and regular polygons from stretching across
 * rectangular `VERSION_GRIDS` while matching each version's cell class.
 */
export function shapedVersionGrid(
  geometry: CellGeometry,
  version: number,
): { readonly rows: number; readonly cols: number } {
  const table =
    geometry === "hex"
      ? [
          { rows: 18, cols: 16 },
          { rows: 23, cols: 20 },
          { rows: 30, cols: 26 },
        ]
      : geometry === "square"
        ? [
            { rows: 16, cols: 16 },
            { rows: 22, cols: 22 },
            { rows: 28, cols: 28 },
          ]
        : [
            { rows: 13, cols: 28 },
            { rows: 18, cols: 38 },
            { rows: 23, cols: 50 },
          ];
  return table[Math.max(0, Math.min(2, Math.trunc(version) - 1))];
}

/**
 * Converts a single logical `Shape size` into physically 1:1 `rows × cols` for
 * the active lattice so circles and regular polygons never distort on hex or
 * triangle grids.
 */
export function shapedSquareGridFor(
  geometry: CellGeometry,
  size: number,
): { readonly rows: number; readonly cols: number } {
  const clamped = Math.max(2, Math.trunc(size));
  if (geometry === "square") {
    const n = Math.min(128, clamped);
    return { rows: n, cols: n };
  }
  if (geometry === "hex") {
    // Cap cols at 110 so rows = round(cols * 2 / sqrt(3)) stays <= 128 and 1:1.
    const cols = Math.min(110, clamped);
    const rows = Math.min(128, Math.max(2, Math.round((cols * 2) / Math.sqrt(3))));
    return { rows, cols };
  }
  // Triangle (GAP_RATIO=0, rowPitch=20, halfCellW=12): cap rows at 76 so even
  // cols stay <= 128 and physically 1:1 (avoids oval distortion on circles).
  const rows = Math.min(76, clamped);
  let cols = Math.min(128, Math.max(4, Math.round((rows * 20) / 12) - 1));
  if (cols % 2 !== 0) cols = Math.min(128, cols + 1);
  return { rows, cols };
}

export const CUSTOM_GRID_ROWS = [
  10, 12, 14, 16, 18, 20, 24, 28, 32, 40, 48, 64, 80, 96, 128,
] as const;

export const CUSTOM_GRID_COLS = [
  12, 16, 20, 22, 24, 28, 30, 32, 34, 38, 40, 48, 50, 64, 66, 80, 96, 128,
] as const;

export const DEFAULT_CONFIG: SymbolConfig = {
  text: "cosmac.codes",
  cells: "hex",
  pattern: "hex",
  colours: 4,
  ecLevel: "M",
  field: "rect",
  palettePreset: "cmyk",
  cellStyle: "sharp",
  cellScale: 1,
  autoCellScale: false,
  cellGap: 0,
  cellRadius: 0,
  finderShape: "sharp",
  dualChannel: false,
  interstitial: false,
  background: "#FFFFFF",
  finderColor: "#000000",
};

export type SymbolProfileId = "reliable" | "balanced" | "maximum";

export interface SymbolProfile {
  readonly id: SymbolProfileId;
  readonly label: string;
  readonly note: string;
  readonly values: Pick<
    SymbolConfig,
    "colours" | "ecLevel" | "dualChannel" | "interstitial" | "cellScale" | "autoCellScale" | "cellGap"
  >;
}

export const SYMBOL_PROFILES: readonly SymbolProfile[] = [
  {
    id: "reliable",
    label: "Reliable",
    note: "4 colours, EC H, single channel. Largest cells and the widest camera margin; roughly a third of the maximum payload.",
    values: {
      colours: 4,
      ecLevel: "H",
      dualChannel: false,
      interstitial: false,
      cellScale: 1,
      autoCellScale: true,
      cellGap: 0,
    },
  },
  {
    id: "balanced",
    label: "Balanced",
    note: "8 colours, EC M, single channel. The everyday setting, twice the reliable payload at a comfortable camera margin.",
    values: {
      colours: 8,
      ecLevel: "M",
      dualChannel: false,
      interstitial: false,
      cellScale: 1,
      autoCellScale: true,
      cellGap: 0,
    },
  },
  {
    id: "maximum",
    label: "Maximum",
    note: "16 colours, EC L, dual channel and pockets. Roughly double the balanced payload at the smallest camera margin. Pockets need the Dot, Octagon, Diamond, Star or Cross module.",
    values: {
      colours: 16,
      ecLevel: "L",
      dualChannel: true,
      interstitial: true,
      cellScale: 1,
      autoCellScale: true,
      cellGap: 0,
    },
  },
];

export const MODULE_PATTERNS: readonly { id: ModulePattern; label: string; note: string }[] = [
  { id: "hex", label: "Hexagon", note: "Honeycomb lattice cells." },
  { id: "triangle", label: "Triangle", note: "Alternating up/down triangles." },
  { id: "square", label: "Square", note: "Square grid modules." },
  { id: "dot", label: "Dot", note: "Circular modules on a square grid." },
  { id: "octagon", label: "Octagon", note: "Chamfered octagonal modules." },
  { id: "diamond", label: "Diamond", note: "45°-rotated diamond modules." },
  { id: "star", label: "Star", note: "Four-point star modules." },
  { id: "squircle", label: "Squircle", note: "Superellipse modules." },
  { id: "cross", label: "Cross", note: "Plus-shaped cross modules." },
];

export const MODULE_STYLES: readonly { id: ModuleStyle; label: string }[] = [
  { id: "sharp", label: "Sharp" },
  { id: "rounded", label: "Rounded" },
  { id: "inset", label: "Inset" },
];

export const CELL_GEOMETRIES: readonly { id: CellGeometry; label: string; note: string }[] = [
  { id: "hex", label: "Hexagon", note: "Honeycomb cells." },
  { id: "triangle", label: "Triangle", note: "Alternating up/down triangles." },
  { id: "square", label: "Square", note: "Square cells on a square grid." },
];

export const CELL_STYLES: readonly { id: LatticeCellStyle; label: string }[] = [
  { id: "sharp", label: "Sharp" },
  { id: "rounded", label: "Rounded" },
  { id: "inset", label: "Inset" },
  { id: "dot", label: "Dot" },
  { id: "diamond", label: "Diamond" },
  { id: "squircle", label: "Squircle" },
  { id: "octagon", label: "Octagon" },
  { id: "star", label: "Star" },
];

const EXTRA_PALETTES: Record<
  Exclude<ExtensivePaletteId, LatticePalettePresetId>,
  PaletteSet
> = {
  ocean: paletteSet("Tidal", [
    "#061A2B", "#14B8A6", "#F0F9FF", "#0284C7",
    "#22D3EE", "#3B82F6", "#6366F1", "#F59E0B",
    "#606C77", "#8EDDD4", "#9A9FA3", "#01547F",
    "#B8F1FA", "#72A5F9", "#4749AE", "#895806",
  ]),
  forest: paletteSet("Canopy", [
    "#0B1F13", "#D97706", "#F4FBF6", "#16A34A",
    "#0D9488", "#84CC16", "#EA580C", "#2563EB",
    "#9DA5A1", "#7A4303", "#626462", "#57BD7D",
    "#B2DDD9", "#B0DE6A", "#F29463", "#123071",
  ]),
  sunset: paletteSet("Dusk", [
    "#240B1A", "#F59E0B", "#FFF7F0", "#E11D48",
    "#F97316", "#A855F7", "#EC4899", "#06B6D4",
    "#73636C", "#F9C976", "#A39E9A", "#7E1028",
    "#B35310", "#D5ADFB", "#F38ABE", "#035766",
  ]),
  berry: paletteSet("Orchard", [
    "#1E0B24", "#10B981", "#FDF4FF", "#C026D3",
    "#7C3AED", "#F43F5E", "#38BDF8", "#FACC15",
    "#6F6373", "#9FE3CD", "#A29CA3", "#E197EA",
    "#3C1C72", "#892335", "#1F6A8B", "#FDE78F",
  ]),
  bauhaus: paletteSet("Poster", [
    "#111111", "#D62828", "#FAF6EC", "#003049",
    "#F77F00", "#FCBF49", "#2A9D8F", "#6D597A",
    "#B3B3B3", "#781616", "#8C8A84", "#476A7C",
    "#FCCC99", "#A17A2F", "#66B8AE", "#46394E",
  ]),
  earth: paletteSet("Terrain", [
    "#211A14", "#B45309", "#FBF8F3", "#15803D",
    "#DC2626", "#0369A1", "#CA8A04", "#7E22CE",
    "#A6A3A1", "#CF9162", "#646361", "#69AE83",
    "#7B1515", "#AECFE1", "#EAD09B", "#471373",
  ]),
  cyber: paletteSet("Synth", [
    "#090A14", "#F72585", "#F8FAFC", "#00F5D4",
    "#7209B7", "#4CC9F0", "#FEE440", "#FF5400",
    "#89898E", "#771240", "#4F5051", "#009D88",
    "#C79DE2", "#9BE1F7", "#A39229", "#FFBB99",
  ]),
  ink: paletteSet("Pressroom", [
    "#131210", "#D13B00", "#F1EEE6", "#1D4ED8",
    "#047857", "#B45309", "#7C3AED", "#DB2777",
    "#A1A09F", "#DC8160", "#605F5C", "#6E8EE6",
    "#4A9E86", "#823C06", "#C0A0F6", "#8C194C",
  ]),
  "frosted-glass": paletteSet("Sea Glass", [
    "#0E1216", "#E06A9E", "#EDF3F7", "#4FB3C8",
    "#4A6CF7", "#8B6BE0", "#E9B949", "#5FCB94",
    "#515457", "#A14C72", "#ABAFB2", "#398190",
    "#A8B8FB", "#644DA1", "#F3D899", "#B2E6CC",
  ]),
  "hard-enamel": paletteSet("Medallion", [
    "#17100B", "#1F4FBF", "#F1E5C8", "#A81E2E",
    "#0E7A4A", "#D19A22", "#D95B1B", "#6B35A8",
    "#A29F9D", "#112C6B", "#746E60", "#C05D69",
    "#519F7D", "#644A10", "#EAA37F", "#C4AEDC",
  ]),
  jewel: paletteSet("Gemstone", [
    "#080A0F", "#E4194B", "#F7FAFF", "#1F5BFF",
    "#00A86B", "#8B2FD6", "#FFC21A", "#2ED9CE",
    "#B0B1B2", "#800E2A", "#636466", "#11338F",
    "#005E3C", "#381356", "#A37C11", "#8AEAE4",
  ]),
  "neon-material": paletteSet("Neon", [
    "#05060E", "#FF2BD6", "#F4F7FF", "#00E5FF",
    "#7A3CFF", "#B6FF1A", "#FF7A00", "#2F6BFF",
    "#5F6065", "#A31C89", "#B0B2B8", "#70F0FF",
    "#4E26A3", "#74A311", "#663100", "#132B66",
  ]),
  paper: paletteSet("Risograph", [
    "#14110E", "#1D4ED8", "#F4F3EF", "#E2381E",
    "#E0A800", "#157F4B", "#0E7490", "#6D28D9",
    "#A1A09F", "#6E8EE6", "#626160", "#7F1F11",
    "#EECE70", "#57A37D", "#B2D3DB", "#341368",
  ]),
  wireframe: paletteSet("Blueprint", [
    "#0B1220", "#FBBF24", "#E8F4FF", "#22D3EE",
    "#3B82F6", "#A3E635", "#F472B6", "#A78BFA",
    "#636770", "#A17A17", "#949CA3", "#83E6F5",
    "#1C3E76", "#D3F39E", "#B05283", "#7864B4",
  ]),
  cmyk: paletteSet("CMYK", [
    "#111111", "#00AEEF", "#EC008C", "#FFED00",
    "#E60012", "#009A44", "#2E3192", "#F58220",
    "#6C2C91", "#00A99D", "#8CC63F", "#A0522D",
    "#C0C0C0", "#FFFFFF", "#F49AC1", "#B5A642",
  ]),
  newsprint: paletteSet("Newsprint", [
    "#141414", "#C8102E", "#F4EFE2", "#1F4E79",
    "#D9A400", "#3E7C59", "#7A5C3E", "#6E6E6E",
    "#8C2F5A", "#2F6F7E", "#B5651D", "#5B5B8A",
    "#A8A29A", "#B3C7A7", "#E1B5C7", "#3C3C3C",
  ]),
  "screen-print": paletteSet("Screen Print", [
    "#111111", "#FFB81C", "#F7F1E3", "#0072CE",
    "#E03C31", "#00843D", "#6D2077", "#00A3AD",
    "#FF6A13", "#C6007E", "#7A9E3F", "#4C4C9D",
    "#A05A2C", "#C8C8C8", "#F2A0B5", "#5C5C5C",
  ]),
};

export const PALETTE_PRESETS: Record<ExtensivePaletteId, { readonly label: string }> = {
  ...LATTICE_PALETTE_PRESETS,
  ocean: { label: EXTRA_PALETTES.ocean.label },
  forest: { label: EXTRA_PALETTES.forest.label },
  sunset: { label: EXTRA_PALETTES.sunset.label },
  berry: { label: EXTRA_PALETTES.berry.label },
  bauhaus: { label: EXTRA_PALETTES.bauhaus.label },
  earth: { label: EXTRA_PALETTES.earth.label },
  cyber: { label: EXTRA_PALETTES.cyber.label },
  ink: { label: EXTRA_PALETTES.ink.label },
  "frosted-glass": { label: EXTRA_PALETTES["frosted-glass"].label },
  "hard-enamel": { label: EXTRA_PALETTES["hard-enamel"].label },
  jewel: { label: EXTRA_PALETTES.jewel.label },
  "neon-material": { label: EXTRA_PALETTES["neon-material"].label },
  paper: { label: EXTRA_PALETTES.paper.label },
  wireframe: { label: EXTRA_PALETTES.wireframe.label },
  cmyk: { label: EXTRA_PALETTES.cmyk.label },
  newsprint: { label: EXTRA_PALETTES.newsprint.label },
  "screen-print": { label: EXTRA_PALETTES["screen-print"].label },
};

/** Every preset defines all four depths, so the reader can take the widest. */
export function decoderPaletteFor(palettePreset: ExtensivePaletteId): readonly string[] {
  return paletteFor({ colours: 16, palettePreset });
}

/**
 * Widest (16-colour) palettes for every non-classic preset. Because every
 * preset is strictly nested across 2/4/8/16 colours, passing these as
 * `fallbackPalettes` lets the upload decoder read any exported preset without
 * changing the strict default `decodeLatticeFrame(rgba, w, h)` contract.
 */
export const ALL_DECODER_PALETTES: readonly (readonly string[])[] = [
  "cmyk",
  ...(Object.keys(PALETTE_PRESETS) as ExtensivePaletteId[]).filter(
    (id) => id !== "classic" && id !== "cmyk",
  ),
].map((id) => decoderPaletteFor(id as ExtensivePaletteId));

const FIELD_NAMES: Record<number, string> = {
  3: "Triangle",
  4: "Square",
  5: "Pentagon",
  6: "Hexagon",
  7: "Heptagon",
  8: "Octagon",
  9: "Nonagon",
  10: "Decagon",
  11: "Hendecagon",
  12: "Dodecagon",
};

export const FIELD_OPTIONS: readonly { value: string; label: string; field: HexField }[] = [
  { value: "rect", label: "Rectangle", field: "rect" },
  { value: "circle", label: "Circle", field: "circle" },
  ...[3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((sides) => ({
    value: String(sides),
    label: `${FIELD_NAMES[sides]} · ${sides} sides`,
    field: sides,
  })),
];

export function fieldLabel(field: HexField): string {
  if (field === "rect") return "Rectangle";
  if (field === "circle") return "Circle";
  return FIELD_NAMES[field] ?? `${field}-gon`;
}

export function fieldValue(field: HexField): string {
  return String(field);
}

export function parseField(value: string): HexField {
  if (value === "rect" || value === "circle") return value;
  const n = Number(value);
  return Number.isFinite(n) ? n : "rect";
}

export interface SymbolResult {
  readonly svg: string;
  readonly cells: CellGeometry;
  readonly rows: number;
  readonly cols: number;
  readonly version: number;
  readonly usedCells: number;
  readonly payloadBytes: number;
  readonly capacityBytes: number;
  readonly cellScale: number;
}

/** Scales module size down smoothly from 1.00 to 0.45 as payload grows. */
export function dynamicCellScale(payloadBytes: number): number {
  const raw = 1 - Math.max(0, payloadBytes - 40) / 2100;
  return Number(Math.max(0.45, Math.min(1, raw)).toFixed(2));
}

export function paletteFor(
  config: Pick<SymbolConfig, "colours" | "palettePreset" | "customPalette">,
): readonly string[] {
  if (config.customPalette && config.customPalette.length >= config.colours) {
    return config.customPalette.slice(0, config.colours);
  }
  if (config.palettePreset in EXTRA_PALETTES) {
    const extra = EXTRA_PALETTES[config.palettePreset as keyof typeof EXTRA_PALETTES];
    const palette = extra[config.colours];
    if (palette) return palette;
  }
  return getLatticePalette(config.colours, config.palettePreset as LatticePalettePresetId);
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "").trim();
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean.padEnd(6, "0").slice(0, 6);
  const num = Number.parseInt(full, 16);
  if (!Number.isFinite(num)) return [0, 0, 0];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

export function rgbDistance(a: string, b: string): number {
  const [ar, ag, ab] = parseHexRgb(a);
  const [br, bg, bb] = parseHexRgb(b);
  return Math.hypot(ar - br, ag - bg, ab - bb);
}

/** RGB distance below which two palette colours read as the same. */
export const SIMILARITY_DISTANCE = 34;

export interface ColorWarningSummary {
  readonly duplicateIndices: ReadonlySet<number>;
  readonly messages: readonly string[];
  readonly finderBgWarning: string | null;
}

export function findColorWarnings(
  palette: readonly string[],
  finderColor: string,
  background: string,
): ColorWarningSummary {
  const duplicateIndices = new Set<number>();
  const messages: string[] = [];
  for (let i = 0; i < palette.length; i++) {
    for (let j = i + 1; j < palette.length; j++) {
      const a = palette[i].toUpperCase();
      const b = palette[j].toUpperCase();
      if (a === b) {
        duplicateIndices.add(i);
        duplicateIndices.add(j);
        messages.push(`Slot ${i + 1} and Slot ${j + 1} use the same colour (${a}).`);
      } else if (rgbDistance(a, b) < SIMILARITY_DISTANCE) {
        duplicateIndices.add(i);
        duplicateIndices.add(j);
        messages.push(`Slot ${i + 1} (${a}) and Slot ${j + 1} (${b}) are too close to separate cleanly.`);
      }
    }
  }
  let finderBgWarning: string | null = null;
  if (finderColor.toUpperCase() === background.toUpperCase()) {
    finderBgWarning = `Finder ink and Background are both ${finderColor.toUpperCase()}.`;
  } else if (rgbDistance(finderColor, background) < 48) {
    finderBgWarning = "Finder ink and Background have very low contrast.";
  }
  return { duplicateIndices, messages, finderBgWarning };
}

export interface SymbolOutcome {
  readonly result: SymbolResult | null;
  readonly error: string | null;
  readonly fallback: boolean;
}

/**
 * Only an invalid custom palette falls back; the retry keeps payload, version
 * and geometry. Derived grids (fixed versions, shaped, custom) grow to fit in
 * resolveExplicitGrid; capacity errors remain only past the maximum grid.
 */
export function encodeSymbolOutcome(config: SymbolConfig): SymbolOutcome {
  try {
    return { result: encodeSymbol(config), error: null, fallback: false };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Encoding failed.";
    if (!(error instanceof PaletteError)) {
      return { result: null, error: message, fallback: false };
    }
    try {
      return {
        result: encodeSymbol({ ...config, customPalette: undefined }),
        error: message,
        fallback: true,
      };
    } catch {
      return { result: null, error: message, fallback: false };
    }
  }
}

/**
 * Returns the exact palette bit-index order used by the encoder and Studio
 * inline verifier. Preserves the user's palette order so nudged presets
 * (e.g. `#FFFFFF` -> `#FFFFF1`) remain compatible with built-in preset
 * fallbacks even when image metadata is stripped (screenshots, JPG, clipboard).
 */
export function encodedPaletteFor(
  config: Pick<SymbolConfig, "colours" | "palettePreset" | "customPalette">,
): readonly string[] {
  const resolved = paletteFor(config);
  return config.customPalette?.length ? sortPaletteHexCanonical(resolved) : resolved;
}

export function encodeSymbol(config: SymbolConfig): SymbolResult {
  const bits = bitsForColours(config.colours);
  const pattern: ModulePattern = config.pattern ?? config.cells ?? "hex";
  const hasUserCustomPalette = Boolean(config.customPalette?.length);
  const isCustomOrExtra =
    hasUserCustomPalette || config.palettePreset in EXTRA_PALETTES;
  const presetForCodec: LatticePalettePresetId =
    config.palettePreset in LATTICE_PALETTE_PRESETS
      ? (config.palettePreset as LatticePalettePresetId)
      : "classic";
  const exportedPalette = encodedPaletteFor(config);
  const customPalette = isCustomOrExtra ? exportedPalette : undefined;

  const resolvedStyle: LatticeCellStyle =
    config.cellRadius > 0 || config.cellStyle === "rounded" ? "rounded" : "sharp";
  const baseStyle = {
    pixelSize: 1400,
    background: config.background,
    finderColor: config.finderColor,
    cellStyle: resolvedStyle,
    cellGap: config.cellGap ?? 0,
    cellRadius: config.cellRadius,
    finderShape: config.finderShape,
    logo: config.logo && (config.ecLevel === "Q" || config.ecLevel === "H") ? config.logo : "",
  };
  const requestedScale = config.autoCellScale ? undefined : config.cellScale;
  const dualChannel = Boolean(config.dualChannel);
  const capBits = bits + (dualChannel ? 1 : 0);
  const resolveScale = (payloadBytes: number) =>
    config.version !== undefined
      ? 1
      : config.autoCellScale
        ? dynamicCellScale(payloadBytes)
        : config.cellScale;

  const hasCustomGrid =
    config.version === undefined &&
    (config.customRows !== undefined || config.customCols !== undefined);
  const payloadBytes = preparedPayloadBytes(config.text);
  // Shaped/custom grids are derived, not pinned: grow until the payload fits
  // instead of a dead-end capacity error (e.g. 1 byte in hex 18x16, whose
  // capacity is 0 at 2 colours/M or 4 colours/H on a shaped field).
  const growToFit = (
    geometry: CellGeometry,
    grid: { readonly rows: number; readonly cols: number },
  ) => {
    const maxRows = geometry === "triangle" ? 64 : 128;
    let rows = Math.min(maxRows, grid.rows);
    let cols = Math.min(128, grid.cols);
    while (
      latticeCapacity(
        rows,
        cols,
        capBits,
        config.ecLevel,
        fieldCellCount(geometry, rows, cols, config.field),
      ) < payloadBytes &&
      (rows < maxRows || cols < 128)
    ) {
      rows = Math.min(maxRows, rows + 2);
      cols = Math.min(128, cols + 2);
    }
    return { rows, cols };
  };
  const resolveExplicitGrid = (
    geometry: CellGeometry,
    fallbackRows: number,
    fallbackCols: number,
  ) => {
    if (config.version !== undefined && config.field !== "rect") {
      return growToFit(geometry, shapedVersionGrid(geometry, config.version));
    }
    if (config.version !== undefined) {
      const versions =
        geometry === "hex" ? HEX_VERSIONS : geometry === "square" ? SQUARE_VERSIONS : TRIANGLE_VERSIONS;
      const base = versions.find((v) => v.version === config.version) ?? versions[0];
      const grown = growToFit(geometry, base);
      // Unchanged dims keep the encoder version path (and its header version).
      return grown.rows === base.rows && grown.cols === base.cols ? undefined : grown;
    }
    if (!hasCustomGrid) return undefined;
    if (config.field !== "rect") {
      const logicalSize =
        geometry === "hex"
          ? (config.customCols ?? config.customRows ?? fallbackCols)
          : (config.customRows ?? config.customCols ?? fallbackRows);
      return growToFit(geometry, shapedSquareGridFor(geometry, logicalSize));
    }
    const maxRows = geometry === "triangle" ? 64 : 128;
    const rows = Math.min(maxRows, config.customRows ?? fallbackRows);
    let cols = Math.min(128, config.customCols ?? fallbackCols);
    if (geometry === "triangle" && cols % 2 !== 0) {
      cols = Math.max(4, cols - 1);
    }
    return growToFit(geometry, { rows, cols });
  };

  if (pattern === "triangle") {
    const customGrid = resolveExplicitGrid("triangle", TRIANGLE_VERSIONS[2].rows, TRIANGLE_VERSIONS[2].cols);
    const code = encodeTriangleBarcode(config.text, {
      colours: config.colours,
      ecLevel: config.ecLevel,
      field: config.field,
      version: customGrid ? undefined : config.version,
      palettePreset: presetForCodec,
      customPalette,
      preservePaletteOrder: !hasUserCustomPalette,
      cellScale: requestedScale,
      dualChannel,
      ...customGrid,
    });
    const cellScale = resolveScale(code.payloadBytes);
    const usedCells =
      config.field === "rect"
        ? code.rows * code.cols
        : triangleFieldMask(code.rows, code.cols, config.field).reduce((a, b) => a + b, 0);
    return {
      svg: embedPaletteInSvg(
        renderTriangleBarcodeSvg(code, { ...baseStyle, cellScale: 1 }),
        code.palette,
      ),
      cells: "triangle",
      rows: code.rows,
      cols: code.cols,
      version: config.version ?? code.version,
      usedCells,
      payloadBytes: code.payloadBytes,
      capacityBytes: latticeCapacity(code.rows, code.cols, capBits, config.ecLevel, usedCells),
      cellScale,
    };
  }

  if (pattern === "hex") {
    const customGrid = resolveExplicitGrid("hex", HEX_VERSIONS[2].rows, HEX_VERSIONS[2].cols);
    const code = encodeHexBarcode(config.text, {
      colours: config.colours,
      ecLevel: config.ecLevel,
      field: config.field,
      version: customGrid ? undefined : config.version,
      palettePreset: presetForCodec,
      customPalette,
      preservePaletteOrder: !hasUserCustomPalette,
      cellScale: requestedScale,
      dualChannel,
      ...customGrid,
    });
    const cellScale = resolveScale(code.payloadBytes);
    const usedCells = hexFieldCells(code.rows, code.cols, config.field);
    return {
      svg: embedPaletteInSvg(
        renderHexBarcodeSvg(code, { ...baseStyle, cellScale: 1 }),
        code.palette,
      ),
      cells: "hex",
      rows: code.rows,
      cols: code.cols,
      version: config.version ?? code.version,
      usedCells,
      payloadBytes: code.payloadBytes,
      capacityBytes: latticeCapacity(code.rows, code.cols, capBits, config.ecLevel, usedCells),
      cellScale,
    };
  }

  const cellShape = pattern === "square" ? undefined : pattern;
  const isPocketPattern =
    pattern === "dot" ||
    pattern === "octagon" ||
    pattern === "diamond" ||
    pattern === "star" ||
    pattern === "cross";
  const interstitial = Boolean(config.interstitial) && isPocketPattern;
  const customGrid = resolveExplicitGrid("square", SQUARE_VERSIONS[2].rows, SQUARE_VERSIONS[2].cols);
  const code = encodeSquareBarcode(config.text, {
    colours: config.colours,
    ecLevel: config.ecLevel,
    field: config.field,
    version: customGrid ? undefined : config.version,
    palettePreset: presetForCodec,
    customPalette,
    preservePaletteOrder: !hasUserCustomPalette,
    cellScale: requestedScale,
    dualChannel,
    interstitial,
    ...customGrid,
  });
  const cellScale = resolveScale(code.payloadBytes);
  const usedCells = squareTotalCells(code.rows, code.cols, config.field, interstitial);
  return {
    svg: embedPaletteInSvg(
      renderSquareBarcodeSvg(code, { ...baseStyle, cellScale: 1, cellShape }),
      code.palette,
    ),
    cells: "square",
    rows: code.rows,
    cols: code.cols,
    version: config.version ?? code.version,
    usedCells,
    payloadBytes: code.payloadBytes,
    capacityBytes: latticeCapacity(code.rows, code.cols, capBits, config.ecLevel, usedCells),
    cellScale,
  };
}

export interface VersionCapacity {
  readonly version: number;
  readonly rows: number;
  readonly cols: number;
  readonly cells: number;
  readonly bytes: Record<LatticeEcLevel, number>;
}

export function versionCapacities(
  geometry: CellGeometry,
  colours: LatticeColours,
  field: HexField = "rect",
  options: { readonly dualChannel?: boolean; readonly interstitial?: boolean } = {},
): readonly VersionCapacity[] {
  const bits = bitsForColours(colours) + (options.dualChannel ? 1 : 0);
  const versions =
    geometry === "hex" ? HEX_VERSIONS : geometry === "square" ? SQUARE_VERSIONS : TRIANGLE_VERSIONS;
  return versions.map((version) => {
    const dims = field === "rect" ? version : shapedVersionGrid(geometry, version.version);
    const cells =
      geometry === "square" && options.interstitial
        ? squareTotalCells(dims.rows, dims.cols, field, true)
        : fieldCellCount(geometry, dims.rows, dims.cols, field);
    return {
      version: version.version,
      rows: dims.rows,
      cols: dims.cols,
      cells,
      bytes: {
        L: latticeCapacity(dims.rows, dims.cols, bits, "L", cells),
        M: latticeCapacity(dims.rows, dims.cols, bits, "M", cells),
        Q: latticeCapacity(dims.rows, dims.cols, bits, "Q", cells),
        H: latticeCapacity(dims.rows, dims.cols, bits, "H", cells),
      },
    };
  });
}

export const VERSION_SUMMARY = [
  `hex ${HEX_VERSIONS.map((v) => `${v.rows}×${v.cols}`).join(" · ")}`,
  `triangle ${TRIANGLE_VERSIONS.map((v) => `${v.rows}×${v.cols}`).join(" · ")}`,
  `square ${SQUARE_VERSIONS.map((v) => `${v.rows}×${v.cols}`).join(" · ")}`,
].join(" · ");

export const FIELD_COST_SHAPES: readonly HexField[] = [
  "rect",
  "circle",
  3,
  4,
  5,
  6,
  7,
  8,
  9,
  10,
  11,
  12,
];

export interface FieldCost {
  readonly field: HexField;
  readonly label: string;
  readonly cells: number;
  readonly bytesM: number;
}

export function fieldCosts(
  rows: number,
  cols: number,
  colours: LatticeColours,
  dualChannel = false,
): readonly FieldCost[] {
  const bits = bitsForColours(colours) + (dualChannel ? 1 : 0);
  return FIELD_COST_SHAPES.map((field) => {
    const cells = hexFieldCells(rows, cols, field);
    return {
      field,
      label: fieldLabel(field),
      cells,
      bytesM: latticeCapacity(rows, cols, bits, "M", cells),
    };
  });
}

export interface RgbaFrame {
  readonly rgba: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
  readonly palette?: readonly string[];
}

function drawToFrame(
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  maxSide: number,
): RgbaFrame {
  const scale = Math.min(1, maxSide / Math.max(sourceWidth, sourceHeight));
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("2D canvas is unavailable");
  // Undrawn pixels read back as black; a transparent symbol must sit on white.
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  context.drawImage(source, 0, 0, width, height);
  const data = context.getImageData(0, 0, width, height);
  return { rgba: data.data, width, height };
}

function findAscii(bytes: Uint8Array, needle: string, from = 0): number {
  const len = needle.length;
  const end = bytes.length - len;
  for (let i = from; i <= end; i++) {
    let ok = true;
    for (let j = 0; j < len; j++) {
      if (bytes[i + j] !== needle.charCodeAt(j)) {
        ok = false;
        break;
      }
    }
    if (ok) return i;
  }
  return -1;
}

function parsePdfImageObject(bytes: Uint8Array, objectId: number): {
  readonly width: number;
  readonly height: number;
  readonly smaskId: number | null;
  readonly stream: Uint8Array;
} | null {
  const marker = `${objectId} 0 obj`;
  const start = findAscii(bytes, marker);
  if (start < 0) return null;
  const endObj = findAscii(bytes, "endobj", start);
  if (endObj < 0) return null;
  const streamKeyword = findAscii(bytes, "stream", start);
  if (streamKeyword < 0 || streamKeyword > endObj) return null;
  const dict = new TextDecoder("latin1").decode(bytes.subarray(start, streamKeyword));
  if (!dict.includes("/FlateDecode")) return null;
  const widthMatch = /\/Width\s+(\d+)/.exec(dict);
  const heightMatch = /\/Height\s+(\d+)/.exec(dict);
  const lengthMatch = /\/Length\s+(\d+)/.exec(dict);
  if (!widthMatch || !heightMatch || !lengthMatch) return null;
  let dataStart = streamKeyword + 6;
  if (bytes[dataStart] === 0x0d && bytes[dataStart + 1] === 0x0a) dataStart += 2;
  else if (bytes[dataStart] === 0x0a || bytes[dataStart] === 0x0d) dataStart += 1;
  const length = Number.parseInt(lengthMatch[1], 10);
  if (!Number.isFinite(length) || dataStart + length > bytes.length) return null;
  const smaskMatch = /\/SMask\s+(\d+)\s+0\s+R/.exec(dict);
  return {
    width: Number.parseInt(widthMatch[1], 10),
    height: Number.parseInt(heightMatch[1], 10),
    smaskId: smaskMatch ? Number.parseInt(smaskMatch[1], 10) : null,
    stream: bytes.subarray(dataStart, dataStart + length),
  };
}

async function inflateBytes(bytes: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("PDF decompression is unavailable in this browser");
  }
  const stream = new Blob([new Uint8Array(bytes)])
    .stream()
    .pipeThrough(new DecompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * Decodes a single-page lossless FlateDecode RGB PDF (with optional DeviceGray
 * `/SMask` alpha mask) produced by `svgToFormat(..., "pdf")`, compositing
 * transparent pixels onto white so the lattice decoder sees clean ink.
 */
export async function decodeCosmacPdfBytes(bytes: Uint8Array): Promise<RgbaFrame> {
  const imageObj = parsePdfImageObject(bytes, 4);
  if (!imageObj) throw new Error("Only COSMAC lossless PDF exports can be decoded directly.");
  const rgb = await inflateBytes(imageObj.stream);
  const pixelCount = imageObj.width * imageObj.height;
  if (rgb.length !== pixelCount * 3) throw new Error("PDF RGB stream size mismatch.");
  let alpha: Uint8Array | null = null;
  if (imageObj.smaskId !== null) {
    const maskObj = parsePdfImageObject(bytes, imageObj.smaskId);
    if (maskObj) {
      const inflated = await inflateBytes(maskObj.stream);
      if (inflated.length === pixelCount) alpha = inflated;
    }
  }
  const rgba = new Uint8ClampedArray(pixelCount * 4);
  for (let i = 0; i < pixelCount; i++) {
    const r = rgb[i * 3];
    const g = rgb[i * 3 + 1];
    const b = rgb[i * 3 + 2];
    const a = alpha ? alpha[i] / 255 : 1;
    const off = i * 4;
    rgba[off] = Math.round(r * a + 255 * (1 - a));
    rgba[off + 1] = Math.round(g * a + 255 * (1 - a));
    rgba[off + 2] = Math.round(b * a + 255 * (1 - a));
    rgba[off + 3] = 255;
  }
  return { rgba, width: imageObj.width, height: imageObj.height };
}

function flattenAndScaleImageData(imageData: ImageData, maxSide: number): RgbaFrame {
  const { width, height, data } = imageData;
  const flattened = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3] / 255;
    flattened[i] = Math.round(data[i] * a + 255 * (1 - a));
    flattened[i + 1] = Math.round(data[i + 1] * a + 255 * (1 - a));
    flattened[i + 2] = Math.round(data[i + 2] * a + 255 * (1 - a));
    flattened[i + 3] = 255;
  }
  if (Math.max(width, height) <= maxSide || typeof document === "undefined") {
    return { rgba: flattened, width, height };
  }
  const srcCanvas = document.createElement("canvas");
  srcCanvas.width = width;
  srcCanvas.height = height;
  const srcCtx = srcCanvas.getContext("2d");
  if (!srcCtx) return { rgba: flattened, width, height };
  srcCtx.putImageData(new ImageData(flattened, width, height), 0, 0);
  return drawToFrame(srcCanvas, width, height, maxSide);
}

function isPdfSignature(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  );
}

function isJxlSignature(bytes: Uint8Array): boolean {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0x0a) return true;
  return (
    bytes.length >= 12 &&
    bytes[0] === 0x00 &&
    bytes[1] === 0x00 &&
    bytes[2] === 0x00 &&
    bytes[3] === 0x0c &&
    bytes[4] === 0x4a &&
    bytes[5] === 0x58 &&
    bytes[6] === 0x4c &&
    bytes[7] === 0x20
  );
}

export const HIGH_RES_DECODE_MAX_SIDE = 2600;

export async function imageFileToFrame(file: File, maxSide = 1400): Promise<RgbaFrame> {
  const name = file.name.toLowerCase();
  const isPdfHint = file.type === "application/pdf" || name.endsWith(".pdf");
  const isJxlHint = file.type === "image/jxl" || name.endsWith(".jxl");
  const isSvgHint = file.type === "image/svg+xml" || name.endsWith(".svg");
  const isPngHint = file.type === "image/png" || name.endsWith(".png");

  let embeddedPalette: readonly string[] | undefined;
  if (isPdfHint || isJxlHint) {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    if (isPdfHint || isPdfSignature(bytes)) {
      const frame = await decodeCosmacPdfBytes(bytes);
      return flattenAndScaleImageData(
        new ImageData(new Uint8ClampedArray(frame.rgba), frame.width, frame.height),
        maxSide,
      );
    }
    if (isJxlHint || isJxlSignature(bytes)) {
      const { default: decodeJxl } = await import("@jsquash/jxl/decode");
      const imageData = await decodeJxl(buffer);
      return flattenAndScaleImageData(imageData, maxSide);
    }
  } else if (isSvgHint) {
    embeddedPalette = extractPaletteFromSvg(await file.text());
  } else if (isPngHint) {
    embeddedPalette = extractPaletteFromPng(new Uint8Array(await file.arrayBuffer()));
  }

  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const frame = drawToFrame(image, image.naturalWidth, image.naturalHeight, maxSide);
    return embeddedPalette ? { ...frame, palette: embeddedPalette } : frame;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function videoToFrame(video: HTMLVideoElement, maxSide = 900): RgbaFrame {
  return drawToFrame(video, video.videoWidth, video.videoHeight, maxSide);
}

export function decodeFrame(
  frame: RgbaFrame,
  rotations: boolean,
  fallbackPalettes?: readonly (readonly string[])[],
): LatticeScanHit | null {
  return decodeLatticeFrame(frame.rgba, frame.width, frame.height, {
    rotations,
    palette: frame.palette,
    fallbackPalettes: frame.palette ? undefined : fallbackPalettes,
  });
}

export function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

async function rasteriseSvg(svg: string, width: number, background?: string): Promise<HTMLCanvasElement> {
  const image = new Image();
  image.src = svgDataUrl(svg);
  await image.decode();
  const height = Math.round((width * image.naturalHeight) / image.naturalWidth);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("2D canvas is unavailable");
  if (background) {
    context.fillStyle = background;
    context.fillRect(0, 0, width, height);
  }
  context.drawImage(image, 0, 0, width, height);
  return canvas;
}

export type ExportImageFormat = "png" | "jxl" | "svg" | "jpg" | "webp" | "pdf";

async function deflateBytes(bytes: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  if (typeof CompressionStream === "undefined") {
    throw new Error("PDF compression is unavailable in this browser");
  }
  const stream = new Blob([new Uint8Array(bytes)])
    .stream()
    .pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * Builds a single-page transparent PDF 1.4 Blob using lossless FlateDecode RGB
 * pixels paired with a DeviceGray alpha soft mask (`/SMask`) at 300 DPI.
 */
export function buildSinglePagePdfFromFlateRgb(
  rgb: Uint8Array,
  alpha: Uint8Array,
  widthPx: number,
  heightPx: number,
  dpi = 300,
): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const ptW = Number(((widthPx / dpi) * 72).toFixed(2));
  const ptH = Number(((heightPx / dpi) * 72).toFixed(2));
  const contentStream = `q ${ptW} 0 0 ${ptH} 0 0 cm /Im0 Do Q`;
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [0];
  let length = 0;

  const push = (data: Uint8Array | string) => {
    const bytes = typeof data === "string" ? encoder.encode(data) : data;
    chunks.push(bytes);
    length += bytes.length;
  };
  const startObj = (id: number) => {
    offsets[id] = length;
    push(`${id} 0 obj\n`);
  };
  const endObj = () => push("\nendobj\n");

  push("%PDF-1.4\n%\xFF\xFF\xFF\xFF\n");
  startObj(1);
  push("<< /Type /Catalog /Pages 2 0 R >>");
  endObj();
  startObj(2);
  push("<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  endObj();
  startObj(3);
  push(
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${ptW} ${ptH}] /Group << /Type /Group /S /Transparency /CS /DeviceRGB >> /Resources << /XObject << /Im0 4 0 R >> >> /Contents 6 0 R >>`,
  );
  endObj();
  startObj(4);
  push(
    `<< /Type /XObject /Subtype /Image /Width ${widthPx} /Height ${heightPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /SMask 5 0 R /Length ${rgb.length} >>\nstream\n`,
  );
  push(rgb);
  push("\nendstream");
  endObj();
  startObj(5);
  push(
    `<< /Type /XObject /Subtype /Image /Width ${widthPx} /Height ${heightPx} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${alpha.length} >>\nstream\n`,
  );
  push(alpha);
  push("\nendstream");
  endObj();
  startObj(6);
  push(`<< /Length ${contentStream.length} >>\nstream\n${contentStream}\nendstream`);
  endObj();

  const xrefOffset = length;
  push(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  for (let i = 1; i < offsets.length; i += 1) {
    push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  }
  push(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  const out = new Uint8Array(new ArrayBuffer(length));
  let pos = 0;
  for (const chunk of chunks) {
    out.set(chunk, pos);
    pos += chunk.length;
  }
  return out;
}

export async function svgToPng(svg: string, width: number): Promise<Blob> {
  return svgToFormat(svg, "png", width);
}

export async function svgToFormat(
  svg: string,
  format: Exclude<ExportImageFormat, "svg">,
  width: number,
  background = "#FFFFFF",
): Promise<Blob> {
  if (format === "pdf") {
    const canvas = await rasteriseSvg(svg, width);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("2D canvas is unavailable");
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    const pixelCount = canvas.width * canvas.height;
    const rgb = new Uint8Array(pixelCount * 3);
    const alpha = new Uint8Array(pixelCount);
    let rIdx = 0;
    for (let i = 0, aIdx = 0; i < pixels.length; i += 4, aIdx += 1) {
      rgb[rIdx++] = pixels[i];
      rgb[rIdx++] = pixels[i + 1];
      rgb[rIdx++] = pixels[i + 2];
      alpha[aIdx] = pixels[i + 3];
    }
    const [rgbDeflated, alphaDeflated] = await Promise.all([
      deflateBytes(rgb),
      deflateBytes(alpha),
    ]);
    const pdfBytes = buildSinglePagePdfFromFlateRgb(
      rgbDeflated,
      alphaDeflated,
      canvas.width,
      canvas.height,
    );
    return new Blob([pdfBytes], { type: "application/pdf" });
  }
  if (format === "jxl") {
    const canvas = await rasteriseSvg(svg, width);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("2D canvas is unavailable");
    const { encode } = await import("@jsquash/jxl");
    const buffer = await encode(context.getImageData(0, 0, canvas.width, canvas.height), {
      quality: 92,
    });
    return new Blob([new Uint8Array(buffer)], { type: "image/jxl" });
  }
  const mimeMap: Record<Exclude<ExportImageFormat, "svg" | "jxl" | "pdf">, { mime: string; quality?: number }> = {
    png: { mime: "image/png" },
    jpg: { mime: "image/jpeg", quality: 0.94 },
    webp: { mime: "image/webp", quality: 0.94 },
  };
  const { mime, quality } = mimeMap[format];
  const embeddedPalette = format === "png" ? extractPaletteFromSvg(svg) : undefined;
  const canvas = await rasteriseSvg(svg, width, format === "jpg" ? background : undefined);
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error(`${format.toUpperCase()} export failed`));
          return;
        }
        if (!embeddedPalette) {
          resolve(blob);
          return;
        }
        void blob
          .arrayBuffer()
          .then((buffer) => {
            const withMeta = embedPaletteInPng(new Uint8Array(buffer), embeddedPalette);
            resolve(new Blob([new Uint8Array(withMeta)], { type: "image/png" }));
          })
          .catch(() => resolve(blob));
      },
      mime,
      quality,
    );
  });
}

/** Pixels for the decoder; the plate colour fills any transparent padding. */
export async function svgToImageData(
  svg: string,
  background: string,
  width: number,
): Promise<{ rgba: Uint8ClampedArray; width: number; height: number }> {
  const canvas = await rasteriseSvg(svg, width, background);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("2D canvas is unavailable");
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  return { rgba: data, width: canvas.width, height: canvas.height };
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export const SPEC_CONSTANTS = {
  magic: MAGIC,
  magicCompressed: MAGIC_COMPRESSED,
  magicDual: MAGIC_DUAL,
  magicInterstitial: MAGIC_INTERSTITIAL,
  magicMax: MAGIC_MAX,
  headerBytes: 8,
  maxCodeword: MAX_CODEWORD,
  maxItems: 10,
  ecBytes: EC_BYTES,
  ecLevels: EC_LEVELS,
  palettes: LATTICE_PALETTES,
  presetCount: Object.keys(PALETTE_PRESETS).length,
  hexV2: HEX_VERSIONS[1],
  maxPayloadBytes: latticeCapacity(128, 128, 4, "L"),
  maxDualPayloadBytes: latticeCapacity(128, 128, 5, "L"),
  maxAbsolutePayloadBytes: latticeCapacity(80, 128, 5, "L", squareTotalCells(80, 128, "rect", true)),
  gfPolynomial: 0x11d,
  crcPolynomial: 0x1021,
} as const;

export type { LatticeScanHit };
