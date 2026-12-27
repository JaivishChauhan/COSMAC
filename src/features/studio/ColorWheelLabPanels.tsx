import type { KeyboardEvent, RefObject } from "react";
import { hexToHsv, hexToRgb } from "./colour-math";
import type { ConflictPair, ConflictSeverity } from "./color-wheel-core";

function LockIcon() {
  return (
    <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true">
      <rect x="2.5" y="5.5" width="7" height="5" rx="1" fill="currentColor" />
      <path d="M4 5.5V4a2 2 0 0 1 4 0v1.5" fill="none" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  );
}

export function PaletteMatrix({
  palette,
  active,
  locked,
  levels,
  peerSeverities,
  focusHasConflict,
  onSelect,
}: {
  palette: readonly string[];
  active: number;
  locked: ReadonlySet<number>;
  levels: readonly (ConflictSeverity | null)[];
  peerSeverities: ReadonlyMap<number, ConflictSeverity>;
  focusHasConflict: boolean;
  onSelect: (index: number) => void;
}) {
  return (
    <ol className="lab-matrix" data-count={palette.length} aria-label="Palette colours">
      {palette.map((colour, index) => {
        const level = levels[index] ?? null;
        const peer = peerSeverities.get(index) ?? null;
        const isActive = index === active;
        const className = [
          "lab-slot",
          isActive ? "is-active" : "",
          peer ? `is-conflict-peer is-peer-${peer}` : "",
          focusHasConflict && !peer && !isActive ? "is-dim" : "",
        ]
          .filter(Boolean)
          .join(" ");
        return (
          <li key={index}>
            <button
              type="button"
              className={className}
              aria-pressed={isActive}
              aria-label={`Slot ${index + 1}, ${colour.toUpperCase()}${isActive ? ", selected" : ""}${locked.has(index) ? ", locked" : ""}${level ? `, ${level} bound conflict` : ""}`}
              title={`Slot ${index + 1} · ${colour.toUpperCase()}`}
              onClick={() => onSelect(index)}
            >
              <span className="lab-slot-swatch" style={{ backgroundColor: colour }} aria-hidden="true" />
              <span className="lab-slot-index" aria-hidden="true">
                {index + 1}
              </span>
              {locked.has(index) && (
                <span className="lab-slot-lock" title="Locked">
                  <LockIcon />
                </span>
              )}
              {level && (
                <span
                  className={`lab-slot-conflict is-${level}`}
                  title={`${level === "critical" ? "Critical overlap" : "Bounds touching"}`}
                  aria-hidden="true"
                >
                  !
                </span>
              )}
            </button>
          </li>
        );
      })}
    </ol>
  );
}

function ConflictSwatches({
  palette,
  pair,
}: {
  palette: readonly string[];
  pair: ConflictPair;
}) {
  return (
    <span className="lab-conflict-swatches" aria-hidden="true">
      <i style={{ backgroundColor: palette[pair.a] }} />
      <i style={{ backgroundColor: palette[pair.b] }} />
    </span>
  );
}

export function InspectorPanel({
  palette,
  active,
  colour,
  locked,
  hexDraft,
  hexInputRef,
  copied,
  conflicts,
  focusedPairKey,
  pinnedPairKey,
  onHexChange,
  onHexBlur,
  onHexKeyDown,
  onHsvChange,
  onCopy,
  onToggleLock,
  onPairHover,
  onPairToggle,
}: {
  palette: readonly string[];
  active: number;
  colour: string;
  locked: boolean;
  hexDraft: string;
  hexInputRef: RefObject<HTMLInputElement | null>;
  copied: boolean;
  conflicts: readonly ConflictPair[];
  focusedPairKey: string | null;
  pinnedPairKey: string | null;
  onHexChange: (value: string) => void;
  onHexBlur: () => void;
  onHexKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  onHsvChange: (channel: "h" | "s" | "v", value: number) => void;
  onCopy: () => void;
  onToggleLock: () => void;
  onPairHover: (key: string | null) => void;
  onPairToggle: (key: string) => void;
}) {
  const hsv = hexToHsv(colour);
  const rgb = hexToRgb(colour);
  const hueValue = Math.round(hsv.h) % 360;
  return (
    <section className="lab-inspector" aria-label={`Inspector for slot ${active + 1}`}>
      <div className="lab-inspector-head">
        <span className="lab-kicker">Inspector</span>
        <span className="lab-inspector-slot">
          Slot {String(active + 1).padStart(2, "0")}
          {locked && (
            <span className="lab-locked-tag">
              <LockIcon /> locked
            </span>
          )}
        </span>
        <span className="lab-rgb" aria-label={`RGB ${rgb[0]} ${rgb[1]} ${rgb[2]}`}>
          <span>
            R <b>{rgb[0]}</b>
          </span>
          <span>
            G <b>{rgb[1]}</b>
          </span>
          <span>
            B <b>{rgb[2]}</b>
          </span>
        </span>
      </div>
      <div className="lab-inspector-main">
        <span
          className="lab-inspector-swatch"
          style={{ backgroundColor: colour }}
          aria-hidden="true"
        />
        <input
          ref={hexInputRef}
          className="lab-hex-input"
          value={hexDraft}
          disabled={locked}
          spellCheck={false}
          autoComplete="off"
          maxLength={7}
          aria-label={`HEX value for slot ${active + 1}`}
          aria-invalid={!/^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(hexDraft.trim())}
          onChange={(event) => onHexChange(event.target.value)}
          onBlur={onHexBlur}
          onKeyDown={onHexKeyDown}
        />
        <button type="button" className="lab-mini-btn" onClick={onCopy}>
          {copied ? "Copied" : "Copy"}
        </button>
        <button
          type="button"
          className={`lab-mini-btn lab-lock-btn${locked ? " is-on" : ""}`}
          aria-pressed={locked}
          onClick={onToggleLock}
        >
          <LockIcon />
          {locked ? "Locked" : "Lock"}
        </button>
      </div>
      <div className="lab-hsv">
        <label className="lab-slider">
          <span className="lab-slider-name">H</span>
          <input
            type="range"
            min={0}
            max={359}
            step={1}
            value={hueValue}
            disabled={locked}
            aria-label="Hue"
            onChange={(event) => onHsvChange("h", Number(event.target.value))}
          />
          <output>{hueValue}°</output>
        </label>
        <label className="lab-slider">
          <span className="lab-slider-name">S</span>
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={Math.round(hsv.s * 100)}
            disabled={locked}
            aria-label="Saturation"
            onChange={(event) => onHsvChange("s", Number(event.target.value))}
          />
          <output>{Math.round(hsv.s * 100)}%</output>
        </label>
        <label className="lab-slider">
          <span className="lab-slider-name">V</span>
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={Math.round(hsv.v * 100)}
            disabled={locked}
            aria-label="Value"
            onChange={(event) => onHsvChange("v", Number(event.target.value))}
          />
          <output>{Math.round(hsv.v * 100)}%</output>
        </label>
      </div>
      <div className="lab-assoc">
        <span className="lab-kicker">Conflicts</span>
        {conflicts.length === 0 ? (
          <span className="lab-none">None on this slot</span>
        ) : (
          conflicts.map((pair) => (
            <button
              key={pair.key}
              type="button"
              className={`lab-chip is-${pair.severity}${focusedPairKey === pair.key ? " is-focused" : ""}`}
              aria-pressed={pinnedPairKey === pair.key}
              onPointerEnter={() => onPairHover(pair.key)}
              onPointerLeave={() => onPairHover(null)}
              onFocus={() => onPairHover(pair.key)}
              onBlur={() => onPairHover(null)}
              onClick={() => onPairToggle(pair.key)}
            >
              <ConflictSwatches palette={palette} pair={pair} />
              <span>
                #{pair.a + 1}–#{pair.b + 1}
              </span>
              <em>{pair.severity === "critical" ? "Critical" : "Warning"}</em>
            </button>
          ))
        )}
      </div>
    </section>
  );
}

export function DiagnosticsPanel({
  palette,
  total,
  bits,
  conflicts,
  minDelta,
  warningMessages,
  open,
  focusedPairKey,
  pinnedPairKey,
  onToggleOpen,
  onPairHover,
  onPairToggle,
}: {
  palette: readonly string[];
  total: number;
  bits: number;
  conflicts: readonly ConflictPair[];
  minDelta: number;
  warningMessages: readonly string[];
  open: boolean;
  focusedPairKey: string | null;
  pinnedPairKey: string | null;
  onToggleOpen: () => void;
  onPairHover: (key: string | null) => void;
  onPairToggle: (key: string) => void;
}) {
  const warnings = conflicts.filter((pair) => pair.severity === "warning").length;
  const criticals = conflicts.filter((pair) => pair.severity === "critical").length;
  const status = criticals > 0 ? "critical" : warnings > 0 ? "warning" : "clear";
  const statusLabel =
    criticals > 0 ? "Critical overlap" : warnings > 0 ? "Bounds touching" : "Separated";
  return (
    <section className="lab-diagnostics" aria-label="Separation diagnostics">
      <div className="lab-diag-metrics">
        <div>
          <span>Colours</span>
          <strong>{total}</strong>
        </div>
        <div>
          <span>Bits</span>
          <strong>{bits}</strong>
        </div>
        <div className={warnings > 0 ? "is-warning" : undefined}>
          <span>Warning</span>
          <strong>{warnings}</strong>
        </div>
        <div className={criticals > 0 ? "is-critical" : undefined}>
          <span>Critical</span>
          <strong>{criticals}</strong>
        </div>
      </div>
      <div className="lab-diag-status">
        <span className={`lab-status-dot is-${status}`} aria-hidden="true" />
        <strong>{statusLabel}</strong>
        <span className="lab-min-delta">min ΔE {minDelta.toFixed(1)}</span>
        {conflicts.length > 0 && (
          <button
            type="button"
            className={`lab-diag-toggle is-${status}`}
            aria-expanded={open}
            onClick={onToggleOpen}
          >
            Conflicts {conflicts.length}
            <span aria-hidden="true">{open ? "▾" : "▸"}</span>
          </button>
        )}
      </div>
      {warningMessages.length > 0 && (
        <p className="lab-palette-note" role="alert" title={warningMessages.join(" ")}>
          {warningMessages[0]}
          {warningMessages.length > 1 ? ` (+${warningMessages.length - 1} more)` : ""}
        </p>
      )}
      {open && conflicts.length > 0 && (
        <div className="lab-conflict-scroll">
          {conflicts.map((pair) => (
            <button
              key={pair.key}
              type="button"
              className={`lab-conflict-row is-${pair.severity}${focusedPairKey === pair.key ? " is-focused" : ""}`}
              aria-pressed={pinnedPairKey === pair.key}
              onPointerEnter={() => onPairHover(pair.key)}
              onPointerLeave={() => onPairHover(null)}
              onFocus={() => onPairHover(pair.key)}
              onBlur={() => onPairHover(null)}
              onClick={() => onPairToggle(pair.key)}
            >
              <ConflictSwatches palette={palette} pair={pair} />
              <span className="lab-conflict-names">
                #{pair.a + 1} <i>↔</i> #{pair.b + 1}
              </span>
              <span className={`lab-conflict-sev is-${pair.severity}`}>
                {pair.severity === "critical" ? "Critical" : "Warning"}
              </span>
              <span className="lab-conflict-meta">
                {pair.overlapPercent.toFixed(0)}% overlap
              </span>
              <span className="lab-conflict-meta">ΔE {pair.deltaE.toFixed(1)}</span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
