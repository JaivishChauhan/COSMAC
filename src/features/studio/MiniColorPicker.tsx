import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import {
  SCAN_SAFE_DELTA_E,
  hexToHsv,
  hsvToHex,
  nearestClash,
  nearestSafeColour,
} from "./colour-math";
import { placePicker } from "./pickerPlacement";

export { hexToHsv, hsvToHex };

const QUICK_SWATCHES = [
  "#000000",
  "#FFFFFF",
  "#E00000",
  "#00C000",
  "#2030E0",
  "#FFE000",
  "#00E0E0",
  "#F080E0",
  "#FF6B00",
  "#7C3AED",
] as const;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

interface FrameHandle {
  id: number;
  raf: boolean;
}

function scheduleFrame(callback: () => void): FrameHandle {
  if (typeof window.requestAnimationFrame === "function") {
    return { id: window.requestAnimationFrame(callback), raf: true };
  }
  return { id: window.setTimeout(callback, 0), raf: false };
}

function cancelFrame(handle: FrameHandle): void {
  if (handle.raf) window.cancelAnimationFrame(handle.id);
  else window.clearTimeout(handle.id);
}

function ColorArea({
  color,
  hue,
  onChange,
  label,
}: {
  color: string;
  hue: number;
  onChange: (color: string) => void;
  label: string;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const rectRef = useRef<DOMRect | null>(null);
  const colorRef = useRef(color);
  colorRef.current = color;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const frameRef = useRef<FrameHandle | null>(null);
  const pendingRef = useRef<string | null>(null);
  const { s, v } = hexToHsv(color);

  useEffect(() => {
    return () => {
      if (frameRef.current) cancelFrame(frameRef.current);
    };
  }, []);

  const updateThumbDOM = (saturation: number, value: number, hex: string) => {
    const thumb = thumbRef.current;
    if (!thumb) return;
    thumb.style.left = `${clamp(saturation, 0, 1) * 100}%`;
    thumb.style.top = `${(1 - clamp(value, 0, 1)) * 100}%`;
    thumb.style.backgroundColor = hex;
  };

  useLayoutEffect(() => {
    if (dragging.current) return;
    updateThumbDOM(s, v, color);
  }, [s, v, color]);

  const flushFrame = () => {
    if (frameRef.current) {
      cancelFrame(frameRef.current);
      frameRef.current = null;
    }
    const pending = pendingRef.current;
    pendingRef.current = null;
    if (pending !== null && pending !== colorRef.current) {
      colorRef.current = pending;
      onChangeRef.current(pending);
    }
  };

  const commitNow = (next: string) => {
    if (frameRef.current) {
      cancelFrame(frameRef.current);
      frameRef.current = null;
    }
    pendingRef.current = null;
    if (next === colorRef.current) return;
    colorRef.current = next;
    onChangeRef.current(next);
  };

  const pick = (clientX: number, clientY: number, immediate: boolean) => {
    const rect = rectRef.current ?? rootRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return;

    const saturation = clamp((clientX - rect.left) / rect.width, 0, 1);
    const value = clamp(1 - (clientY - rect.top) / rect.height, 0, 1);
    const next = hsvToHex(hue, saturation, value);

    updateThumbDOM(saturation, value, next);

    if (next === colorRef.current) return;
    if (immediate) {
      commitNow(next);
      return;
    }
    pendingRef.current = next;
    if (frameRef.current) return;
    frameRef.current = scheduleFrame(() => {
      frameRef.current = null;
      const pending = pendingRef.current;
      pendingRef.current = null;
      if (pending === null || pending === colorRef.current) return;
      colorRef.current = pending;
      onChangeRef.current(pending);
    });
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    dragging.current = true;
    rectRef.current = event.currentTarget.getBoundingClientRect();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    pick(event.clientX, event.clientY, true);
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return;
    rectRef.current ??= event.currentTarget.getBoundingClientRect();
    pick(event.clientX, event.clientY, false);
  };

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return;
    dragging.current = false;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    flushFrame();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 0.1 : 0.02;
    let nextSaturation = s;
    let nextValue = v;
    switch (event.key) {
      case "ArrowLeft":
        nextSaturation = s - step;
        break;
      case "ArrowRight":
        nextSaturation = s + step;
        break;
      case "ArrowUp":
        nextValue = v + step;
        break;
      case "ArrowDown":
        nextValue = v - step;
        break;
      default:
        return;
    }
    event.preventDefault();
    commitNow(hsvToHex(hue, clamp(nextSaturation, 0, 1), clamp(nextValue, 0, 1)));
  };

  return (
    <div
      ref={rootRef}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(s * 100)}
      aria-valuetext={`Saturation ${Math.round(s * 100)}%, value ${Math.round(v * 100)}%`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
      onKeyDown={handleKeyDown}
      className="mini-area"
      style={{ backgroundColor: hsvToHex(hue, 1, 1) }}
    >
      <div className="mini-area-white" />
      <div className="mini-area-black" />
      <div ref={thumbRef} className="mini-area-thumb" />
    </div>
  );
}

function HueSlider({
  hue,
  onChange,
  label,
}: {
  hue: number;
  onChange: (hue: number) => void;
  label: string;
}) {
  return (
    <label className="mini-hue">
      <span>Hue</span>
      <input
        type="range"
        min={0}
        max={360}
        value={Math.round(hue)}
        aria-label={label}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </label>
  );
}

export function MiniColorSwatch({
  color,
  label,
  onChange,
  hasWarning = false,
  siblings = [],
}: {
  color: string;
  label: string;
  onChange: (nextHex: string) => void;
  hasWarning?: boolean;
  siblings?: readonly string[];
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(color.toUpperCase());
  const [hue, setHue] = useState(() => hexToHsv(color).h);
  const [noFix, setNoFix] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const [placement, setPlacement] = useState<"down" | "up">("down");
  const [maxHeight, setMaxHeight] = useState<number | null>(null);

  useEffect(() => {
    setDraft(color.toUpperCase());
    setNoFix(false);
    const next = hexToHsv(color);
    if (next.s > 0 && next.v > 0) setHue(next.h);
  }, [color]);

  useEffect(() => {
    if (!open) return;
    setNoFix(false);
    const onDown = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const clash = nearestClash(color, siblings);
  const unsafe = clash !== null && clash.deltaE < SCAN_SAFE_DELTA_E;

  useLayoutEffect(() => {
    if (!open) return;
    const pop = popRef.current;
    const wrap = wrapRef.current;
    if (!pop || !wrap) return;
    let clipTop = 0;
    let clipBottom = window.innerHeight;
    const masthead = document.querySelector<HTMLElement>(".masthead-shell");
    if (masthead) clipTop = Math.max(clipTop, masthead.getBoundingClientRect().bottom + 4);
    for (let el = wrap.parentElement; el; el = el.parentElement) {
      if (getComputedStyle(el).overflowY === "visible") continue;
      const rect = el.getBoundingClientRect();
      clipTop = Math.max(clipTop, rect.top);
      clipBottom = Math.min(clipBottom, rect.bottom);
    }
    const wrapRect = wrap.getBoundingClientRect();
    const next = placePicker(
      pop.scrollHeight,
      wrapRect.top - clipTop,
      clipBottom - wrapRect.bottom,
    );
    setPlacement(next.placement);
    setMaxHeight(next.maxHeight);
  }, [open, color, unsafe, noFix]);

  const commitDraft = (raw: string) => {
    setDraft(raw);
    const cleaned = raw.trim().replace(/^#?/, "#");
    if (/^#[0-9A-Fa-f]{6}$/.test(cleaned)) {
      onChange(cleaned.toUpperCase());
    }
  };

  return (
    <div ref={wrapRef} className="mini-picker-anchor">
      <button
        type="button"
        className={`mini-swatch-btn${hasWarning ? " is-warn" : ""}`}
        aria-label={label}
        aria-expanded={open}
        title={`${label}: ${color}`}
        style={{ backgroundColor: color }}
        onClick={() => setOpen((prev) => !prev)}
      />
      {open && (
        <div
          ref={popRef}
          className="mini-picker-popover"
          data-placement={placement}
          style={
            maxHeight === null
              ? undefined
              : { maxHeight, overflowY: "auto", overscrollBehavior: "contain" }
          }
          role="dialog"
          aria-label={label}
        >
          <div className="mini-picker-head">
            <span>{label}</span>
            <button
              type="button"
              className="mini-picker-close"
              onClick={() => setOpen(false)}
              aria-label="Close colour picker"
            >
              ×
            </button>
          </div>
          <ColorArea color={color} hue={hue} onChange={onChange} label={`${label} saturation and value`} />
          <HueSlider
            hue={hue}
            onChange={(nextHue) => {
              setHue(nextHue);
              const { s, v } = hexToHsv(color);
              onChange(hsvToHex(nextHue, s, v));
            }}
            label={`${label} hue`}
          />
          <div className="mini-picker-hex-row">
            <span className="mini-picker-chip" style={{ backgroundColor: color }} />
            <input
              type="text"
              value={draft}
              maxLength={7}
              spellCheck={false}
              aria-label={`${label} hex`}
              onChange={(e) => commitDraft(e.target.value)}
            />
          </div>
          {unsafe && clash && (
            <div className="mini-picker-scan" role="status">
              <span>
                {clash.deltaE === 0
                  ? `Same colour as ${clash.colour}.`
                  : `Only ΔE ${clash.deltaE.toFixed(1)} from ${clash.colour}; scans need ${SCAN_SAFE_DELTA_E}.`}
              </span>
              <button
                type="button"
                onClick={() => {
                  const next = nearestSafeColour(color, siblings);
                  if (next) onChange(next);
                  else setNoFix(true);
                }}
              >
                Use safe shade
              </button>
              {noFix && (
                <span className="mini-picker-scan-note">
                  No safe shade at this hue — reduce colours or pick another hue.
                </span>
              )}
            </div>
          )}
          <div className="mini-picker-presets">
            {QUICK_SWATCHES.map((swatch) => (
              <button
                key={swatch}
                type="button"
                aria-label={`Set ${label} to ${swatch}`}
                className={swatch.toUpperCase() === color.toUpperCase() ? "is-selected" : undefined}
                style={{ backgroundColor: swatch }}
                onClick={() => onChange(swatch)}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
