import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type KeyboardEvent,
  type PointerEvent,
  type SetStateAction,
} from "react";
import { findColorWarnings, paletteFor, rgbDistance, type SymbolConfig } from "./cosmac";
import { hexToHsv, hsvToHex } from "./colour-math";
import {
  BOUND_RADIUS_FRAC,
  SHADE_ZONE_RADIUS,
  TINT_ZONE_RADIUS,
  analyseConflicts,
  discPoint,
  formatWheelLabStorage,
  initialKnobPositions,
  knobPositionForColour,
  magnifierPosition,
  overlapLensPath,
  pairwiseDeltaE,
  parseWheelLabStorage,
  placeKnobLabels,
  wrapHue,
  type ConflictSeverity,
  type KnobPosition,
  type MovementMode,
  type ParsedWheelLabStorage,
} from "./color-wheel-core";
import {
  constrainColourMove,
  normalizeHexInput,
  optimisePaletteSeparation,
  resolvePressMove,
} from "./color-wheel-optimise";
import { DiagnosticsPanel, InspectorPanel, PaletteMatrix } from "./ColorWheelLabPanels";
import type { LatticeColours } from "@/core/shared/lattice";

export {
  BOUND_RADIUS_FRAC,
  SHADE_ZONE_RADIUS,
  TINT_ZONE_RADIUS,
  boundWarningLevel,
  colourAtDiscPoint,
  hueAtPoint,
  initialKnobPosition,
  initialKnobPositions,
  knobDistance,
  knobHue,
  knobPositionForColour,
  parkedRadiusFrac,
  radiusForColour,
  resolveKnobConflict,
} from "./color-wheel-core";
export type { BoundWarning, KnobPosition, MovementMode } from "./color-wheel-core";

const COLOUR_COUNTS: readonly LatticeColours[] = [2, 4, 8, 16];
const POSITIONS_STORAGE_KEY = "cosmac-wheel-lab-positions-v1";
const BLACK_INDICATOR_DISTANCE = 12;
const MAGNIFIER_SIZE = 104;
const MAGNIFIER_CANVAS = 160;
const MODES: readonly { id: MovementMode; label: string; note: string }[] = [
  { id: "free", label: "Free", note: "Knobs stay put." },
  { id: "smart", label: "Smart", note: "Crowded knobs push clear." },
  { id: "strict", label: "Strict", note: "Knobs slide, never overlap." },
];

const FIELD_CACHE = new Map<number, HTMLCanvasElement>();

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function readStoredLabState(): ParsedWheelLabStorage | null {
  try {
    return parseWheelLabStorage(window.localStorage.getItem(POSITIONS_STORAGE_KEY));
  } catch {
    return null;
  }
}

function fieldPixelRgb(hue: number, radius: number): [number, number, number] {
  const h = wrapHue(hue);
  const segment = h / 60;
  const x = 1 - Math.abs((segment % 2) - 1);
  let r = 0;
  let g = 0;
  let b = 0;
  if (segment < 1) {
    r = 1;
    g = x;
  } else if (segment < 2) {
    r = x;
    g = 1;
  } else if (segment < 3) {
    g = 1;
    b = x;
  } else if (segment < 4) {
    g = x;
    b = 1;
  } else if (segment < 5) {
    r = x;
    b = 1;
  } else {
    r = 1;
    b = x;
  }
  let red = Math.round(r * 255);
  let green = Math.round(g * 255);
  let blue = Math.round(b * 255);
  if (radius < TINT_ZONE_RADIUS) {
    const t = 1 - radius / TINT_ZONE_RADIUS;
    red = Math.round(red + (255 - red) * t);
    green = Math.round(green + (255 - green) * t);
    blue = Math.round(blue + (255 - blue) * t);
  } else if (radius > SHADE_ZONE_RADIUS) {
    const t = (radius - SHADE_ZONE_RADIUS) / (1 - SHADE_ZONE_RADIUS);
    red = Math.round(red * (1 - t));
    green = Math.round(green * (1 - t));
    blue = Math.round(blue * (1 - t));
  }
  return [red, green, blue];
}

function fieldCanvasFor(pixelSize: number): HTMLCanvasElement | null {
  const cached = FIELD_CACHE.get(pixelSize);
  if (cached) return cached;
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = pixelSize;
  canvas.height = pixelSize;
  const context = canvas.getContext("2d");
  if (!context) return null;
  const image = context.createImageData(pixelSize, pixelSize);
  const data = image.data;
  const radius = pixelSize / 2;
  for (let y = 0; y < pixelSize; y++) {
    const dy = (y + 0.5 - radius) / radius;
    for (let x = 0; x < pixelSize; x++) {
      const dx = (x + 0.5 - radius) / radius;
      const distance = Math.hypot(dx, dy);
      if (distance > 1) continue;
      const hue = wrapHue((Math.atan2(dy, dx) * 180) / Math.PI);
      const [red, green, blue] = fieldPixelRgb(hue, distance);
      const offset = (y * pixelSize + x) * 4;
      data[offset] = red;
      data[offset + 1] = green;
      data[offset + 2] = blue;
      data[offset + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  if (FIELD_CACHE.size >= 4) {
    const oldest = FIELD_CACHE.keys().next().value;
    if (oldest !== undefined) FIELD_CACHE.delete(oldest);
  }
  FIELD_CACHE.set(pixelSize, canvas);
  return canvas;
}

interface PendingDrag {
  readonly clientX: number;
  readonly clientY: number;
  readonly pointerType: string;
}

interface UndoSnapshot {
  readonly palette: readonly string[];
  readonly positions: KnobPosition[];
  readonly customPalette: readonly string[] | undefined;
}

export function ColorWheelLab({
  config,
  setConfig,
  restoreStoredConfig = false,
}: {
  config: SymbolConfig;
  setConfig: Dispatch<SetStateAction<SymbolConfig>>;
  restoreStoredConfig?: boolean;
}) {
  const [storedLab] = useState(readStoredLabState);
  const [restoreSavedConfig] = useState(restoreStoredConfig);
  const restorePaletteConfig =
    storedLab && restoreSavedConfig
      ? {
          colours: storedLab.count,
          palettePreset: storedLab.palettePreset ?? config.palettePreset,
          customPalette: storedLab.customPalette,
        }
      : null;
  const [hydrated, setHydrated] = useState(restorePaletteConfig === null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [positions, setPositions] = useState<KnobPosition[]>(() => {
    const initialPalette = paletteFor(restorePaletteConfig ?? config);
    return storedLab && storedLab.count === initialPalette.length
      ? storedLab.positions.map((position) => ({ ...position }))
      : initialKnobPositions(initialPalette);
  });
  const [mode, setMode] = useState<MovementMode>("smart");
  const [conflictFills, setConflictFills] = useState(true);
  const [magnifierEnabled, setMagnifierEnabled] = useState(true);
  const [locked, setLocked] = useState<Set<number>>(() => new Set());
  const [hexDraft, setHexDraft] = useState(() =>
    (paletteFor(restorePaletteConfig ?? config)[0] ?? "#000000").toUpperCase(),
  );
  const [copied, setCopied] = useState(false);
  const [diagOpen, setDiagOpen] = useState(true);
  const [hoverThumb, setHoverThumb] = useState<number | null>(null);
  const [hoverPair, setHoverPair] = useState<string | null>(null);
  const [pinnedPair, setPinnedPair] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [undoState, setUndoState] = useState<UndoSnapshot | null>(null);
  const [optimiseNote, setOptimiseNote] = useState<string | null>(null);

  const stageRef = useRef<HTMLDivElement>(null);
  const wheelRef = useRef<HTMLDivElement>(null);
  const wheelCanvasRef = useRef<HTMLCanvasElement>(null);
  const hexInputRef = useRef<HTMLInputElement>(null);
  const magnifierRef = useRef<HTMLDivElement>(null);
  const magnifierCanvasRef = useRef<HTMLCanvasElement>(null);
  const magnifierHexRef = useRef<HTMLSpanElement>(null);
  const copyTimerRef = useRef<number | null>(null);
  const rectRef = useRef<DOMRect | null>(null);
  const draggingRef = useRef<number | null>(null);
  const dragOffsetRef = useRef({ x: 0, y: 0 });
  const dragPointerTypeRef = useRef("mouse");
  const pendingDragRef = useRef<PendingDrag | null>(null);
  const dragFrameRef = useRef<number | null>(null);
  const canvasCssSizeRef = useRef(1);
  const paletteRef = useRef<readonly string[]>([]);
  const positionsRef = useRef<KnobPosition[]>([]);
  const lockedRef = useRef<ReadonlySet<number>>(new Set());
  const modeRef = useRef<MovementMode>("smart");
  const magnifierEnabledRef = useRef(true);
  const patchRef = useRef<(partial: Partial<SymbolConfig>) => void>(() => {});
  const flushDragRef = useRef<() => void>(() => {});
  const restoreAppliedRef = useRef(false);
  const internalPaletteKeyRef = useRef<string | null>(null);
  const previousPaletteKeyRef = useRef<string | null>(null);

  const palette = paletteFor(
    !hydrated && restorePaletteConfig ? restorePaletteConfig : config,
  );
  paletteRef.current = palette;
  positionsRef.current = positions;
  lockedRef.current = locked;
  modeRef.current = mode;
  magnifierEnabledRef.current = magnifierEnabled;

  const active = clamp(activeIndex, 0, Math.max(0, palette.length - 1));
  const activeColour = palette[active] ?? "#000000";
  const activeLocked = locked.has(active);
  const hints = positions.length === palette.length ? positions : initialKnobPositions(palette);
  const knobPositions = hints.map((hint, index) =>
    knobPositionForColour(palette[index] ?? "#000000", hint),
  );
  const paletteKey = palette.join("|");
  const deltaMatrix = useMemo(() => pairwiseDeltaE(palette), [paletteKey]);
  const conflicts = analyseConflicts(knobPositions, palette, deltaMatrix);
  const minDelta = useMemo(() => {
    let minimum = Infinity;
    for (let a = 0; a < palette.length; a++) {
      for (let b = a + 1; b < palette.length; b++) {
        minimum = Math.min(minimum, deltaMatrix[a]?.[b] ?? Infinity);
      }
    }
    return Number.isFinite(minimum) ? minimum : 0;
  }, [deltaMatrix, paletteKey]);
  const warnings = findColorWarnings(palette, config.finderColor, config.background);
  const hasBlack = palette.some(
    (colour) => rgbDistance(colour, "#000000") <= BLACK_INDICATOR_DISTANCE,
  );

  const focusedPair = conflicts.find((pair) => pair.key === (hoverPair ?? pinnedPair)) ?? null;
  const focusIndex = hoverThumb ?? active;
  const focusPairs = focusedPair
    ? [focusedPair]
    : conflicts.filter((pair) => pair.a === focusIndex || pair.b === focusIndex);
  const emphasizedKeys = new Set(focusPairs.map((pair) => pair.key));
  const focusHasConflict = focusPairs.length > 0;
  const peerSeverities = new Map<number, ConflictSeverity>();
  const emphasizedIndices = new Set<number>();
  for (const pair of focusPairs) {
    emphasizedIndices.add(pair.a);
    emphasizedIndices.add(pair.b);
    if (focusedPair) {
      peerSeverities.set(pair.a, pair.severity);
      peerSeverities.set(pair.b, pair.severity);
    } else {
      const other = pair.a === focusIndex ? pair.b : pair.a;
      const existing = peerSeverities.get(other);
      peerSeverities.set(
        other,
        pair.severity === "critical" || existing === "critical" ? "critical" : "warning",
      );
    }
  }
  const boundLevels: (ConflictSeverity | null)[] = palette.map(() => null);
  for (const pair of conflicts) {
    for (const index of [pair.a, pair.b]) {
      if (pair.severity === "critical" || boundLevels[index] === "critical") {
        boundLevels[index] = "critical";
      } else if (!boundLevels[index]) {
        boundLevels[index] = "warning";
      }
    }
  }
  const activeConflicts = conflicts.filter((pair) => pair.a === active || pair.b === active);
  const labels = placeKnobLabels(knobPositions.map(discPoint));

  let warningLensEmph = "";
  let warningLensDim = "";
  let criticalLensEmph = "";
  let criticalLensDim = "";
  if (conflictFills) {
    for (const pair of conflicts) {
      const path = overlapLensPath(knobPositions[pair.a], knobPositions[pair.b]);
      if (!path) continue;
      const emphasized = !focusHasConflict || emphasizedKeys.has(pair.key);
      if (pair.severity === "critical") {
        if (emphasized) criticalLensEmph += ` ${path}`;
        else criticalLensDim += ` ${path}`;
      } else if (emphasized) warningLensEmph += ` ${path}`;
      else warningLensDim += ` ${path}`;
    }
  }

  const patch = (partial: Partial<SymbolConfig>) =>
    setConfig((previous) => ({ ...previous, ...partial }));
  patchRef.current = patch;

  const clearUndo = () => {
    setUndoState(null);
    setOptimiseNote(null);
  };

  const applyDrag = (index: number, colour: string, hint: KnobPosition) => {
    const current = paletteRef.current;
    if (!current[index]) return;
    const upper = colour.toUpperCase();
    if (current[index] !== upper) {
      const next = [...current];
      next[index] = upper;
      paletteRef.current = next;
      patchRef.current({ customPalette: next });
    }
    const base = positionsRef.current.length === current.length
      ? [...positionsRef.current]
      : initialKnobPositions(current);
    base[index] = hint;
    positionsRef.current = base;
    setPositions(base);
    setUndoState(null);
    setOptimiseNote(null);
  };

  const updateSlot = (index: number, hex: string) => {
    if (lockedRef.current.has(index)) return;
    const upper = hex.toUpperCase();
    const current = paletteRef.current;
    if (!current[index] || current[index] === upper) return;
    const next = [...current];
    next[index] = upper;
    paletteRef.current = next;
    clearUndo();
    patchRef.current({ customPalette: next });
  };

  const displayedPositions = (): KnobPosition[] => {
    const current = paletteRef.current;
    const currentHints = positionsRef.current.length === current.length
      ? positionsRef.current
      : initialKnobPositions(current);
    return current.map((colour, index) =>
      knobPositionForColour(colour ?? "#000000", currentHints[index]),
    );
  };

  const hideMagnifier = () => magnifierRef.current?.classList.remove("is-on");

  const updateMagnifier = (position: KnobPosition, colour: string, pointerType: string) => {
    const box = magnifierRef.current;
    const canvas = magnifierCanvasRef.current;
    const wheelCanvas = wheelCanvasRef.current;
    const stage = stageRef.current;
    if (!box || !canvas || !wheelCanvas || !stage) return;
    if (!magnifierEnabledRef.current) {
      hideMagnifier();
      return;
    }
    const context = canvas.getContext("2d");
    if (!context) return;
    const point = discPoint(position);
    const scale = wheelCanvas.width / Math.max(1, canvasCssSizeRef.current);
    const centreX = (0.5 + point.x / 2) * wheelCanvas.width;
    const centreY = (0.5 + point.y / 2) * wheelCanvas.height;
    const crop = 40 * scale;
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingEnabled = false;
    context.drawImage(
      wheelCanvas,
      centreX - crop / 2,
      centreY - crop / 2,
      crop,
      crop,
      0,
      0,
      canvas.width,
      canvas.height,
    );
    const midX = canvas.width / 2;
    const midY = canvas.height / 2;
    const hexR = 12;
    const drawHexPath = (radius: number) => {
      context.beginPath();
      for (let i = 0; i < 6; i++) {
        const angle = (Math.PI / 3) * i - Math.PI / 6;
        const hx = midX + radius * Math.cos(angle);
        const hy = midY + radius * Math.sin(angle);
        if (i === 0) context.moveTo(hx, hy);
        else context.lineTo(hx, hy);
      }
      context.closePath();
    };
    const tickInner = hexR + 3;
    const tickOuter = hexR + 11;
    context.lineCap = "round";
    for (const [stroke, width] of [
      ["rgb(16 17 19 / 0.72)", 3.5],
      ["#ffffff", 1.5],
    ] as const) {
      context.strokeStyle = stroke;
      context.lineWidth = width;
      context.beginPath();
      context.moveTo(midX, midY - tickOuter);
      context.lineTo(midX, midY - tickInner);
      context.moveTo(midX, midY + tickInner);
      context.lineTo(midX, midY + tickOuter);
      context.moveTo(midX - tickOuter, midY);
      context.lineTo(midX - tickInner, midY);
      context.moveTo(midX + tickInner, midY);
      context.lineTo(midX + tickOuter, midY);
      context.stroke();
    }
    drawHexPath(hexR);
    context.fillStyle = colour;
    context.fill();
    context.strokeStyle = "rgb(16 17 19 / 0.72)";
    context.lineWidth = 3.5;
    context.stroke();
    context.strokeStyle = "#ffffff";
    context.lineWidth = 1.5;
    context.stroke();
    if (magnifierHexRef.current) magnifierHexRef.current.textContent = colour.toUpperCase();
    const stageRect = stage.getBoundingClientRect();
    const spot = magnifierPosition(
      point,
      { width: stageRect.width, height: stageRect.height },
      MAGNIFIER_SIZE,
      pointerType === "touch",
    );
    box.style.left = `${spot.left}px`;
    box.style.top = `${spot.top}px`;
    box.classList.add("is-on");
  };

  const flushDrag = () => {
    const pending = pendingDragRef.current;
    pendingDragRef.current = null;
    const index = draggingRef.current;
    if (!pending || index === null || lockedRef.current.has(index)) return;
    const rect = rectRef.current ?? wheelCanvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const { x, y } = dragOffsetRef.current;
    const clientX = pending.clientX + x;
    const clientY = pending.clientY + y;
    const dx = clientX - (rect.left + rect.width / 2);
    const dy = clientY - (rect.top + rect.height / 2);
    const distance = Math.hypot(dx, dy);
    if (distance <= 4) return;
    const target: KnobPosition = {
      hue: wrapHue((Math.atan2(dy, dx) * 180) / Math.PI),
      radiusFrac: clamp(distance / (rect.width / 2), 0, 1),
    };
    const displayed = displayedPositions();
    const previous = displayed[index] ?? target;
    const others = displayed.filter((_, other) => other !== index);
    const move = constrainColourMove(previous, target, others, modeRef.current);
    applyDrag(index, move.colour, move.hint);
    updateMagnifier(move.position, move.colour, pending.pointerType);
  };
  flushDragRef.current = flushDrag;

  const scheduleDragFlush = () => {
    if (dragFrameRef.current !== null) return;
    dragFrameRef.current = window.requestAnimationFrame(() => {
      dragFrameRef.current = null;
      flushDragRef.current();
    });
  };

  const endDrag = () => {
    if (pendingDragRef.current && dragFrameRef.current !== null) {
      window.cancelAnimationFrame(dragFrameRef.current);
      dragFrameRef.current = null;
      flushDragRef.current();
    }
    draggingRef.current = null;
    pendingDragRef.current = null;
    if (dragFrameRef.current !== null) {
      window.cancelAnimationFrame(dragFrameRef.current);
      dragFrameRef.current = null;
    }
    dragOffsetRef.current = { x: 0, y: 0 };
    rectRef.current = null;
    hideMagnifier();
    setIsDragging(false);
  };

  const handlePointerDown = (index: number) => (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    setActiveIndex(index);
    if (lockedRef.current.has(index)) return;
    const rect = wheelCanvasRef.current?.getBoundingClientRect() ?? null;
    rectRef.current = rect;
    const displayed = displayedPositions();
    const current = displayed[index];
    if (!current) return;
    const others = displayed.filter((_, other) => other !== index);
    const resolved = resolvePressMove(current, others, modeRef.current);
    let pressed = current;
    let pressedColour = paletteRef.current[index] ?? "#000000";
    if (resolved) {
      pressed = resolved.position;
      pressedColour = resolved.colour;
      applyDrag(index, resolved.colour, resolved.hint);
    }
    draggingRef.current = index;
    dragPointerTypeRef.current = event.pointerType || "mouse";
    setIsDragging(true);
    if (rect) {
      const radians = (pressed.hue * Math.PI) / 180;
      dragOffsetRef.current = {
        x:
          rect.left +
          rect.width / 2 +
          Math.cos(radians) * pressed.radiusFrac * (rect.width / 2) -
          event.clientX,
        y:
          rect.top +
          rect.height / 2 +
          Math.sin(radians) * pressed.radiusFrac * (rect.height / 2) -
          event.clientY,
      };
    } else {
      const knob = event.currentTarget.getBoundingClientRect();
      dragOffsetRef.current = {
        x: knob.left + knob.width / 2 - event.clientX,
        y: knob.top + knob.height / 2 - event.clientY,
      };
    }
    event.currentTarget.setPointerCapture?.(event.pointerId);
    updateMagnifier(pressed, pressedColour, dragPointerTypeRef.current);
  };

  const handlePointerMove = (index: number) => (event: PointerEvent<HTMLButtonElement>) => {
    if (draggingRef.current !== index) return;
    pendingDragRef.current = {
      clientX: event.clientX,
      clientY: event.clientY,
      pointerType: event.pointerType || dragPointerTypeRef.current,
    };
    scheduleDragFlush();
  };

  const handleKeyDown = (index: number) => (event: KeyboardEvent<HTMLButtonElement>) => {
    if (lockedRef.current.has(index)) return;
    const step = event.shiftKey ? 10 : 2;
    let delta = 0;
    if (event.key === "ArrowRight" || event.key === "ArrowUp") delta = step;
    else if (event.key === "ArrowLeft" || event.key === "ArrowDown") delta = -step;
    else return;
    event.preventDefault();
    setActiveIndex(index);
    const displayed = displayedPositions();
    const current = displayed[index] ?? knobPositions[index];
    if (!current) return;
    const target = { hue: wrapHue(current.hue + delta), radiusFrac: current.radiusFrac };
    const others = displayed.filter((_, other) => other !== index);
    const move = constrainColourMove(current, target, others, modeRef.current);
    applyDrag(index, move.colour, move.hint);
  };

  useEffect(() => {
    const canvas = wheelCanvasRef.current;
    const host = wheelRef.current;
    if (!canvas || !host) return;
    const render = () => {
      const rect = host.getBoundingClientRect();
      const cssSize = Math.max(1, Math.min(rect.width, rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      const pixelSize = Math.max(32, Math.round(cssSize * dpr));
      if (canvas.width !== pixelSize || canvas.height !== pixelSize) {
        canvas.width = pixelSize;
        canvas.height = pixelSize;
      }
      const source = fieldCanvasFor(pixelSize);
      const context = canvas.getContext("2d");
      if (!source || !context) return;
      context.clearRect(0, 0, pixelSize, pixelSize);
      context.drawImage(source, 0, 0);
      canvasCssSizeRef.current = cssSize;
    };
    render();
    const observer = new ResizeObserver(render);
    observer.observe(host);
    window.addEventListener("resize", render);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", render);
    };
  }, []);

  useEffect(() => {
    if (!magnifierEnabled) hideMagnifier();
  }, [magnifierEnabled]);

  useEffect(() => {
    if (document.activeElement !== hexInputRef.current) setHexDraft(activeColour.toUpperCase());
  }, [active, activeColour]);

  useEffect(() => {
    return () => {
      if (dragFrameRef.current !== null) window.cancelAnimationFrame(dragFrameRef.current);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!restorePaletteConfig || restoreAppliedRef.current) return;
    restoreAppliedRef.current = true;
    patch({
      colours: restorePaletteConfig.colours,
      palettePreset: restorePaletteConfig.palettePreset,
      customPalette: restorePaletteConfig.customPalette
        ? [...restorePaletteConfig.customPalette]
        : undefined,
    });
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated || positions.length !== palette.length) return;
    try {
      window.localStorage.setItem(
        POSITIONS_STORAGE_KEY,
        formatWheelLabStorage({
          count: palette.length as LatticeColours,
          palettePreset: config.palettePreset,
          customPalette: config.customPalette,
          positions,
        }),
      );
    } catch {
      // Storage unavailable; positions still live for this visit.
    }
  }, [hydrated, positions, palette.length, config.palettePreset, config.customPalette]);

  useEffect(() => {
    if (previousPaletteKeyRef.current === paletteKey) return;
    const first = previousPaletteKeyRef.current === null;
    previousPaletteKeyRef.current = paletteKey;
    if (first || internalPaletteKeyRef.current === paletteKey) {
      if (!first) internalPaletteKeyRef.current = null;
      return;
    }
    setUndoState(null);
    setOptimiseNote(null);
  }, [paletteKey]);

  const selectSlot = (index: number) => {
    setActiveIndex(index);
  };

  const changeCount = (count: LatticeColours) => {
    const nextPalette = paletteFor({ ...config, colours: count, customPalette: undefined });
    const nextHints = initialKnobPositions(nextPalette);
    paletteRef.current = nextPalette;
    positionsRef.current = nextHints;
    patch({ colours: count, customPalette: undefined });
    setPositions(nextHints);
    setActiveIndex(0);
    setLocked(new Set());
    setUndoState(null);
    setOptimiseNote(null);
    setPinnedPair(null);
    setHoverPair(null);
    setHexDraft((nextPalette[0] ?? "#000000").toUpperCase());
  };

  const handleHexChange = (value: string) => {
    setHexDraft(value);
    const clean = value.trim().replace(/^#/, "");
    const normalised = normalizeHexInput(value);
    if (normalised && clean.length === 6) updateSlot(active, normalised);
  };

  const handleHexBlur = () => {
    const normalised = normalizeHexInput(hexDraft);
    if (normalised) {
      updateSlot(active, normalised);
      setHexDraft(normalised);
    } else {
      setHexDraft(activeColour.toUpperCase());
    }
  };

  const handleHexKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      const normalised = normalizeHexInput(hexDraft);
      if (normalised) {
        updateSlot(active, normalised);
        setHexDraft(normalised);
      }
      event.currentTarget.blur();
    } else if (event.key === "Escape") {
      setHexDraft(activeColour.toUpperCase());
      event.currentTarget.blur();
    }
  };

  const handleHsvChange = (channel: "h" | "s" | "v", value: number) => {
    if (activeLocked) return;
    const hsv = hexToHsv(activeColour);
    const next =
      channel === "h"
        ? hsvToHex(value, hsv.s, hsv.v)
        : channel === "s"
          ? hsvToHex(hsv.h, value / 100, hsv.v)
          : hsvToHex(hsv.h, hsv.s, value / 100);
    updateSlot(active, next);
  };

  const fallbackCopy = (text: string) => {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    try {
      document.execCommand("copy");
    } catch {
      // Clipboard unavailable; value remains selectable in the HEX field.
    }
    area.remove();
  };

  const handleCopy = async () => {
    const text = activeColour.toUpperCase();
    let success = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        success = true;
      }
    } catch {
      success = false;
    }
    if (!success) fallbackCopy(text);
    setCopied(true);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => {
      copyTimerRef.current = null;
      setCopied(false);
    }, 1400);
  };

  const toggleLock = (index = active) => {
    setLocked((previous) => {
      const next = new Set(previous);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  const togglePair = (key: string) => {
    setPinnedPair((previous) => (previous === key ? null : key));
  };

  const handleOptimise = () => {
    if (draggingRef.current !== null || isDragging) return;
    if (palette.length < 2) return;
    if (locked.size >= palette.length) {
      setOptimiseNote("All colours are locked.");
      return;
    }
    const snapshot: UndoSnapshot = {
      palette: palette.map((colour) => colour.toUpperCase()),
      positions: knobPositions.map((position) => ({ ...position })),
      customPalette: config.customPalette ? [...config.customPalette] : undefined,
    };
    const result = optimisePaletteSeparation(palette, knobPositions, locked);
    if (result.changedIndices.length === 0) {
      setOptimiseNote("Already separated within the unlocked palette.");
      return;
    }
    setUndoState(snapshot);
    setOptimiseNote(
      `min ΔE ${result.minDeltaEBefore.toFixed(1)} → ${result.minDeltaEAfter.toFixed(1)} · bound conflicts ${result.conflictsBefore} → ${result.conflictsAfter}`,
    );
    const nextPalette = [...result.palette];
    const nextHints = result.positions.map((position) => ({ ...position }));
    paletteRef.current = nextPalette;
    positionsRef.current = nextHints;
    internalPaletteKeyRef.current = nextPalette.join("|");
    patch({ customPalette: nextPalette });
    setPositions(nextHints);
    setPinnedPair(null);
    setHoverPair(null);
  };

  const handleUndo = () => {
    if (!undoState) return;
    const nextPalette = [...undoState.palette];
    const nextHints = undoState.positions.map((position) => ({ ...position }));
    paletteRef.current = nextPalette;
    positionsRef.current = nextHints;
    internalPaletteKeyRef.current = nextPalette.join("|");
    patch({
      customPalette: undoState.customPalette ? [...undoState.customPalette] : undefined,
    });
    setPositions(nextHints);
    setUndoState(null);
    setOptimiseNote("Reverted the optimisation.");
    setPinnedPair(null);
    setHoverPair(null);
  };

  const modeInfo = MODES.find((item) => item.id === mode) ?? MODES[1];

  return (
    <div className="lab-instrument">
      <div className="lab-layout">
        <section className="lab-stage-col" aria-label="Colour wheel">
          <div className="lab-wheel-stage" ref={stageRef}>
            <div className={`lab-wheel${hasBlack ? " is-black" : ""}`} ref={wheelRef}>
              <canvas ref={wheelCanvasRef} className="lab-wheel-canvas" aria-hidden="true" />
              <svg className="lab-wheel-overlay" viewBox="-1 -1 2 2" aria-hidden="true">
                {conflictFills && (
                  <g className="lab-lenses">
                    {warningLensEmph && (
                      <path className="lab-lens is-warning is-emphasized" d={warningLensEmph} />
                    )}
                    {warningLensDim && <path className="lab-lens is-warning is-dim" d={warningLensDim} />}
                    {criticalLensEmph && (
                      <path className="lab-lens is-critical is-emphasized" d={criticalLensEmph} />
                    )}
                    {criticalLensDim && (
                      <path className="lab-lens is-critical is-dim" d={criticalLensDim} />
                    )}
                  </g>
                )}
                <g className="lab-connections">
                  {focusPairs.map((pair) => {
                    const first = discPoint(knobPositions[pair.a]);
                    const second = discPoint(knobPositions[pair.b]);
                    return (
                      <line
                        key={pair.key}
                        x1={first.x}
                        y1={first.y}
                        x2={second.x}
                        y2={second.y}
                        className={`lab-connection is-${pair.severity}`}
                      />
                    );
                  })}
                </g>
                {knobPositions.map((position, index) => {
                  const level = boundLevels[index];
                  const point = discPoint(position);
                  const emphasized = emphasizedIndices.has(index);
                  const dim = focusHasConflict && !emphasized && index !== focusIndex;
                  return (
                    <circle
                      key={`bound-${index}`}
                      cx={point.x}
                      cy={point.y}
                      r={BOUND_RADIUS_FRAC}
                      className={[
                        "lab-bound",
                        level ? `is-${level}` : "is-neutral",
                        emphasized ? "is-emphasized" : "",
                        dim ? "is-dim" : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                    />
                  );
                })}
              </svg>
              {knobPositions.map((position, index) => {
                const point = discPoint(position);
                const isActive = index === active;
                const peer = peerSeverities.get(index);
                const dim = focusHasConflict && !emphasizedIndices.has(index) && index !== focusIndex;
                const className = [
                  "lab-thumb",
                  isActive ? "is-active" : "",
                  hoverThumb === index ? "is-hover" : "",
                  peer ? `is-conflict-peer is-peer-${peer}` : "",
                  dim ? "is-dim" : "",
                  locked.has(index) ? "is-locked" : "",
                ]
                  .filter(Boolean)
                  .join(" ");
                return (
                  <button
                    key={index}
                    type="button"
                    className={className}
                    style={{
                      left: `${50 + point.x * 50}%`,
                      top: `${50 + point.y * 50}%`,
                      zIndex: isActive ? 30 : 10 + index,
                    }}
                    aria-label={`Colour ${index + 1}, ${(palette[index] ?? "#000000").toUpperCase()}, hue ${Math.round(position.hue)} degrees.${locked.has(index) ? " Locked." : ""}${boundLevels[index] ? ` Bound ${boundLevels[index] === "critical" ? "overlaps critically" : "touches another bound"}.` : ""} Drag on the wheel, or use arrow keys, to change it.`}
                    aria-disabled={locked.has(index) || undefined}
                    onPointerDown={handlePointerDown(index)}
                    onPointerMove={handlePointerMove(index)}
                    onPointerUp={endDrag}
                    onPointerCancel={endDrag}
                    onLostPointerCapture={endDrag}
                    onKeyDown={handleKeyDown(index)}
                    onFocus={() => setActiveIndex(index)}
                    onPointerEnter={(event) => {
                      if (event.pointerType !== "touch") setHoverThumb(index);
                    }}
                    onPointerLeave={() => setHoverThumb((current) => (current === index ? null : current))}
                  />
                );
              })}
              {labels.map((label, index) => {
                const peer = peerSeverities.get(index);
                const dim = focusHasConflict && !emphasizedIndices.has(index) && index !== focusIndex;
                const className = [
                  "lab-thumb-label",
                  index === active ? "is-active" : "",
                  peer ? "is-conflict-peer" : "",
                  dim ? "is-dim" : "",
                ]
                  .filter(Boolean)
                  .join(" ");
                return (
                  <span
                    key={`label-${index}`}
                    className={className}
                    style={{
                      left: `${50 + label.x * 50}%`,
                      top: `${50 + label.y * 50}%`,
                      zIndex: 35,
                    }}
                    aria-hidden="true"
                  >
                    {index + 1}
                  </span>
                );
              })}
            </div>
            <div className="lab-magnifier" ref={magnifierRef} aria-hidden="true">
              <canvas
                ref={magnifierCanvasRef}
                width={MAGNIFIER_CANVAS}
                height={MAGNIFIER_CANVAS}
              />
              <span className="lab-magnifier-hex" ref={magnifierHexRef}>
                #000000
              </span>
            </div>
          </div>

          <div className="lab-controls">
            <div className="lab-control-group">
              <span className="lab-kicker" id="lab-colours-label">
                Colours
              </span>
              <div className="seg lab-seg" role="group" aria-labelledby="lab-colours-label">
                {COLOUR_COUNTS.map((count) => (
                  <button
                    key={count}
                    type="button"
                    aria-pressed={palette.length === count}
                    className={palette.length === count ? "is-on" : undefined}
                    onClick={() => changeCount(count)}
                  >
                    {count}
                  </button>
                ))}
              </div>
            </div>
            <div className="lab-control-group">
              <span className="lab-kicker" id="lab-mode-label">
                Movement
              </span>
              <div className="seg lab-seg" role="group" aria-labelledby="lab-mode-label">
                {MODES.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={mode === item.id}
                    className={mode === item.id ? "is-on" : undefined}
                    title={item.note}
                    onClick={() => setMode(item.id)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="lab-options">
            <span className="lab-mode-note">{modeInfo.note}</span>
            <label className="lab-check">
              <input
                type="checkbox"
                checked={magnifierEnabled}
                onChange={(event) => setMagnifierEnabled(event.target.checked)}
              />
              Magnifier
            </label>
            <label className="lab-check">
              <input
                type="checkbox"
                checked={conflictFills}
                onChange={(event) => setConflictFills(event.target.checked)}
              />
              Conflict fills
            </label>
          </div>
        </section>

        <section className="lab-panel" aria-label="Palette controls">
          <div className="lab-panel-head">
            <span className="lab-kicker">Palette</span>
            <span className="lab-panel-hint">Select to inspect</span>
          </div>
          <PaletteMatrix
            palette={palette}
            active={active}
            locked={locked}
            levels={boundLevels}
            peerSeverities={peerSeverities}
            focusHasConflict={focusHasConflict}
            onSelect={selectSlot}
          />
          <InspectorPanel
            palette={palette}
            active={active}
            colour={activeColour}
            locked={activeLocked}
            hexDraft={hexDraft}
            hexInputRef={hexInputRef}
            copied={copied}
            conflicts={activeConflicts}
            focusedPairKey={focusedPair?.key ?? null}
            pinnedPairKey={pinnedPair}
            onHexChange={handleHexChange}
            onHexBlur={handleHexBlur}
            onHexKeyDown={handleHexKeyDown}
            onHsvChange={handleHsvChange}
            onCopy={handleCopy}
            onToggleLock={() => toggleLock(active)}
            onPairHover={setHoverPair}
            onPairToggle={togglePair}
          />
          <div className="lab-optimise-row">
            <button
              type="button"
              className="lab-action-btn"
              title="Improves perceptual spacing and clears bounds."
              disabled={isDragging || palette.length < 2 || locked.size >= palette.length}
              onClick={handleOptimise}
            >
              Optimise separation
            </button>
            <button
              type="button"
              className="lab-action-btn is-ghost"
              disabled={!undoState}
              onClick={handleUndo}
            >
              Undo
            </button>
            <span className="lab-optimise-note" role="status">
              {optimiseNote}
            </span>
          </div>
          <DiagnosticsPanel
            palette={palette}
            total={palette.length}
            bits={Math.log2(palette.length)}
            conflicts={conflicts}
            minDelta={minDelta}
            warningMessages={warnings.messages}
            open={diagOpen}
            focusedPairKey={focusedPair?.key ?? null}
            pinnedPairKey={pinnedPair}
            onToggleOpen={() => setDiagOpen((open) => !open)}
            onPairHover={setHoverPair}
            onPairToggle={togglePair}
          />
        </section>
      </div>
    </div>
  );
}
