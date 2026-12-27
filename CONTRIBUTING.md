# Contributing to COSMAC™

Thank you for helping improve COSMAC™!

## Getting Started
```bash
npm install
npm run dev          # start local dev server
npm run typecheck    # TypeScript check
npm test             # run Vitest suite
npm run build        # production build -> dist/
```

## Architecture Quick Reference
- `src/core/encoder/` — public encoding API barrel
- `src/core/decoder/` — public decoding API barrel + `scan.ts`
- `src/core/renderer/` — public SVG rendering API barrel
- `src/core/shared/` — framework-agnostic codec math, geometry, RS ECC, compression
- `src/features/` — `studio/`, `decoder/`, `knowledge/`, `landing/`
- `public/` — fixed unhashed root-URL assets only (`_headers`, `_redirects`, favicons, manifest, SEO files)

## Pull Requests & Bug Fixes
1. **Fix root causes** in the shared module rather than adding caller-specific workarounds.
2. **Keep `src/core/` framework-agnostic** (no React or DOM imports).
3. **Add or update tests** in `tests/*.test.ts` covering the fix or new behavior.
4. **Verify before opening a PR:** `npm run typecheck`, relevant Vitest tests, and `npm run build` must pass.
5. **Report back clearly in your PR/issue:**
   - What the bug was and how to reproduce it
   - Root cause (why it happened)
   - How you fixed it and which files changed
   - Verification run (commands and results) and any trade-offs

## Trademark & Compatibility
If a fork changes encoding math, grid geometry, framing, or error correction in a way that breaks interoperability with the official specification, it must be renamed. See [TRADEMARK.md](TRADEMARK.md).
