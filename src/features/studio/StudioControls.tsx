import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  Check,
  ChevronDown,
  Copy,
  Download,
  Grip,
  Hexagon,
  Layers,
  LayoutGrid,
  Link2,
  Maximize2,
  Palette,
  Pipette,
  Scale,
  Scan,
  Share2,
  ShieldCheck,
  SlidersHorizontal,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { MiniColorSwatch } from "./MiniColorPicker";
import { SelectMenu } from "./SelectMenu";
import {
  CUSTOM_GRID_COLS,
  CUSTOM_GRID_ROWS,
  FIELD_OPTIONS,
  MODULE_PATTERNS,
  PALETTE_PRESETS,
  SYMBOL_PROFILES,
  downloadBlob,
  dynamicCellScale,
  fieldValue,
  findColorWarnings,
  paletteFor,
  parseField,
  shapedSquareGridFor,
  svgToFormat,
  svgToPng,
  type ExportImageFormat,
  type ExtensivePaletteId,
  type ModulePattern,
  type SymbolConfig,
  type SymbolResult,
} from "./cosmac";
import {
  bitsForColours,
  fieldCellCount,
  latticeCapacity,
  preparedPayloadBytes,
  type LatticeEcLevel,
  type LatticeFinderShape,
} from "@/core/shared/lattice";
import { squareTotalCells } from "@/core/shared/square";

export type Patch = (partial: Partial<SymbolConfig>) => void;

const EC_LEVELS: readonly { id: LatticeEcLevel; label: string; detail: string }[] = [
  { id: "L", label: "L", detail: "Low · more data" },
  { id: "M", label: "M", detail: "Medium · balanced" },
  { id: "Q", label: "Q", detail: "High · tougher" },
  { id: "H", label: "H", detail: "Max · best recovery" },
];

const PROFILE_SHORT_NOTES: Record<string, string> = {
  reliable: "4 colours · largest cells · easiest to scan.",
  balanced: "8 colours · everyday balance of size & margin.",
  maximum: "16 colours · dual-channel · packs the most data.",
};

const CUSTOM_PALETTE_VALUE = "__custom";
const PALETTE_OPTIONS = (Object.keys(PALETTE_PRESETS) as ExtensivePaletteId[]).map((id) => ({
  value: id,
  label: PALETTE_PRESETS[id].label,
}));
const SAFE_DENSITY_CELL_SCALE = 0.6;
const DENSITY_SLIDER_MAX = 0.55;
const DENSITY_SNAP_THRESHOLD = 0.03;
const SAFE_DENSITY_SLIDER_VALUE = Number((1 - SAFE_DENSITY_CELL_SCALE).toFixed(2));
const SAFE_DENSITY_RATIO = SAFE_DENSITY_SLIDER_VALUE / DENSITY_SLIDER_MAX;

export type StudioIconName =
  | "style"
  | "palette"
  | "sliders"
  | "content"
  | "shield"
  | "balanced"
  | "zap"
  | "frame"
  | "grid"
  | "swatch"
  | "resize"
  | "corner"
  | "layers";

const STUDIO_ICON_MAP: Record<StudioIconName, LucideIcon> = {
  style: LayoutGrid,
  palette: Palette,
  sliders: SlidersHorizontal,
  content: Link2,
  shield: ShieldCheck,
  balanced: Scale,
  zap: Zap,
  frame: Hexagon,
  grid: Grip,
  swatch: Pipette,
  resize: Maximize2,
  corner: Scan,
  layers: Layers,
};

export function StudioIcon({
  name,
  className = "cs-icon",
  size = 14,
}: {
  name: StudioIconName;
  className?: string;
  size?: number;
}) {
  const Icon = STUDIO_ICON_MAP[name];
  return (
    <Icon
      className={className}
      size={size}
      strokeWidth={1.8}
      aria-hidden="true"
    />
  );
}

const FRAME_SHAPES: readonly {
  value: string;
  label: string;
  sidesLabel: string;
  sides: number | "rect" | "circle";
}[] = [
  { value: "3", label: "Tri", sidesLabel: "3", sides: 3 },
  { value: "4", label: "Square", sidesLabel: "4", sides: 4 },
  { value: "rect", label: "Rect", sidesLabel: "4", sides: "rect" },
  { value: "5", label: "Pent", sidesLabel: "5", sides: 5 },
  { value: "6", label: "Hex", sidesLabel: "6", sides: 6 },
  { value: "7", label: "Hept", sidesLabel: "7", sides: 7 },
  { value: "8", label: "Oct", sidesLabel: "8", sides: 8 },
  { value: "9", label: "Non", sidesLabel: "9", sides: 9 },
  { value: "10", label: "Dec", sidesLabel: "10", sides: 10 },
  { value: "11", label: "11-gon", sidesLabel: "11", sides: 11 },
  { value: "12", label: "12-gon", sidesLabel: "12", sides: 12 },
  { value: "circle", label: "Circle", sidesLabel: "∞", sides: "circle" },
];

function regularPolygonPoints(sides: number, cx = 10, cy = 10, r = 7.2): string {
  const start = sides % 2 === 0 ? -Math.PI / 2 + Math.PI / sides : -Math.PI / 2;
  return Array.from({ length: sides }, (_, i) => {
    const angle = start + (i * 2 * Math.PI) / sides;
    const x = cx + r * Math.cos(angle);
    const y = cy + r * Math.sin(angle);
    return `${x.toFixed(2)},${y.toFixed(2)}`;
  }).join(" ");
}

function FrameShapeGlyph({ sides }: { sides: number | "rect" | "circle" }) {
  return (
    <svg
      className="cs-shape-glyph"
      width="24"
      height="24"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {sides === "rect" && <rect x="2.5" y="4.5" width="15" height="11" rx="1.4" />}
      {sides === "circle" && <circle cx="10" cy="10" r="7.2" />}
      {typeof sides === "number" && <polygon points={regularPolygonPoints(sides)} />}
    </svg>
  );
}

function hexPts(cx: number, cy: number, r = 3.9): string {
  const hw = r * Math.cos(Math.PI / 6);
  const hh = r * 0.5;
  return `${cx},${(cy - r).toFixed(2)} ${(cx + hw).toFixed(2)},${(cy - hh).toFixed(2)} ${(cx + hw).toFixed(2)},${(cy + hh).toFixed(2)} ${cx},${(cy + r).toFixed(2)} ${(cx - hw).toFixed(2)},${(cy + hh).toFixed(2)} ${(cx - hw).toFixed(2)},${(cy - hh).toFixed(2)}`;
}

function octPts(cx: number, cy: number, r = 3.5): string {
  const d = r * 0.414;
  return `${(cx - d).toFixed(2)},${(cy - r).toFixed(2)} ${(cx + d).toFixed(2)},${(cy - r).toFixed(2)} ${(cx + r).toFixed(2)},${(cy - d).toFixed(2)} ${(cx + r).toFixed(2)},${(cy + d).toFixed(2)} ${(cx + d).toFixed(2)},${(cy + r).toFixed(2)} ${(cx - d).toFixed(2)},${(cy + r).toFixed(2)} ${(cx - r).toFixed(2)},${(cy + d).toFixed(2)} ${(cx - r).toFixed(2)},${(cy - d).toFixed(2)}`;
}

function starPath(cx: number, cy: number, r: number): string {
  const k = r * 0.28;
  return `M${cx} ${cy - r}C${cx + k} ${cy - k} ${cx + k} ${cy - k} ${cx + r} ${cy}C${cx + k} ${cy + k} ${cx + k} ${cy + k} ${cx} ${cy + r}C${cx - k} ${cy + k} ${cx - k} ${cy + k} ${cx - r} ${cy}C${cx - k} ${cy - k} ${cx - k} ${cy - k} ${cx} ${cy - r}Z`;
}

function squirclePath(cx: number, cy: number, r: number): string {
  const c = r * 0.78;
  return `M${cx} ${cy - r}C${cx + c} ${cy - r} ${cx + r} ${cy - c} ${cx + r} ${cy}C${cx + r} ${cy + c} ${cx + c} ${cy + r} ${cx} ${cy + r}C${cx - c} ${cy + r} ${cx - r} ${cy + c} ${cx - r} ${cy}C${cx - r} ${cy - c} ${cx - c} ${cy - r} ${cx} ${cy - r}Z`;
}

function crossPath(cx: number, cy: number, r: number, a: number): string {
  return `M${cx - a} ${cy - r}h${a * 2}v${r - a}h${r - a}v${a * 2}h${-(r - a)}v${r - a}h${-a * 2}v${-(r - a)}h${-(r - a)}v${-a * 2}h${r - a}Z`;
}

function PatternGlyph({ pattern }: { pattern: ModulePattern }) {
  return (
    <svg
      className="cs-pattern-glyph"
      data-pattern={pattern}
      width="24"
      height="24"
      viewBox="0 0 20 20"
      fill="currentColor"
      stroke="currentColor"
      strokeWidth="0.45"
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden="true"
    >
      {pattern === "hex" && (
        <>
          <polygon points={hexPts(10, 6.2)} />
          <polygon points={hexPts(6.0, 13.1)} />
          <polygon points={hexPts(14.0, 13.1)} />
        </>
      )}
      {pattern === "triangle" && (
        <>
          <polygon points="4.5,5.5 7.8,14.5 1.2,14.5" />
          <polygon points="10,14.5 6.7,5.5 13.3,5.5" />
          <polygon points="15.5,5.5 18.8,14.5 12.2,14.5" />
        </>
      )}
      {pattern === "square" && (
        <>
          <rect x="6.9" y="3.1" width="6.2" height="6.2" rx="0.9" />
          <rect x="3.0" y="10.6" width="6.2" height="6.2" rx="0.9" />
          <rect x="10.8" y="10.6" width="6.2" height="6.2" rx="0.9" />
        </>
      )}
      {pattern === "dot" && (
        <>
          <circle cx="10" cy="6.1" r="3.4" />
          <circle cx="6.0" cy="13.0" r="3.4" />
          <circle cx="14.0" cy="13.0" r="3.4" />
        </>
      )}
      {pattern === "octagon" && (
        <>
          <polygon points={octPts(10, 6.1)} />
          <polygon points={octPts(6.0, 13.0)} />
          <polygon points={octPts(14.0, 13.0)} />
        </>
      )}
      {pattern === "diamond" && (
        <>
          <polygon points="10,2.2 13.6,5.8 10,9.4 6.4,5.8" />
          <polygon points="5.8,9.4 9.4,13.0 5.8,16.6 2.2,13.0" />
          <polygon points="14.2,9.4 17.8,13.0 14.2,16.6 10.6,13.0" />
        </>
      )}
      {pattern === "star" && (
        <>
          <path d={starPath(6.8, 7.2, 4.7)} />
          <path d={starPath(13.6, 13.2, 4.2)} />
        </>
      )}
      {pattern === "squircle" && (
        <>
          <path d={squirclePath(10, 6.1, 3.3)} />
          <path d={squirclePath(6.0, 13.0, 3.3)} />
          <path d={squirclePath(14.0, 13.0, 3.3)} />
        </>
      )}
      {pattern === "cross" && (
        <>
          <path d={crossPath(6.8, 7.0, 4.2, 1.5)} />
          <path d={crossPath(13.6, 13.2, 3.8, 1.4)} />
        </>
      )}
    </svg>
  );
}

export function activeCellScale(config: SymbolConfig, result?: SymbolResult | null): number {
  if (config.version !== undefined) return 1;
  const bytes = new TextEncoder().encode(config.text).length;
  return result?.cellScale ?? (config.autoCellScale ? dynamicCellScale(bytes) : config.cellScale);
}

export function StyleControls({
  config,
  patch,
}: {
  config: SymbolConfig;
  patch: Patch;
}) {
  const labelId = useId();
  const profileId = useId();
  const patternId = useId();
  const activePattern: ModulePattern = config.pattern ?? config.cells ?? "hex";
  const activeProfile =
    SYMBOL_PROFILES.find(
      (profile) =>
        profile.values.colours === config.colours &&
        profile.values.ecLevel === config.ecLevel &&
        Boolean(profile.values.dualChannel) === Boolean(config.dualChannel) &&
        Boolean(profile.values.interstitial) === Boolean(config.interstitial),
    )?.id ?? null;

  const profileIcon = (id: string): StudioIconName => {
    if (id === "reliable") return "shield";
    if (id === "maximum") return "zap";
    return "balanced";
  };

  return (
    <div className="console-group" role="group" aria-labelledby={labelId} data-tour="style">
      <div className="field">
        <span className="field-label" id={labelId}>
          <span className="field-label-main">
            <StudioIcon name="style" size={13} />
            Quick preset
          </span>
          {!activeProfile && <span className="field-aside">Custom</span>}
        </span>
        <div className="seg seg-icons" role="group" aria-labelledby={profileId}>
          <span id={profileId} className="visually-hidden">
            Quick preset
          </span>
          {SYMBOL_PROFILES.map((profile) => (
            <button
              key={profile.id}
              type="button"
              aria-pressed={activeProfile === profile.id}
              className={activeProfile === profile.id ? "is-on" : undefined}
              onClick={() => patch(profile.values)}
            >
              <StudioIcon name={profileIcon(profile.id)} size={12} />
              <span>{profile.label}</span>
            </button>
          ))}
        </div>
        <p className="field-hint">
          {activeProfile
            ? PROFILE_SHORT_NOTES[activeProfile]
            : "Custom mix. Pick a preset anytime to reset colours & density."}
        </p>
      </div>

      <div className="field" role="group" aria-label="Frame shape">
        <span className="field-label">
          <span className="field-label-main">
            <StudioIcon name="frame" size={13} />
            Frame shape
          </span>
          <span className="field-aside">
            {FIELD_OPTIONS.find((opt) => opt.value === fieldValue(config.field))?.label ??
              fieldValue(config.field)}
          </span>
        </span>
        <div className="cs-shape-grid">
          {FRAME_SHAPES.map((shape) => {
            const active = fieldValue(config.field) === shape.value;
            return (
              <button
                key={shape.value}
                type="button"
                title={
                  FIELD_OPTIONS.find((opt) => opt.value === shape.value)?.label ?? shape.label
                }
                aria-pressed={active}
                className={active ? "is-on" : undefined}
                onClick={() => patch({ field: parseField(shape.value) })}
              >
                <FrameShapeGlyph sides={shape.sides} />
                <span className="cs-shape-name">{shape.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="field" role="group" aria-labelledby={patternId}>
        <span className="field-label" id={patternId}>
          <span className="field-label-main">
            <StudioIcon name="grid" size={13} />
            Dot pattern
          </span>
          <span className="field-aside">
            {MODULE_PATTERNS.find((item) => item.id === activePattern)?.label}
          </span>
        </span>
        <div className="pattern-grid cs-pattern-grid">
          {MODULE_PATTERNS.map((item) => (
            <button
              key={item.id}
              type="button"
              title={item.note}
              aria-pressed={activePattern === item.id}
              className={activePattern === item.id ? "is-on" : undefined}
              onClick={() =>
                patch({
                  pattern: item.id,
                  cells: item.id === "hex" ? "hex" : item.id === "triangle" ? "triangle" : "square",
                })
              }
            >
              <PatternGlyph pattern={item.id} />
              {item.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export function ColourControls({
  config,
  patch,
  paletteEditor,
}: {
  config: SymbolConfig;
  patch: Patch;
  paletteEditor?: ReactNode;
}) {
  const palette = paletteFor(config);
  const warnings = findColorWarnings(palette, config.finderColor, config.background);
  const hasCustomPalette = Boolean(
    config.customPalette && config.customPalette.length >= config.colours,
  );
  const updatePaletteSlot = (index: number, nextHex: string) => {
    const next = [...palette];
    next[index] = nextHex.toUpperCase();
    patch({ customPalette: next });
  };

  return (
    <div className="console-group" role="group" aria-label="Colour controls" data-tour="colours">
      {!paletteEditor && (
      <div className="field">
        <span className="field-label">
          <span className="field-label-main">
            <StudioIcon name="palette" size={13} />
            Colours per symbol
          </span>
          <span className="field-aside">
            {bitsForColours(config.colours)} bit{config.colours === 2 ? "" : "s"}
          </span>
        </span>
        <div className="seg">
          {([2, 4, 8, 16] as const).map((count) => (
            <button
              key={count}
              type="button"
              aria-pressed={config.colours === count}
              className={config.colours === count ? "is-on" : undefined}
              onClick={() => {
                if (count === config.colours) return;
                patch({ colours: count, customPalette: undefined });
              }}
            >
              {count}
            </button>
          ))}
        </div>
        <p className="field-hint">
          Fewer colours scan easier; more colours pack more data into the same space.
        </p>
      </div>
      )}

      <div className="field">
        <span className="field-label">
          <span className="field-label-main">
            <StudioIcon name="swatch" size={13} />
            Palette preset
          </span>
          {hasCustomPalette && (
            <button
              type="button"
              className="field-reset-btn"
              onClick={() => patch({ customPalette: undefined })}
            >
              Reset
            </button>
          )}
        </span>
        <SelectMenu
          ariaLabel="Palette preset"
          value={hasCustomPalette ? CUSTOM_PALETTE_VALUE : config.palettePreset}
          options={
            hasCustomPalette
              ? [...PALETTE_OPTIONS, { value: CUSTOM_PALETTE_VALUE, label: "Custom", disabled: true }]
              : PALETTE_OPTIONS
          }
          onChange={(next) => {
            if (next === CUSTOM_PALETTE_VALUE) return;
            patch({ palettePreset: next as ExtensivePaletteId, customPalette: undefined });
          }}
        />
      </div>

      {!paletteEditor && (
        <div className="field">
          <span className="field-label">
            <span>Active swatches</span>
            <span className="field-aside">Click to edit</span>
          </span>
          <div className="palette-edit-row" aria-label="Active palette swatches">
            {palette.map((colour, index) => (
              <MiniColorSwatch
                key={index}
                color={colour}
                label={`Palette colour ${index + 1}`}
                hasWarning={warnings.duplicateIndices.has(index)}
                siblings={palette.filter((_, otherIndex) => otherIndex !== index)}
                onChange={(nextHex) => updatePaletteSlot(index, nextHex)}
              />
            ))}
          </div>
        </div>
      )}

      {paletteEditor}

      <div className="field">
        <span className="field-label">Finder corners</span>
        <div className="picker-inline">
          <MiniColorSwatch
            color={config.finderColor}
            label="Finder colour"
            hasWarning={Boolean(warnings.finderBgWarning)}
            onChange={(nextHex) => patch({ finderColor: nextHex })}
          />
          <span className="picker-hex-label">{config.finderColor.toUpperCase()}</span>
        </div>
      </div>

      {!paletteEditor && warnings.messages.length > 0 && (
        <p className="color-warning" role="alert">
          {warnings.messages[0]}
        </p>
      )}
      {warnings.finderBgWarning && (
        <p className="color-warning" role="alert">
          {warnings.finderBgWarning}
        </p>
      )}
    </div>
  );
}

export function TuneControls({
  config,
  patch,
  result,
  activePattern,
}: {
  config: SymbolConfig;
  patch: Patch;
  result?: SymbolResult | null;
  activePattern: ModulePattern;
}) {
  const labelId = useId();
  const ecId = useId();
  const versionId = useId();
  const dualId = useId();
  const interId = useId();
  const displayedCellScale = activeCellScale(config, result);
  const versionLocked = config.version !== undefined;
  const activeGeometry =
    activePattern === "hex" ? "hex" : activePattern === "triangle" ? "triangle" : "square";
  const supportsPockets =
    activePattern === "dot" ||
    activePattern === "octagon" ||
    activePattern === "diamond" ||
    activePattern === "star" ||
    activePattern === "cross";
  const maxCustomRows = activeGeometry === "triangle" ? 64 : 128;
  const activeCustomRows =
    !versionLocked && config.customRows !== undefined
      ? Math.min(config.customRows, maxCustomRows)
      : undefined;
  const activeCustomCols =
    !versionLocked && config.customCols !== undefined
      ? Math.min(config.customCols, 128)
      : undefined;
  const capBits = bitsForColours(config.colours) + (config.dualChannel ? 1 : 0);
  const pocketOn = Boolean(config.interstitial) && supportsPockets;
  const cellCountFor = (rows: number, cols: number) =>
    activeGeometry === "square" && pocketOn
      ? squareTotalCells(rows, cols, config.field, true)
      : fieldCellCount(activeGeometry, rows, cols, config.field);
  const fallbackRows = activeGeometry === "triangle" ? 18 : 20;
  const fallbackCols = activeGeometry === "triangle" ? 66 : 38;
  const fitsOneByte = (rows: number, cols: number) =>
    latticeCapacity(rows, cols, capBits, config.ecLevel, cellCountFor(rows, cols)) >= 1;
  const encodedBytes = preparedPayloadBytes(config.text);
  const cap64 = latticeCapacity(
    Math.min(64, maxCustomRows),
    64,
    capBits,
    config.ecLevel,
    cellCountFor(Math.min(64, maxCustomRows), 64),
  );
  const allowOversized =
    encodedBytes > cap64 || (activeCustomRows ?? 0) > 64 || (activeCustomCols ?? 0) > 64;
  const softMaxDim = allowOversized ? 128 : 64;
  const availableRows = CUSTOM_GRID_ROWS.filter(
    (r) => r <= Math.min(maxCustomRows, softMaxDim) && fitsOneByte(r, activeCustomCols ?? fallbackCols),
  );
  const availableCols = CUSTOM_GRID_COLS.filter(
    (c) =>
      c <= softMaxDim &&
      (activeGeometry !== "triangle" || c % 2 === 0) &&
      fitsOneByte(activeCustomRows ?? fallbackRows, c),
  );
  const availableShapeSizes = CUSTOM_GRID_ROWS.filter((n) => {
    if (n > Math.min(maxCustomRows, softMaxDim)) return false;
    const dims = shapedSquareGridFor(activeGeometry, n);
    return fitsOneByte(dims.rows, dims.cols);
  });
  const currentEc = EC_LEVELS.find((item) => item.id === config.ecLevel) ?? EC_LEVELS[1];

  return (
    <div className="console-group" role="group" aria-labelledby={labelId} data-tour="tune">
      <div className="field" role="group" aria-labelledby={ecId}>
        <span className="field-label" id={labelId}>
          <span className="field-label-main" id={ecId}>
            <StudioIcon name="shield" size={13} />
            Error correction
          </span>
          <span className="field-aside">{currentEc.detail}</span>
        </span>
        <div className="seg">
          {EC_LEVELS.map((level) => (
            <button
              key={level.id}
              type="button"
              aria-pressed={config.ecLevel === level.id}
              className={config.ecLevel === level.id ? "is-on" : undefined}
              onClick={() => patch({ ecLevel: level.id })}
            >
              {level.label}
            </button>
          ))}
        </div>
      </div>

      <div className="field" role="group" aria-labelledby={versionId}>
        <span className="field-label" id={versionId}>
          <span className="field-label-main">
            <StudioIcon name="layers" size={13} />
            Symbol version
          </span>
          <span className="field-aside">
            {versionLocked ? `Fixed v${config.version}` : "Auto · v1–v3"}
          </span>
        </span>
        <div className="seg">
          <button
            type="button"
            aria-pressed={!versionLocked}
            className={!versionLocked ? "is-on" : undefined}
            onClick={() => patch({ version: undefined })}
          >
            Auto
          </button>
          {([1, 2, 3] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={config.version === v}
              className={config.version === v ? "is-on" : undefined}
              onClick={() => patch({ version: v })}
            >
              v{v}
            </button>
          ))}
        </div>
        <p className="field-hint">
          {versionLocked
            ? `Fixed v${config.version}: standard ${
                config.version === 1 ? "smallest" : config.version === 2 ? "medium" : "largest"
              } grid; content must fit its capacity.`
            : "Auto picks the smallest standard version that fits."}
        </p>
      </div>

      {!versionLocked && (
        <div className="field">
          <span className="field-label">
            <span className="field-label-main">
              <StudioIcon name="grid" size={13} />
              {config.field === "rect" ? "Grid size (rows × cols)" : "Shape size"}
            </span>
            <span className="field-aside">
              {result
                ? `${result.usedCells.toLocaleString()} cells`
                : "Auto"}
            </span>
          </span>
          {config.field === "rect" ? (
            <div className="sp-select-pair">
              <SelectMenu
                className="sp-select sp-mono"
                ariaLabel="Custom grid rows"
                value={activeCustomRows !== undefined ? String(activeCustomRows) : ""}
                options={[
                  { value: "", label: "Auto rows" },
                  ...availableRows.map((r) => ({ value: String(r), label: String(r) + " rows" })),
                ]}
                onChange={(next) => patch({ customRows: next ? Number(next) : undefined })}
              />
              <span className="sp-select-x" aria-hidden="true">×</span>
              <SelectMenu
                className="sp-select sp-mono"
                ariaLabel="Custom grid columns"
                value={activeCustomCols !== undefined ? String(activeCustomCols) : ""}
                options={[
                  { value: "", label: "Auto cols" },
                  ...availableCols.map((c) => ({ value: String(c), label: String(c) + " cols" })),
                ]}
                onChange={(next) => patch({ customCols: next ? Number(next) : undefined })}
              />
            </div>
          ) : (
            <SelectMenu
              className="sp-select sp-mono"
              ariaLabel="Custom shape size"
              value={String((activeGeometry === "hex" ? activeCustomCols : activeCustomRows) ?? "")}
              options={[
                { value: "", label: "Auto size" },
                ...availableShapeSizes.map((n) => ({ value: String(n), label: "Size " + n })),
              ]}
              onChange={(next) => {
                if (!next) {
                  patch({ customRows: undefined, customCols: undefined });
                  return;
                }
                const dims = shapedSquareGridFor(activeGeometry, Number(next));
                patch({ customRows: dims.rows, customCols: dims.cols });
              }}
            />
          )}
        </div>
      )}

      <div className="field" data-tour="density">
        <span className="field-label">
          <span className="field-label-main">
            <StudioIcon name="resize" size={13} />
            Grid density{" "}
            <output>
              {result ? `${result.rows}×${result.cols}` : displayedCellScale.toFixed(2)}
            </output>
          </span>
          <button
            type="button"
            className="ghost-link"
            disabled={versionLocked}
            onClick={() => {
              if (config.autoCellScale) {
                patch({ autoCellScale: false, cellScale: displayedCellScale });
              } else {
                const bytes = new TextEncoder().encode(config.text).length;
                patch({ autoCellScale: true, cellScale: dynamicCellScale(bytes) });
              }
            }}
          >
            {versionLocked ? "Locked" : config.autoCellScale ? "Auto" : "Reset to auto"}
          </button>
        </span>
        <div className="cs-density-slider">
          <span
            className="cs-density-snap"
            style={{ left: `calc(7px + (100% - 14px) * ${SAFE_DENSITY_RATIO})` }}
            aria-hidden="true"
          />
          <input
            type="range"
            aria-label="Grid density"
            disabled={versionLocked}
            min={0}
            max={DENSITY_SLIDER_MAX}
            step={0.01}
            value={Number((1 - displayedCellScale).toFixed(2))}
            onChange={(event) => {
              const rawSlider = Number(event.target.value);
              const snappedSlider =
                Math.abs(rawSlider - SAFE_DENSITY_SLIDER_VALUE) <= DENSITY_SNAP_THRESHOLD
                  ? SAFE_DENSITY_SLIDER_VALUE
                  : rawSlider;
              patch({
                autoCellScale: false,
                cellScale: Number((1 - snappedSlider).toFixed(2)),
              });
            }}
          />
        </div>
        <div className="cs-density-scale" aria-hidden="true">
          <span>Safe</span>
          <span
            className="cs-density-scale-limit"
            style={{ left: `calc(7px + (100% - 14px) * ${SAFE_DENSITY_RATIO})` }}
          >
            0.60 min
          </span>
        </div>
        <p className="field-hint">
          {versionLocked
            ? "A fixed version locks the grid; switch Symbol version to Auto to tune density."
            : config.autoCellScale
              ? "Auto picks the fewest cells that fit your payload. Drag to override."
              : "Manual density override — click Reset to auto for the minimum grid."}
        </p>
        {!versionLocked && displayedCellScale < SAFE_DENSITY_CELL_SCALE && (
          <p className="color-warning" role="alert">
            Below recommended scale (0.60) — camera scan is not guaranteed at low resolution or tilt.
          </p>
        )}
      </div>

      <div className="console-pair">
        <label className="field">
          <span className="field-label">
            Gap <output>{(config.cellGap ?? 0).toFixed(2)}</output>
          </span>
          <input
            type="range"
            min={0}
            max={0.4}
            step={0.02}
            value={config.cellGap ?? 0}
            onChange={(event) => patch({ cellGap: Number(event.target.value) })}
          />
        </label>
        <label className="field">
          <span className="field-label">
            Rounding <output>{config.cellRadius.toFixed(2)}</output>
          </span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={config.cellRadius}
            onChange={(event) => patch({ cellRadius: Number(event.target.value) })}
          />
        </label>
      </div>

      <div className="field" role="group" aria-label="Corner style">
        <span className="field-label">
          <span className="field-label-main">
            <StudioIcon name="corner" size={13} />
            Corner style
          </span>
        </span>
        <div className="seg seg-icons">
          {(
            [
              { id: "sharp", label: "Sharp", path: "M3 13V3h10" },
              { id: "rounded", label: "Rounded", path: "M3 13V7a4 4 0 0 1 4-4h6" },
              { id: "chamfer", label: "Chamfer", path: "M3 13V7l4-4h6" },
            ] as const satisfies readonly {
              id: LatticeFinderShape;
              label: string;
              path: string;
            }[]
          ).map((option) => (
            <button
              key={option.id}
              type="button"
              aria-pressed={config.finderShape === option.id}
              className={config.finderShape === option.id ? "is-on" : undefined}
              onClick={() => patch({ finderShape: option.id })}
            >
              <svg
                className="cs-icon"
                width="12"
                height="12"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d={option.path} />
              </svg>
              <span>{option.label}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="field" data-tour="boosters">
        <span className="field-label">
          <span className="field-label-main">
            <StudioIcon name="layers" size={13} />
            Extra density
          </span>
        </span>
        <div className={supportsPockets ? "console-pair" : undefined}>
          <div className="field" role="group" aria-labelledby={dualId}>
            <span className="field-label field-sublabel" id={dualId}>
              Dual-channel <span className="field-aside">+1 bit</span>
            </span>
            <div className="seg">
              <button
                type="button"
                aria-pressed={!config.dualChannel}
                className={!config.dualChannel ? "is-on" : undefined}
                onClick={() => patch({ dualChannel: false })}
              >
                Off
              </button>
              <button
                type="button"
                aria-pressed={Boolean(config.dualChannel)}
                className={config.dualChannel ? "is-on" : undefined}
                onClick={() => patch({ dualChannel: true })}
              >
                On
              </button>
            </div>
          </div>
          {supportsPockets && (
            <div className="field" role="group" aria-labelledby={interId}>
              <span className="field-label field-sublabel" id={interId}>
                Corner pockets
              </span>
              <div className="seg">
                <button
                  type="button"
                  aria-pressed={!config.interstitial}
                  className={!config.interstitial ? "is-on" : undefined}
                  onClick={() => patch({ interstitial: false })}
                >
                  Off
                </button>
                <button
                  type="button"
                  aria-pressed={Boolean(config.interstitial)}
                  className={config.interstitial ? "is-on" : undefined}
                  onClick={() => patch({ interstitial: true })}
                >
                  On
                </button>
              </div>
            </div>
          )}
        </div>
        <p className="field-hint">
          {supportsPockets
            ? "Dual-channel adds a bit inside each cell; pockets add bits between cells."
            : "Dual-channel adds an extra bit inside each cell. Turn off if scanning gets picky."}
        </p>
      </div>
    </div>
  );
}

const EXPORT_FORMATS: readonly {
  readonly id: ExportImageFormat;
  readonly label: string;
  readonly hint: string;
}[] = [
  { id: "png", label: "PNG", hint: "Raster" },
  { id: "jxl", label: "JXL", hint: "Next-gen" },
  { id: "svg", label: "SVG", hint: "Vector" },
  { id: "jpg", label: "JPG", hint: "Photo" },
  { id: "webp", label: "WebP", hint: "Web" },
  { id: "pdf", label: "PDF", hint: "Print" },
];

/**
 * Builds the short, privacy-safe export base filename:
 * `cosmac-{shape}-{palette}-{colours}` (without extension).
 */
export function buildSymbolExportBaseName(input: {
  readonly field: SymbolConfig["field"];
  readonly colorVariant: string;
  readonly colours: number;
}): string {
  const slug = (value: string, fallback: string) =>
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || fallback;
  const shapeMap: Record<string, string> = {
    rect: "rect",
    circle: "circle",
    3: "tri",
    4: "square",
    5: "pent",
    6: "hex",
    7: "hept",
    8: "oct",
    9: "non",
    10: "dec",
    11: "11-gon",
    12: "12-gon",
  };
  const shapeSlug = shapeMap[String(input.field)] ?? slug(String(input.field), "rect");
  const colorSlug = slug(input.colorVariant, "custom");
  return `cosmac-${shapeSlug}-${colorSlug}-${input.colours}`;
}

export function DownloadActions({
  result,
  field = "rect",
  colorVariant = "classic",
  colours = 4,
  className = "preview-actions",
}: {
  result: SymbolResult;
  field?: SymbolConfig["field"];
  colorVariant?: string;
  colours?: number;
  className?: string;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const timerRef = useRef<number>(0);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  const flashCopied = () => {
    setCopied(true);
    setNote(null);
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setCopied(false), 1800);
  };

  const showNote = (message: string) => {
    setNote(message);
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setNote(null), 3200);
  };

  const baseName = buildSymbolExportBaseName({
    field,
    colorVariant,
    colours,
  });

  const exportAs = async (format: ExportImageFormat) => {
    setMenuOpen(false);
    setNote(null);
    if (format === "svg") {
      downloadBlob(new Blob([result.svg], { type: "image/svg+xml" }), `${baseName}.svg`);
      return;
    }
    setBusy(format);
    try {
      const blob = await svgToFormat(result.svg, format, 1600);
      downloadBlob(blob, `${baseName}.${format}`);
    } catch (err) {
      showNote(err instanceof Error ? err.message : `${format.toUpperCase()} export failed`);
    } finally {
      setBusy(null);
    }
  };

  const copyImage = async () => {
    setBusy("copy");
    setNote(null);
    try {
      if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
        throw new Error("Image copy unavailable in this browser");
      }
      const blob = await svgToPng(result.svg, 1600);
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      flashCopied();
    } catch (err) {
      showNote(err instanceof Error ? err.message : "Could not copy image");
    } finally {
      setBusy(null);
    }
  };

  const shareImage = async () => {
    setBusy("share");
    setNote(null);
    try {
      const blob = await svgToPng(result.svg, 1600);
      const file = new File([blob], `${baseName}.png`, { type: "image/png" });
      if (navigator.canShare?.({ files: [file] }) && navigator.share) {
        await navigator.share({ files: [file], title: "COSMAC symbol" });
      } else if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
        await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
        flashCopied();
        showNote("Share unavailable — copied image instead");
      } else {
        throw new Error("Share unavailable in this browser");
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      showNote(err instanceof Error ? err.message : "Could not share image");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="cs-export-wrap" ref={wrapRef}>
      {menuOpen && (
        <div className="cs-export-menu" role="menu" aria-label="Export file format">
          <div className="cs-export-menu-head">File format</div>
          <div className="cs-export-grid">
            {EXPORT_FORMATS.map((fmt) => (
              <button
                key={fmt.id}
                type="button"
                role="menuitem"
                className="cs-export-option"
                onClick={() => void exportAs(fmt.id)}
              >
                <span className="cs-export-fmt">{fmt.label}</span>
                <span className="cs-export-hint">{fmt.hint}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      <div className={className}>
        <button
          className="btn cs-export-trigger"
          type="button"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          disabled={busy !== null}
          onClick={() => setMenuOpen((open) => !open)}
        >
          <Download size={13} strokeWidth={1.9} aria-hidden="true" />
          <span>
            {busy && busy !== "copy" && busy !== "share" ? `${busy.toUpperCase()}…` : "Export"}
          </span>
          <ChevronDown size={12} strokeWidth={2} className="cs-export-chevron" aria-hidden="true" />
        </button>
        <button
          className="btn btn-ghost"
          type="button"
          aria-label={copied ? "Copied symbol image" : "Copy symbol image"}
          disabled={busy !== null}
          onClick={() => void copyImage()}
        >
          {copied ? (
            <Check size={13} strokeWidth={2.2} aria-hidden="true" />
          ) : (
            <Copy size={13} strokeWidth={1.8} aria-hidden="true" />
          )}
          <span>{busy === "copy" ? "Copying…" : copied ? "Copied" : "Copy"}</span>
        </button>
        <button
          className="btn btn-ghost"
          type="button"
          aria-label="Share symbol image"
          disabled={busy !== null}
          onClick={() => void shareImage()}
        >
          <Share2 size={13} strokeWidth={1.8} aria-hidden="true" />
          <span>{busy === "share" ? "…" : "Share"}</span>
        </button>
      </div>
      {note && (
        <p className="cs-export-note" role="status">
          {note}
        </p>
      )}
    </div>
  );
}
