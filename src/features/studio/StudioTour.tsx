import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Download,
  FileText,
  Gauge,
  Layers,
  MousePointerClick,
  Palette,
  ScanLine,
  Shapes,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  ToggleRight,
  X,
} from "lucide-react";
import type { StudioTourStep, StudioTourStepId } from "./studioWalkthrough";

const VIEW_MARGIN = 14;
const TARGET_GAP = 14;
const SPOT_PAD = 4;
const MOBILE_MAX = 640;

const STEP_ICONS: Record<StudioTourStepId, typeof Sparkles> = {
  content: FileText,
  style: Shapes,
  colours: Palette,
  tune: Layers,
  density: SlidersHorizontal,
  boosters: ToggleRight,
  preview: ScanLine,
  verify: ShieldCheck,
  readout: Gauge,
  export: Download,
};

interface TourRect {
  readonly top: number;
  readonly left: number;
  readonly width: number;
  readonly height: number;
}

interface TourSize {
  readonly width: number;
  readonly height: number;
}

interface TourViewport {
  readonly width: number;
  readonly height: number;
}

type Side = "top" | "bottom" | "left" | "right";

interface PopoverPlacement {
  readonly style: CSSProperties;
  readonly docked: boolean;
}

interface SafeInsets {
  readonly top: number;
  readonly bottom: number;
}

function measureSafeInsets(viewport: TourViewport): SafeInsets {
  let bottom = VIEW_MARGIN;
  const mobileDock = document.querySelector<HTMLElement>(".mobile-dock");
  if (mobileDock) {
    const r = mobileDock.getBoundingClientRect();
    const style = window.getComputedStyle(mobileDock);
    if (style.display !== "none" && style.visibility !== "hidden" && r.height > 0 && r.top < viewport.height) {
      bottom = Math.max(bottom, Math.ceil(viewport.height - r.top) + 10);
    }
  }
  return { top: VIEW_MARGIN, bottom };
}

function popoverPlacement(
  rect: TourRect | null,
  size: TourSize,
  viewport: TourViewport,
  insets: SafeInsets,
): PopoverPlacement {
  if (viewport.width <= MOBILE_MAX) {
    const safeHeight = Math.max(120, viewport.height - insets.top - insets.bottom);
    const placeTop = rect
      ? rect.top + rect.height / 2 > insets.top + safeHeight / 2
      : false;
    return {
      docked: true,
      style: placeTop
        ? {
            left: 12,
            right: 12,
            top: 12,
            width: "auto",
            maxHeight: "min(52vh, 420px)",
          }
        : {
            left: 12,
            right: 12,
            bottom: insets.bottom,
            width: "auto",
            maxHeight: "min(52vh, 420px)",
          },
    };
  }

  const width = Math.min(392, viewport.width - VIEW_MARGIN * 2);
  if (!rect) {
    return {
      docked: false,
      style: {
        left: Math.max(VIEW_MARGIN, (viewport.width - width) / 2),
        top: Math.max(insets.top, (viewport.height - insets.bottom - size.height) / 2),
        width,
      },
    };
  }

  const height = size.height || 380;
  const space: Record<Side, number> = {
    top: rect.top - insets.top - TARGET_GAP,
    bottom: viewport.height - insets.bottom - (rect.top + rect.height) - TARGET_GAP,
    left: rect.left - VIEW_MARGIN - TARGET_GAP,
    right: viewport.width - (rect.left + rect.width) - VIEW_MARGIN - TARGET_GAP,
  };
  const need = (side: Side) => (side === "top" || side === "bottom" ? height : width);
  const wide = rect.width > rect.height * 1.6;
  const order: readonly Side[] = wide
    ? ["bottom", "top", "right", "left"]
    : ["right", "left", "bottom", "top"];
  const fit = order.find((side) => space[side] >= need(side));
  if (!fit) {
    const dockWidth = Math.min(680, viewport.width - VIEW_MARGIN * 2);
    return {
      docked: true,
      style: {
        left: Math.max(VIEW_MARGIN, (viewport.width - dockWidth) / 2),
        bottom: insets.bottom,
        width: dockWidth,
        maxHeight: "min(52vh, 480px)",
      },
    };
  }
  const side: Side = fit;

  let left = 0;
  let top = 0;
  if (side === "bottom") {
    left = rect.left + rect.width / 2 - width / 2;
    top = rect.top + rect.height + TARGET_GAP;
  } else if (side === "top") {
    left = rect.left + rect.width / 2 - width / 2;
    top = rect.top - TARGET_GAP - height;
  } else if (side === "right") {
    left = rect.left + rect.width + TARGET_GAP;
    top = rect.top + rect.height / 2 - height / 2;
  } else {
    left = rect.left - TARGET_GAP - width;
    top = rect.top + rect.height / 2 - height / 2;
  }

  const maxLeft = Math.max(VIEW_MARGIN, viewport.width - VIEW_MARGIN - width);
  const maxTop = Math.max(insets.top, viewport.height - insets.bottom - height);
  return {
    docked: false,
    style: {
      left: Math.min(Math.max(VIEW_MARGIN, left), maxLeft),
      top: Math.min(Math.max(insets.top, top), maxTop),
      width,
    },
  };
}

function isEditingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "SELECT" ||
    tag === "TEXTAREA" ||
    target.isContentEditable
  );
}

function findScrollParent(el: HTMLElement): HTMLElement | null {
  let node = el.parentElement;
  while (node && node !== document.body && node !== document.documentElement) {
    const style = window.getComputedStyle(node);
    const overflowY = style.overflowY;
    if ((overflowY === "auto" || overflowY === "scroll") && node.scrollHeight > node.clientHeight) {
      return node;
    }
    node = node.parentElement;
  }
  return null;
}

function scrollTargetBelowHeader(target: HTMLElement, desiredTop: number): void {
  const rect = target.getBoundingClientRect();
  const delta = rect.top - desiredTop;
  if (Math.abs(delta) < 1) return;
  const scroller = findScrollParent(target);
  if (scroller) {
    scroller.scrollTop += delta;
  } else {
    window.scrollBy({ top: delta, behavior: "auto" });
  }
}

export function StudioTour({
  steps,
  stepIndex,
  onStepChange,
  onClose,
}: {
  readonly steps: readonly StudioTourStep[];
  readonly stepIndex: number;
  readonly onStepChange: (index: number) => void;
  readonly onClose: () => void;
}) {
  const safeIndex = Math.min(Math.max(0, stepIndex), Math.max(0, steps.length - 1));
  const [rect, setRect] = useState<TourRect | null>(null);
  const [popSize, setPopSize] = useState<TourSize>({ width: 392, height: 380 });
  const [viewport, setViewport] = useState<TourViewport>(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
  }));
  const popRef = useRef<HTMLDivElement>(null);
  const syncRef = useRef<() => void>(() => {});

  const activeStep = steps[safeIndex];
  const targetId = activeStep?.target;
  const isLast = safeIndex >= steps.length - 1;

  useEffect(() => {
    const previous =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => {
      if (previous && document.contains(previous)) {
        previous.focus({ preventScroll: true });
      }
    };
  }, []);

  useEffect(() => {
    const onResize = () =>
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useLayoutEffect(() => {
    if (!targetId) return;
    let observed: HTMLElement | null = null;
    let observer: ResizeObserver | null = null;

    const bind = (target: HTMLElement | null) => {
      if (observed === target) return;
      observer?.disconnect();
      observer = null;
      observed = target;
      if (target && typeof ResizeObserver !== "undefined") {
        observer = new ResizeObserver(() => syncRef.current());
        observer.observe(target);
      }
    };

    let didAutoScroll = false;
    const sync = () => {
      const target = document.querySelector<HTMLElement>(`[data-tour="${targetId}"]`);
      bind(target);
      if (!target) {
        setRect(null);
        return;
      }
      let next = target.getBoundingClientRect();
      if (!didAutoScroll && next.width > 0 && next.height > 0) {
        didAutoScroll = true;
        const insets = measureSafeInsets({
          width: window.innerWidth,
          height: window.innerHeight,
        });
        const popHeight = popRef.current?.getBoundingClientRect().height || 170;
        const isMobile = window.innerWidth <= MOBILE_MAX;
        const topClear = isMobile ? 12 + popHeight + TARGET_GAP + SPOT_PAD : insets.top;
        const visibleBottom = window.innerHeight - insets.bottom;
        if (isMobile) {
          const safeMid = insets.top + (visibleBottom - insets.top) / 2;
          const willPlaceTop = next.top + next.height / 2 > safeMid;
          if (willPlaceTop && next.top < topClear) {
            scrollTargetBelowHeader(target, topClear);
            next = target.getBoundingClientRect();
          } else if (next.top < insets.top || next.bottom > visibleBottom) {
            target.scrollIntoView({ block: "center", behavior: "auto" });
            next = target.getBoundingClientRect();
            const updatedSafeMid = insets.top + (visibleBottom - insets.top) / 2;
            if (next.top + next.height / 2 > updatedSafeMid && next.top < topClear) {
              scrollTargetBelowHeader(target, topClear);
              next = target.getBoundingClientRect();
            }
          }
        } else if (next.top < insets.top || next.bottom > visibleBottom) {
          target.scrollIntoView({ block: "center", behavior: "auto" });
          next = target.getBoundingClientRect();
        }
      }
      setRect((prev) => {
        if (
          prev &&
          Math.abs(prev.top - next.top) < 0.5 &&
          Math.abs(prev.left - next.left) < 0.5 &&
          Math.abs(prev.width - next.width) < 0.5 &&
          Math.abs(prev.height - next.height) < 0.5
        ) {
          return prev;
        }
        return {
          top: next.top,
          left: next.left,
          width: next.width,
          height: next.height,
        };
      });
    };

    syncRef.current = sync;
    sync();
    const mutations = new MutationObserver(sync);
    mutations.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("scroll", sync, true);
    window.addEventListener("resize", sync);
    window.addEventListener("transitionend", sync, true);
    window.addEventListener("animationend", sync, true);
    return () => {
      syncRef.current = () => {};
      bind(null);
      mutations.disconnect();
      window.removeEventListener("scroll", sync, true);
      window.removeEventListener("resize", sync);
      window.removeEventListener("transitionend", sync, true);
      window.removeEventListener("animationend", sync, true);
    };
  }, [safeIndex, targetId]);

  useLayoutEffect(() => {
    syncRef.current();
  });

  useLayoutEffect(() => {
    const el = popRef.current;
    if (!el) return;
    const measure = () => {
      const next = el.getBoundingClientRect();
      setPopSize((prev) => {
        if (
          Math.abs(prev.width - next.width) < 0.5 &&
          Math.abs(prev.height - next.height) < 0.5
        ) {
          return prev;
        }
        return { width: next.width, height: next.height };
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [safeIndex, targetId]);

  const insets = measureSafeInsets(viewport);
  const placement = popoverPlacement(rect, popSize, viewport, insets);

  useEffect(() => {
    popRef.current?.focus({ preventScroll: true });
  }, [safeIndex]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (isEditingTarget(event.target)) return;
      if (event.key === "ArrowRight") {
        event.preventDefault();
        if (safeIndex >= steps.length - 1) onClose();
        else onStepChange(safeIndex + 1);
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        if (safeIndex > 0) onStepChange(safeIndex - 1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, onStepChange, safeIndex, steps.length]);

  if (!activeStep) return null;

  const Icon = STEP_ICONS[activeStep.id];
  const spotStyle: CSSProperties | undefined = rect
    ? (() => {
        const edge = 2;
        const left = Math.max(edge, rect.left - SPOT_PAD);
        const top = Math.max(edge, rect.top - SPOT_PAD);
        const right = Math.min(viewport.width - edge, rect.left + rect.width + SPOT_PAD);
        const bottom = Math.min(
          viewport.height - insets.bottom,
          rect.top + rect.height + SPOT_PAD,
        );
        return {
          top,
          left,
          width: Math.max(0, right - left),
          height: Math.max(0, bottom - top),
        };
      })()
    : undefined;
  const progress = ((safeIndex + 1) / steps.length) * 100;

  const goNext = () => {
    if (isLast) onClose();
    else onStepChange(safeIndex + 1);
  };

  return createPortal(
    <div className="sp-tour-root">
      {rect ? (
        <div className="sp-tour-spot" style={spotStyle} aria-hidden="true" />
      ) : (
        <div className="sp-tour-dim" aria-hidden="true" />
      )}
      <div
        ref={popRef}
        className="sp-tour-pop"
        data-lenis-prevent
        style={placement.style}
        role="dialog"
        aria-modal="false"
        aria-labelledby="sp-tour-title"
        aria-describedby="sp-tour-body"
        tabIndex={-1}
      >
        <div className="sp-tour-head">
          <span className="sp-tour-kicker sp-mono">
            {safeIndex + 1} / {steps.length}
          </span>
          <button type="button" className="sp-tour-skip" onClick={onClose}>
            Close
            <X size={13} aria-hidden="true" />
          </button>
        </div>
        <div className="sp-tour-progress" aria-hidden="true">
          <span style={{ width: `${progress}%` }} />
        </div>

        <div className="sp-tour-content" key={activeStep.id}>
          <div className="sp-tour-title-row">
            <span className="sp-tour-icon" aria-hidden="true">
              <Icon size={16} />
            </span>
            <h2 id="sp-tour-title">{activeStep.title}</h2>
          </div>
          <p id="sp-tour-body" className="sp-tour-body">
            {activeStep.body}
          </p>
          <div className="sp-tour-try">
            <MousePointerClick size={14} aria-hidden="true" />
            <p>
              <strong>Try</strong> {activeStep.prompt}
            </p>
          </div>
        </div>

        <div className="sp-tour-foot">
          <button
            type="button"
            className="sp-tour-btn"
            disabled={safeIndex === 0}
            onClick={() => onStepChange(Math.max(0, safeIndex - 1))}
          >
            <ArrowLeft size={14} aria-hidden="true" />
            Back
          </button>
          <button type="button" className="sp-tour-btn sp-tour-next" onClick={goNext}>
            {isLast ? "Finish" : "Next"}
            {isLast ? (
              <Check size={14} aria-hidden="true" />
            ) : (
              <ArrowRight size={14} aria-hidden="true" />
            )}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
