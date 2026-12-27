import { useMemo, useState } from "react";
import { ArrowLeft, ArrowUpRight, ChevronDown } from "lucide-react";
import {
  CUSTOM_GRID_COLS,
  CUSTOM_GRID_ROWS,
  DEFAULT_CONFIG,
  FIELD_OPTIONS,
  MODULE_PATTERNS,
  SPEC_CONSTANTS,
  VERSION_SUMMARY,
  encodeSymbolOutcome,
  fieldCosts,
  shapedSquareGridFor,
  versionCapacities,
  type ModulePattern,
} from "@/features/studio/cosmac";
import { describePayload } from "@/features/studio/payloadEstimate";
import { SelectMenu } from "@/features/studio/SelectMenu";
import SpotlightCard from "@/components/SpotlightCard";
import { geometryForPattern, supportsPockets } from "@/features/studio/studioWalkthrough";
import { type HexField } from "@/core/shared/hex";
import {
  bitsForColours,
  denseCellTarget,
  fieldCellCount,
  latticeCapacity,
} from "@/core/shared/lattice";
import { squareTotalCells } from "@/core/shared/square";

const COLOUR_COUNTS = [2, 4, 8, 16] as const;
type ColourCount = (typeof COLOUR_COUNTS)[number];

const PATTERN_SHORT_COPY: Record<ModulePattern, string> = {
  hex: "Gapless honeycomb packing.",
  triangle: "Alternating triangle lattice.",
  square: "Classic crisp square modules.",
  dot: "Round dots with corner gaps.",
  octagon: "Chamfered corners, clean gaps.",
  diamond: "45° rotated diamond modules.",
  star: "Four-point star modules.",
  squircle: "Soft superellipse modules.",
  cross: "Plus-shaped precision modules.",
};

const RECOMMENDED_PROFILES = [
  {
    useCase: "Screens & phones",
    meta: ["Error correction: L / M", "8–16 colours", "Any shape & density"],
    note: "Sharp displays keep colours and small dots distinct, so you can push capacity higher with dual-channel or tighter grids and still scan cleanly.",
  },
  {
    useCase: "Print & stickers",
    meta: ["Error correction: M / Q", "4–8 colours", "Lower density (larger cells)"],
    note: "Print blurs tiny gaps and shifts colour slightly. Bigger cells, simpler shapes, and medium/high error correction stay reliable under uneven room light.",
  },
  {
    useCase: "Logos & heavy wear",
    meta: ["Error correction: Q / H", "2–4 colours", "Single channel · clear margin"],
    note: "Logos, scratches, and folds cover real cells. Fewer colours, high error correction, and skipping extra channels give the scanner the widest recovery margin.",
  },
] as const;

const COMPATIBILITY_LIMITS = [
  {
    title: "Needs the COSMAC scanner",
    detail: "Regular phone cameras and QR apps cannot read COSMAC yet. Use the Decode section on this site to scan a code.",
  },
  {
    title: "Not encrypted by default",
    detail: "Anyone using the COSMAC scanner can read what is inside a code. Built-in encryption is not included yet — you can encrypt your text yourself before creating the code, and we may add optional encryption later.",
  },
  {
    title: "Leave clear space around the edges",
    detail: "Keep a plain border around the shape with no text or graphics touching the corners, so the scanner can spot the code quickly.",
  },
  {
    title: "Unusual shapes hold less data",
    detail: "Circles and triangles cut off the outer corners, so they hold fewer letters or links than a full rectangle of the same size.",
  },
  {
    title: "Tilted photos take a moment longer",
    detail: "If a code is sideways or shot at an angle, the scanner tries a few turns to straighten it, which can take up to a second.",
  },
] as const;

function shapeOutlinePath(field: HexField): string {
  if (field === "rect") return "M 22 36 H 238 A 14 14 0 0 1 252 50 V 190 A 14 14 0 0 1 238 204 H 22 A 14 14 0 0 1 8 190 V 50 A 14 14 0 0 1 22 36 Z";
  if (field === "circle") return "M 130 16 A 104 104 0 1 0 130 224 A 104 104 0 1 0 130 16 Z";
  const sides = Math.max(3, Math.min(12, Math.round(field)));
  const start = sides % 2 === 0 ? -Math.PI / 2 + Math.PI / sides : -Math.PI / 2;
  const cx = 130;
  // Shift odd polygons so their visual bounding box stays vertically centered.
  const cy = sides === 3 ? 156 : sides === 5 ? 128 : 120;
  const r = sides === 4 ? 126 : sides === 3 ? 128 : sides === 5 ? 110 : 104;
  const pts = Array.from({ length: sides }, (_, i) => {
    const angle = start + (i * 2 * Math.PI) / sides;
    return `${(cx + r * Math.cos(angle)).toFixed(1)} ${(cy + r * Math.sin(angle)).toFixed(1)}`;
  });
  return `M ${pts.join(" L ")} Z`;
}

function PatternSwatch({ pattern }: { pattern: ModulePattern }) {
  return (
    <svg
      className="sp-pattern-svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      {pattern === "hex" && (
        <polygon points="12,2.5 20.2,7.25 20.2,16.75 12,21.5 3.8,16.75 3.8,7.25" />
      )}
      {pattern === "triangle" && <polygon points="12,3.5 21,19.5 3,19.5" />}
      {pattern === "square" && <rect x="4" y="4" width="16" height="16" rx="1.5" />}
      {pattern === "dot" && <circle cx="12" cy="12" r="8" />}
      {pattern === "octagon" && (
        <polygon points="8.5,3.5 15.5,3.5 20.5,8.5 20.5,15.5 15.5,20.5 8.5,20.5 3.5,15.5 3.5,8.5" />
      )}
      {pattern === "diamond" && <polygon points="12,2.5 21.5,12 12,21.5 2.5,12" />}
      {pattern === "star" && (
        <path d="M12 2.2C14.2 8.2 15.8 9.8 21.8 12C15.8 14.2 14.2 15.8 12 21.8C9.8 15.8 8.2 14.2 2.2 12C8.2 9.8 9.8 8.2 12 2.2Z" />
      )}
      {pattern === "squircle" && (
        <path d="M12 3C18.5 3 21 5.5 21 12C21 18.5 18.5 21 12 21C5.5 21 3 18.5 3 12C3 5.5 5.5 3 12 3Z" />
      )}
      {pattern === "cross" && (
        <path d="M9 3.5h6v5.5h5.5v6H15v5.5H9V15H3.5V9H9V3.5Z" />
      )}
    </svg>
  );
}

export function Spec() {
  const [colours, setColours] = useState<ColourCount>(8);
  const [field, setField] = useState<HexField>("rect");
  const [pattern, setPattern] = useState<ModulePattern>("hex");
  const [version, setVersion] = useState<1 | 2 | 3 | "free">("free");
  const [customRows, setCustomRows] = useState<number | null>(null);
  const [customCols, setCustomCols] = useState<number | null>(null);
  const [cellScale, setCellScale] = useState(1);
  const [dualChannel, setDualChannel] = useState(false);
  const [interstitial, setInterstitial] = useState(false);
  const [previewPos, setPreviewPos] = useState<{ top: number; left: number } | null>(null);

  const openHoverPreview = (el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    const popW = 260;
    const popH = 292;
    const gap = 12;
    const left =
      rect.left >= popW + gap + 12
        ? rect.left - popW - gap
        : Math.max(12, Math.min(window.innerWidth - popW - 12, rect.left));
    const top = Math.max(12, Math.min(window.innerHeight - popH - 12, rect.top));
    setPreviewPos({ top, left });
  };

  const versionLocked = version !== "free";
  const effectiveVersion: 1 | 2 | 3 = versionLocked ? version : 3;
  const effectiveCellScale = versionLocked ? 1 : cellScale;
  const versionLabel = versionLocked ? `v${version}` : "Free";

  const activeGeometry = geometryForPattern(pattern);
  const maxCustomRows = activeGeometry === "triangle" ? 64 : 128;
  const maxCustomCols = 128;
  const activePocket = supportsPockets(pattern) && interstitial;
  const activeVersions = versionCapacities(activeGeometry, colours, field, {
    dualChannel,
    interstitial: activePocket,
  });

  const cellCountFor = (rows: number, cols: number, f: HexField) =>
    activeGeometry === "square" && activePocket
      ? squareTotalCells(rows, cols, f, true)
      : fieldCellCount(activeGeometry, rows, cols, f);

  const baseActiveV = activeVersions.find((r) => r.version === effectiveVersion) ?? activeVersions[0];
  const activeCustomRows =
    !versionLocked && customRows !== null ? Math.min(customRows, maxCustomRows) : null;
  const activeCustomCols =
    !versionLocked && customCols !== null ? Math.min(customCols, maxCustomCols) : null;
  const hasCustomGrid = activeCustomRows !== null || activeCustomCols !== null;
  const resolvedRows = activeCustomRows ?? baseActiveV.rows;
  const resolvedCols = activeCustomCols ?? baseActiveV.cols;

  const baseBits = bitsForColours(colours);
  const activeBits = baseBits + (dualChannel ? 1 : 0);

  const fitsOneByte = (rows: number, cols: number) =>
    latticeCapacity(rows, cols, activeBits, "M", cellCountFor(rows, cols, field)) >= 1;
  const availableRows = CUSTOM_GRID_ROWS.filter(
    (r) => r <= maxCustomRows && fitsOneByte(r, activeCustomCols ?? baseActiveV.cols),
  );
  const availableCols = CUSTOM_GRID_COLS.filter(
    (c) =>
      c <= maxCustomCols &&
      (activeGeometry !== "triangle" || c % 2 === 0) &&
      fitsOneByte(activeCustomRows ?? baseActiveV.rows, c),
  );
  const availableShapeSizes = CUSTOM_GRID_ROWS.filter((n) => {
    if (n > maxCustomRows) return false;
    const dims = shapedSquareGridFor(activeGeometry, n);
    return fitsOneByte(dims.rows, dims.cols);
  });

  const activeV = hasCustomGrid
    ? (() => {
        if (field !== "rect") {
          const logicalSize =
            activeGeometry === "hex"
              ? (activeCustomCols ?? activeCustomRows ?? baseActiveV.cols)
              : (activeCustomRows ?? activeCustomCols ?? baseActiveV.rows);
          const dims = shapedSquareGridFor(activeGeometry, logicalSize);
          return {
            version: 0,
            rows: dims.rows,
            cols: dims.cols,
            cells: cellCountFor(dims.rows, dims.cols, field),
          };
        }
        return {
          version: 0,
          rows: resolvedRows,
          cols: resolvedCols,
          cells: cellCountFor(resolvedRows, resolvedCols, field),
        };
      })()
    : baseActiveV;

  const shapeCosts = FIELD_OPTIONS.map((opt) => {
    const f = opt.field;
    const picked = hasCustomGrid
      ? {
          rows: resolvedRows,
          cols: resolvedCols,
          cells: cellCountFor(resolvedRows, resolvedCols, f),
        }
      : (() => {
          const rows = versionCapacities(activeGeometry, colours, f, {
            dualChannel,
            interstitial: activePocket,
          });
          return rows.find((r) => r.version === effectiveVersion) ?? rows[0];
        })();
    const scaledCells = denseCellTarget(picked.cells, effectiveCellScale);
    const scaledBytes = {
      L: latticeCapacity(picked.rows, picked.cols, activeBits, "L", scaledCells),
      M: latticeCapacity(picked.rows, picked.cols, activeBits, "M", scaledCells),
      Q: latticeCapacity(picked.rows, picked.cols, activeBits, "Q", scaledCells),
      H: latticeCapacity(picked.rows, picked.cols, activeBits, "H", scaledCells),
    };
    return {
      field: f,
      label: fieldCosts(SPEC_CONSTANTS.hexV2.rows, SPEC_CONSTANTS.hexV2.cols, colours).find((c) => c.field === f)?.label ?? opt.label,
      rows: picked.rows,
      cols: picked.cols,
      cells: scaledCells,
      bytes: scaledBytes,
      bytesM: scaledBytes.M,
    };
  });
  const sortedFields = [...shapeCosts].sort((a, b) => b.bytesM - a.bytesM || b.cells - a.cells);

  const baseSquareRows = versionCapacities("square", colours, field, { dualChannel });
  const pocketSquareRows = versionCapacities("square", colours, field, {
    dualChannel,
    interstitial: true,
  });
  const pocketByteBonus = Math.max(
    0,
    (pocketSquareRows[effectiveVersion - 1]?.bytes.M ?? 0) -
      (baseSquareRows[effectiveVersion - 1]?.bytes.M ?? 0),
  );

  const calcRow = activeV;
  const densityCells = denseCellTarget(calcRow.cells, effectiveCellScale);
  const calcBytesM = latticeCapacity(calcRow.rows, calcRow.cols, activeBits, "M", densityCells);
  const payloadInfo = describePayload(calcBytesM);
  const activeFieldLabel = sortedFields.find((item) => item.field === field)?.label ?? "Rectangle";

  const previewOutcome = useMemo(
    () =>
      encodeSymbolOutcome({
        ...DEFAULT_CONFIG,
        text: "https://cosmac.dev/spec",
        pattern,
        cells: geometryForPattern(pattern),
        colours,
        field,
        version: versionLocked ? version : undefined,
        customRows: !versionLocked ? activeCustomRows ?? undefined : undefined,
        customCols: !versionLocked ? activeCustomCols ?? undefined : undefined,
        cellScale: effectiveCellScale,
        autoCellScale: false,
        dualChannel,
        interstitial: supportsPockets(pattern) && interstitial,
      }),
    [
      pattern,
      colours,
      field,
      version,
      versionLocked,
      activeCustomRows,
      activeCustomCols,
      effectiveCellScale,
      dualChannel,
      interstitial,
    ],
  );

  const scrollTo = (id: string) => {
    const el = document.getElementById(id);
    if (!el) return;
    const headerH =
      document.querySelector<HTMLElement>(".masthead")?.getBoundingClientRect().height ?? 0;
    const top = Math.max(0, el.getBoundingClientRect().top + window.scrollY - headerH - 12);
    window.scrollTo({ top, behavior: "auto" });
  };

  const selectPattern = (next: ModulePattern) => {
    setPattern(next);
  };

  return (
    <article className="sp-page">
      <a className="back-link sp-back" href="/">
        <ArrowLeft size={14} aria-hidden="true" />
        Back to home
      </a>

      {/* 1. Hero + clickable 2x2 KPI jump links */}
      <header className="sp-hero-split">
        <div className="sp-hero-copy">
          <p className="eyebrow">COSMAC · v1.0</p>
          <h1>How it works.</h1>
          <p className="sp-lede">
            Pick a dot pattern first, then tune colour depth, shape, and density to see exact
            capacity, scan reliability, and minimum print size.
          </p>
          <div className="sp-hero-actions">
            <a className="btn btn-ghost" href="/">
              Open Studio
            </a>
          </div>
        </div>

        <SpotlightCard
          className="sp-kpi-matrix"
          spotlightColor="#ff4d00"
          intensity={0.12}
          borderGlow={0.45}
          spotlightSize={280}
          flare={false}
          role="navigation"
          aria-label="Jump to spec section"
        >
          <button type="button" className="sp-kpi-cell" onClick={() => scrollTo("sp-profiles-heading")}>
            <span className="sp-kpi-dt">Colours ↓</span>
            <strong className="sp-kpi-dd">2 / 4 / 8 / 16</strong>
            <span className="sp-kpi-sub">1–4 bits/cell</span>
          </button>
          <button type="button" className="sp-kpi-cell" onClick={() => scrollTo("sp-shapes")}>
            <span className="sp-kpi-dt">Shapes ↓</span>
            <strong className="sp-kpi-dd">{sortedFields.length}</strong>
            <span className="sp-kpi-sub">Interactive chart</span>
          </button>
          <button type="button" className="sp-kpi-cell" onClick={() => scrollTo("sp-patterns")}>
            <span className="sp-kpi-dt">Patterns ↓</span>
            <strong className="sp-kpi-dd">{MODULE_PATTERNS.length}</strong>
            <span className="sp-kpi-sub">5 pocket-ready</span>
          </button>
          <button type="button" className="sp-kpi-cell" onClick={() => scrollTo("sp-shapes")}>
            <span className="sp-kpi-dt">Max payload ↓</span>
            <strong className="sp-kpi-dd">{SPEC_CONSTANTS.maxAbsolutePayloadBytes.toLocaleString()} bytes</strong>
            <span className="sp-kpi-sub">80×128 sq · dual + pockets · EC L</span>
          </button>
        </SpotlightCard>
      </header>

      {/* 2. Workspace: Dot patterns + Frame shapes on left, sticky Calculator panel on right */}
      <div className="sp-workspace">
        <div className="sp-workspace-main">
          <section
            id="sp-patterns"
            className="sp-section"
            aria-labelledby="sp-patterns-heading"
          >
            <div className="sp-section-head">
              <h2 id="sp-patterns-heading">Choose a dot pattern</h2>
              <p>
                Select a module pattern first. Every shape tile and the live preview update for that
                pattern.
              </p>
            </div>

            <div className="sp-pattern-grid" role="group" aria-label="Choose dot pattern">
              {MODULE_PATTERNS.map((item) => {
                const hasPockets = supportsPockets(item.id);
                const active = pattern === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={active}
                    className={`sp-pattern-card${active ? " is-active" : ""}`}
                    onClick={() => selectPattern(item.id)}
                  >
                    <span className="sp-pattern-swatch">
                      <PatternSwatch pattern={item.id} />
                    </span>
                    <span className="sp-pattern-body">
                      <span className="sp-pattern-top">
                        <strong>{item.label}</strong>
                      </span>
                      <span className="sp-pattern-note">
                        {hasPockets
                          ? `${PATTERN_SHORT_COPY[item.id]} (+${pocketByteBonus} bytes pockets)`
                          : PATTERN_SHORT_COPY[item.id]}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          <section
            id="sp-shapes"
            className="sp-section"
            aria-labelledby="sp-shape-heading"
          >
            <div className="sp-section-head-row">
              <div>
                <h2 id="sp-shape-heading">Choose a frame shape</h2>
                <p>
                  Click any shape to preview it with {pattern} modules. Shows usable bytes at{" "}
                  {activeGeometry} {versionLabel} ({activeV.rows}×{activeV.cols}), {colours} colours
                  {dualChannel ? ", dual-channel" : ""}
                  {activePocket ? ", corner pockets" : ""}
                  {versionLocked ? ", fixed grid" : `, density ${effectiveCellScale.toFixed(2)}`}.
                </p>
              </div>
              <div className="seg" role="tablist" aria-label="Symbol version">
                <button
                  type="button"
                  role="tab"
                  aria-selected={version === "free"}
                  className={version === "free" ? "is-on" : undefined}
                  onClick={() => setVersion("free")}
                >
                  Free
                </button>
                {([1, 2, 3] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    role="tab"
                    aria-selected={version === v}
                    className={version === v ? "is-on" : undefined}
                    onClick={() => setVersion(v)}
                  >
                    v{v}
                  </button>
                ))}
              </div>
            </div>
            <div
              className="sp-shape-grid"
              role="group"
              aria-label="Choose frame shape"
            >
              {sortedFields.map((item) => {
                const active = item.field === field;
                const isTri = item.field === 3;
                return (
                  <button
                    key={String(item.field)}
                    type="button"
                    aria-pressed={active}
                    className={`sp-shape-tile${active ? " is-active" : ""}${isTri ? " is-tri" : ""}`}
                    onClick={() => setField(item.field)}
                  >
                    <svg className="sp-shape-tile-svg" viewBox="0 0 260 240" aria-hidden="true">
                      <path d={shapeOutlinePath(item.field)} className="sp-shape-tile-path" />
                    </svg>
                    <span className="sp-shape-tile-body">
                      <strong className="sp-shape-tile-name">{item.label}</strong>
                      <span className="sp-shape-tile-bytes sp-mono">{item.bytesM} bytes</span>
                      <span className="sp-shape-tile-cells sp-mono">
                        {item.rows}×{item.cols} · {item.cells} cells
                      </span>
                      {!isTri && (
                        <span className="sp-shape-tile-ec sp-mono">
                          <span>L {item.bytes.L}</span>
                          <span>M {item.bytes.M}</span>
                          <span>Q {item.bytes.Q}</span>
                          <span>H {item.bytes.H}</span>
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        </div>

        <aside className="sp-calc-panel" aria-label="Interactive capacity calculator">
          <div className="sp-calc-readout" role="status" aria-live="polite">
            <div
              className="sp-readout-preview"
              tabIndex={0}
              role="img"
              aria-label={`Preview of ${pattern} code, ${colours} colours, ${calcRow.rows} by ${calcRow.cols}`}
              onMouseEnter={(e) => openHoverPreview(e.currentTarget)}
              onMouseLeave={() => setPreviewPos(null)}
              onFocus={(e) => openHoverPreview(e.currentTarget)}
              onBlur={() => setPreviewPos(null)}
            >
              <span
                className="sp-mini-svg"
                dangerouslySetInnerHTML={{ __html: previewOutcome.result?.svg ?? "" }}
              />
            </div>

            <div className="sp-readout-stats">
              <span className="sp-field-label sp-readout-spec">
                <span>{pattern}</span>
                <span aria-hidden="true">·</span>
                <span>{versionLabel} ({calcRow.rows}×{calcRow.cols})</span>
                <span aria-hidden="true">·</span>
                <span>EC M</span>
              </span>
              <div className="sp-readout-main">
                <strong>{calcBytesM.toLocaleString()}</strong>
                <span>bytes</span>
              </div>
              <span className="sp-readout-cells sp-mono">
                {densityCells.toLocaleString()} cells · {activeBits} b/cell
              </span>
            </div>

            <dl className="sp-readout-payloads">
              <div className="sp-readout-kv">
                <dt>
                  <span>RAW payload</span>
                  <small>{payloadInfo.rawKind}</small>
                </dt>
                <dd className="sp-mono">~{payloadInfo.rawChars.toLocaleString()} chars</dd>
              </div>
              {payloadInfo.compressedChars !== null && payloadInfo.compressedKind !== null && (
                <div className="sp-readout-kv is-highlight">
                  <dt>
                    <span>Compressed</span>
                    <small>{payloadInfo.compressedKind}</small>
                  </dt>
                  <dd className="sp-mono">
                    ~{payloadInfo.compressedChars.toLocaleString()} chars
                  </dd>
                </div>
              )}
            </dl>
          </div>

          {previewPos && (
            <div
              className="sp-hover-popover"
              style={{ top: previewPos.top, left: previewPos.left }}
              aria-hidden="true"
            >
              <div className="sp-hover-popover-head sp-mono">
                {pattern} · {colours}c · {calcRow.rows}×{calcRow.cols}
              </div>
              <div className="sp-hover-popover-canvas">
                <span
                  className="sp-mini-svg"
                  dangerouslySetInnerHTML={{ __html: previewOutcome.result?.svg ?? "" }}
                />
              </div>
            </div>
          )}

          <div className="sp-calc-controls">
            <div className="sp-field">
              <span className="sp-field-label">Color depth</span>
              <div className="seg sp-seg-wrap" role="group" aria-label="Color depth">
                {COLOUR_COUNTS.map((count) => (
                  <button
                    key={count}
                    type="button"
                    aria-pressed={count === colours}
                    className={count === colours ? "is-on" : undefined}
                    onClick={() => setColours(count)}
                  >
                    {count} colours
                  </button>
                ))}
              </div>
            </div>

            {!versionLocked && (
              <div className="sp-field">
                <span className="sp-field-label">
                  {field === "rect" ? "Grid size (rows × cols)" : "Shape size"}
                  <output className="sp-mono">
                    {activeV.cells.toLocaleString()} cells
                  </output>
                </span>
                {field === "rect" ? (
                  <div className="sp-select-pair">
                    <SelectMenu
                      className="sp-select sp-mono"
                      ariaLabel="Custom grid rows"
                      value={activeCustomRows !== null ? String(activeCustomRows) : ""}
                      options={[
                        { value: "", label: String(baseActiveV.rows) + " rows (default)" },
                        ...availableRows.map((r) => ({ value: String(r), label: String(r) + " rows" })),
                      ]}
                      onChange={(next) => setCustomRows(next ? Number(next) : null)}
                    />
                    <span className="sp-select-x" aria-hidden="true">×</span>
                    <SelectMenu
                      className="sp-select sp-mono"
                      ariaLabel="Custom grid columns"
                      value={activeCustomCols !== null ? String(activeCustomCols) : ""}
                      options={[
                        { value: "", label: String(baseActiveV.cols) + " cols (default)" },
                        ...availableCols.map((c) => ({ value: String(c), label: String(c) + " cols" })),
                      ]}
                      onChange={(next) => setCustomCols(next ? Number(next) : null)}
                    />
                  </div>
                ) : (
                  <SelectMenu
                    className="sp-select sp-mono"
                    ariaLabel="Custom shape size"
                    value={String((activeGeometry === "hex" ? activeCustomCols : activeCustomRows) ?? "")}
                    options={[
                      { value: "", label: "Default (" + baseActiveV.rows + ")" },
                      ...availableShapeSizes.map((n) => ({ value: String(n), label: "Size " + n })),
                    ]}
                    onChange={(next) => {
                      if (!next) {
                        setCustomRows(null);
                        setCustomCols(null);
                        return;
                      }
                      const dims = shapedSquareGridFor(activeGeometry, Number(next));
                      setCustomRows(dims.rows);
                      setCustomCols(dims.cols);
                    }}
                  />
                )}
              </div>
            )}

            <label className="sp-field">
              <span className="sp-field-label">
                Grid density{" "}
                <output className="sp-mono">
                  {versionLocked ? "Locked" : effectiveCellScale.toFixed(2)}
                </output>
              </span>
              <input
                className="sp-range"
                type="range"
                disabled={versionLocked}
                min={0.45}
                max={1}
                step={0.01}
                value={effectiveCellScale}
                onChange={(event) => setCellScale(Number(event.target.value))}
              />
              {versionLocked && (
                <span className="sp-field-hint">
                  Fixed {versionLabel} locks grid — pick Free to tune density.
                </span>
              )}
            </label>

            <div className="sp-field">
              <span className="sp-field-label">Active config</span>
              <span className="sp-config-pill sp-mono">
                {activeFieldLabel} · {pattern}
              </span>
            </div>

            <div
              className="sp-switch-list"
              role="group"
              aria-label="Extra density options"
            >
              <button
                type="button"
                role="switch"
                aria-checked={dualChannel}
                className={`sp-switch-row${dualChannel ? " is-on" : ""}`}
                onClick={() => setDualChannel((prev) => !prev)}
              >
                <span className="sp-switch-copy">
                  <strong>Dual-channel</strong>
                  <span>Centre pip inside every cell to boost capacity</span>
                </span>
                <span className="sp-switch-track" aria-hidden="true">
                  <span className="sp-switch-thumb" />
                </span>
              </button>

              {supportsPockets(pattern) && (
                <button
                  type="button"
                  role="switch"
                  aria-checked={interstitial}
                  className={`sp-switch-row${interstitial ? " is-on" : ""}`}
                  onClick={() => setInterstitial((prev) => !prev)}
                >
                  <span className="sp-switch-copy">
                    <strong>Corner pockets</strong>
                    <span>Extra cells in kept 2×2 gaps between modules</span>
                  </span>
                  <span className="sp-switch-track" aria-hidden="true">
                    <span className="sp-switch-thumb" />
                  </span>
                </button>
              )}
            </div>
          </div>
        </aside>
      </div>

      {/* 6. Technical details drawer */}
      <section className="sp-section" aria-label="Technical details">
        <details className="sp-drawer">
          <summary>
            <span>Under the hood (Technical details)</span>
            <ChevronDown size={15} aria-hidden="true" />
          </summary>
          <dl className="constants sp-drawer-body">
            <div>
              <dt>Start marker</dt>
              <dd>
                0x{SPEC_CONSTANTS.magic.toString(16).toUpperCase()}–0x
                {SPEC_CONSTANTS.magicMax.toString(16).toUpperCase()} · identifies a COSMAC code
              </dd>
            </div>
            <div>
              <dt>Header size</dt>
              <dd>{SPEC_CONSTANTS.headerBytes} bytes · stores grid size, flags &amp; length</dd>
            </div>
            <div>
              <dt>Block size</dt>
              <dd>{SPEC_CONSTANTS.maxCodeword} bytes max · per error-correction block</dd>
            </div>
            <div>
              <dt>Items per code</dt>
              <dd>Up to {SPEC_CONSTANTS.maxItems} · multiple entries in one symbol</dd>
            </div>
            <div>
              <dt>Error check</dt>
              <dd>CRC-16/CCITT-FALSE · 0x1021, init 0xFFFF · rejects bad reads</dd>
            </div>
            <div>
              <dt>Repair math</dt>
              <dd>Reed–Solomon GF(256) · 0x11D · rebuilds damaged spots</dd>
            </div>
            <div>
              <dt>Compression</dt>
              <dd>LZSS · 4 KiB window, 3–18 match, 256-byte dict (flag +1)</dd>
            </div>
            <div>
              <dt>Grid sizes</dt>
              <dd>{VERSION_SUMMARY}</dd>
            </div>
          </dl>
        </details>
      </section>

      {/* 7. Recommended profiles */}
      <section className="sp-section" aria-labelledby="sp-profiles-heading">
        <div className="sp-section-head">
          <h2 id="sp-profiles-heading">Which settings should I pick?</h2>
          <p>
            Reliability depends on error correction (EC), colours, cell size (density), shape, and
            extra channels together — start from where the code will be scanned.
          </p>
        </div>
        <div className="info-rec-grid">
          {RECOMMENDED_PROFILES.map((item) => (
            <SpotlightCard
              key={item.useCase}
              className="info-rec-card"
              spotlightColor="#ff4d00"
              intensity={0.12}
              borderGlow={0.45}
              spotlightSize={220}
              flare={false}
            >
              <h3>{item.useCase}</h3>
              <div className="info-rec-meta">
                {item.meta.map((tag) => (
                  <span key={tag}>{tag}</span>
                ))}
              </div>
              <p>{item.note}</p>
            </SpotlightCard>
          ))}
        </div>
      </section>

      {/* 8. Good to know */}
      <section className="sp-section" aria-labelledby="sp-limits-heading">
        <div className="sp-section-head">
          <h2 id="sp-limits-heading">Good to know before you use it</h2>
          <p>A few practical things to keep in mind when creating and scanning COSMAC v1.0 codes.</p>
        </div>
        <div className="info-limits-grid">
          {COMPATIBILITY_LIMITS.map((item, index) => (
            <article key={item.title} className="info-limit-card">
              <span className="info-limit-index">{String(index + 1).padStart(2, "0")}</span>
              <h3>{item.title}</h3>
              <p>{item.detail}</p>
            </article>
          ))}
        </div>
      </section>

      {/* 9. Licensing & citation */}
      <section className="sp-section" aria-labelledby="sp-licensing-heading">
        <div className="sp-section-head">
          <h2 id="sp-licensing-heading">Free to use &amp; credit</h2>
          <p>You can use COSMAC in personal and commercial projects — just keep credit where noted.</p>
        </div>
        <div className="info-license-grid">
          <a
            className="info-license-card"
            href="https://www.apache.org/licenses/LICENSE-2.0"
            target="_blank"
            rel="noreferrer"
          >
            <div>
              <strong>Apache License 2.0 (code)</strong>
              <p>Free to use, change, and share the generator and scanner, including for business.</p>
            </div>
            <ArrowUpRight size={15} aria-hidden="true" />
          </a>
          <a
            className="info-license-card"
            href="https://creativecommons.org/licenses/by/4.0/"
            target="_blank"
            rel="noreferrer"
          >
            <div>
              <strong>CC BY 4.0 (guides &amp; spec)</strong>
              <p>Free to copy and adapt these guides and charts as long as you credit COSMAC.</p>
            </div>
            <ArrowUpRight size={15} aria-hidden="true" />
          </a>
          <a className="info-license-card" href="/fonts/OFL.txt" target="_blank" rel="noreferrer">
            <div>
              <strong>SIL OFL 1.1 (font)</strong>
              <p>Space Grotesk, the font used across this site, is free and open source.</p>
            </div>
            <ArrowUpRight size={15} aria-hidden="true" />
          </a>
        </div>

      </section>
      <div className="sp-hero-actions" style={{ marginTop: "clamp(24px, 4vw, 40px)" }}>
        <a className="btn" href="/">
          Open Studio
        </a>
        <a className="btn btn-ghost" href="/knowledge">
          Knowledge Centre
        </a>
      </div>
    </article>
  );
}
