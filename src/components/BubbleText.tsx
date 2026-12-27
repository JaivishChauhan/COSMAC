import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";

export interface BubbleTextProps {
  text?: string;
  className?: string;
  style?: CSSProperties;
}

interface CharBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export function bubbleCharClass(hoveredIndex: number | null, index: number): string {
  const distance = hoveredIndex === null ? null : Math.abs(hoveredIndex - index);
  const near = distance !== null && distance <= 2 ? ` is-near-${distance}` : "";
  return `bubble-text__char${near}`;
}

export function nearestBubbleChar(boxes: readonly CharBox[], x: number, y: number): number {
  let nearest = -1;
  let nearestDistance = Infinity;
  for (let index = 0; index < boxes.length; index++) {
    const box = boxes[index];
    const distance = Math.hypot(
      box.left + box.width / 2 - x,
      box.top + box.height / 2 - y,
    );
    if (distance < nearestDistance) {
      nearestDistance = distance;
      nearest = index;
    }
  }
  return nearest;
}

export function BubbleText({ text = "Bubble text", className, style }: BubbleTextProps) {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const rootRef = useRef<HTMLHeadingElement | null>(null);
  const charRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const boxesRef = useRef<CharBox[]>([]);
  const lastHoveredRef = useRef<number | null>(null);

  const measure = () => {
    const rootRect = rootRef.current?.getBoundingClientRect();
    if (!rootRect) return;
    boxesRef.current = charRefs.current.map((element) => {
      const rect = element?.getBoundingClientRect();
      if (!rect) return { left: 0, top: 0, width: 0, height: 0 };
      return {
        left: rect.left - rootRect.left,
        top: rect.top - rootRect.top,
        width: rect.width,
        height: rect.height,
      };
    });
  };

  useEffect(() => {
    measure();
    const root = rootRef.current;
    if (!root || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => observer.disconnect();
  }, [text]);

  const setHovered = (index: number | null) => {
    if (lastHoveredRef.current === index) return;
    lastHoveredRef.current = index;
    setHoveredIndex(index);
  };

  const onPointerEnter = () => measure();

  const onPointerMove = (event: ReactPointerEvent<HTMLHeadingElement>) => {
    const rootRect = rootRef.current?.getBoundingClientRect();
    if (!rootRect) return;
    const index = nearestBubbleChar(
      boxesRef.current,
      event.clientX - rootRect.left,
      event.clientY - rootRect.top,
    );
    setHovered(index >= 0 ? index : null);
  };

  const onPointerLeave = () => setHovered(null);

  const tokens: Array<{ kind: "word" | "space"; chars: Array<{ char: string; index: number }> }> = [];
  let charIndex = 0;
  for (const part of text.split(/(\s+)/)) {
    if (!part) continue;
    const isSpace = /^\s+$/.test(part);
    const chars = Array.from(part).map((char) => ({ char, index: charIndex++ }));
    tokens.push({ kind: isSpace ? "space" : "word", chars });
  }

  return (
    <h2
      ref={rootRef}
      className={["bubble-text", className].filter(Boolean).join(" ")}
      style={{ textWrap: "balance", ...style }}
      onPointerEnter={onPointerEnter}
      onPointerMove={onPointerMove}
      onPointerLeave={onPointerLeave}
    >
      {tokens.map((token, tokenIdx) =>
        token.kind === "space" ? (
          <span key={`s-${tokenIdx}`} className="bubble-text__space">
            {" "}
          </span>
        ) : (
          <span
            key={`w-${tokenIdx}`}
            className="bubble-text__word"
            style={{ display: "inline-block", whiteSpace: "nowrap" }}
          >
            {token.chars.map(({ char, index }) => (
              <span
                key={index}
                ref={(element) => {
                  charRefs.current[index] = element;
                }}
                className={bubbleCharClass(hoveredIndex, index)}
              >
                {char}
                <span className="bubble-text__bold" aria-hidden="true">
                  {char}
                </span>
              </span>
            ))}
          </span>
        ),
      )}
    </h2>
  );
}
