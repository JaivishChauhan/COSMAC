# COSMAC™ Implementation Guide

Overview of the COSMAC™ reference web app, encoder, decoder, and SVG renderer.

- **Stack:** React 19, Vite 8, TypeScript 7, plain CSS (`src/styles.css`), Vitest.
- **License:** Apache-2.0 (code), CC BY 4.0 (spec & docs). See `../LICENSE`, `../LICENSE-docs`, and `../TRADEMARK.md`.
- **Format reference:** [format.md](format.md) (current v1 codec) · [v2-format.md](v2-format.md) (design proposal, not implemented).

---

## 1. Repository Layout

```text
src/
  core/                    # Framework-agnostic codec (zero React imports)
    encoder/index.ts       # Public encoding API barrel
    decoder/
      index.ts             # Public decoding API barrel
      scan.ts              # Unified frame scanner (fastPass, rotations, palette fallbacks)
    renderer/index.ts      # Public SVG rendering API barrel
    shared/                # Geometry math, framing, RS error correction, compression
      lattice.ts           # Shared encoder/decoder/renderer, shaped-field math, contour finder
      hex.ts               # Hexagonal lattice encoder, SVG renderer, decoder
      square.ts            # Square lattice encoder, SVG renderer, decoder (dot/star/oct/diamond/cross/squircle)
      triangle.ts          # Triangular lattice encoder, SVG renderer, decoder
      compress.ts          # Baked-dictionary payload compression
      versions.ts          # Standard version grid tables
      rs-codec.ts          # Reed-Solomon block layout and encode/decode
      galois.ts            # GF(256) arithmetic
      reed-solomon.ts      # Remainder computation
      prng.ts              # Deterministic PRNG helpers
  features/
    studio/                # Studio UI, controls, colour wheel, export helpers
    decoder/               # Upload/camera decoder UI + decode.worker.ts
    knowledge/             # Knowledge Centre / FAQ
    landing/               # Hero & marketing sections
  pages/                   # Route-level pages (Spec.tsx, etc.)
  components/              # Shared UI primitives
  utils/                   # Pure non-domain helpers (router, motion, theme wave)
  assets/                  # Vite-bundled UI images and logos
  fonts/                   # Self-hosted Space Grotesk TTFs
public/                    # Fixed unhashed root-URL assets only (Cloudflare Pages)
  _headers                 # Security headers & immutable cache rules
  _redirects               # SPA fallback: /* /index.html 200
  robots.txt, sitemap.xml, llms.txt, site.webmanifest, 404.html, favicons, fonts/OFL.txt
tests/                     # Vitest unit, round-trip, lighting, perspective, and rigidity tests
```

Path alias `@/` maps to `src/`.

---

## 2. Encoding Pipeline

1. **Payload preparation (`src/core/shared/compress.ts`):** UTF-8 payload is optionally compressed with the baked dictionary when it saves bytes.
2. **Framing & error correction (`src/core/shared/rs-codec.ts`, `lattice.ts`):** Adds header metadata (`magic`, version/flags, EC level, length) and Reed-Solomon parity blocks across levels `L`, `M`, `Q`, `H`.
3. **Cell mapping (`hex.ts`, `square.ts`, `triangle.ts`):**
   - Colour depth: `2`, `4`, `8`, or `16` colours (`1–4 bits/cell`).
   - Optional `dualChannel` adds `+1 bit/cell` via a centre pip.
   - Optional `interstitialPockets` packs extra bits into pocket cells on supported patterns.
   - Field shapes: `rect`, `circle`, and polygons `3–12`.
   - Grid auto-grows when the payload exceeds the selected capacity.
4. **SVG rendering (`src/core/renderer/`):**
   - Rectangular grids use corner L-finders with quiet zone and margin.
   - Shaped grids render vertex chevrons (or 12 circular arcs for `circle`) plus perimeter timing ticks.
   - Triangular `shapedSquareGridFor` uses the actual `GAP_RATIO = 0` row pitch (`20`) and half-cell width (`12`) so circles and polygons remain physically 1:1.
5. **Client exports (`src/features/studio/StudioControls.tsx`):** SVG, PNG, JPG, WebP, JXL (`@jsquash/jxl` WASM loaded at runtime), and PDF. Short export filename format: `cosmac-{shape}-{palette}-{colours}.{ext}`.

---

## 3. Decoding Pipeline

Both inline Studio verification and the dedicated Decoder page share the same Web Worker (`src/features/decoder/decode.worker.ts` → `decodeLatticeFrame` in `src/core/decoder/scan.ts`).

1. **Fast pass:** Runs a coarse contour/frame probe with the active palette first so clean scans return quickly.
2. **Full pass & fallbacks:** Retries full-resolution detection, 90° rotations, perspective straightening, lighting normalization, and (on the Decoder page) all preset fallback palettes.
3. **Shaped contour detector (`locateShapedContour` in `lattice.ts`):**
   - Detects vertex chevrons (polygon fields) or 12-arc rings (circle fields).
   - Fits axis-aligned ellipses via 2×2 least squares so slightly wide/tilted circles stay accurate.
   - Guards against dual-channel centre pips spoofing corner chevrons (`centroidOffset >= 0.04`).
   - Tightens outer ring bands (`rhoBand` floor `0.035` for `v >= 5`, `0.08` for `v <= 4`; circle `tickRadii` tolerance `±0.018`) so isolated dark pattern cells (`dot`, `diamond`, `cross`, `octagon`, `star`) stay out of the timing-tick count.
4. **Sampling & RS recovery:** Samples cell centroids (or dual ring + centre luma), applies palette matching, unpacks bytes, and decodes Reed-Solomon blocks.

---

## 4. Development & Cloudflare Pages Deployment

```bash
npm install
npm run dev          # local dev server
npm run typecheck    # tsc --noEmit
npm test             # Vitest suite
npm run build        # tsc --noEmit && vite build -> dist/
```

**Cloudflare Pages settings:**
- **Build command:** `npm run build`
- **Output directory:** `dist`
- **SPA routing:** handled by `public/_redirects` (`/* /index.html 200`)
- **Headers & caching:** handled by `public/_headers` (`X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Permissions-Policy: camera=(self)`, immutable caching for `/assets/*` and `/fonts/*`).

---

## 5. Maintenance & Bug-Fix Reporting

- **Bug fixes:** The encoder and decoder are actively maintained. If you solve a bug or edge case, report back to the repository via an issue or pull request detailing:
  - What the bug was and how to reproduce it
  - Root cause
  - How it was fixed and files changed
  - Tests or verification performed and any trade-offs
- **Privacy:** All encoding and decoding runs locally in the browser; payloads never leave the device.
