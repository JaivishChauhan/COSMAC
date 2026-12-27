import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type Dispatch,
  type KeyboardEvent as ReactKeyboardEvent,
  type SetStateAction,
} from "react";
import { Check, Minus, Plus, RotateCcw, X } from "lucide-react";
import {
  activeCellScale,
  ColourControls,
  DownloadActions,
  StudioIcon,
  StyleControls,
  TuneControls,
  type StudioIconName,
} from "./StudioControls";
import { ColorWheelLab } from "./ColorWheelLab";
import { studioScrollState, type StudioScrollPhase } from "./customiseScroll";
import { SymbolFlipController } from "./symbolAnimation";
import {
  detectGridUpgrade,
  gridLayoutKey,
  type GridSnapshot,
  type GridUpgrade,
} from "./gridUpgrade";
import {
  nextMastheadReveal,
  shouldEngageStudioChrome,
} from "./studioChrome";
import {
  HIGH_RES_DECODE_MAX_SIDE,
  encodedPaletteFor,
  fieldLabel,
  shapedSquareGridFor,
  shapedVersionGrid,
  svgToImageData,
  type ModulePattern,
  type SymbolConfig,
  type SymbolResult,
} from "./cosmac";
import { describePayload } from "./payloadEstimate";
import {
  bitsForColours,
  fieldCellCount,
  latticeCapacity,
  preparedPayloadBytes,
} from "@/core/shared/lattice";
import { squareTotalCells } from "@/core/shared/square";
import { VERSION_GRIDS } from "@/core/shared/versions";
import type { DecodeResponse } from "@/features/decoder/decode.worker";

/**
 * Returns the longest Unicode-code-point prefix whose encoded payload fits `maxBytes`.
 * Uses `preparedPayloadBytes` so LZSS compression savings are respected.
 */
function trimTextToCapacity(text: string, maxBytes: number): string {
  if (maxBytes <= 0) return "";
  if (preparedPayloadBytes(text) <= maxBytes) return text;
  const chars = Array.from(text);
  let lo = 0;
  let hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (preparedPayloadBytes(chars.slice(0, mid).join("")) <= maxBytes) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return chars.slice(0, lo).join("");
}

const DECODE_CHECK_DELAY_MS = 350;
const DECODE_CHECK_WIDTH = 720;
const MIN_CHECK_CELL_PX = 16;
const MIN_CHECK_DENSE_CELL_PX = 20;

function decodeCheckWidth(cols: number, dense: boolean): number {
  const minCellPx = dense ? MIN_CHECK_DENSE_CELL_PX : MIN_CHECK_CELL_PX;
  return Math.min(HIGH_RES_DECODE_MAX_SIDE, Math.max(DECODE_CHECK_WIDTH, Math.ceil((cols + 4) * minCellPx)));
}

type DecodeCheck =
  | { status: "idle" }
  | { status: "checking" }
  | { status: "pass"; cells: string; colours: number; ms: number; textMatches: boolean }
  | { status: "fail"; ms: number }
  | { status: "error" };

export type ControlTab = "style" | "colour" | "tune";

const CONTROL_TABS: readonly { id: ControlTab; icon: StudioIconName; label: string }[] = [
  { id: "style", icon: "style", label: "Style" },
  { id: "colour", icon: "palette", label: "Colours" },
  { id: "tune", icon: "sliders", label: "Tune" },
];

const ZOOM_DEFAULT = 1;
const ZOOM_MIN = 0.5;
const ZOOM_MAX = 2;
const ZOOM_STEP = 0.05;

function readSvgAspect(svg: string): number {
  const match = svg.match(/viewBox="([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)"/);
  if (!match) return 1;
  const w = Number.parseFloat(match[3]);
  const h = Number.parseFloat(match[4]);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return 1;
  return w / h;
}

function clampZoom(value: number): number {
  const clamped = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, value));
  return Math.round(clamped * 1000) / 1000;
}

function formatZoomPercent(zoom: number): string {
  const pct = Math.round(zoom * 1000) / 10;
  return Number.isInteger(pct) ? `${pct}` : pct.toFixed(1);
}

const STUDIO_TIPS: readonly { readonly title: string; readonly body: string }[] = [
  {
    title: "More space",
    body: "Raise colours (4 → 8 → 16) or pick the Maximum preset to pack more data into the same grid.",
  },
  {
    title: "Safer scans",
    body: "Use EC Q or H for printed labels, curved packaging, stickers, and angled camera shots.",
  },
  {
    title: "Sharp output",
    body: "Keep the white margin intact around the timing ring and export SVG or PNG for print.",
  },
  {
    title: "Colour contrast",
    body: "High-contrast palettes like CMYK or Classic scan faster than pastel palettes under dim light.",
  },
  {
    title: "Compression",
    body: "Long URLs, JSON, and repeated text shrink automatically to keep the grid smaller.",
  },
  {
    title: "Shape vs size",
    body: "Circle and polygon fields look cleaner on badges, while Rect packs the most bytes per pixel.",
  },
  {
    title: "Custom grids",
    body: "Switch to Tune to pin a custom grid size — smaller grids still step up if payload overflows.",
  },
  {
    title: "Quick share",
    body: "Use Copy to paste a lossless PNG directly into Figma, Docs, or chat without saving a file.",
  },
  {
    title: "Print sizing",
    body: "For 16 colours or dense grids, print larger with matte finish to avoid glare between cells.",
  },
  {
    title: "Local decode",
    body: "Every verification check runs offline in a Web Worker — your payload never leaves the browser.",
  },
];

const TIP_ROTATE_MS = 6500;

function StudioTips() {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (paused) return;
    if (typeof window === "undefined") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const id = window.setInterval(() => {
      setIndex((prev) => (prev + 1) % STUDIO_TIPS.length);
    }, TIP_ROTATE_MS);
    return () => window.clearInterval(id);
  }, [paused]);

  const tip = STUDIO_TIPS[index];
  const next = () => setIndex((prev) => (prev + 1) % STUDIO_TIPS.length);

  return (
    <div
      className="cs-tips"
      aria-label="Studio tips"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <div className="cs-tips-head">
        <span>Tip</span>
        <span className="cs-tips-meta">
          <span className="cs-tips-count">
            {index + 1} / {STUDIO_TIPS.length}
          </span>
          <button
            type="button"
            className="cs-tips-next"
            aria-label="Next tip"
            onClick={next}
          >
            Next
          </button>
        </span>
      </div>
      <p key={index} className="cs-tips-body" aria-live="polite">
        <strong>{tip.title}:</strong> {tip.body}
      </p>
    </div>
  );
}

export function Customise({
  config,
  setConfig,
  result,
  error,
  fallback,
  tab,
  onTabChange,
  restoreStoredConfig,
}: {
  config: SymbolConfig;
  setConfig: Dispatch<SetStateAction<SymbolConfig>>;
  result: SymbolResult | null;
  error: string | null;
  fallback: boolean;
  tab: ControlTab;
  onTabChange: (tab: ControlTab) => void;
  restoreStoredConfig: boolean;
}) {
  const [check, setCheck] = useState<DecodeCheck>({ status: "idle" });
  const [previewZoom, setPreviewZoom] = useState(ZOOM_DEFAULT);
  const [zoomDraft, setZoomDraft] = useState<string | null>(null);
  const [gridUpgrade, setGridUpgrade] = useState<GridUpgrade | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const checkIdRef = useRef(0);
  const runwayRef = useRef<HTMLElement | null>(null);
  const pinRef = useRef<HTMLDivElement | null>(null);
  const payloadRef = useRef<HTMLTextAreaElement | null>(null);
  const previewRef = useRef<HTMLDivElement | null>(null);
  const flipCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const flipControllerRef = useRef<SymbolFlipController | null>(null);
  const upgradeRef = useRef<GridSnapshot | null>(null);
  // Stable identity: the decode effect depends on palette; a fresh array would retrigger it every render.
  const palette = useMemo(() => encodedPaletteFor(config), [config]);
  const byteCount = new TextEncoder().encode(config.text).length;
  const activePattern: ModulePattern = config.pattern ?? config.cells ?? "hex";
  const activeGeometry =
    activePattern === "hex" ? "hex" : activePattern === "triangle" ? "triangle" : "square";
  const isPocketPattern =
    activePattern === "dot" ||
    activePattern === "octagon" ||
    activePattern === "diamond" ||
    activePattern === "star" ||
    activePattern === "cross";
  const pocketOn = Boolean(config.interstitial) && isPocketPattern;
  const fixedCapacityBytes = useMemo(() => {
    const isFixedVersion = config.version !== undefined;
    const isCustomGrid =
      !isFixedVersion && (config.customRows !== undefined || config.customCols !== undefined);
    if (!isFixedVersion && !isCustomGrid) return null;
    const capBits = bitsForColours(config.colours) + (config.dualChannel ? 1 : 0);
    const versions = VERSION_GRIDS[activeGeometry];
    let rows: number;
    let cols: number;
    if (isFixedVersion) {
      const dims =
        config.field === "rect"
          ? versions.find((v) => v.version === config.version) ?? versions[0]
          : shapedVersionGrid(activeGeometry, config.version!);
      rows = dims.rows;
      cols = dims.cols;
    } else {
      const fallback = versions[2];
      if (config.field !== "rect") {
        const logicalSize =
          activeGeometry === "hex"
            ? (config.customCols ?? config.customRows ?? fallback.cols)
            : (config.customRows ?? config.customCols ?? fallback.rows);
        const dims = shapedSquareGridFor(activeGeometry, logicalSize);
        rows = dims.rows;
        cols = dims.cols;
      } else {
        const maxRows = activeGeometry === "triangle" ? 64 : 128;
        rows = Math.min(maxRows, config.customRows ?? fallback.rows);
        cols = Math.min(128, config.customCols ?? fallback.cols);
        if (activeGeometry === "triangle" && cols % 2 !== 0) cols = Math.max(4, cols - 1);
      }
    }
    const cells =
      activeGeometry === "square" && pocketOn
        ? squareTotalCells(rows, cols, config.field, true)
        : fieldCellCount(activeGeometry, rows, cols, config.field);
    return latticeCapacity(rows, cols, capBits, config.ecLevel, cells);
  }, [
    config.version,
    config.customRows,
    config.customCols,
    config.colours,
    config.dualChannel,
    config.field,
    config.ecLevel,
    activeGeometry,
    pocketOn,
  ]);
  const encodedBytes = useMemo(() => preparedPayloadBytes(config.text), [config.text]);
  const overCapacityBytes =
    fixedCapacityBytes !== null ? Math.max(0, encodedBytes - fixedCapacityBytes) : 0;
  const isCustomOversized =
    config.version === undefined &&
    (config.customRows !== undefined || config.customCols !== undefined) &&
    fixedCapacityBytes !== null &&
    fixedCapacityBytes >= 64 &&
    overCapacityBytes === 0 &&
    encodedBytes / fixedCapacityBytes < 0.15;
  const usedPercent =
    fixedCapacityBytes && fixedCapacityBytes > 0
      ? Math.max(1, Math.round((encodedBytes / fixedCapacityBytes) * 100))
      : 0;
  const layoutKey = gridLayoutKey(config, activePattern);
  const displayedCellScale = activeCellScale(config, result);
  const symbolAspect = result ? readSvgAspect(result.svg) : 1;
  const capacityPercent =
    result && result.capacityBytes > 0
      ? Math.max(2, Math.min(100, Math.round((result.payloadBytes / result.capacityBytes) * 100)))
      : 0;
  const payloadLimit = result ? describePayload(result.capacityBytes) : null;
  const experimentalWarnings: string[] = [];
  if (config.dualChannel) {
    experimentalWarnings.push(
      "Experimental: Dual-channel (+1 bit inside each cell) — camera scan is not guaranteed on shaped frames, Cross, or Star.",
    );
  }
  if (displayedCellScale < 0.6) {
    experimentalWarnings.push(
      "Experimental: Grid density is below the recommended scale (0.60) — camera scan is not guaranteed at low resolution or tilt.",
    );
  }
  if ((config.cellGap ?? 0) > 0.2) {
    experimentalWarnings.push(
      "Warning: Gap above 0.20 shrinks each dot — camera scan is not guaranteed.",
    );
  }
  if (config.colours === 16) {
    experimentalWarnings.push(
      "Experimental: 16 colours are sensitive to lighting and white balance — camera scan is not guaranteed.",
    );
  }
  if (
    config.interstitial &&
    (activePattern === "dot" ||
      activePattern === "octagon" ||
      activePattern === "diamond" ||
      activePattern === "star" ||
      activePattern === "cross")
  ) {
    experimentalWarnings.push(
      "Experimental: Corner pockets — camera scan is not guaranteed at high grid density.",
    );
  }

  const expectedTextRef = useRef(config.text);

  useEffect(() => {
    const worker = new Worker(new URL("../decoder/decode.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (event: MessageEvent<DecodeResponse>) => {
      if (event.data.id !== checkIdRef.current) return;
      const { hit, ms } = event.data;
      setCheck(
        hit
          ? {
              status: "pass",
              cells: hit.cells,
              colours: hit.colours,
              ms,
              textMatches: hit.text === expectedTextRef.current,
            }
          : { status: "fail", ms },
      );
    };
    workerRef.current = worker;
    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (error || !result) {
      setCheck({ status: "idle" });
      return;
    }
    const id = ++checkIdRef.current;
    expectedTextRef.current = config.text;
    setCheck({ status: "checking" });
    let cancelled = false;
    const timer = window.setTimeout(() => {
      const checkWidth = decodeCheckWidth(result.cols, Boolean(config.dualChannel || config.interstitial));
      void svgToImageData(result.svg, config.background, checkWidth)
        .then((frame) => {
          if (cancelled) return;
          workerRef.current?.postMessage(
            {
              id,
              rgba: frame.rgba,
              width: frame.width,
              height: frame.height,
              palette,
              rotations: false,
            },
            [frame.rgba.buffer],
          );
        })
        .catch(() => {
          if (!cancelled) setCheck({ status: "error" });
        });
    }, DECODE_CHECK_DELAY_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [result, error, config.background, config.text, palette]);

  useLayoutEffect(() => {
    const runway = runwayRef.current;
    const pin = pinRef.current;
    if (!runway || !pin) return;
    const root = document.documentElement;
    const mastheadShell = document.querySelector<HTMLElement>(".masthead-shell");
    const masthead = mastheadShell?.querySelector<HTMLElement>(".masthead") ?? null;
    const compactQuery = window.matchMedia("(max-width: 900px)");
    let frame = 0;
    let lastEnter = -1;
    let lastLeave = -1;
    let lastPhase: StudioScrollPhase | "" = "";
    let engaged = false;
    let revealed = false;

    const setRevealed = (next: boolean) => {
      if (next === revealed) return;
      revealed = next;
      mastheadShell?.classList.toggle("is-revealed", next);
    };

    const setEngaged = (next: boolean) => {
      if (next === engaged) return;
      engaged = next;
      if (next) root.dataset.studioEngaged = "true";
      else delete root.dataset.studioEngaged;
      if (!next) setRevealed(false);
    };

    const apply = () => {
      frame = 0;
      const rect = runway.getBoundingClientRect();
      const pinHeight = pin.offsetHeight || window.innerHeight;
      const travel = Math.max(1, rect.height - pinHeight);
      const next = studioScrollState(-rect.top, travel, pinHeight);
      if (next.enter !== lastEnter) {
        runway.style.setProperty("--cs-enter", next.enter.toFixed(4));
        lastEnter = next.enter;
      }
      if (next.leave !== lastLeave) {
        runway.style.setProperty("--cs-leave", next.leave.toFixed(4));
        lastLeave = next.leave;
      }
      if (next.phase !== lastPhase) {
        runway.dataset.phase = next.phase;
        lastPhase = next.phase;
      }
      setEngaged(
        shouldEngageStudioChrome(
          next.phase,
          rect.top,
          rect.bottom,
          window.innerHeight,
          compactQuery.matches,
        ),
      );
    };

    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(apply);
    };

    const onPointerMove = (event: PointerEvent) => {
      if (!engaged || event.pointerType === "touch") return;
      const headerBottom = masthead?.offsetHeight ?? 56;
      setRevealed(nextMastheadReveal(event.clientY, headerBottom));
    };

    const onPointerLeave = () => {
      if (!engaged) return;
      setRevealed(false);
    };

    const onBlur = () => {
      setRevealed(false);
    };

    apply();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("blur", onBlur);
    document.documentElement.addEventListener("pointerleave", onPointerLeave);
    compactQuery.addEventListener?.("change", schedule);
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    observer?.observe(runway);
    observer?.observe(pin);
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("blur", onBlur);
      document.documentElement.removeEventListener("pointerleave", onPointerLeave);
      compactQuery.removeEventListener?.("change", schedule);
      observer?.disconnect();
      delete root.dataset.studioEngaged;
      mastheadShell?.classList.remove("is-revealed");
    };
  }, []);

  useEffect(() => {
    const controller = new SymbolFlipController();
    flipControllerRef.current = controller;
    return () => {
      controller.dispose();
      flipControllerRef.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    const controller = flipControllerRef.current;
    if (!controller) return;
    controller.attach(previewRef.current, flipCanvasRef.current);
    controller.update(result?.svg ?? "");
  }, [result]);

  useLayoutEffect(() => {
    const input = payloadRef.current;
    if (!input) return;
    const resize = () => {
      const styles = window.getComputedStyle(input);
      const maxHeight = parseFloat(styles.maxHeight);
      const cap = Number.isFinite(maxHeight) ? maxHeight : input.scrollHeight;
      const border = input.offsetHeight - input.clientHeight;
      const scrollTop = input.scrollTop;
      input.style.height = "auto";
      const content = input.scrollHeight + border;
      input.style.height = `${Math.min(content, cap)}px`;
      input.style.overflowY = content > cap + 1 ? "auto" : "hidden";
      input.scrollTop = scrollTop;
    };
    resize();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, [config.text]);

  useEffect(() => {
    if (!result) {
      upgradeRef.current = null;
      setGridUpgrade((current) => (current ? null : current));
      return;
    }
    const snapshot: GridSnapshot = {
      layoutKey,
      rows: result.rows,
      cols: result.cols,
      payloadBytes: result.payloadBytes,
      capacityBytes: result.capacityBytes,
    };
    const previous = upgradeRef.current;
    upgradeRef.current = snapshot;
    const upgrade = detectGridUpgrade(previous, snapshot, Boolean(error));
    if (upgrade) {
      setGridUpgrade(upgrade);
      return;
    }
    if (!previous || Boolean(error) || previous.layoutKey !== layoutKey) {
      setGridUpgrade((current) => (current ? null : current));
    }
  }, [result, error, layoutKey]);

  useEffect(() => {
    if (!gridUpgrade) return;
    const timer = window.setTimeout(() => setGridUpgrade(null), 6500);
    return () => window.clearTimeout(timer);
  }, [gridUpgrade]);

  const patch = (partial: Partial<SymbolConfig>) =>
    setConfig((previous) => ({ ...previous, ...partial }));

  const handleTabKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    let next = index;
    if (event.key === "ArrowRight") next = (index + 1) % CONTROL_TABS.length;
    else if (event.key === "ArrowLeft") next = (index - 1 + CONTROL_TABS.length) % CONTROL_TABS.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = CONTROL_TABS.length - 1;
    else return;
    event.preventDefault();
    onTabChange(CONTROL_TABS[next].id);
    event.currentTarget.parentElement
      ?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
      [next]?.focus();
  };

  return (
    <section
      id="customise"
      className="cs-runway"
      ref={runwayRef}
      aria-labelledby="customise-title"
    >
      <h2 id="customise-title" className="visually-hidden">
        COSMAC Studio symbol designer
      </h2>
      <div className="cs-pin" ref={pinRef}>
        <div className="cs-app">
          <div className="cs-workspace">
            <form
              className="cs-console"
              onSubmit={(event) => event.preventDefault()}
              aria-label="Symbol controls"
            >
              <div className="cs-payload" data-tour="content">
                <div className="cs-payload-head">
                  <label className="cs-kicker" htmlFor="customise-payload-input">
                    Content
                  </label>
                  <span className={`cs-bytes${overCapacityBytes > 0 ? " is-over" : ""}`}>
                    {fixedCapacityBytes !== null
                      ? overCapacityBytes > 0
                        ? `${encodedBytes} / ${fixedCapacityBytes} B · +${overCapacityBytes} over`
                        : `${encodedBytes} / ${fixedCapacityBytes} B`
                      : `${byteCount} ${byteCount === 1 ? "byte" : "bytes"} · UTF-8`}
                  </span>
                </div>
                <textarea
                  ref={payloadRef}
                  id="customise-payload-input"
                  className="cs-payload-input"
                  rows={1}
                  value={config.text}
                  aria-invalid={error ? true : undefined}
                  onChange={(event) => patch({ text: event.target.value })}
                  spellCheck={false}
                  placeholder="cosmac.codes"
                />
                {!error && isCustomOversized && (
                  <p className="field-hint">
                    Mostly padding ({usedPercent}% used) — smaller grid scans easier.
                  </p>
                )}
                {error && (
                  <div className="cs-alert" role="alert">
                    <span>
                      {error}
                      {fallback ? " Showing a fallback symbol." : ""}
                    </span>
                    {fixedCapacityBytes !== null && overCapacityBytes > 0 && (
                      <button
                        type="button"
                        className="cs-trim-btn"
                        onClick={() =>
                          patch({ text: trimTextToCapacity(config.text, fixedCapacityBytes) })
                        }
                      >
                        Trim to fit
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div className="cs-tabs" role="tablist" aria-label="Control groups">
                {CONTROL_TABS.map((item, index) => (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    id={`cs-tab-${item.id}`}
                    className="cs-tab"
                    aria-selected={tab === item.id}
                    aria-controls={`cs-panel-${item.id}`}
                    tabIndex={tab === item.id ? 0 : -1}
                    onClick={() => onTabChange(item.id)}
                    onKeyDown={(event) => handleTabKeyDown(event, index)}
                  >
                    <StudioIcon name={item.icon} className="cs-tab-icon" size={13} />
                    {item.label}
                  </button>
                ))}
              </div>

              <div
                className="cs-panel"
                role="tabpanel"
                id={`cs-panel-${tab}`}
                aria-labelledby={`cs-tab-${tab}`}
              >
                {tab === "style" && <StyleControls config={config} patch={patch} />}
                {tab === "colour" && (
                  <ColourControls
                    config={config}
                    patch={patch}
                    paletteEditor={
                      <ColorWheelLab
                        config={config}
                        setConfig={setConfig}
                        restoreStoredConfig={restoreStoredConfig}
                      />
                    }
                  />
                )}
                {tab === "tune" && (
                  <TuneControls
                    config={config}
                    patch={patch}
                    result={result}
                    activePattern={activePattern}
                  />
                )}
              </div>
            </form>

            <div className="cs-stage" data-tour="preview">
              <div className="cs-stage-head">
                <div className="cs-stage-heading">
                  <span className="cs-kicker">Live specimen</span>
                  <h3 className="cs-stage-title">
                    {fieldLabel(config.field)}
                    <span className="cs-stage-pattern">{activePattern}</span>
                  </h3>
                </div>
                <div className="cs-stage-chips" aria-hidden="true">
                  <span className="cs-data-chip">
                    <span>Grid</span>
                    {result ? `${result.rows}×${result.cols}` : "—"}
                  </span>
                  <span className="cs-data-chip">
                    <span>Cell</span>
                    {displayedCellScale.toFixed(2)}
                  </span>
                  <span className="cs-data-chip">
                    <span>EC</span>
                    {config.ecLevel}
                  </span>
                </div>
              </div>

              <div className="cs-viewport">
                <div className="cs-brackets" aria-hidden="true">
                  <span />
                  <span />
                  <span />
                  <span />
                </div>
                <div
                  id="customise-preview-symbol"
                  ref={previewRef}
                  className="preview-symbol cs-symbol"
                  role={result ? "img" : undefined}
                  aria-label={
                    result
                      ? `COSMAC symbol, ${activePattern} pattern, ${config.colours} colours, error correction ${config.ecLevel}`
                      : undefined
                  }
                  style={
                    {
                      "--cs-symbol-aspect": symbolAspect.toFixed(4),
                      "--cs-symbol-zoom": previewZoom,
                    } as CSSProperties
                  }
                >
                  {result ? (
                    <div
                      className="cs-symbol-svg"
                      dangerouslySetInnerHTML={{ __html: result.svg }}
                    />
                  ) : (
                    <p className="preview-error" role="status">
                      No symbol at current settings.
                    </p>
                  )}
                  <canvas ref={flipCanvasRef} className="cs-symbol-canvas" aria-hidden="true" />
                </div>
                <div className="cs-corner-br">
                  <span className="cs-view-meta cs-view-br-inline" aria-hidden="true">
                    {config.colours} tones
                  </span>
                  <div className="cs-zoom" role="group" aria-label="Preview zoom">
                    <button
                      type="button"
                      className="cs-zoom-btn"
                      aria-label="Zoom out 5%"
                      disabled={previewZoom <= ZOOM_MIN}
                      onClick={() => setPreviewZoom((z) => clampZoom(z - ZOOM_STEP))}
                    >
                      <Minus size={12} strokeWidth={2.2} aria-hidden="true" />
                    </button>
                    <label className="cs-zoom-field">
                      <input
                        type="text"
                        inputMode="decimal"
                        className="cs-zoom-input"
                        aria-label="Custom zoom percentage"
                        value={zoomDraft ?? formatZoomPercent(previewZoom)}
                        onFocus={(event) => {
                          setZoomDraft(formatZoomPercent(previewZoom));
                          event.currentTarget.select();
                        }}
                        onChange={(event) => setZoomDraft(event.target.value)}
                        onBlur={() => {
                          if (zoomDraft !== null) {
                            const parsed = Number.parseFloat(zoomDraft.replace("%", "").trim());
                            if (Number.isFinite(parsed)) {
                              setPreviewZoom(clampZoom(parsed / 100));
                            }
                          }
                          setZoomDraft(null);
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.currentTarget.blur();
                          } else if (event.key === "Escape") {
                            setZoomDraft(null);
                            event.currentTarget.blur();
                          } else if (event.key === "ArrowUp") {
                            event.preventDefault();
                            const next = clampZoom(previewZoom + ZOOM_STEP);
                            setPreviewZoom(next);
                            setZoomDraft(formatZoomPercent(next));
                          } else if (event.key === "ArrowDown") {
                            event.preventDefault();
                            const next = clampZoom(previewZoom - ZOOM_STEP);
                            setPreviewZoom(next);
                            setZoomDraft(formatZoomPercent(next));
                          }
                        }}
                      />
                      <span className="cs-zoom-unit" aria-hidden="true">
                        %
                      </span>
                    </label>
                    <button
                      type="button"
                      className="cs-zoom-btn"
                      aria-label="Zoom in 5%"
                      disabled={previewZoom >= ZOOM_MAX}
                      onClick={() => setPreviewZoom((z) => clampZoom(z + ZOOM_STEP))}
                    >
                      <Plus size={12} strokeWidth={2.2} aria-hidden="true" />
                    </button>
                    {previewZoom !== ZOOM_DEFAULT && (
                      <button
                        type="button"
                        className="cs-zoom-btn cs-zoom-reset"
                        aria-label={`Reset zoom to ${formatZoomPercent(ZOOM_DEFAULT)}%`}
                        title={`Reset zoom to ${formatZoomPercent(ZOOM_DEFAULT)}%`}
                        onClick={() => setPreviewZoom(ZOOM_DEFAULT)}
                      >
                        <RotateCcw size={11} strokeWidth={2.2} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>

            <aside className="cs-rail" aria-label="Verification, readout and export">
              <section className="cs-rail-section cs-rail-verify" data-tour="verify">
                <div className="cs-rail-label">
                  <span>Verification</span>
                  <span>Local worker</span>
                </div>
                <div
                  className={`decode-check decode-${check.status} cs-decode`}
                  role="status"
                  aria-live="polite"
                >
                  <div className="cs-decode-top">
                    <span
                      className="bench-led cs-decode-led"
                      data-state={check.status}
                      aria-hidden="true"
                    />
                    <span className="decode-check-label">
                      {check.status === "idle" && "Decode check"}
                      {check.status === "checking" && "Checking decode…"}
                      {check.status === "pass" && "Decodes"}
                      {check.status === "fail" && "Does not decode at this size"}
                      {check.status === "error" && "Decode check unavailable in this browser"}
                    </span>
                    {check.status === "pass" && (
                      <>
                        <span className="cs-decode-latency">
                          <span className="cs-decode-latency-value">
                            {Math.round(check.ms)}
                          </span>
                          <span className="cs-decode-latency-unit">ms</span>
                        </span>
                        <span className="decode-check-mark" aria-hidden="true">
                          <Check size={13} strokeWidth={2.4} />
                        </span>
                      </>
                    )}
                    {check.status === "fail" && (
                      <span className="decode-check-mark" aria-hidden="true">
                        <X size={13} strokeWidth={2.4} />
                      </span>
                    )}
                  </div>
                  {check.status === "idle" && (
                    <span className="decode-check-meta">
                      {error ? "paused until the error is fixed" : "runs after every change"}
                    </span>
                  )}
                  {check.status === "checking" && (
                    <span className="decode-check-meta">sampling the rendered frame</span>
                  )}
                  {check.status === "fail" && (
                    <span className="decode-check-meta">
                      raise the cell scale or shorten the payload
                    </span>
                  )}
                  {check.status === "pass" && !check.textMatches && (
                    <span className="decode-check-warn">payload mismatch</span>
                  )}
                </div>

                {experimentalWarnings.length > 0 && (
                  <details className="bench-limits cs-limits">
                    <summary>
                      {experimentalWarnings.length} experimental limit
                      {experimentalWarnings.length === 1 ? "" : "s"}
                    </summary>
                    {experimentalWarnings.map((msg) => (
                      <p key={msg}>{msg}</p>
                    ))}
                  </details>
                )}
              </section>

              {result && (
                <section className="cs-rail-section cs-rail-readout" data-tour="readout">
                  <div className="cs-rail-label">
                    <span>Readout</span>
                    <span>COSMAC v{result.version}</span>
                  </div>
                  <dl className="readout cs-readout">
                    {(() => {
                      const savedBytes = byteCount - result.payloadBytes;
                      const savedPercent =
                        byteCount > 0 && savedBytes > 0
                          ? Math.round((savedBytes / byteCount) * 100)
                          : 0;
                      return (
                        <div
                          title={
                            savedBytes > 0
                              ? `Compressed ${byteCount} → ${result.payloadBytes} bytes`
                              : "No compression savings on this content"
                          }
                        >
                          <dt>Compressed</dt>
                          <dd>{savedBytes > 0 ? `−${savedPercent}%` : "0%"}</dd>
                        </div>
                      );
                    })()}
                    <div>
                      <dt>Grid</dt>
                      <dd>
                        {result.rows}×{result.cols}
                      </dd>
                    </div>
                    <div>
                      <dt>Cells</dt>
                      <dd>{result.usedCells}</dd>
                    </div>
                    <div title="Bytes used inside the code after compression / total space available">
                      <dt>Used</dt>
                      <dd>
                        {result.payloadBytes} / {result.capacityBytes} bytes
                      </dd>
                    </div>
                    {payloadLimit && (
                      <>
                        <div title="Raw UTF-8 character capacity of this grid">
                          <dt>Char limit</dt>
                          <dd>~{payloadLimit.rawChars.toLocaleString()} chars</dd>
                        </div>
                        {payloadLimit.compressedChars !== null && (
                          <div title="Estimated character capacity after compression for typical text">
                            <dt>Compressed limit</dt>
                            <dd>~{payloadLimit.compressedChars.toLocaleString()} chars</dd>
                          </div>
                        )}
                      </>
                    )}
                  </dl>
                  <div
                    className="cs-meter"
                    role="img"
                    aria-label={`Capacity load ${capacityPercent} percent`}
                  >
                    <div className="cs-meter-head">
                      <span>Capacity load</span>
                      <span>{capacityPercent}%</span>
                    </div>
                    <div className="cs-meter-track" aria-hidden="true">
                      <span style={{ width: `${capacityPercent}%` }} />
                    </div>
                  </div>
                  <div className="cs-autogrow-note" role="note">
                    <span className="cs-upgrade-icon" aria-hidden="true">
                      i
                    </span>
                    <div className="cs-upgrade-copy">
                      <strong>Grid auto-grows with payload</strong>
                      <span>
                        High load is safe — the grid automatically steps up when your content
                        exceeds the current capacity.
                      </span>
                    </div>
                  </div>
                  <StudioTips />
                  {gridUpgrade && (
                    <div className="cs-upgrade" role="status" aria-live="polite">
                      <span className="cs-upgrade-icon" aria-hidden="true">
                        i
                      </span>
                      <div className="cs-upgrade-copy">
                        <strong>
                          Grid stepped up to {gridUpgrade.toRows}×{gridUpgrade.toCols}
                        </strong>
                        <span>
                          Payload exceeded the {gridUpgrade.fromRows}×{gridUpgrade.fromCols}{" "}
                          capacity of {gridUpgrade.fromCapacityBytes} B, so it reflowed
                          automatically.
                        </span>
                      </div>
                      <button
                        type="button"
                        className="cs-upgrade-close"
                        aria-label="Dismiss grid upgrade notice"
                        onClick={() => setGridUpgrade(null)}
                      >
                        ×
                      </button>
                    </div>
                  )}
                </section>
              )}

              {result && (
                <section className="cs-rail-section cs-rail-export" data-tour="export">
                  <div className="cs-rail-label">
                    <span>Export</span>
                    <span>6 formats</span>
                  </div>
                  <DownloadActions
                    result={result}
                    field={config.field}
                    colorVariant={
                      config.customPalette?.length
                        ? "custom"
                        : (config.palettePreset ?? "classic")
                    }
                    colours={config.colours}
                    className="preview-actions cs-actions"
                  />
                </section>
              )}
            </aside>
          </div>
        </div>
      </div>
    </section>
  );
}
