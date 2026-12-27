import {
  MAGIC,
  MAGIC_COMPRESSED,
  MAGIC_DUAL,
  MAGIC_INTERSTITIAL,
  bitsForColours,
  type LatticeColours,
  type LatticeEcLevel,
} from "@/core/shared/lattice";
import { compressPayload } from "@/core/shared/compress";
import {
  MODULE_PATTERNS,
  PALETTE_PRESETS,
  SYMBOL_PROFILES,
  fieldLabel,
  type CellGeometry,
  type ModulePattern,
  type SymbolConfig,
  type SymbolResult,
} from "./cosmac";
import { describePayload, type PayloadEstimate } from "./payloadEstimate";
import { activeCellScale } from "./StudioControls";
import type { ControlTab } from "./Customise";

const EC_DETAIL: Record<LatticeEcLevel, string> = {
  L: "Low · more data",
  M: "Medium · balanced",
  Q: "High · tougher",
  H: "Max · best recovery",
};

export const POCKET_PATTERNS: readonly ModulePattern[] = [
  "dot",
  "octagon",
  "diamond",
  "star",
  "cross",
];

const POCKET_PATTERN_SET = new Set<ModulePattern>(POCKET_PATTERNS);

const PATTERN_GEOMETRY: Record<ModulePattern, CellGeometry> = {
  hex: "hex",
  triangle: "triangle",
  square: "square",
  dot: "square",
  octagon: "square",
  diamond: "square",
  star: "square",
  squircle: "square",
  cross: "square",
};

export function geometryForPattern(pattern: ModulePattern): CellGeometry {
  return PATTERN_GEOMETRY[pattern];
}

export function supportsPockets(pattern: ModulePattern): boolean {
  return POCKET_PATTERN_SET.has(pattern);
}

const FLAG_OFFSET = {
  compressed: MAGIC_COMPRESSED - MAGIC,
  dualChannel: MAGIC_DUAL - MAGIC,
  interstitial: MAGIC_INTERSTITIAL - MAGIC,
} as const;

export interface MagicFlagState {
  readonly compressed?: boolean;
  readonly dualChannel?: boolean;
  readonly interstitial?: boolean;
}

export function magicByteFor(flags: MagicFlagState): number {
  return (
    MAGIC +
    (flags.compressed ? FLAG_OFFSET.compressed : 0) +
    (flags.dualChannel ? FLAG_OFFSET.dualChannel : 0) +
    (flags.interstitial ? FLAG_OFFSET.interstitial : 0)
  );
}

export function formatMagicByte(value: number): string {
  return `0x${value.toString(16).toUpperCase().padStart(2, "0")}`;
}

export type StudioTourStepId =
  | "content"
  | "style"
  | "colours"
  | "tune"
  | "density"
  | "boosters"
  | "preview"
  | "verify"
  | "readout"
  | "export";

export type StudioTourTarget = StudioTourStepId;

export interface WalkthroughStat {
  readonly label: string;
  readonly value: string;
  readonly note?: string;
}

export interface StudioTourStep {
  readonly id: StudioTourStepId;
  readonly target: StudioTourTarget;
  readonly index: string;
  readonly tab?: ControlTab;
  readonly title: string;
  readonly body: string;
  readonly prompt: string;
  readonly stats: readonly WalkthroughStat[];
}

export interface StudioTourInput {
  readonly config: SymbolConfig;
  readonly result: SymbolResult | null;
}

function fmt(value: number): string {
  return value.toLocaleString("en-US");
}

function bitLabel(bits: number): string {
  return `${bits} ${bits === 1 ? "bit" : "bits"}`;
}

function paletteLabel(config: SymbolConfig): string {
  if (config.customPalette && config.customPalette.length >= config.colours) return "Custom";
  return PALETTE_PRESETS[config.palettePreset]?.label ?? "Custom";
}

export function buildStudioTour(input: StudioTourInput): readonly StudioTourStep[] {
  const { config, result } = input;
  const rawBytes = new TextEncoder().encode(config.text);
  const byteCount = rawBytes.length;
  const compressed = compressPayload(rawBytes).compressed;
  const activePattern: ModulePattern = config.pattern ?? config.cells ?? "hex";
  const geometry = geometryForPattern(activePattern);
  const patternMeta = MODULE_PATTERNS.find((item) => item.id === activePattern);
  const colours = config.colours as LatticeColours;
  const baseBits = bitsForColours(colours);
  const activeBits = baseBits + (config.dualChannel ? 1 : 0);
  const versionLabel = config.version !== undefined ? `v${config.version}` : "Auto";
  const shapeLabel = fieldLabel(config.field);
  const displayedCellScale = activeCellScale(config, result);
  const activeProfile =
    SYMBOL_PROFILES.find(
      (profile) =>
        profile.values.colours === config.colours &&
        profile.values.ecLevel === config.ecLevel &&
        Boolean(profile.values.dualChannel) === Boolean(config.dualChannel) &&
        Boolean(profile.values.interstitial) === Boolean(config.interstitial),
    ) ?? null;
  const palette = paletteLabel(config);
  const ecDetail = EC_DETAIL[config.ecLevel] ?? "Error correction";
  const payloadEstimate: PayloadEstimate | null = result
    ? describePayload(result.capacityBytes)
    : null;
  const loadPercent =
    result && result.capacityBytes > 0
      ? Math.max(2, Math.min(100, Math.round((result.payloadBytes / result.capacityBytes) * 100)))
      : 0;

  const gridValue = result ? `${result.rows}×${result.cols}` : "—";
  const payloadValue = result ? `${fmt(result.payloadBytes)} bytes` : "—";

  return [
    {
      id: "content",
      target: "content",
      tab: "style",
      index: "01",
      title: "Add your content",
      body: "Type a link, note, or contact card. Your symbol updates instantly as you type.",
      prompt: "Edit the text and watch the preview change.",
      stats: [
        { label: "Input", value: `${fmt(byteCount)} bytes` },
        { label: "Encoded", value: payloadValue, note: compressed ? "Compressed" : "Raw" },
        { label: "Used", value: result ? `${loadPercent}%` : "—" },
      ],
    },
    {
      id: "style",
      target: "style",
      tab: "style",
      index: "02",
      title: "Pick a shape",
      body: "Choose a quick preset, frame outline, and dot pattern to fit your design.",
      prompt: "Try Circle or Triangle, then switch the dot pattern.",
      stats: [
        { label: "Preset", value: activeProfile?.label ?? "Custom" },
        { label: "Shape", value: shapeLabel },
        { label: "Pattern", value: patternMeta?.label ?? activePattern, note: geometry },
      ],
    },
    {
      id: "colours",
      target: "colours",
      tab: "colour",
      index: "03",
      title: "Choose colours",
      body: "More colours pack more data into each cell. Strong contrast scans best.",
      prompt: "Switch between 8 and 16 colours or pick another palette.",
      stats: [
        { label: "Colours", value: `${config.colours}`, note: `${bitLabel(activeBits)}/cell` },
        { label: "Palette", value: palette },
        { label: "Base depth", value: bitLabel(baseBits) },
      ],
    },
    {
      id: "tune",
      target: "tune",
      tab: "tune",
      index: "04",
      title: "Balance size & safety",
      body: "Higher error correction recovers more damage. Auto version sizes the grid for you.",
      prompt: "Switch the error correction level to see the grid adjust.",
      stats: [
        { label: "Error correction", value: config.ecLevel, note: ecDetail },
        { label: "Version", value: versionLabel },
        { label: "Density", value: displayedCellScale.toFixed(2) },
      ],
    },
    {
      id: "verify",
      target: "verify",
      index: "05",
      title: "Live scan check",
      body: "Your browser scans the rendered symbol after every edit — nothing is uploaded.",
      prompt: "Tweak any setting and watch the check re-run.",
      stats: [
        { label: "Check", value: "Local in browser" },
        { label: "Grid", value: gridValue },
        {
          label: "Estimate",
          value: payloadEstimate ? `~${fmt(payloadEstimate.rawChars)} chars` : "—",
        },
      ],
    },
    {
      id: "export",
      target: "export",
      index: "06",
      title: "Export & share",
      body: "Save as SVG, PNG, JPG, WebP, JXL, or PDF. Copy or share straight from the panel.",
      prompt: "Open Export and pick SVG for vector or PNG for sharing.",
      stats: [
        { label: "Vector", value: "SVG" },
        { label: "Images", value: "PNG · JPG · WebP · JXL · PDF" },
        { label: "Status", value: result ? "Ready" : "Unavailable" },
      ],
    },
  ];
}
