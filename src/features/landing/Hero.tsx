import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Sparkles } from "lucide-react";
import GlareHover from "@/components/GlareHover";
import CurvedLoop from "@/components/CurvedLoop";
import { shouldReduceEffects } from "@/utils/devicePerf";
import {
  DEFAULT_CONFIG,
  PALETTE_PRESETS,
  encodeSymbol,
  fieldLabel,
  type ExtensivePaletteId,
  type SymbolConfig,
  type SymbolOutcome,
} from "@/features/studio/cosmac";

interface HeroProps {
  jump: (id: string) => void;
  onStartTour: () => void;
  config: SymbolConfig;
  outcome: SymbolOutcome;
}

interface ShowcaseCard {
  readonly caption: string;
  readonly detail: string;
  readonly src: string;
  readonly tilt: number;
  readonly left: string;
  readonly top: string;
}

interface PresetDef {
  readonly caption: string;
  readonly config: Partial<SymbolConfig>;
}

interface Slot {
  readonly tilt: number;
  readonly left: string;
  readonly top: string;
}

interface CardState {
  readonly flipped: boolean;
  readonly touched: boolean;
}

const SLOTS: readonly Slot[] = [
  { tilt: -4, left: "0%", top: "38%" },
  { tilt: 2.5, left: "16%", top: "4%" },
  { tilt: -2, left: "38%", top: "27%" },
  { tilt: 3.5, left: "63%", top: "0%" },
];

const FRONT_DEFS: readonly PresetDef[] = [
  {
    caption: "Octagon · High Chroma",
    config: { text: "https://cosmac.dev/spec", field: 8, palettePreset: "vivid" },
  },
  {
    caption: "Square · Muted Studio",
    config: { text: "https://cosmac.dev", field: 4, palettePreset: "matte" },
  },
  {
    caption: "Triangle · Neon",
    config: {
      text: "COSMAC",
      field: 3,
      pattern: "dot",
      colours: 16,
      palettePreset: "neon",
    },
  },
];

const BACK_DEFS: readonly PresetDef[] = [
  {
    caption: "Pentagon · High Chroma",
    config: { text: "https://cosmac.dev/spec", field: 5, palettePreset: "vivid" },
  },
  {
    caption: "Nonagon · Soft Pop",
    config: { text: "https://cosmac.dev", field: 9, palettePreset: "pastel" },
  },
  {
    caption: "Dodecagon · Acid Arcade",
    config: { text: "https://cosmac.dev/spec", field: 12, palettePreset: "neon" },
  },
  {
    caption: "Circle · Seventies",
    config: { text: "https://cosmac.dev", field: "circle", ecLevel: "Q", palettePreset: "retro" },
  },
];

const HERO_TAGLINES: readonly (readonly [string, string])[] = [
  ["A colour code that", "takes your shape."],
  ["Your geometry,", "your palette."],
  ["Built for print,", "made for screens."],
  ["Dense for data.", "Bold to wear."],
  ["Past flat squares.", "Into living form."],
  ["Open standard.", "Zero lock-in."],
  ["Encode in browser.", "Scan anywhere."],
  ["Error-corrected", "by design."],
];

const TAGLINE_ROTATE_MS = 3600;

function svgUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function paletteLabel(config: SymbolConfig): string {
  return PALETTE_PRESETS[config.palettePreset as ExtensivePaletteId]?.label ?? "Custom";
}

function buildPresetCard(def: PresetDef, slot: Slot): ShowcaseCard | null {
  const config: SymbolConfig = { ...DEFAULT_CONFIG, ...def.config };
  try {
    return {
      caption: def.caption,
      detail: `${config.colours} col · EC ${config.ecLevel}`,
      src: svgUrl(encodeSymbol(config).svg),
      ...slot,
    };
  } catch {
    return null;
  }
}

let frontCardsCache: (ShowcaseCard | null)[] | null = null;
let backCardsCache: (ShowcaseCard | null)[] | null = null;

function getFrontCards(): (ShowcaseCard | null)[] {
  if (!frontCardsCache) {
    frontCardsCache = FRONT_DEFS.map((def, index) => buildPresetCard(def, SLOTS[index + 1]));
  }
  return frontCardsCache;
}

function getBackCards(): (ShowcaseCard | null)[] {
  if (!backCardsCache) {
    backCardsCache = BACK_DEFS.map((def, index) => buildPresetCard(def, SLOTS[index]));
  }
  return backCardsCache;
}

function CardFace({
  card,
  side,
  enableGlare,
}: {
  card: ShowcaseCard;
  side: "front" | "back";
  enableGlare: boolean;
}) {
  return (
    <span className={`showcase-card__face showcase-card__face--${side}`}>
      <span className="showcase-card__frame">
        <span className="showcase-card__media">
          {enableGlare ? (
            <GlareHover
              width="100%"
              height="100%"
              borderRadius="inherit"
              borderColor="transparent"
              background="transparent"
              glareColor="#ffffff"
              glareOpacity={0.28}
              glareAngle={-35}
              glareSize={36}
              variant="sheen"
              transitionDuration={720}
              rimGlint={false}
            >
              <img src={card.src} alt="" width={800} height={800} draggable={false} decoding="async" />
            </GlareHover>
          ) : (
            <img src={card.src} alt="" width={800} height={800} draggable={false} decoding="async" />
          )}
        </span>
        <span className="showcase-card__footer">
          <span className="showcase-card__caption">{card.caption}</span>
          <span className="showcase-card__detail">{card.detail}</span>
        </span>
      </span>
    </span>
  );
}

function ArrowRight() {
  return (
    <svg
      className="showcase-action-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M5 12h14" />
      <path d="m13 6 6 6-6 6" />
    </svg>
  );
}

export function Hero({ jump, onStartTour, config, outcome }: HeroProps) {
  const [reduceEffects] = useState(shouldReduceEffects);
  const frontCards = useMemo(() => getFrontCards(), []);
  const [backCards, setBackCards] = useState<(ShowcaseCard | null)[] | null>(() => backCardsCache);
  const [cardState, setCardState] = useState<readonly CardState[]>(() =>
    SLOTS.map(() => ({ flipped: false, touched: false })),
  );
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [taglineIndex, setTaglineIndex] = useState(0);
  const [taglinePaused, setTaglinePaused] = useState(false);
  const [rotatorHeight, setRotatorHeight] = useState<number | undefined>(undefined);
  const rotatorRef = useRef<HTMLSpanElement>(null);
  const activeTaglineRef = useRef<HTMLSpanElement>(null);

  const ensureBackCards = () => {
    if (!backCards) setBackCards(getBackCards());
  };

  useEffect(() => {
    if (backCards) return;
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (w.requestIdleCallback) {
      const id = w.requestIdleCallback(() => setBackCards(getBackCards()), { timeout: 2500 });
      return () => w.cancelIdleCallback?.(id);
    }
    const timer = window.setTimeout(() => setBackCards(getBackCards()), 800);
    return () => window.clearTimeout(timer);
  }, [backCards]);

  useEffect(() => {
    if (taglinePaused || reduceEffects) return;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      setTaglineIndex((prev) => (prev + 1) % HERO_TAGLINES.length);
    }, TAGLINE_ROTATE_MS);
    return () => window.clearInterval(timer);
  }, [taglinePaused, reduceEffects]);

  useLayoutEffect(() => {
    const activeEl = activeTaglineRef.current;
    if (!activeEl) return;

    const syncHeight = () => {
      const next = Math.ceil(activeEl.getBoundingClientRect().height);
      if (next > 0) setRotatorHeight(next);
    };

    syncHeight();
    const observer = new ResizeObserver(syncHeight);
    observer.observe(activeEl);
    return () => observer.disconnect();
  }, [taglineIndex]);

  const activeRef = useRef<number | null>(null);
  const cardsRef = useRef<HTMLDivElement>(null);

  const lastLiveSvgRef = useRef("");
  if (outcome.result) lastLiveSvgRef.current = outcome.result.svg;

  const liveCard = useMemo<ShowcaseCard>(() => {
    const liveSvg = outcome.result?.svg ?? lastLiveSvgRef.current;
    return {
      caption: `${fieldLabel(config.field)} · ${paletteLabel(config)}`,
      detail: `${config.colours} col · EC ${config.ecLevel}`,
      src: liveSvg ? svgUrl(liveSvg) : (frontCards[0]?.src ?? ""),
      ...SLOTS[0],
    };
  }, [config, outcome.result, frontCards]);

  const activateCard = (index: number) => {
    ensureBackCards();
    if (activeRef.current === index) return;
    activeRef.current = index;
    setActiveIndex(index);
  };

  const toggleCard = (index: number) => {
    ensureBackCards();
    const cards = cardsRef.current?.querySelectorAll<HTMLElement>(".showcase-card");
    if (cards && !reduceEffects) {
      cards.forEach((card, item) => {
        if (item === index) return;
        const offset = item - index;
        const direction = offset < 0 ? -1 : 1;
        card.animate(
          [
            { translate: "0 0", rotate: "0deg" },
            {
              translate: `${direction * (8 + Math.abs(offset) * 3)}px -6px`,
              rotate: `${direction * (2 + Math.abs(offset) * 1.5)}deg`,
              offset: 0.42,
            },
            { translate: "0 0", rotate: "0deg" },
          ],
          { duration: 520, delay: Math.abs(offset) * 40, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
        );
      });
    }
    setCardState((previous) =>
      previous.map((state, item) =>
        item === index ? { flipped: !state.flipped, touched: true } : state,
      ),
    );
  };

  return (
    <>
      <section className="showcase-hero" aria-labelledby="hero-title">
      <div className="showcase-copy">
        <p className="showcase-eyebrow">
          <span className="led led-orange" aria-hidden="true" />
          OPEN FORMAT <span aria-hidden="true">/</span> v1.0
        </p>
        <h1 id="hero-title" className="showcase-title">
          <span className="showcase-title-line showcase-title-brand">COSMAC.</span>
          <span
            ref={rotatorRef}
            className="showcase-title-line showcase-title-muted showcase-title-rotator"
            style={rotatorHeight !== undefined ? { height: `${rotatorHeight}px` } : undefined}
            onMouseEnter={() => setTaglinePaused(true)}
            onMouseLeave={() => setTaglinePaused(false)}
            onClick={() => setTaglineIndex((prev) => (prev + 1) % HERO_TAGLINES.length)}
            title="Click to cycle tagline"
          >
            <span className="visually-hidden">
              {HERO_TAGLINES[0][0]} {HERO_TAGLINES[0][1]}
            </span>
            {HERO_TAGLINES.map(([lineOne, lineTwo], index) => {
              const isActive = index === taglineIndex;
              const isPrevious =
                index === (taglineIndex - 1 + HERO_TAGLINES.length) % HERO_TAGLINES.length;
              const itemClass = [
                "showcase-title-rotator-item",
                isActive ? "is-active" : "",
                isPrevious ? "is-prev" : "",
              ]
                .filter(Boolean)
                .join(" ");
              return (
                <span
                  key={`${lineOne}-${lineTwo}`}
                  ref={isActive ? activeTaglineRef : undefined}
                  className={itemClass}
                  aria-hidden="true"
                >
                  {lineOne}
                  <br />
                  {lineTwo}
                </span>
              );
            })}
          </span>
        </h1>
        <p className="showcase-sub">
          An open, scannable colour code that adapts to any design. Shape geometry, set colours
          and patterns, and carry links, text, contacts or multiple items — with error correction
          and an in-browser encoder and decoder.
        </p>
        <div className="showcase-actions">
          <button className="showcase-action" type="button" onClick={() => jump("customise")}>
            Customise a symbol
            <ArrowRight />
          </button>
          <button
            className="showcase-action sp-tour-trigger"
            type="button"
            onClick={onStartTour}
          >
            <Sparkles size={15} aria-hidden="true" />
            Take the tour
          </button>
          <button
            className="showcase-action showcase-action--ghost"
            type="button"
            onClick={() => jump("how-it-works")}
          >
            How it works
          </button>
        </div>
        <ul className="showcase-meta">
          <li>Free &amp; Open Source</li>
          <li>Browser-ready</li>
        </ul>
      </div>

      <div
        ref={cardsRef}
        className="showcase-cards"
        role="group"
        aria-label="Symbol showcase. Click a card to flip it to another symbol."
      >
        {SLOTS.map((slot, index) => {
          const front = index === 0 ? liveCard : frontCards[index - 1];
          const back = backCards?.[index] ?? null;
          if (!front) return null;
          const state = cardState[index];
          const flipped = state.flipped && Boolean(back);
          const visible = flipped && back ? back : front;
          const next = flipped ? front : back;
          const className = [
            "showcase-card",
            flipped ? "is-flipped" : "",
            state.touched ? "is-touched" : "",
            activeIndex === index ? "is-active" : "",
          ]
            .filter(Boolean)
            .join(" ");

          return (
            <button
              key={`slot-${index}`}
              type="button"
              className={className}
              style={
                {
                  "--tilt": `${slot.tilt}deg`,
                  "--left": slot.left,
                  "--top": slot.top,
                } as CSSProperties
              }
              aria-label={`${visible.caption}. ${visible.detail}.${
                next ? ` Flip to ${next.caption}.` : ""
              }`}
              onPointerEnter={() => activateCard(index)}
              onFocus={() => activateCard(index)}
              onClick={() => {
                activateCard(index);
                toggleCard(index);
              }}
            >
              <span className="showcase-card__lift" aria-hidden="true">
                <span className="showcase-card__inner">
                  <CardFace card={front} side="front" enableGlare={!reduceEffects} />
                  {back ? <CardFace card={back} side="back" enableGlare={!reduceEffects} /> : null}
                </span>
              </span>
            </button>
          );
        })}
      </div>
      </section>
      <div className="hero-ticker" aria-hidden="true">
        <CurvedLoop
          marqueeText="CONFIGURABLE SHAPE MULTI-COLOR ARRAY CODE"
          separator="✦"
          separatorColor="currentColor"
          speed={reduceEffects ? 0 : 3.3}
          shape="line"
          curveAmount={0}
          direction="left"
          interactive={!reduceEffects}
          pauseOnHover
          fontSize={52}
          fontWeight={600}
          letterSpacing={2}
          edgeFade={0.15}
          outline
          scrollBoost={reduceEffects ? 0 : 4}
        />
      </div>
    </>
  );
}
