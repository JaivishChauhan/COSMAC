const PI = Math.PI;
const SPRING_K = 200;
const SPRING_C = 24;
const EYES_DURATION_MS = 420;
const TIMING_START_DELAY_MS = 50;
const TIMING_SPREAD_MS = 220;
const TIMING_TICK_DUR_MS = 240;
const WAVE_MAX_MS = 320;
const ARRIVE_CELL_DELAY_MS = 80;
const SAME_CENTER_EPSILON = 2;

const SHAPE_SELECTOR = "polygon, rect, path, circle, ellipse";
const FINDER_ANCESTOR_SELECTOR =
  "[data-qrafix-lattice-finders], [data-cosmac-vertex-viewfinders], [data-cosmac-curved-viewfinders]";
const TIMING_ANCESTOR_SELECTOR = "[data-cosmac-timing]";

const clamp01 = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t);
const easeOut = (t: number) => 1 - (1 - t) ** 3;
const thrown = (t: number) => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2;

interface Transform2D {
  readonly tx: number;
  readonly ty: number;
  readonly rad: number;
}

interface ParsedShape {
  readonly path: Path2D;
  readonly fill: string;
  readonly stroke: string;
  readonly strokeWidth: number;
  readonly lineCap: CanvasLineCap;
  readonly transform: Transform2D | null;
  readonly cx: number;
  readonly cy: number;
  readonly tag: string;
}

interface ParsedSymbol {
  readonly vbX: number;
  readonly vbY: number;
  readonly vbW: number;
  readonly vbH: number;
  readonly backgrounds: readonly ParsedShape[];
  readonly finders: readonly ParsedShape[];
  readonly timings: readonly ParsedShape[];
  readonly cells: readonly ParsedShape[];
}

interface TileState {
  prevFill: string;
  nextFill: string;
  angle: number;
  speed: number;
  aim: number;
  startAt: number;
  axis: 0 | 1;
  wave: number;
}

function numAttr(el: Element, name: string, fallback = 0): number {
  const raw = el.getAttribute(name);
  if (raw === null) return fallback;
  const parsed = Number.parseFloat(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function parseTransform(attr: string | null): Transform2D | null {
  if (!attr) return null;
  let tx = 0;
  let ty = 0;
  let rad = 0;
  const tMatch = attr.match(/translate\(\s*([-\d.e+]+)(?:[\s,]+([-\d.e+]+))?\s*\)/i);
  if (tMatch) {
    tx = Number.parseFloat(tMatch[1]) || 0;
    ty = tMatch[2] !== undefined ? Number.parseFloat(tMatch[2]) || 0 : 0;
  }
  const rMatch = attr.match(/rotate\(\s*([-\d.e+]+)\s*\)/i);
  if (rMatch) {
    rad = ((Number.parseFloat(rMatch[1]) || 0) * PI) / 180;
  }
  return tx === 0 && ty === 0 && rad === 0 ? null : { tx, ty, rad };
}

function parsePolygonBounds(
  pointsAttr: string,
): { path: Path2D; cx: number; cy: number; w: number; h: number } | null {
  const nums = pointsAttr.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi);
  if (!nums || nums.length < 4) return null;
  const path = new Path2D();
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i + 1 < nums.length; i += 2) {
    const x = Number.parseFloat(nums[i]);
    const y = Number.parseFloat(nums[i + 1]);
    if (i === 0) path.moveTo(x, y);
    else path.lineTo(x, y);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  path.closePath();
  return { path, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, w: maxX - minX, h: maxY - minY };
}

function parsePathBounds(
  d: string,
): { path: Path2D; cx: number; cy: number; w: number; h: number } | null {
  if (!d) return null;
  const path = new Path2D(d);
  const nums = d.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi);
  if (!nums || nums.length < 2) return null;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i + 1 < nums.length; i += 2) {
    const x = Number.parseFloat(nums[i]);
    const y = Number.parseFloat(nums[i + 1]);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return { path, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, w: maxX - minX, h: maxY - minY };
}

function toLineCap(value: string | null): CanvasLineCap {
  if (value === "round" || value === "square") return value;
  return "butt";
}

function parseShape(el: Element): { shape: ParsedShape; w: number; h: number } | null {
  const fillRaw = (el.getAttribute("fill") ?? "").trim();
  const strokeRaw = (el.getAttribute("stroke") ?? "").trim();
  const fill = fillRaw && fillRaw !== "none" ? fillRaw : "";
  const stroke = strokeRaw && strokeRaw !== "none" ? strokeRaw : "";
  if (!fill && !stroke) return null;

  const strokeWidth = stroke ? numAttr(el, "stroke-width", 1) : 0;
  const lineCap = toLineCap(el.getAttribute("stroke-linecap"));
  const transform = parseTransform(el.getAttribute("transform"));
  const tag = el.tagName.toLowerCase();

  const build = (path: Path2D, cx: number, cy: number, w: number, h: number) => ({
    shape: { path, fill, stroke, strokeWidth, lineCap, transform, cx, cy, tag },
    w,
    h,
  });

  if (tag === "rect") {
    const x = numAttr(el, "x");
    const y = numAttr(el, "y");
    const w = numAttr(el, "width");
    const h = numAttr(el, "height");
    if (w <= 0 || h <= 0) return null;
    const rx = numAttr(el, "rx");
    const path = new Path2D();
    if (rx > 0 && "roundRect" in path) {
      path.roundRect(x, y, w, h, Math.min(rx, w / 2, h / 2));
    } else {
      path.rect(x, y, w, h);
    }
    return build(path, x + w / 2, y + h / 2, w, h);
  }

  if (tag === "circle") {
    const cx = numAttr(el, "cx");
    const cy = numAttr(el, "cy");
    const r = numAttr(el, "r");
    if (r <= 0) return null;
    const path = new Path2D();
    path.arc(cx, cy, r, 0, PI * 2);
    return build(path, cx, cy, r * 2, r * 2);
  }

  if (tag === "ellipse") {
    const cx = numAttr(el, "cx");
    const cy = numAttr(el, "cy");
    const rx = numAttr(el, "rx");
    const ry = numAttr(el, "ry");
    if (rx <= 0 || ry <= 0) return null;
    const path = new Path2D();
    path.ellipse(cx, cy, rx, ry, 0, 0, PI * 2);
    return build(path, cx, cy, rx * 2, ry * 2);
  }

  if (tag === "polygon") {
    const parsed = parsePolygonBounds(el.getAttribute("points") ?? "");
    if (!parsed || parsed.w <= 0 || parsed.h <= 0) return null;
    return build(parsed.path, parsed.cx, parsed.cy, parsed.w, parsed.h);
  }

  if (tag === "path") {
    const parsed = parsePathBounds(el.getAttribute("d") ?? "");
    if (!parsed || parsed.w <= 0 || parsed.h <= 0) return null;
    return build(parsed.path, parsed.cx, parsed.cy, parsed.w, parsed.h);
  }

  return null;
}

function isBlackColor(color: string): boolean {
  const c = color.toLowerCase();
  return c === "#000000" || c === "#000" || c === "black";
}

function parseSvgString(svgMarkup: string): ParsedSymbol | null {
  if (typeof DOMParser === "undefined" || typeof Path2D === "undefined") return null;
  const doc = new DOMParser().parseFromString(svgMarkup, "image/svg+xml");
  const svg = doc.querySelector("svg");
  if (!svg) return null;

  const vbParts = (svg.getAttribute("viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
  const vbX = vbParts.length === 4 && Number.isFinite(vbParts[0]) ? vbParts[0] : 0;
  const vbY = vbParts.length === 4 && Number.isFinite(vbParts[1]) ? vbParts[1] : 0;
  const vbW = vbParts.length === 4 && vbParts[2] > 0 ? vbParts[2] : numAttr(svg, "width", 1);
  const vbH = vbParts.length === 4 && vbParts[3] > 0 ? vbParts[3] : numAttr(svg, "height", 1);

  const backgrounds: ParsedShape[] = [];
  const finders: ParsedShape[] = [];
  const timings: ParsedShape[] = [];
  const cells: ParsedShape[] = [];

  for (const el of svg.querySelectorAll(SHAPE_SELECTOR)) {
    if (el.closest("defs, clipPath, mask")) continue;
    const parsed = parseShape(el);
    if (!parsed) continue;
    const { shape } = parsed;

    const isBg =
      el.hasAttribute("data-qrafix-background") ||
      (parsed.w >= vbW * 0.85 && parsed.h >= vbH * 0.85);
    if (isBg) {
      backgrounds.push(shape);
      continue;
    }

    if (el.closest(FINDER_ANCESTOR_SELECTOR)) {
      finders.push(shape);
      continue;
    }

    const isTimingGroup = Boolean(el.closest(TIMING_ANCESTOR_SELECTOR));
    const isShapedFrameTick =
      Boolean(shape.transform) &&
      !el.closest("g[clip-path]") &&
      isBlackColor(shape.fill);
    if (isTimingGroup || isShapedFrameTick) {
      timings.push(shape);
      continue;
    }

    cells.push(shape);
  }

  return { vbX, vbY, vbW, vbH, backgrounds, finders, timings, cells };
}

function drawShape(ctx: CanvasRenderingContext2D, shape: ParsedShape) {
  if (shape.fill) {
    ctx.fillStyle = shape.fill;
    ctx.fill(shape.path);
  }
  if (shape.stroke && shape.strokeWidth > 0) {
    ctx.strokeStyle = shape.stroke;
    ctx.lineWidth = shape.strokeWidth;
    ctx.lineCap = shape.lineCap;
    ctx.stroke(shape.path);
  }
}

function applyShapeTransform(ctx: CanvasRenderingContext2D, shape: ParsedShape) {
  if (!shape.transform) return;
  ctx.translate(shape.transform.tx, shape.transform.ty);
  if (shape.transform.rad !== 0) ctx.rotate(shape.transform.rad);
}

function isSameLayout(prev: ParsedSymbol | null, next: ParsedSymbol): boolean {
  if (!prev) return false;
  if (prev.cells.length !== next.cells.length || next.cells.length === 0) return false;
  if (Math.abs(prev.vbW - next.vbW) > 1 || Math.abs(prev.vbH - next.vbH) > 1) return false;

  const samples = [0, Math.floor(next.cells.length / 2), next.cells.length - 1];
  for (const i of samples) {
    const a = prev.cells[i];
    const b = next.cells[i];
    if (!a || !b || a.tag !== b.tag) return false;
    if (
      Math.abs(a.cx - b.cx) > SAME_CENTER_EPSILON ||
      Math.abs(a.cy - b.cy) > SAME_CENTER_EPSILON
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Qrafix-style single-canvas damped spring-flip wave engine.
 * Animates viewfinders (VF), timing pattern ticks (TP), and data cells on a DPR-scaled
 * `<canvas>` overlay while active, then hands back to the pure static vector `<svg>` at rest.
 */
export class SymbolFlipController {
  private container: HTMLElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private parsed: ParsedSymbol | null = null;
  private tiles: TileState[] = [];
  private raf = 0;
  private last = 0;
  private eyesStart = 0;
  private eyesDur = 1;
  private timingStart = 0;
  private active = false;

  attach(container: HTMLElement | null, canvas: HTMLCanvasElement | null) {
    this.container = container;
    this.canvas = canvas;
  }

  update(svgMarkup: string) {
    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const next = parseSvgString(svgMarkup);
    if (!next || next.cells.length === 0 || reducedMotion || !this.canvas || !this.container) {
      this.parsed = next;
      this.stop(true);
      return;
    }

    const now = performance.now();
    const same = isSameLayout(this.parsed, next);
    const centerX = next.vbX + next.vbW / 2;
    const centerY = next.vbY + next.vbH / 2;
    const maxDist = Math.max(1, Math.hypot(next.vbW / 2, next.vbH / 2));

    let anyMoving = false;
    const nextTiles: TileState[] = new Array(next.cells.length);

    for (let i = 0; i < next.cells.length; i += 1) {
      const cell = next.cells[i];
      const dx = cell.cx - centerX;
      const dy = cell.cy - centerY;
      const wave = (Math.hypot(dx, dy) / maxDist) * WAVE_MAX_MS;
      const axis: 0 | 1 = Math.abs(dx) > Math.abs(dy) ? 1 : 0;

      if (same && this.tiles[i]) {
        const prev = this.tiles[i];
        const prevSettledFill = prev.nextFill;
        if (prevSettledFill.toLowerCase() !== cell.fill.toLowerCase()) {
          const resting = prev.angle === prev.aim && prev.speed === 0;
          const nextAim = prev.aim + PI;
          nextTiles[i] = {
            prevFill: prevSettledFill,
            nextFill: cell.fill,
            angle: prev.angle,
            speed: prev.speed,
            aim: nextAim,
            startAt: resting || prev.startAt > now ? now + wave * 0.65 : prev.startAt,
            axis,
            wave,
          };
          anyMoving = true;
        } else {
          nextTiles[i] = { ...prev, prevFill: cell.fill, nextFill: cell.fill };
          if (prev.angle !== prev.aim || prev.speed !== 0) anyMoving = true;
        }
      } else {
        nextTiles[i] = {
          prevFill: "transparent",
          nextFill: cell.fill,
          angle: 0,
          speed: 0,
          aim: PI,
          startAt: now + ARRIVE_CELL_DELAY_MS + wave,
          axis,
          wave,
        };
        anyMoving = true;
      }
    }

    this.parsed = next;
    this.tiles = nextTiles;

    if (!same) {
      this.eyesStart = now;
      this.eyesDur = EYES_DURATION_MS;
      this.timingStart = now + TIMING_START_DELAY_MS;
      anyMoving = true;
    }

    if (!anyMoving) {
      this.stop(true);
      return;
    }

    this.startLoop(now);
  }

  private startLoop(now: number) {
    this.active = true;
    this.last = now;
    if (this.container) this.container.classList.add("is-flipping");
    if (!this.raf) {
      this.raf = window.requestAnimationFrame(this.tick);
    }
  }

  private tick = (now: number) => {
    this.raf = 0;
    const busy = this.step(now);
    this.draw(now);
    if (busy && this.active) {
      this.raf = window.requestAnimationFrame(this.tick);
    } else {
      this.stop(true);
    }
  };

  private step(now: number): boolean {
    const dt = Math.min(1 / 30, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    let busy = false;

    for (let i = 0; i < this.tiles.length; i += 1) {
      const tile = this.tiles[i];
      if (tile.angle === tile.aim && tile.speed === 0) continue;
      busy = true;
      if (now < tile.startAt) continue;

      for (let sub = 0; sub < 2; sub += 1) {
        const h = dt / 2;
        tile.speed += (SPRING_K * (tile.aim - tile.angle) - SPRING_C * tile.speed) * h;
        tile.angle += tile.speed * h;
      }

      if (Math.abs(tile.aim - tile.angle) < 0.002 && Math.abs(tile.speed) < 0.03) {
        const turns = Math.floor(tile.aim / (2 * PI)) * 2 * PI;
        tile.aim -= turns;
        tile.angle = tile.aim;
        tile.speed = 0;
        tile.prevFill = tile.nextFill;
      }
    }

    if (now < this.eyesStart + this.eyesDur) busy = true;
    if (
      this.parsed &&
      this.parsed.timings.length > 0 &&
      now < this.timingStart + TIMING_SPREAD_MS + TIMING_TICK_DUR_MS
    ) {
      busy = true;
    }
    return busy;
  }

  private draw(now: number) {
    const canvas = this.canvas;
    const parsed = this.parsed;
    if (!canvas || !parsed) return;

    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const targetW = Math.round(rect.width * dpr);
    const targetH = Math.round(rect.height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, targetW, targetH);

    const scale = Math.min(targetW / parsed.vbW, targetH / parsed.vbH);
    const offsetX = (targetW - parsed.vbW * scale) / 2 - parsed.vbX * scale;
    const offsetY = (targetH - parsed.vbH * scale) / 2 - parsed.vbY * scale;

    ctx.setTransform(scale, 0, 0, scale, offsetX, offsetY);

    for (let i = 0; i < parsed.backgrounds.length; i += 1) {
      drawShape(ctx, parsed.backgrounds[i]);
    }

    // Viewfinders (VF): filled corners + stroked curved arcs open with thrown() ease.
    const eyeRaw = clamp01((now - this.eyesStart) / this.eyesDur);
    if (parsed.finders.length > 0) {
      if (eyeRaw < 1) {
        const opened = thrown(eyeRaw);
        const eyeScale = 0.55 + 0.45 * opened;
        const centerX = parsed.vbX + parsed.vbW / 2;
        const centerY = parsed.vbY + parsed.vbH / 2;
        ctx.save();
        ctx.globalAlpha = clamp01(eyeRaw * 2.5);
        ctx.translate(centerX, centerY);
        ctx.scale(eyeScale, eyeScale);
        ctx.translate(-centerX, -centerY);
        for (let i = 0; i < parsed.finders.length; i += 1) {
          const shape = parsed.finders[i];
          if (shape.transform) {
            ctx.save();
            applyShapeTransform(ctx, shape);
            drawShape(ctx, shape);
            ctx.restore();
          } else {
            drawShape(ctx, shape);
          }
        }
        ctx.restore();
      } else {
        for (let i = 0; i < parsed.finders.length; i += 1) {
          const shape = parsed.finders[i];
          if (shape.transform) {
            ctx.save();
            applyShapeTransform(ctx, shape);
            drawShape(ctx, shape);
            ctx.restore();
          } else {
            drawShape(ctx, shape);
          }
        }
      }
    }

    // Timing pattern ticks (TP): stagger in around the perimeter alongside VF.
    const timingCount = parsed.timings.length;
    for (let i = 0; i < timingCount; i += 1) {
      const shape = parsed.timings[i];
      const delay = timingCount > 1 ? (i / (timingCount - 1)) * TIMING_SPREAD_MS : 0;
      const tRaw = clamp01((now - this.timingStart - delay) / TIMING_TICK_DUR_MS);
      if (tRaw <= 0) continue;

      ctx.save();
      applyShapeTransform(ctx, shape);
      if (tRaw < 1) {
        const eased = easeOut(tRaw);
        ctx.globalAlpha = eased;
        ctx.translate(shape.cx, shape.cy);
        ctx.scale(0.35 + 0.65 * eased, 0.35 + 0.65 * eased);
        ctx.translate(-shape.cx, -shape.cy);
      }
      drawShape(ctx, shape);
      ctx.restore();
    }

    // Data cells: spring-flip around each tile's center.
    for (let i = 0; i < parsed.cells.length; i += 1) {
      const cell = parsed.cells[i];
      const tile = this.tiles[i];
      if (!tile) {
        drawShape(ctx, cell);
        continue;
      }

      if (tile.angle === tile.aim && tile.speed === 0) {
        ctx.fillStyle = tile.nextFill;
        ctx.fill(cell.path);
        continue;
      }

      const cosA = Math.cos(tile.angle);
      const turn = Math.abs(cosA);
      if (turn < 0.02) continue;

      const showingNext = tile.angle >= tile.aim - PI / 2;
      const fill = showingNext ? tile.nextFill : tile.prevFill;
      if (fill === "transparent") continue;

      ctx.save();
      ctx.translate(cell.cx, cell.cy);
      if (tile.axis === 1) ctx.scale(turn, 1);
      else ctx.scale(1, turn);
      ctx.translate(-cell.cx, -cell.cy);
      ctx.fillStyle = fill;
      ctx.fill(cell.path);
      ctx.restore();
    }
  }

  private stop(revealSvg: boolean) {
    this.active = false;
    if (this.raf) {
      window.cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
    if (revealSvg && this.container) {
      this.container.classList.remove("is-flipping");
    }
  }

  dispose() {
    this.stop(true);
    this.container = null;
    this.canvas = null;
  }
}
