# AGENTS.md — COSMAC™ Contributor & AI Agent Guide

Rules for AI coding agents and automated contributors working in this repository.

## Project Overview
- **Stack:** React 19, Vite 8, TypeScript 7, plain CSS (`src/styles.css`), Vitest.
- **Path alias:** `@/` maps to `src/`.
- **Commands:**
  - `npm run typecheck` — TypeScript check (`tsc --noEmit`)
  - `npm test` — Vitest unit & round-trip suite
  - `npm run build` — production build to `dist/`
- **Core architecture:**
  - `src/core/encoder/` — public encoding API barrel
  - `src/core/decoder/` — public decoding API barrel + `scan.ts`
  - `src/core/renderer/` — public SVG rendering API barrel
  - `src/core/shared/` — framework-agnostic math, geometry, RS ECC, compression (zero React imports)
  - `src/features/` — `studio/`, `decoder/`, `knowledge/`, `landing/`
  - `src/pages/` — route-level pages
  - `public/` — fixed unhashed root-URL assets only (`_headers`, `_redirects`, favicons, manifest, `robots.txt`, `sitemap.xml`, `llms.txt`, `404.html`, `fonts/OFL.txt`)

## What TO Do
- **Read before editing:** Inspect the target file and its callers before changing behavior.
- **Keep `src/core/` framework-agnostic:** Never import React, DOM APIs, or UI feature code into `src/core/`.
- **Fix root causes:** Solve encoder/decoder bugs in shared helpers (not caller-specific band-aids), and keep encoder, decoder, and docs constants synchronized (`GAP_RATIO`, `CELL_W_RATIO`, `VERSION_GRIDS`, field masks).
- **Preserve lossless exports:** Never apply lossy re-encoding to symbol previews or vector/PNG exports where colour accuracy matters.
- **Keep `public/` minimal:** Put Vite-imported images, logos, and UI assets in `src/assets/`. Only keep files in `public/` that must resolve at fixed unhashed root URLs.
- **Respect accessibility & motion:** Use semantic elements (`<button type="button">`), keyboard focus visibility, light/dark CSS tokens, and `prefers-reduced-motion`.
- **Test every non-trivial change:** Add or update focused Vitest tests in `tests/*.test.ts`. Run `npm run typecheck`, relevant tests, and `npm run build` before finishing.
- **Report bug fixes back to the repo:** When you identify and fix a bug, open or update an issue/PR (or commit summary) clearly stating **what the bug was**, **root cause**, **how it was fixed**, **files changed**, and **verification run**.
- **Follow the trademark policy:** Read `TRADEMARK.md` before changing branding, logos, domains, or public spec wording.

## What NOT to Do
- **Do NOT add React imports or browser-only globals to `src/core/`.**
- **Do NOT silently change encoding math, grid geometry, field masks, or payload bytes** without updating both encoder/decoder, `docs/v2-format.md`, and round-trip tests.
- **Do NOT commit secrets** (`.env`, API keys, tokens, credentials). Never expose secrets via `VITE_*` variables.
- **Do NOT put UI assets, temporary logs, screenshots, or `.wasm` binaries inside `public/`.** (`@jsquash/jxl` WASM is bundled from `node_modules` at build time.)
- **Do NOT delete or modify `public/_headers` or `public/_redirects`** — Cloudflare Pages requires both for security headers, caching, and SPA routing.
- **Do NOT use `any` or unsafe `as any` casts** to silence TypeScript errors.
- **Do NOT run destructive git operations** (`reset --hard`, `clean -fd`, force-push) without explicit user approval.
- **Do NOT claim tests or builds pass** without running them and reporting the exact result.
- **Do NOT rename incompatible forks `COSMAC`** — see `TRADEMARK.md`.
