import type { StudioScrollPhase } from "./customiseScroll";

export function nextMastheadReveal(
  pointerY: number,
  headerBottom: number,
): boolean {
  return pointerY <= headerBottom / 2;
}

export function shouldEngageStudioChrome(
  phase: StudioScrollPhase,
  rectTop: number,
  rectBottom: number,
  viewportHeight: number,
  compact: boolean,
): boolean {
  if (compact) return rectTop <= 4 && rectBottom >= viewportHeight * 0.55;
  return phase === "entering" || phase === "open";
}
