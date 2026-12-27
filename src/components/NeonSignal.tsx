import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ElementType,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

export type NeonSignalOrder = "random" | "start" | "center" | "end" | readonly number[];
export type NeonSignalUnlit = "outline" | "dim" | "none";
export type NeonSignalTrigger = "view" | "mount" | "hover" | "manual";

export interface NeonSignalProps {
  text?: string;
  as?: ElementType;
  color?: string;
  glowColor?: string;
  unlit?: NeonSignalUnlit;
  outlineWidth?: number;
  outlineOpacity?: number;
  glow?: number;
  glowSize?: number;
  flash?: number;
  flickers?: number;
  speed?: number;
  stagger?: number;
  delay?: number;
  order?: NeonSignalOrder;
  trigger?: NeonSignalTrigger;
  interference?: number;
  interferenceRadius?: number;
  clickCycle?: boolean;
  instability?: number;
  instabilityOrder?: readonly number[];
  loop?: boolean;
  loopDelay?: number;
  seed?: number;
  paused?: boolean;
  onComplete?: () => void;
  className?: string;
  style?: CSSProperties;
}

export interface NeonSignalHandle {
  ignite: () => void;
  cycle: () => void;
  powerDown: () => void;
}

interface CharSchedule {
  index: number;
  rank: number;
  pulses: { at: number; duration: number; lit: boolean }[];
  litAt: number;
}

function noise(n: number): number {
  const value = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return value - Math.floor(value);
}

export function rankGroups(order: readonly number[] | undefined, length: number): number[][] {
  const ranks = Array.from({ length }, (_, index) => order?.[index] ?? index);
  const unique = [...new Set(ranks)].sort((a, b) => a - b);
  return unique.map((rank) =>
    ranks.map((value, index) => (value === rank ? index : -1)).filter((index) => index >= 0),
  );
}

export function buildNeonSchedule(
  length: number,
  options: {
    flickers: number;
    speed: number;
    stagger: number;
    delay: number;
    order: NeonSignalOrder;
    seed: number;
  },
): { chars: CharSchedule[]; total: number } {
  const { flickers, speed, stagger, delay, order, seed } = options;
  const rate = Math.max(speed, 0.1);

  if (typeof order !== "string") {
    const ranks = Array.from({ length }, (_, index) => order[index] ?? index);
    const patterns = ranks.map((rank) => {
      const key = rank * 997 + seed * 31;
      const falseStarts = Math.min(
        8,
        Math.max(0, Math.round(flickers * (0.5 + noise(key + 7)))),
      );
      const durations: { duration: number; lit: boolean }[] = [];
      for (let n = 0; n < falseStarts; n++) {
        durations.push({ duration: (28 + noise(key + n * 7 + 3) * 52) / rate, lit: true });
        durations.push({ duration: (26 + noise(key + n * 11 + 5) * 54) / rate, lit: false });
      }
      const runtime = durations.reduce((sum, item) => sum + item.duration, 0) + 90;
      return { durations, runtime };
    });
    const uniqueRanks = [...new Set(ranks)].sort((a, b) => a - b);
    const starts = new Map<number, number>();
    let cursor = delay * 1000;
    for (const rank of uniqueRanks) {
      starts.set(rank, cursor);
      const groupRuntime = Math.max(
        ...ranks.map((value, index) => (value === rank ? patterns[index].runtime : 0)),
      );
      cursor += groupRuntime + stagger * 1000;
    }
    const chars = ranks.map((rank, index) => {
      let at = starts.get(rank) ?? 0;
      const pulses = patterns[index].durations.map(({ duration, lit }) => {
        const pulse = { at, duration, lit };
        at += duration;
        return pulse;
      });
      pulses.push({ at, duration: 90, lit: true });
      return { index, rank, pulses, litAt: at + 90 };
    });
    return { chars, total: Math.max(0, ...chars.map((char) => char.litAt)) };
  }

  const rankOf = (index: number): number => {
    if (order === "start") return index;
    if (order === "end") return length - 1 - index;
    if (order === "center") return Math.abs(index - (length - 1) / 2);
    return noise(index + seed * 97 + 1);
  };

  const chars: CharSchedule[] = Array.from({ length }, (_, index) => {
    const rank = rankOf(index);
    let at = (delay + rank * stagger) * 1000;
    const pulses: { at: number; duration: number; lit: boolean }[] = [];
    const falseStarts = Math.min(
      8,
      Math.max(0, Math.round(flickers * (0.5 + noise(index + seed * 31 + 7)))),
    );
    for (let n = 0; n < falseStarts; n++) {
      const on = (28 + noise(index * 13 + n * 7 + seed * 17 + 3) * 52) / rate;
      const off = (26 + noise(index * 19 + n * 11 + seed * 23 + 5) * 54) / rate;
      pulses.push({ at, duration: on, lit: true });
      at += on;
      pulses.push({ at, duration: off, lit: false });
      at += off;
    }
    pulses.push({ at, duration: 90, lit: true });
    return { index, rank, pulses, litAt: at + 90 };
  });

  return { chars, total: Math.max(0, ...chars.map((char) => char.litAt)) };
}

export const NeonSignal = forwardRef<NeonSignalHandle, NeonSignalProps>(function NeonSignal(
  {
    text = "Open to possibility",
    as: Tag = "span",
    color = "currentColor",
    glowColor = "#8B5CF6",
    unlit = "outline",
    outlineWidth = 1,
    outlineOpacity = 0.28,
    glow = 0.6,
    glowSize = 1,
    flash = 1,
    flickers = 3,
    speed = 1,
    stagger = 0.045,
    delay = 0.15,
    order = "random",
    trigger = "view",
    interference = 1,
    interferenceRadius = 90,
    clickCycle = true,
    instability = 0.3,
    instabilityOrder,
    loop = false,
    loopDelay = 6,
    seed = 0,
    paused = false,
    onComplete,
    className,
    style,
  },
  ref,
) {
  const rootRef = useRef<HTMLElement | null>(null);
  const charRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const rectsRef = useRef<DOMRect[]>([]);
  const chainTimersRef = useRef(new Set<number>());
  const ambientTimersRef = useRef(new Set<number>());
  const runRef = useRef(0);
  const poweredRef = useRef(false);
  const litRef = useRef(new Set<number>());
  const instabilityStepRef = useRef(0);
  const lastInterferenceRef = useRef({ x: 0, y: 0, at: 0 });
  const lastHoverRef = useRef({ index: -1, at: 0 });
  const [reducedMotion, setReducedMotion] = useState(false);
  const [states, setStates] = useState<number[]>(() => Array(text.length).fill(0));

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReducedMotion(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);

  const isPaused = paused || reducedMotion;
  const tokens = useMemo(() => text.match(/\S+|\s+/g) ?? [], [text]);
  const schedule = useMemo(
    () => buildNeonSchedule(text.length, { flickers, speed, stagger, delay, order, seed }),
    [text.length, flickers, speed, stagger, delay, order, seed],
  );

  const scheduleTimer = (fn: () => void, ms: number, ambient = false) => {
    const store = ambient ? ambientTimersRef.current : chainTimersRef.current;
    const id = window.setTimeout(() => {
      store.delete(id);
      fn();
    }, Math.max(0, ms));
    store.add(id);
  };

  const clearTimers = (ambient = false) => {
    const store = ambient ? ambientTimersRef.current : chainTimersRef.current;
    for (const id of store) window.clearTimeout(id);
    store.clear();
  };

  const setChar = (index: number, value: number, run: number) => {
    if (runRef.current !== run) return;
    if (value > 0) litRef.current.add(index);
    else litRef.current.delete(index);
    setStates((previous) => {
      if (previous[index] === value) return previous;
      const next = previous.slice();
      next[index] = value;
      return next;
    });
  };

  const runInstability = (run: number) => {
    if (instability <= 0 || isPaused || runRef.current !== run) return;
    if (instabilityOrder) {
      if (runRef.current !== run || !poweredRef.current) return;
      const groups = rankGroups(instabilityOrder, text.length);
      const step = instabilityStepRef.current++;
      const group = groups[step % groups.length] ?? [];
      const active = group.filter((index) => litRef.current.has(index));
      if (active.length > 0) {
        for (const index of active) setChar(index, 0, run);
        scheduleTimer(() => {
          for (const index of active) setChar(index, 1, run);
        }, 70 + noise(run * 13 + step) * 50, true);
      }
      const cycleDone = step % groups.length === groups.length - 1;
      const wait = cycleDone ? 1500 : 220 + noise(step + run * 19) * 90;
      scheduleTimer(() => runInstability(run), wait, true);
      return;
    }
    const wait = (1200 / instability) * (0.5 + noise(run * 71 + chainTimersRef.current.size + 13));
    scheduleTimer(() => {
      if (runRef.current !== run || !poweredRef.current) return;
      const litIndices = Array.from(litRef.current);
      if (litIndices.length > 0) {
        const index = litIndices[Math.floor(noise(run * 37 + litIndices.length) * litIndices.length)];
        setChar(index, 0, run);
        scheduleTimer(() => setChar(index, 1, run), 45 + noise(index + run) * 70, true);
      }
      runInstability(run);
    }, wait, true);
  };

  const powerDown = () => {
    const run = ++runRef.current;
    poweredRef.current = false;
    litRef.current.clear();
    instabilityStepRef.current = 0;
    clearTimers();
    clearTimers(true);
    setStates(Array(text.length).fill(0));
    return run;
  };

  const ignite = () => {
    const run = ++runRef.current;
    clearTimers();
    clearTimers(true);
    if (isPaused) {
      poweredRef.current = true;
      setStates(Array(text.length).fill(1));
      return;
    }
    poweredRef.current = true;
    instabilityStepRef.current = 0;
    setStates(Array(text.length).fill(0));

    for (const char of schedule.chars) {
      for (const pulse of char.pulses) {
        scheduleTimer(() => setChar(char.index, pulse.lit ? 2 : 0, run), pulse.at);
        if (pulse.lit) {
          scheduleTimer(() => setChar(char.index, 1, run), pulse.at + pulse.duration);
        }
      }
    }

    scheduleTimer(() => {
      if (runRef.current !== run) return;
      onComplete?.();
      if (loop) {
        scheduleTimer(() => cycle(), loopDelay * 1000);
      }
    }, schedule.total + 120);
    if (instabilityOrder) {
      scheduleTimer(() => runInstability(run), schedule.total + 500, true);
    } else {
      runInstability(run);
    }
  };

  const measureChars = () => {
    rectsRef.current = charRefs.current.map((element) => element?.getBoundingClientRect() ?? new DOMRect());
  };

  const cycle = (origin?: { x: number; y: number }) => {
    if (isPaused) {
      ignite();
      return;
    }
    const run = powerDown();
    poweredRef.current = true;
    if (rectsRef.current.length !== text.length) measureChars();
    const center = origin ?? {
      x: (rectsRef.current[0]?.left ?? 0) + (rootRef.current?.getBoundingClientRect().width ?? 0) / 2,
      y: (rectsRef.current[0]?.top ?? 0) + (rootRef.current?.getBoundingClientRect().height ?? 0) / 2,
    };
    const distances = rectsRef.current.map((rect) =>
      Math.hypot(rect.left + rect.width / 2 - center.x, rect.top + rect.height / 2 - center.y),
    );
    const maxDistance = Math.max(1, ...distances);
    for (const char of schedule.chars) {
      scheduleTimer(() => setChar(char.index, 0, run), (distances[char.index] / maxDistance) * 260);
    }
    scheduleTimer(() => ignite(), 320);
  };

  useImperativeHandle(ref, () => ({ ignite, cycle, powerDown }));

  useEffect(() => {
    if (isPaused) {
      powerDown();
      setStates(Array(text.length).fill(1));
      return;
    }
    if (trigger === "mount") {
      ignite();
    }
    return () => {
      clearTimers();
      clearTimers(true);
    };
  }, [isPaused, trigger, text.length, schedule]);

  useEffect(() => {
    if (trigger !== "view" || isPaused || !rootRef.current) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          ignite();
          observer.disconnect();
        }
      },
      { threshold: 0.1 },
    );
    observer.observe(rootRef.current);
    return () => observer.disconnect();
  }, [trigger, isPaused, schedule]);

  const onPointerEnter = () => {
    measureChars();
    if (trigger === "hover") ignite();
  };

  const onPointerLeave = () => {
    if (trigger === "hover") powerDown();
    lastInterferenceRef.current = { x: 0, y: 0, at: 0 };
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    if (isPaused || interference <= 0 || !poweredRef.current) return;
    const now = performance.now();
    const previous = lastInterferenceRef.current;
    const speedPx = Math.hypot(event.clientX - previous.x, event.clientY - previous.y);
    const elapsed = now - previous.at;
    lastInterferenceRef.current = { x: event.clientX, y: event.clientY, at: now };
    if (elapsed > 100 || (speedPx / Math.max(elapsed, 1)) * interference < 0.18) return;

    let target = -1;
    let nearest = Infinity;
    let nearestIndex = -1;
    for (const [index, rect] of rectsRef.current.entries()) {
      if (!litRef.current.has(index)) continue;
      if (
        event.clientX >= rect.left &&
        event.clientX <= rect.right &&
        event.clientY >= rect.top &&
        event.clientY <= rect.bottom
      ) {
        target = index;
        break;
      }
      const distance = Math.hypot(
        rect.left + rect.width / 2 - event.clientX,
        rect.top + rect.height / 2 - event.clientY,
      );
      if (distance < nearest) {
        nearest = distance;
        nearestIndex = index;
      }
    }
    if (target < 0 && nearest <= interferenceRadius) target = nearestIndex;
    if (target < 0) return;
    if (lastHoverRef.current.index === target && now - lastHoverRef.current.at < 450) return;
    lastHoverRef.current = { index: target, at: now };

    const run = runRef.current;
    setChar(target, 0, run);
    scheduleTimer(() => setChar(target, 1, run), 60 + noise(target + now) * 70, true);
  };

  const onClick = (event: ReactMouseEvent<HTMLElement>) => {
    if (!clickCycle || isPaused) return;
    cycle({ x: event.clientX, y: event.clientY });
  };

  const rootStyle = {
    "--ns-color": color,
    "--ns-glow-color": glowColor,
    "--ns-glow": glow,
    "--ns-glow-size": glowSize,
    "--ns-flash": flash,
    "--ns-outline-width": `${outlineWidth}px`,
    "--ns-outline-opacity": outlineOpacity,
    ...style,
  } as CSSProperties;

  let charIndex = 0;

  return (
    <Tag
      ref={rootRef}
      className={[className, "neon-signal"].filter(Boolean).join(" ")}
      data-unlit={unlit}
      style={rootStyle}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      onPointerMove={onPointerMove}
      onClick={onClick}
    >
      {tokens.map((token, tokenIndex) => {
        if (/^\s+$/.test(token)) {
          return (
            <span className="neon-signal__space" key={`space-${tokenIndex}`}>
              {token}
            </span>
          );
        }
        return (
          <span className="neon-signal__word" key={`word-${tokenIndex}`}>
            {Array.from(token).map((char, offset) => {
              const index = charIndex++;
              const state = isPaused ? 1 : states[index] ?? 0;
              return (
                <span
                  className={`neon-signal__char${state === 1 ? " is-lit" : ""}${state === 2 ? " is-flash" : ""}`}
                  key={`char-${tokenIndex}-${offset}`}
                  ref={(element) => {
                    charRefs.current[index] = element;
                  }}
                  style={{ "--ns-i": index } as CSSProperties}
                >
                  {char}
                </span>
              );
            })}
          </span>
        );
      })}
    </Tag>
  );
});
