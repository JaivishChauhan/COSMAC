import { useEffect, useState } from "react";
import animatedLogo from "@/assets/logo-animated.svg?raw";
import { BubbleText } from "./BubbleText";
import { NeonSignal } from "./NeonSignal";
import { cosmacNeonProps } from "./cosmacNeon";

// Matches logo-animated.svg: slowColorSpread runs 0.85s delay + 2.1s duration (2.95s) + brief settle.
const INTRO_HOLD_MS = 3200;
const INTRO_EXIT_MS = 480;

interface IntroCurtainProps {
  onRevealStart?: () => void;
}

function shouldSkipIntro(): boolean {
  if (typeof window === "undefined") return true;
  return Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}

/**
 * Full-screen COSMAC logo reveal that plays the complete animated mark on every
 * load, lifts cleanly to reveal the hex-grid ripple underneath, and can be
 * skipped on click or dismissal key.
 */
export function IntroCurtain({ onRevealStart }: IntroCurtainProps) {
  const [phase, setPhase] = useState<"visible" | "leaving" | "done">(() =>
    shouldSkipIntro() ? "done" : "visible",
  );

  useEffect(() => {
    if (phase === "done") return;

    const startExit = () => {
      setPhase((current) => {
        if (current !== "visible") return current;
        onRevealStart?.();
        return "leaving";
      });
    };

    const holdTimer =
      phase === "visible" ? window.setTimeout(startExit, INTRO_HOLD_MS) : undefined;
    const doneTimer =
      phase === "leaving"
        ? window.setTimeout(() => setPhase("done"), INTRO_EXIT_MS)
        : undefined;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" || event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        startExit();
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      window.clearTimeout(holdTimer);
      window.clearTimeout(doneTimer);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [phase, onRevealStart]);

  if (phase === "done") return null;

  const dismiss = () => {
    if (phase !== "visible") return;
    onRevealStart?.();
    setPhase("leaving");
  };

  return (
    <div
      className={`intro-curtain${phase === "leaving" ? " is-leaving" : ""}`}
      role="status"
      aria-label="Loading COSMAC"
      onClick={dismiss}
    >
      <div className="intro-curtain__grid" aria-hidden="true" />
      <div className="intro-curtain__inner">
        <span
          className="intro-curtain__logo"
          aria-hidden="true"
          dangerouslySetInnerHTML={{ __html: animatedLogo }}
        />
        <div className="intro-curtain__brand">
          <span className="intro-curtain__name">
            <NeonSignal {...cosmacNeonProps} color="var(--ink)" clickCycle={false} />
          </span>
        </div>
        <BubbleText
          className="intro-curtain__tagline"
          text="Configurable Shape Multi-Color Array Code"
        />
      </div>
      <span className="intro-curtain__skip" aria-hidden="true">
        Tap or press Esc to skip
      </span>
    </div>
  );
}
