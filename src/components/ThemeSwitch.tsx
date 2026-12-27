import { useRef, useState, type MouseEvent } from "react";
import type { WaveOrigin } from "@/utils/themeWave";

const CLICK_LOCK_MS = 160;

interface ThemeSwitchProps {
  theme: "light" | "dark";
  onChange: (theme: "light" | "dark", origin: WaveOrigin) => void;
  onPrepare?: (theme: "light" | "dark", origin: WaveOrigin) => void;
}

export function ThemeSwitch({ theme, onChange, onPrepare }: ThemeSwitchProps) {
  const [shown, setShown] = useState(theme);
  const locked = useRef(false);
  const dark = shown === "dark";

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (locked.current) return;
    locked.current = true;
    window.setTimeout(() => {
      locked.current = false;
    }, CLICK_LOCK_MS);
    const rect = event.currentTarget.getBoundingClientRect();
    const origin: WaveOrigin =
      event.detail > 0
        ? { x: event.clientX, y: event.clientY }
        : { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    const next = dark ? "light" : "dark";
    setShown(next);
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!reduce && onPrepare) onPrepare(next, origin);
    onChange(next, origin);
  };

  return (
    <button
      type="button"
      className="theme-switch"
      data-theme={shown}
      role="switch"
      aria-checked={dark}
      aria-label="Dark theme"
      title={dark ? "Switch to light theme" : "Switch to dark theme"}
      onClick={handleClick}
    >
      <span className="theme-switch-icon theme-switch-icon-dark" aria-hidden="true">
        <svg width="18" height="18" viewBox="0 0 24 24">
          <path
            d="M20 13.5A8.5 8.5 0 1 1 10.5 4 6.8 6.8 0 0 0 20 13.5Z"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
        </svg>
      </span>
      <span className="theme-switch-icon theme-switch-icon-light" aria-hidden="true">
        <svg width="18" height="18" viewBox="0 0 24 24">
          <circle cx="12" cy="12" r="4" fill="none" stroke="currentColor" strokeWidth="1.8" />
          <path
            d="M12 2v3M12 19v3M2 12h3M19 12h3M4.5 4.5l2 2M17.5 17.5l2 2M19.5 4.5l-2 2M6.5 17.5l-2 2"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </svg>
      </span>
      <span className="theme-switch-thumb" aria-hidden="true" />
    </button>
  );
}
