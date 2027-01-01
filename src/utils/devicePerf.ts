interface NetworkInformationLike {
  readonly saveData?: boolean;
  readonly effectiveType?: string;
}

interface NavigatorWithHints extends Navigator {
  readonly deviceMemory?: number;
  readonly connection?: NetworkInformationLike;
}

/**
 * Returns true when the user explicitly requests reduced motion.
 */
export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined") return false;
  return Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}

/**
 * Returns true for touch-primary devices where native scrolling and CSS hover
 * fallbacks outperform JS smooth-scroll loops and pointer-tracked WebGL effects.
 */
export function isTouchPrimaryDevice(): boolean {
  if (typeof window === "undefined") return false;
  return Boolean(window.matchMedia?.("(pointer: coarse)").matches);
}

/**
 * Detects constrained hardware or data-saver connections so decorative canvas,
 * WebGL, and continuous animation work can degrade gracefully without harming UX.
 */
export function isLowEndDevice(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") return false;
  const nav = navigator as NavigatorWithHints;
  if (nav.connection?.saveData) return true;
  const effectiveType = nav.connection?.effectiveType;
  if (effectiveType === "slow-2g" || effectiveType === "2g") return true;
  if (typeof nav.hardwareConcurrency === "number" && nav.hardwareConcurrency <= 4) return true;
  if (typeof nav.deviceMemory === "number" && nav.deviceMemory <= 4) return true;
  return false;
}

/**
 * Returns true when heavy decorative motion/WebGL should be skipped entirely.
 */
export function shouldReduceEffects(): boolean {
  return prefersReducedMotion() || isLowEndDevice();
}
