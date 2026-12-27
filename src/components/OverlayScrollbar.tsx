import { useEffect, useRef } from "react";

const THUMB_MIN_HEIGHT_PX = 36;
const SCROLL_HIDE_DELAY_MS = 900;
const TRACK_INSET_PX = 8;

/**
 * Floating viewport scrollbar indicator that stays hidden when idle and fades in during scroll.
 * Mutates thumb geometry directly on the DOM to avoid React re-renders on scroll frames.
 */
export function OverlayScrollbar() {
  const thumbRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const thumb = thumbRef.current;
    if (!thumb) return;

    let frame = 0;
    let hideTimer = 0;

    const update = (reveal: boolean) => {
      frame = 0;
      const doc = document.documentElement;
      const viewportHeight = window.innerHeight;
      const scrollHeight = doc.scrollHeight;
      const maxScroll = scrollHeight - viewportHeight;

      if (maxScroll <= 1) {
        thumb.classList.remove("is-visible");
        thumb.style.height = "0px";
        return;
      }

      const trackHeight = Math.max(1, viewportHeight - TRACK_INSET_PX * 2);
      const rawHeight = (viewportHeight / scrollHeight) * trackHeight;
      const thumbHeight = Math.min(trackHeight, Math.max(THUMB_MIN_HEIGHT_PX, rawHeight));
      const maxOffset = Math.max(0, trackHeight - thumbHeight);
      const progress = Math.min(1, Math.max(0, window.scrollY / maxScroll));
      const offsetY = progress * maxOffset;

      thumb.style.height = `${thumbHeight.toFixed(1)}px`;
      thumb.style.transform = `translate3d(0, ${offsetY.toFixed(1)}px, 0)`;

      if (reveal) {
        thumb.classList.add("is-visible");
        window.clearTimeout(hideTimer);
        hideTimer = window.setTimeout(() => {
          thumb.classList.remove("is-visible");
        }, SCROLL_HIDE_DELAY_MS);
      }
    };

    const onScroll = () => {
      if (!frame) frame = window.requestAnimationFrame(() => update(true));
    };

    const onResize = () => {
      if (!frame) frame = window.requestAnimationFrame(() => update(false));
    };

    update(false);
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onResize);
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(onResize);
    observer?.observe(document.documentElement);

    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      window.clearTimeout(hideTimer);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onResize);
      observer?.disconnect();
    };
  }, []);

  return (
    <div className="overlay-scrollbar" aria-hidden="true">
      <div className="overlay-scrollbar-thumb" ref={thumbRef} />
    </div>
  );
}
