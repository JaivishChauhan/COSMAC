import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import Lenis from "lenis";
import { Hero } from "@/features/landing/Hero";
import { LazySection } from "@/features/landing/LazySection";
import {
  DEFAULT_CONFIG,
  encodeSymbolOutcome,
  type SymbolConfig,
} from "@/features/studio/cosmac";
import type { ControlTab } from "@/features/studio/Customise";
import { buildStudioTour } from "@/features/studio/studioWalkthrough";
import animatedLogo from "@/assets/logo-animated.svg?raw";
import ShapeGrid, { type ShapeGridHandle } from "@/components/ShapeGrid";
import {
  hexWaveTiming,
  LATTICE_FLIP_SWITCH_MS,
  themeWaveOrder,
  type WaveOrigin,
} from "@/utils/themeWave";
import { ThemeSwitch } from "@/components/ThemeSwitch";
import { OverlayScrollbar } from "@/components/OverlayScrollbar";
import { useLogoReplay } from "@/components/useLogoReplay";
import ClickSpark from "@/components/ClickSpark/ClickSpark";
import SpecularButton from "@/components/SpecularButton";
import { isTouchPrimaryDevice, shouldReduceEffects } from "@/utils/devicePerf";

const Customise = lazy(() =>
  import("@/features/studio/Customise").then((module) => ({ default: module.Customise })),
);
const Decoder = lazy(() =>
  import("@/features/decoder/Decoder").then((module) => ({ default: module.Decoder })),
);
const StudioTour = lazy(() =>
  import("@/features/studio/StudioTour").then((module) => ({ default: module.StudioTour })),
);
const ParticleText = lazy(() => import("@/components/ParticleText"));
const TechText = lazy(() => import("@/components/TechText"));

function SocialIcon({ id }: { id: (typeof AUTHOR_SOCIALS)[number]["id"] }) {
  if (id === "github") {
    return (
      <svg viewBox="0 0 24 24" width={16} height={16} fill="currentColor" aria-hidden="true">
        <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.57.11.79-.25.79-.55 0-.27-.01-1.17-.02-2.12-3.2.69-3.87-1.36-3.87-1.36-.52-1.33-1.28-1.69-1.28-1.69-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.19 1.76 1.19 1.03 1.76 2.69 1.25 3.35.96.1-.74.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.68 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.04 0 0 .97-.31 3.17 1.18a11.03 11.03 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.58.23 2.75.11 3.04.74.81 1.19 1.83 1.19 3.09 0 4.41-2.69 5.39-5.25 5.67.41.35.78 1.06.78 2.13 0 1.54-.01 2.78-.01 3.16 0 .31.21.67.8.55A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
      </svg>
    );
  }
  if (id === "instagram") {
    return (
      <svg viewBox="0 0 24 24" width={16} height={16} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x={2.5} y={2.5} width={19} height={19} rx={5.5} />
        <circle cx={12} cy={12} r={4.2} />
        <circle cx={17.5} cy={6.5} r={1} fill="currentColor" stroke="none" />
      </svg>
    );
  }
  if (id === "linktree") {
    return (
      <svg viewBox="0 0 24 24" width={16} height={16} fill="currentColor" aria-hidden="true">
        <path d="M13.5 15.2v6.3h-3v-6.3H13.5ZM10.5 2h3v5.1l3.6-3.7 2.1 2.1-3.7 3.6h5.2v3h-5.2l3.7 3.7-2.1 2.1-5.1-5.1-5.1 5.1-2.1-2.1 3.7-3.7H3.3v-3h5.2L4.8 5.5l2.1-2.1 3.6 3.7V2Z" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" width={16} height={16} fill="currentColor" aria-hidden="true">
      <path d="M6.94 8.5H3.56V19.5H6.94V8.5ZM5.25 3.5A1.97 1.97 0 1 0 5.25 7.44 1.97 1.97 0 0 0 5.25 3.5ZM20.44 12.82C20.44 9.76 18.8 8.2 16.37 8.2A3.56 3.56 0 0 0 13.15 9.97V8.5H9.88C9.92 9.48 9.88 19.5 9.88 19.5H13.26V13.36C13.26 13.02 13.29 12.69 13.39 12.45A2.14 2.14 0 0 1 15.39 11.02C16.8 11.02 17.36 12.1 17.36 13.68V19.5H20.44V12.82Z" />
    </svg>
  );
}

import {
  canonicalizeLegacyUrl,
  isPlainSameOriginLinkClick,
  navigateTo,
  readRoute,
  type Route,
} from "@/utils/router";
import { applyRouteMeta } from "@/seo/applyRouteMeta";
import { AUTHOR_SOCIALS } from "@/seo/routeMeta";

const Spec = lazy(() => import("@/pages/Spec").then((module) => ({ default: module.Spec })));
const KnowledgePage = lazy(() =>
  import("@/features/knowledge/KnowledgePage").then((module) => ({ default: module.KnowledgePage })),
);
const PrivacyPage = lazy(() =>
  import("@/pages/Privacy").then((module) => ({ default: module.Privacy })),
);
const TermsPage = lazy(() =>
  import("@/pages/Terms").then((module) => ({ default: module.Terms })),
);
const AboutPage = lazy(() =>
  import("@/pages/About").then((module) => ({ default: module.About })),
);
const ChangelogPage = lazy(() =>
  import("@/pages/Changelog").then((module) => ({ default: module.Changelog })),
);
const TrademarkPage = lazy(() =>
  import("@/pages/Trademark").then((module) => ({ default: module.Trademark })),
);

type Theme = "light" | "dark";

const HEX_CELL_SIZE = 27.7;

const HEX_THEME: Record<Theme, { line: string; surface: string; ink: string }> = {
  light: { line: "rgba(20,20,19,0.13)", surface: "#f3f1ea", ink: "#141413" },
  dark: { line: "rgba(241,238,230,0.10)", surface: "#131417", ink: "#f1eee6" },
};

const BORDER_SIDES: [keyof CSSStyleDeclaration, keyof CSSStyleDeclaration, string][] = [
  ["borderTopWidth", "borderTopStyle", "border-top-color"],
  ["borderRightWidth", "borderRightStyle", "border-right-color"],
  ["borderBottomWidth", "borderBottomStyle", "border-bottom-color"],
  ["borderLeftWidth", "borderLeftStyle", "border-left-color"],
];

const hasDirectText = (el: Element) =>
  Array.from(el.childNodes).some(
    (node) => node.nodeType === Node.TEXT_NODE && /\S/.test(node.textContent ?? ""),
  );

type WaveElement = HTMLElement | SVGElement;

interface WaveOverride {
  prop: string;
  value: string;
  previous: string;
  priority: string;
}

interface WaveTarget {
  el: WaveElement;
  delayMs: number;
  bridgeMs: number;
  overrides: WaveOverride[];
  pending: boolean;
  bridged: boolean;
}

// Mid-luminance so text crossing the wavefront stays legible on both faces.
const WAVE_BRIDGE_INK = "#77767a";
const WAVE_BRIDGE_MIN_MS = 90;

interface PreparedWave {
  theme: Theme;
  origin: WaveOrigin;
  width: number;
  height: number;
  scrollY: number;
  total: number;
  targets: WaveTarget[];
}

const collectWaveTargets = (
  viewWidth: number,
  viewHeight: number,
  timing: ReturnType<typeof hexWaveTiming>,
  origin: WaveOrigin,
): WaveTarget[] => {
  const pending: WaveTarget[] = [];
  const backdrop = new Map<Element, boolean>();
  const sitsOnCanvas = (el: Element) => {
    let node: Element | null = el;
    while (node && node !== document.body) {
      let clear = backdrop.get(node);
      if (clear === undefined) {
        const cs = getComputedStyle(node);
        clear =
          (cs.backgroundColor === "rgba(0, 0, 0, 0)" || cs.backgroundColor === "transparent") &&
          cs.backgroundImage === "none";
        backdrop.set(node, clear);
      }
      if (!clear) return false;
      node = node.parentElement;
    }
    return true;
  };
  const nodes = document.querySelectorAll<WaveElement>(
    ".app *:not(.theme-switch):not(.theme-switch *):not(.hex-backdrop):not(.hex-backdrop *)",
  );
  for (const el of nodes) {
    const tag = el.tagName.toLowerCase();
    if (tag === "script" || tag === "style") continue;
    const inSvg = !!el.closest("svg");
    const mono = inSvg && (el.classList.contains("mono-fill") || el.classList.contains("mono-shape"));
    const svgRoot = inSvg && tag === "svg";
    if (inSvg && !mono && !svgRoot) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue;
    if (rect.bottom < 0 || rect.top > viewHeight || rect.right < 0 || rect.left > viewWidth) {
      continue;
    }
    const overrides: WaveOverride[] = [];
    const add = (prop: string, value: string) => {
      if (value) overrides.push({ prop, value, previous: "", priority: "" });
    };
    const directText = !inSvg && hasDirectText(el);
    if (mono) {
      const cs = getComputedStyle(el);
      add("fill", cs.getPropertyValue("fill"));
      if (el.classList.contains("mono-shape")) add("stroke", cs.getPropertyValue("stroke"));
    } else if (svgRoot) {
      add("color", getComputedStyle(el).color);
    } else {
      const cs = getComputedStyle(el);
      if (directText) {
        add("color", cs.color);
        if (cs.textDecorationLine !== "none") add("text-decoration-color", cs.textDecorationColor);
      }
      const bg = cs.backgroundColor;
      if (bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") add("background-color", bg);
      for (const [widthProp, styleProp, colorProp] of BORDER_SIDES) {
        if (cs[styleProp] !== "none" && parseFloat(String(cs[widthProp])) > 0) {
          add(colorProp, cs.getPropertyValue(colorProp));
        }
      }
      if (cs.boxShadow !== "none") add("box-shadow", cs.boxShadow);
      if (parseFloat(cs.opacity) !== 1) add("opacity", cs.opacity);
      if (cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0) {
        add("outline-color", cs.outlineColor);
      }
    }
    if (!overrides.length) continue;
    const x = Math.min(Math.max(rect.left + rect.width / 2, 0), viewWidth);
    const y = Math.min(Math.max(rect.top + rect.height / 2, 0), viewHeight);
    const centerMs = timing.delayAt(x, y) * 1000 + LATTICE_FLIP_SWITCH_MS;
    let delayMs = centerMs;
    let bridgeMs = 0;
    if (directText && sitsOnCanvas(el)) {
      const left = Math.max(rect.left, 0);
      const top = Math.max(rect.top, 0);
      const right = Math.min(rect.right, viewWidth);
      const bottom = Math.min(rect.bottom, viewHeight);
      const nearX = Math.min(Math.max(origin.x, left), right);
      const nearY = Math.min(Math.max(origin.y, top), bottom);
      const entryMs = timing.delayAt(nearX, nearY) * 1000;
      const exitMs =
        Math.max(
          timing.delayAt(left, top),
          timing.delayAt(right, top),
          timing.delayAt(left, bottom),
          timing.delayAt(right, bottom),
        ) *
          1000 +
        LATTICE_FLIP_SWITCH_MS;
      if (exitMs - entryMs >= WAVE_BRIDGE_MIN_MS) {
        delayMs = entryMs;
        bridgeMs = exitMs;
      }
    }
    pending.push({
      el,
      delayMs,
      bridgeMs,
      overrides,
      pending: false,
      bridged: false,
    });
  }
  return pending;
};

function readTheme(): Theme {
  const saved = window.localStorage.getItem("cosmac-theme");
  // The ivory/graphite hero is the primary identity — light unless the reader chose dark.
  return saved === "dark" ? "dark" : "light";
}

const NAV_ITEMS = [
  { id: "customise", label: "Studio" },
  { id: "decoder", label: "Decode" },
] as const;

function RouteLoading() {
  return (
    <div className="route-loading" role="status">
      <span className="visually-hidden">Loading</span>
    </div>
  );
}

export function App() {
  const [config, setConfig] = useState<SymbolConfig>(() => ({
    ...DEFAULT_CONFIG,
    autoCellScale: true,
    text: "cosmac.codes",
    field: 6,
    colours: 4,
    palettePreset: "cmyk",
    ecLevel: "M",
  }));
  const configDirtyRef = useRef(false);
  const updateConfig: Dispatch<SetStateAction<SymbolConfig>> = (action) => {
    configDirtyRef.current = true;
    setConfig(action);
  };
  const [route, setRoute] = useState<Route>(readRoute);
  const [initialTheme] = useState<Theme>(readTheme);
  const [reduceEffects] = useState(shouldReduceEffects);
  const [touchPrimary] = useState(isTouchPrimaryDevice);
  const themeRef = useRef<Theme>(initialTheme);
  const hexRef = useRef<ShapeGridHandle>(null);
  const lenisRef = useRef<Lenis | null>(null);
  const footerRef = useRef<HTMLElement>(null);
  const [footerVisualsReady, setFooterVisualsReady] = useState(false);
  const [activeSection, setActiveSection] = useState<string>("");
  const [shownSections, setShownSections] = useState<Record<string, boolean>>({});

  const revealSection = (id: string) => {
    setShownSections((prev) => (prev[id] ? prev : { ...prev, [id]: true }));
  };

  const { logoRun, replayLogo } = useLogoReplay();

  useEffect(() => {
    if (reduceEffects || footerVisualsReady) return undefined;
    const footer = footerRef.current;
    if (!footer || typeof IntersectionObserver === "undefined") {
      setFooterVisualsReady(true);
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        setFooterVisualsReady(true);
      },
      { rootMargin: "300px 0px" },
    );
    observer.observe(footer);
    return () => observer.disconnect();
  }, [reduceEffects, footerVisualsReady]);

  useEffect(() => {
    if (touchPrimary || reduceEffects) return undefined;
    const lenis = new Lenis({
      autoRaf: true,
      smoothWheel: true,
      lerp: 0.1,
      stopInertiaOnNavigate: true,
      respectReducedMotion: true,
      // Let any genuinely overflowing inner scroll container (.cs-panel, .select-menu,
      // .lab-conflict-scroll, .sp-tour-pop, textarea) handle its own scroll natively.
      prevent: (node) => {
        if (!(node instanceof HTMLElement)) return false;
        if (node.closest("[data-lenis-prevent]")) return true;
        let el: HTMLElement | null = node;
        while (el && el !== document.body && el !== document.documentElement) {
          if (el.scrollHeight > el.clientHeight + 1) {
            const overflowY = getComputedStyle(el).overflowY;
            if (overflowY === "auto" || overflowY === "scroll") return true;
          }
          el = el.parentElement;
        }
        return false;
      },
    });
    lenisRef.current = lenis;
    return () => {
      lenisRef.current = null;
      lenis.destroy();
    };
  }, [touchPrimary, reduceEffects]);

  useEffect(() => {
    if (route !== "home") return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const id = (entry.target as HTMLElement).dataset.section;
          if (id) setActiveSection(id);
        }
      },
      { rootMargin: "-38% 0px -55% 0px" },
    );
    for (const el of document.querySelectorAll<HTMLElement>("[data-section]")) {
      observer.observe(el);
    }
    return () => observer.disconnect();
  }, [route]);

  useEffect(() => {
    if (route !== "home") return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const seen = new WeakSet<Element>();
    const observer = reduce
      ? null
      : new IntersectionObserver(
          (entries) => {
            for (const entry of entries) {
              if (!entry.isIntersecting) continue;
              entry.target.classList.add("is-revealed");
              observer?.unobserve(entry.target);
            }
          },
          { rootMargin: "0px 0px -8% 0px" },
        );
    const register = (el: Element) => {
      if (seen.has(el)) return;
      seen.add(el);
      if (observer) observer.observe(el);
      else el.classList.add("is-revealed");
    };
    const scan = (root: ParentNode) => {
      if (root instanceof Element && root.matches(".section, .closing")) register(root);
      for (const el of root.querySelectorAll(".section, .closing")) register(el);
    };
    scan(document);
    const mutations = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node.nodeType === Node.ELEMENT_NODE) scan(node as Element);
        }
      }
    });
    mutations.observe(document.getElementById("main") ?? document.body, {
      childList: true,
      subtree: true,
    });
    return () => {
      observer?.disconnect();
      mutations.disconnect();
    };
  }, [route]);

  useEffect(() => {
    document.documentElement.dataset.theme = themeRef.current;
    window.localStorage.setItem("cosmac-theme", themeRef.current);
  }, []);

  useEffect(() => {
    canonicalizeLegacyUrl();
    const onPopState = () => {
      setRoute(readRoute());
      if (lenisRef.current) {
        lenisRef.current.scrollTo(0, { immediate: true, force: true });
      } else {
        window.scrollTo({ top: 0 });
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const prevRouteRef = useRef<Route>(route);
  useEffect(() => {
    applyRouteMeta(route);
    if (prevRouteRef.current !== route) {
      prevRouteRef.current = route;
      // Only snap to top when no in-flight jump() is about to scroll to a section.
      if (route !== "home" || jumpSeq.current === 0) {
        if (lenisRef.current) {
          lenisRef.current.scrollTo(0, { immediate: true, force: true });
        } else {
          window.scrollTo({ top: 0 });
        }
      }
    }
  }, [route]);

  const jumpSeq = useRef(0);

  const jump = (id: string) => {
    if (id === "spec" || id === "how-it-works") {
      jumpSeq.current = 0;
      navigateTo("/how-it-works");
      return;
    }
    if (id === "customise" || id === "decoder") {
      revealSection(id);
    }
    const seq = ++jumpSeq.current;

    const go = (frame = 0, last = Number.NaN) => {
      if (seq !== jumpSeq.current) return;
      const el =
        document.querySelector<HTMLElement>(`[data-section="${id}"]`) ??
        document.getElementById(id);
      if (!el) {
        if (frame < 240) requestAnimationFrame(() => go(frame + 1, last));
        return;
      }
      const isDesktopStudio = id === "customise" && window.innerWidth > 900;
      const headerHeight = isDesktopStudio
        ? 0
        : (document.querySelector<HTMLElement>(".masthead")?.getBoundingClientRect().height ?? 0);
      const margin = isDesktopStudio
        ? 0
        : parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
      const offset = -Math.max(margin, headerHeight);
      // Use offsetTop chain so sticky cs-pin and active Lenis inertia cannot skew the target.
      let docTop = 0;
      let node: HTMLElement | null = el;
      while (node) {
        docTop += node.offsetTop;
        node = node.offsetParent as HTMLElement | null;
      }
      const target = Math.max(0, docTop + offset);
      const max = document.documentElement.scrollHeight - window.innerHeight;
      const settled = Math.abs(target - last) <= 1;
      const pending = document.querySelector(".lazy-fallback");
      if ((pending || !settled || target > max + 1) && frame < 240) {
        requestAnimationFrame(() => go(frame + 1, target));
        return;
      }
      if (id === "customise" && window.innerWidth <= 900) {
        const ws = el.querySelector<HTMLElement>(".cs-workspace");
        if (ws) ws.scrollTop = 0;
      }
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (lenisRef.current) {
        lenisRef.current.resize();
        lenisRef.current.scrollTo(target, { immediate: reduce, force: true });
      } else {
        window.scrollTo({ top: target, behavior: reduce ? "auto" : "smooth" });
      }
    };

    if (route !== "home") {
      navigateTo("/");
      requestAnimationFrame(() => go());
      return;
    }
    requestAnimationFrame(() => go());
  };

  const waveTimer = useRef<number | undefined>(undefined);
  const waveFrame = useRef<number | undefined>(undefined);
  const waveTargets = useRef<WaveTarget[]>([]);
  const waveStart = useRef<number | null>(null);
  const waveActive = useRef(false);
  const wavePrepared = useRef<PreparedWave | null>(null);

  const restoreWaveTarget = (target: WaveTarget) => {
    if (!target.pending) return;
    target.pending = false;
    target.bridged = false;
    for (const override of target.overrides) {
      if (override.previous) {
        target.el.style.setProperty(override.prop, override.previous, override.priority);
      } else {
        target.el.style.removeProperty(override.prop);
      }
    }
    if (target.el.getAttribute("style") === "") target.el.removeAttribute("style");
  };

  const applyWaveTargets = (targets: WaveTarget[]) => {
    for (const target of targets) {
      for (const override of target.overrides) {
        override.previous = target.el.style.getPropertyValue(override.prop);
        override.priority = target.el.style.getPropertyPriority(override.prop);
        target.el.style.setProperty(override.prop, override.value);
      }
      target.pending = true;
      target.bridged = false;
    }
  };

  const bridgeWaveTarget = (target: WaveTarget) => {
    target.bridged = true;
    for (const override of target.overrides) {
      if (override.prop === "color") {
        target.el.style.setProperty("color", WAVE_BRIDGE_INK, override.priority);
        break;
      }
    }
  };

  const releasePrepared = () => {
    const prepared = wavePrepared.current;
    wavePrepared.current = null;
    if (!prepared) return;
    for (const target of prepared.targets) restoreWaveTarget(target);
  };

  const clearThemeWave = () => {
    window.clearTimeout(waveTimer.current);
    waveTimer.current = undefined;
    if (waveFrame.current !== undefined) cancelAnimationFrame(waveFrame.current);
    waveFrame.current = undefined;
    waveActive.current = false;
    waveStart.current = null;
    for (const target of waveTargets.current) restoreWaveTarget(target);
    waveTargets.current = [];
    document.documentElement.classList.remove("theme-waving");
  };

  useEffect(
    () => () => {
      window.clearTimeout(waveTimer.current);
      if (waveFrame.current !== undefined) cancelAnimationFrame(waveFrame.current);
      for (const target of waveTargets.current) restoreWaveTarget(target);
      releasePrepared();
      document.documentElement.classList.remove("theme-waving");
    },
    [],
  );

  const prepareTheme = (next: Theme, origin: WaveOrigin) => {
    if (next === themeRef.current || waveActive.current) return;
    const root = document.documentElement;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false) return;
    releasePrepared();
    const width = root.clientWidth;
    const height = root.clientHeight;
    const timing = hexWaveTiming(width, height, HEX_CELL_SIZE, 0, 0, origin.x, origin.y);
    hexRef.current?.prepare(HEX_THEME[next], origin);
    const targets = collectWaveTargets(width, height, timing, origin);
    applyWaveTargets(targets);
    wavePrepared.current = {
      theme: next,
      origin,
      width,
      height,
      scrollY: window.scrollY,
      total: timing.total,
      targets,
    };
  };

  const switchTheme = (next: Theme, origin: WaveOrigin) => {
    const root = document.documentElement;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    if (reduce) {
      releasePrepared();
      clearThemeWave();
      if (next === themeRef.current) return;
      themeRef.current = next;
      window.localStorage.setItem("cosmac-theme", next);
      root.dataset.theme = next;
      hexRef.current?.snapTo(HEX_THEME[next]);
      return;
    }
    const order = themeWaveOrder(next, themeRef.current, waveActive.current);
    if (order === "ignore") {
      releasePrepared();
      return;
    }
    if (order === "restart") clearThemeWave();
    if (!wavePrepared.current) prepareTheme(next, origin);
    const viewWidth = root.clientWidth;
    const viewHeight = root.clientHeight;
    const scrollY = window.scrollY;
    let prepared = wavePrepared.current;
    wavePrepared.current = null;
    if (
      prepared &&
      (prepared.theme !== next ||
        prepared.origin.x !== origin.x ||
        prepared.origin.y !== origin.y ||
        prepared.width !== viewWidth ||
        prepared.height !== viewHeight ||
        prepared.scrollY !== scrollY ||
        prepared.targets.some(({ el }) => !el.isConnected))
    ) {
      for (const target of prepared.targets) restoreWaveTarget(target);
      prepared = null;
    }
    let total: number;
    let targets: WaveTarget[];
    if (prepared) {
      total = prepared.total;
      targets = prepared.targets;
    } else {
      const timing = hexWaveTiming(viewWidth, viewHeight, HEX_CELL_SIZE, 0, 0, origin.x, origin.y);
      total = timing.total;
      targets = collectWaveTargets(viewWidth, viewHeight, timing, origin);
      applyWaveTargets(targets);
    }
    waveTargets.current = targets;
    root.classList.add("theme-waving");
    waveActive.current = true;
    waveStart.current = null;
    themeRef.current = next;
    window.localStorage.setItem("cosmac-theme", next);
    root.dataset.theme = next;
    hexRef.current?.flipTo(HEX_THEME[next], origin);
    const step = (now: number) => {
      waveFrame.current = undefined;
      if (!waveActive.current) return;
      if (waveStart.current === null) waveStart.current = now;
      const elapsedMs = now - waveStart.current;
      for (const target of waveTargets.current) {
        if (!target.pending) continue;
        if (target.bridgeMs > 0) {
          if (elapsedMs >= target.bridgeMs) {
            restoreWaveTarget(target);
          } else if (!target.bridged && elapsedMs >= target.delayMs) {
            bridgeWaveTarget(target);
          }
        } else if (elapsedMs >= target.delayMs) {
          restoreWaveTarget(target);
        }
      }
      if (elapsedMs < total * 1000 + 40) {
        waveFrame.current = requestAnimationFrame(step);
      } else {
        clearThemeWave();
      }
    };
    waveFrame.current = requestAnimationFrame(step);
    waveTimer.current = window.setTimeout(clearThemeWave, total * 1000 + 120);
  };

  return (
    <div
      className="app"
      onClick={(event) => {
        const next = isPlainSameOriginLinkClick(event);
        if (!next) return;
        event.preventDefault();
        navigateTo(next);
      }}
    >
      <div className="hex-backdrop" aria-hidden="true">
        <ShapeGrid
          ref={hexRef}
          shape="hexagon"
          cellSize={HEX_CELL_SIZE}
          lineWidth={1}
          direction="none"
          speed={0}
          lineColor={HEX_THEME[themeRef.current].line}
          surfaceColor={HEX_THEME[themeRef.current].surface}
          inkColor={HEX_THEME[themeRef.current].ink}
          hoverColor={route === "knowledge" || reduceEffects ? "transparent" : "#ff4d00"}
          rainbow={route !== "knowledge" && !reduceEffects}
          fillOpacity={route === "knowledge" || reduceEffects ? 0 : 0.12}
          radius={route === "knowledge" || reduceEffects ? 0 : 4.5}
          trail={route === "knowledge" || reduceEffects ? 0 : 0.5}
          glow={0}
          fade={0}
          intro={!reduceEffects}
          clickCascade={false}
          dpr={1}
        />
      </div>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="masthead-shell">
        <div className="masthead">
          <a className="wordmark" href="/" aria-label="COSMAC home">
            <span
              className="wordmark-logo"
              aria-hidden="true"
              onMouseEnter={replayLogo}
            >
              <span key={logoRun} dangerouslySetInnerHTML={{ __html: animatedLogo }} />
            </span>
            <span className="wordmark-stack">
              <span className="wordmark-name-row">
                <span className="wordmark-name">COSMAC</span>
              </span>
              <span className="wordmark-sub">Configurable Shape Multi-Color Array Code</span>
            </span>
          </a>
          <nav className="masthead-nav" aria-label="Primary">
            {NAV_ITEMS.map((item) => {
              const isActive = route === "home" && activeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={isActive ? "is-active" : undefined}
                  aria-current={isActive ? "true" : undefined}
                  onClick={() => jump(item.id)}
                >
                  <span className="masthead-nav-dot" aria-hidden="true" />
                  {item.label}
                </button>
              );
            })}
            <a
              className={`masthead-nav-link${route === "how-it-works" ? " is-active" : ""}`}
              href="/how-it-works"
              aria-current={route === "how-it-works" ? "page" : undefined}
            >
              <span className="masthead-nav-dot" aria-hidden="true" />
              How it works
            </a>
            <a
              className={`masthead-nav-link${route === "knowledge" ? " is-active" : ""}`}
              href="/knowledge"
              aria-current={route === "knowledge" ? "page" : undefined}
            >
              <span className="masthead-nav-dot" aria-hidden="true" />
              Knowledge
            </a>
          </nav>
          <div className="masthead-end">
            <ThemeSwitch theme={themeRef.current} onChange={switchTheme} onPrepare={prepareTheme} />
          </div>
        </div>
      </header>

      {(() => {
        const mainContent = (
          <main id="main">
            {route === "how-it-works" ? (
              <Suspense fallback={<RouteLoading />}>
                <Spec />
              </Suspense>
            ) : route === "knowledge" ? (
              <Suspense fallback={<RouteLoading />}>
                <KnowledgePage />
              </Suspense>
            ) : route === "about" ? (
              <Suspense fallback={<RouteLoading />}>
                <AboutPage />
              </Suspense>
            ) : route === "changelog" ? (
              <Suspense fallback={<RouteLoading />}>
                <ChangelogPage />
              </Suspense>
            ) : route === "privacy" ? (
              <Suspense fallback={<RouteLoading />}>
                <PrivacyPage />
              </Suspense>
            ) : route === "terms" ? (
              <Suspense fallback={<RouteLoading />}>
                <TermsPage />
              </Suspense>
            ) : route === "trademark" ? (
              <Suspense fallback={<RouteLoading />}>
                <TrademarkPage />
              </Suspense>
            ) : (
              <Home
                jump={jump}
                config={config}
                setConfig={updateConfig}
                restoreStoredConfig={!configDirtyRef.current}
                shownSections={shownSections}
                onRevealSection={revealSection}
              />
            )}
          </main>
        );
        if (reduceEffects) return mainContent;
        return (
          <ClickSpark
            sparkColor={["#ff4d00", "#ff8a4c"]}
            sparkSize={8}
            sparkRadius={22}
            sparkCount={7}
            duration={360}
            shape="streak"
            glow={0.12}
          >
            {mainContent}
          </ClickSpark>
        );
      })()}

      <OverlayScrollbar />

      <nav className="mobile-dock" aria-label="Primary">
        {NAV_ITEMS.map((item) => {
          const isActive = route === "home" && activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              className={isActive ? "is-active" : undefined}
              aria-current={isActive ? "true" : undefined}
              onClick={() => jump(item.id)}
            >
              <span className="masthead-nav-dot" aria-hidden="true" />
              {item.label}
            </button>
          );
        })}
        <a
          className={`mobile-dock-link${route === "how-it-works" ? " is-active" : ""}`}
          href="/how-it-works"
          aria-current={route === "how-it-works" ? "page" : undefined}
        >
          <span className="masthead-nav-dot" aria-hidden="true" />
          How it works
        </a>
        <a
          className={`mobile-dock-link${route === "knowledge" ? " is-active" : ""}`}
          href="/knowledge"
          aria-current={route === "knowledge" ? "page" : undefined}
        >
          <span className="masthead-nav-dot" aria-hidden="true" />
          Knowledge
        </a>
      </nav>

      <footer className="footer" ref={footerRef}>
        <div className="footer-grid">
          <div className="footer-brand">
            <a className="footer-wordmark" href="/" aria-label="COSMAC home">
              <span
                className="footer-logo"
                aria-hidden="true"
                dangerouslySetInnerHTML={{ __html: animatedLogo }}
              />
              <span className="footer-brand-text">
                <span className="wordmark-small">COSMAC</span>
              </span>
            </a>
            <p className="footer-tagline">
              Configurable Shape Multi-Color Array Code — an open, polygon-shaped 2D colour
              symbology with an in-browser reference codec and live scanner.
            </p>
          </div>

          <nav className="footer-col" aria-label="Explore">
            <h2>Explore</h2>
            <ul>
              <li>
                <button type="button" onClick={() => jump("customise")}>
                  Studio &amp; Customise
                </button>
              </li>
              <li>
                <button type="button" onClick={() => jump("decoder")}>
                  Live Decoder
                </button>
              </li>
            </ul>
          </nav>

          <nav className="footer-col" aria-label="Documentation">
            <h2>Docs</h2>
            <ul>
              <li>
                <a href="/how-it-works">How it works</a>
              </li>
              <li>
                <a href="/knowledge">Knowledge Centre</a>
              </li>
              <li>
                <a href="/about">About</a>
              </li>
              <li>
                <a href="/changelog">Changelog</a>
              </li>
            </ul>
          </nav>

          <nav className="footer-col" aria-label="Licensing">
            <h2>Licensing</h2>
            <ul>
              <li>
                <a href="https://www.apache.org/licenses/LICENSE-2.0" target="_blank" rel="noreferrer">
                  Apache-2.0 (code)
                </a>
              </li>
              <li>
                <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">
                  CC BY 4.0 (docs)
                </a>
              </li>
              <li>
                <a href="/fonts/OFL.txt" target="_blank" rel="noreferrer">
                  SIL OFL 1.1 (font)
                </a>
              </li>
              <li>
                <a href="/privacy">Privacy Policy</a>
              </li>
              <li>
                <a href="/terms">Terms &amp; Brand</a>
              </li>
              <li>
                <a href="/trademark">Trademark</a>
              </li>
            </ul>
          </nav>
        </div>

        <div className="footer-bottom">
          <div className="footer-cosmac-block">
            <span className="footer-made-by-label">© 2026 · ™ v1.0</span>
            <div className="footer-cosmac-mark">
              {footerVisualsReady && !reduceEffects ? (
                <Suspense
                  fallback={
                    <span
                      style={{
                        fontFamily: "'Space Grotesk', system-ui, sans-serif",
                        fontWeight: 700,
                        fontSize: 44,
                        letterSpacing: "-0.02em",
                        lineHeight: 1,
                      }}
                    >
                      COSMAC
                    </span>
                  }
                >
                  <TechText
                    text="COSMAC"
                    fontFamily="'Space Grotesk', system-ui, sans-serif"
                    fontWeight={700}
                    fontSize={44}
                    letterSpacing={-0.02}
                    align="center"
                    color="currentColor"
                    accentColor="#ff4d00"
                    reveal="letter"
                    dashLength={3}
                    dashGap={2}
                    strokeWidth={1.2}
                    specks={12}
                    labels={false}
                    intro="none"
                    clickKick
                    guides={false}
                  />
                </Suspense>
              ) : (
                <span
                  style={{
                    fontFamily: "'Space Grotesk', system-ui, sans-serif",
                    fontWeight: 700,
                    fontSize: 44,
                    letterSpacing: "-0.02em",
                    lineHeight: 1,
                  }}
                >
                  COSMAC
                </span>
              )}
            </div>
            <div className="footer-social-row" aria-label="COSMAC links">
              <SpecularButton
                className="footer-social-btn"
                size="sm"
                radius={999}
                tint="var(--ink)"
                tintOpacity={0.04}
                textColor="var(--ink)"
                lineColor="#ff4d00"
                baseColor="#525252"
                intensity={1}
                idleIntensity={0.35}
                shineSize={14}
                shineFade={38}
                thickness={1.2}
                glow={0.9}
                followMouse
                proximity={180}
                aria-label="COSMAC repository on GitHub"
                title="COSMAC on GitHub"
                onClick={() =>
                  window.open(
                    "https://github.com/JaivishChauhan/COSMAC",
                    "_blank",
                    "noopener,noreferrer",
                  )
                }
              >
                <SocialIcon id="github" />
              </SpecularButton>
            </div>
          </div>
          <div className="footer-made-by">
            <span className="footer-made-by-label">Made by</span>
            <div className="footer-particle-slot">
              {footerVisualsReady && !reduceEffects ? (
                <Suspense
                  fallback={
                    <span
                      style={{
                        fontSize: "clamp(1.45rem, 3.8vw, 1.95rem)",
                        fontWeight: 800,
                        lineHeight: 1,
                      }}
                    >
                      Jaivish Chauhan
                    </span>
                  }
                >
                  <ParticleText
                    text="Jaivish Chauhan"
                    particleSize={1.5}
                    density={1.8}
                    color="currentColor"
                    highlightColor="#ff4d00"
                    highlightMode="motion"
                    shape="circle"
                    intro="gather"
                    scatter={60}
                    gatherDuration={1200}
                    stagger={280}
                    clickBurst
                    burstStrength={0.75}
                    pointerRepel={24}
                    repelRadius={72}
                    idleDrift={0.45}
                    trigger="mount"
                    fontSize="clamp(1.45rem, 3.8vw, 1.95rem)"
                    fontWeight={800}
                    fontFamily="inherit"
                    glow
                  />
                </Suspense>
              ) : (
                <span
                  style={{
                    fontSize: "clamp(1.45rem, 3.8vw, 1.95rem)",
                    fontWeight: 800,
                    lineHeight: 1,
                  }}
                >
                  Jaivish Chauhan
                </span>
              )}
            </div>
            <div className="footer-social-row" aria-label="Author links">
              {AUTHOR_SOCIALS.map((item) => (
                <SpecularButton
                  key={item.id}
                  className="footer-social-btn"
                  size="sm"
                  radius={999}
                  tint="var(--ink)"
                  tintOpacity={0.04}
                  textColor="var(--ink)"
                  lineColor="#ff4d00"
                  baseColor="#525252"
                  intensity={1}
                  idleIntensity={0.35}
                  shineSize={14}
                  shineFade={38}
                  thickness={1.2}
                  glow={0.9}
                  followMouse
                  proximity={180}
                  aria-label={item.label}
                  title={item.label}
                  onClick={() => window.open(item.url, "_blank", "noopener,noreferrer")}
                >
                  <SocialIcon id={item.id} />
                </SpecularButton>
              ))}
            </div>
          </div>
          <button
            type="button"
            className="footer-top-btn"
            onClick={() => {
              if (lenisRef.current) {
                lenisRef.current.scrollTo(0, { force: true });
              } else {
                window.scrollTo({ top: 0, behavior: "smooth" });
              }
            }}
          >
            Back to top <span aria-hidden="true">↑</span>
          </button>
        </div>
      </footer>
    </div>
  );
}

function Home({
  jump,
  config,
  setConfig,
  restoreStoredConfig,
  shownSections,
  onRevealSection,
}: {
  jump: (id: string) => void;
  config: SymbolConfig;
  setConfig: Dispatch<SetStateAction<SymbolConfig>>;
  restoreStoredConfig: boolean;
  shownSections: Record<string, boolean>;
  onRevealSection: (id: string) => void;
}) {
  const effectiveConfig = useMemo(
    () => (config.text.trim() === "" ? { ...config, text: DEFAULT_CONFIG.text } : config),
    [config],
  );
  const needsLiveEncode = Boolean(shownSections.customise) || !restoreStoredConfig;
  const outcome = useMemo(
    () => (needsLiveEncode ? encodeSymbolOutcome(effectiveConfig) : null),
    [needsLiveEncode, effectiveConfig],
  );
  const [tab, setTab] = useState<ControlTab>("style");
  const [tourStep, setTourStep] = useState<number | null>(null);
  const tourSteps = useMemo(
    () => (tourStep !== null && outcome ? buildStudioTour({ config, result: outcome.result }) : []),
    [tourStep, config, outcome],
  );

  const startTour = () => {
    const resolved = outcome ?? encodeSymbolOutcome(effectiveConfig);
    const firstTab = buildStudioTour({ config, result: resolved.result })[0]?.tab ?? "style";
    setTab(firstTab);
    onRevealSection("customise");
    setTourStep(0);
    jump("customise");
  };

  const changeTourStep = (index: number) => {
    const step = tourSteps[index];
    if (step?.tab) setTab(step.tab);
    setTourStep(index);
  };

  return (
    <>
      <Hero jump={jump} onStartTour={startTour} config={config} outcome={outcome} />
      <div className="section-anchor" data-section="customise">
        <LazySection
          id="customise"
          shown={Boolean(shownSections.customise)}
          onNear={onRevealSection}
          minHeight="100vh"
        >
          {outcome && (
            <Customise
              config={config}
              setConfig={setConfig}
              result={outcome.result}
              error={outcome.error}
              fallback={outcome.fallback}
              tab={tab}
              onTabChange={setTab}
              restoreStoredConfig={restoreStoredConfig}
            />
          )}
        </LazySection>
      </div>
      <div className="section-anchor" data-section="decoder">
        <LazySection
          id="decoder"
          shown={Boolean(shownSections.decoder)}
          onNear={onRevealSection}
          minHeight="620px"
        >
          <Decoder />
        </LazySection>
      </div>
      {tourStep !== null && (
        <Suspense fallback={null}>
          <StudioTour
            steps={tourSteps}
            stepIndex={tourStep}
            onStepChange={changeTourStep}
            onClose={() => setTourStep(null)}
          />
        </Suspense>
      )}
    </>
  );
}
