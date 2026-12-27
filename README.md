# COSMAC

**Configurable Shape Multi-Color Array Code** — an open colour 2D barcode
whose cells sit on a honeycomb, triangle or square lattice, and whose outline can
be trimmed to any regular 3–12-gon.

This repository is the reference implementation and the showcase site: a live
encoder, an image/camera decoder, capacity tables and the format notes.

> **Status: v1.0.** Open colour barcode format with an in-browser studio and scanner.

- [Quick start](#quick-start)
- [Samples](#samples)
- [Repository map](#repository-map)
- [How a symbol works](#how-a-symbol-works)
- [File format](#file-format)
- [Geometry](#geometry)
- [Encoding API](#encoding-api)
- [Rendering API](#rendering-api)
- [Decoding API](#decoding-api)
- [Capacity & versions](#capacity--versions)
- [Low-level modules](#low-level-modules)
- [Showcase site](#showcase-site)
- [Tests](#tests)
- [License](#license)

## Quick start

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # typecheck + static build in dist/
npm test           # encode → raster → decode round trips
```

Node 20 or newer. TypeScript, `vite`, and `vitest` are the only tooling.

## Samples

Five exported COSMAC symbols spanning shapes, colour depths, and palettes:

| Dodecagon · Custom (16 colours) | Circle · Acid Arcade (2 colours) | Heptagon · Custom (8 colours) |
| :---: | :---: | :---: |
| ![COSMAC 12-gon 16-colour custom symbol](docs/samples/cosmac-12-gon-custom-16.png) | ![COSMAC circle 2-colour neon symbol](docs/samples/cosmac-circle-neon-2.png) | ![COSMAC heptagon 8-colour custom symbol](docs/samples/cosmac-hept-custom-8.png) |

| Rectangle · Custom (16 colours) | Triangle · Classic (8 colours) |
| :---: | :---: |
| ![COSMAC rectangle 16-colour custom symbol](docs/samples/cosmac-rect-custom-16.png) | ![COSMAC triangle 8-colour classic symbol](docs/samples/cosmac-tri-classic-8.png) |

## Repository map

```
src/core/
  encoder/index.ts        barrel for encoder exports
  decoder/
    index.ts              barrel for decoder exports
    scan.ts               geometry-agnostic frame decoder (decodeLatticeFrame)
  renderer/index.ts       barrel for SVG renderer exports
  shared/
    lattice.ts            shared payload layer: header, MAGIC/MAGIC_SELF_CAL,
                          RS blocks, bit packing, colour classification, locators
    compress.ts           LZSS + baked-dictionary payload compressor
    hex.ts                honeycomb lattice (encoder, renderer, decoder)
    triangle.ts           triangle lattice + banded/stacked variants
    square.ts             square lattice (+ interstitial pockets)
    palette-meta.ts       SVG data-cosmac-palette / PNG tEXt metadata helpers
    canonical-palette.ts  legacy canonical palette ordering & blind clustering
    prng.ts               deterministic whitening mask + spatial permutation
    rs-codec.ts           block envelope, Berlekamp–Massey decode
    galois.ts             gfMultiply over GF(2^8), primitive polynomial 0x11D
    reed-solomon.ts       generator polynomial + remainder (EC codewords)
    versions.ts           standard version grid tables
src/features/             domain UI (studio/, decoder/, knowledge/, landing/)
src/pages/                route-level composition (Spec, About, Changelog,
                          Privacy, Terms, Trademark)
src/components/           shared UI primitives
src/utils/                pure shared helpers (router, hexMotion, themeWave)
src/assets/               imported UI/brand assets (logo SVGs/PNG)
src/fonts/                self-hosted Space Grotesk fonts
docs/samples/             exported sample symbols shown above
tests/                    vitest round trips through @resvg/resvg-js
changelog/                daily task log and per-app detail entries
```

## How a symbol works

A COSMAC symbol is a grid of coloured cells on a lattice. Each cell carries
`bits` bits of payload:

| Colours | Bits/cell |
| --- | --- |
| 2 | 1 |
| 4 | 2 |
| 8 | 3 |
| 16 | 4 |

The payload pipeline, in order:

1. **Raw payload** — either a single UTF-8 string, or an item table (URL,
   text, vCard, tel; up to 10 items).
2. **Compression** — `compressPayload` runs LZSS with a baked 256-byte
   dictionary of common URL / vCard / JSON / English fragments. Compression is
   kept only when it strictly shortens the payload; a compressed payload is
   flagged in the header.
3. **Header** — 8 bytes (see [File format](#file-format)).
4. **Reed–Solomon** — the header + payload are split into blocks of at most
   255 codewords; each block gets `EC_BYTES` parity bytes. The block layout is
   derived deterministically from `(dataLength, ecBytes)`, so the decoder
   recomputes it.
5. **Bit packing** — codeword bytes are packed MSB-first into `ceil(bytes × 8
   / bits)` cells. The remaining cells of a larger grid (or shaped field) are
   filled with a deterministic Fisher–Yates permutation of symbol values —
   the filler is `getSpatialPermutation(cellCount)[i] % 2^bits`, so unused
   cells are pseudo-random but constant for a given grid size.
6. **Colour mapping** — each packed symbol value 0…2^bits−1 indexes the
   palette. The palette itself is not stored in the symbol; a reader must
   assume the reference palette (or be told the custom one, see
   [Decoding](#decoding-api)).

## File format

### Header (8 bytes)

| Byte | Meaning |
| --- | --- |
| 0 | Magic + feature flags |
| 1 | Encoding flags (bits, EC level, version, multi-item) |
| 2 | Rows |
| 3 | Cols |
| 4–5 | Payload length, big-endian |
| 6–7 | CRC-16/CCITT-FALSE of the payload |

Byte 0 starts at `0xA7` (`MAGIC`) for built-in/legacy preset symbols, or `0xB0` (`MAGIC_SELF_CAL`) for self-calibrating custom-palette symbols that prepend `K` exact palette reference cells (`0..K-1`, with pip bit `0` for dual-channel) directly in front of the header. Feature flags are added to the base:

| Offset | Flag |
| --- | --- |
| +1 | Payload is compressed (`MAGIC_COMPRESSED` = 0xA8 / 0xB1) |
| +2 | Dual channel: +1 bit/cell encoded as a contrasting centre pip (`MAGIC_DUAL` = 0xA9 / 0xB2) |
| +4 | Interstitial pocket cells present (`MAGIC_INTERSTITIAL` = 0xAB / 0xB4) |

The valid range is 0xA7…0xAE (`MAGIC_MAX`).

Byte 1:

| Bits | Meaning |
| --- | --- |
| 7–6 | Wide flag: `01` → 1 bit/cell (2 colours), `10` → 4 bits/cell (16 colours), `00`/`11` (reserved) → low bits |
| 0 | When not wide: `1` → 3 bits/cell (8 colours), `0` → 2 bits/cell (4 colours) |
| 2–1 | EC level index into `['L','M','Q','H']` |
| 6–3 | Version (2 bits when wide, else 4 bits); 0 = off-table grid, rows/cols carry the real geometry |
| 7 | Multi-item flag (`FLAG_MULTI` = 0x80) |

Rows/cols are always the true grid size; the version field is informational and
matches the table below when the grid is a standard one.

### Item table payload

A multi-item payload is:

```
[count: 1 byte] then per item:
  [type: 1 byte] [length: 1 byte] [UTF-8 text: length bytes]
```

Type indices: `0` url, `1` text, `2` vcard, `3` tel. Items are capped at
`MAX_ITEMS` = 10, each at 255 bytes.

### Error correction

| EC level | Parity bytes per block (`EC_BYTES`) |
| --- | --- |
| L | 18 |
| M | 30 |
| Q | 46 |
| H | 64 |

Data is split into `ceil(dataLength / (255 − ecBytes))` blocks; the decoder
reports `errorsCorrected` as the sum across blocks.

## Geometry

Three cell lattices share the same payload layer; they differ only in how cells
are placed, located, and sampled.

### Hex (`hex.ts`)

Gapless pointy-top hexagons, odd rows offset by half a cell, no inter-row
strips. Because a gapless tiling has no row gaps to measure, scale comes from
**calibration strips** of alternating bars on all four sides (bar height
0.5 × cell, gap 0.08 × cell). The lattice sits flush against the finder frame
(only the 0.08 × cell bar gap), so the outer module ring reaches the finders.
Quiet zone 1.2 × cell, frame 0.8 × cell.

Standard versions: 12×22, 16×30, 20×38. The grid can be auto-fit up to 128
columns.

### Triangle (`codec.ts`)

`cols` triangles per row, alternating up/down by column parity, pitch
cellW/2, with a white strip between rows, a black frame, and a white quiet
zone. Ratios: cellW 1.2 × cellH, gap 0.3, pad 0.08, frame 0.8, quiet 1.2.

Standard versions: 10×34, 14×50, 18×66. Auto-fit up to 128 columns.

### Square (`square.ts`)

Axis-aligned square cells on a regular grid, with the same four-side
calibration strips, frame, and quiet-zone constants as hex. Standard versions:
12×22, 16×30, 20×38. Auto-fit up to 128 columns.

### Shaped fields

`field` is `'rect' | 'circle' | number` (3–12 sides for a regular polygon).
A shaped field is a subset of the underlying lattice — cells stay on the same
pitch, and the outline becomes the regular polygon (or circle) stretched to the
grid. Encoder and decoder derive the identical mask from `(rows, cols, field)`
(`hexFieldMask` / `squareFieldMask` / `triangleFieldMask`), so a shaped field
costs no header bytes — only the cells it drops.

- Shaped fields use **vertex chevrons** at the polygon corners as locators
  (`renderPolygonViewfindersSvg`, `data-cosmac-vertex-viewfinders`). Timing
  ticks and the chevron arms share one ring outside the lattice, running the
  full span between corners, so every edge reads as a single dashed frame.
  Circle fields push their hexagon-chord brackets a little further out so the
  arms never cut through the tick ring.
- Painted cells are clipped just outside the outline: boundary cells keep their
  decode centre but their overhang cannot merge with the timing marks.
- Shaped lattices fill their outline with no padding, and timing ticks follow
  every polygon edge, not just the top. Rectangular hex and square fields carry
  timing bars on all four sides, centred on the corner-finder line between the
  bracket arms.
- The frameless decoder derives its scale from the timing ticks at that fixed
  offset, so the ring position is not encoded in the symbol.
- Rectangular fields use **corner L-finders** (`renderCornerLFindersSvg`,
  `data-qrafix-lattice-finders`).
- Capacity drops with the shape (the Spec page shows per-shape costs).

### Dual channel

With `dualChannel: true`, every cell carries `bits + 1` bits. The extra bit is
drawn as a small contrasting centre pip (`dualPipFill` picks black or white
against the cell colour); the decoder samples the cell ring for the colour and
the centre for the pip bit. Adds `MAGIC_DUAL` to the header.

### Interstitial pockets (square only)

With `interstitial: true` and a shaped field, extra **pocket cells** are placed
at the corners between every 2×2 block of kept cells (`squarePocketMask`). They
are rendered as rotated diamonds (diamond/star/cross patterns) or circles
(dot/octagon), carry their own symbol stream (`extraSymbols`), and add
`MAGIC_INTERSTITIAL`. The outer shape is the same; only density and capacity
grow.

### Rendering styles

Cells can be drawn in nine module patterns — `sharp`, `rounded`, `inset`,
`dot`, `diamond`, `squircle`, `octagon`, `star`, `cross` — with `cellScale`
(0.45–1) and `cellGap` (0–0.4) density controls, an optional `logo` monogram on
a reserved centre plaque, a custom background `plate`, and a custom `palette`
(see [Rendering API](#rendering-api)).

## Encoding API

All encoders return a barcode object (`{ version, rows, cols, colours, bits,
ecLevel, field, palette, symbols, payloadBytes, … }`). They throw
`RangeError` when the payload does not fit.

| Function | Payload | Notes |
| --- | --- | --- |
| `encodeHexBarcode(text, options)` | string | honeycomb |
| `encodeTriangleBarcode(text, options)` | string | triangle |
| `encodeTriangleBarcodeItems(items, options)` | items | multi-item triangle |
| `encodeSquareBarcode(text, options)` | string | square (adds `interstitial`) |
| `encodeStackedHexBarcode(items, options)` | items | bands of 3 hex rows, up to 24 bands |
| `encodeStackedBarcode(items, options)` | items | stacked triangle bands, up to 10 |
| `encodeBandedBarcode(items, options)` | items | side-by-side triangle symbols, up to 10 |

Common options (all optional):

| Option | Default | Meaning |
| --- | --- | --- |
| `colours` | `8` | 2, 4, 8, or 16 |
| `ecLevel` | `'M'` | `'L' | 'M' | 'Q' | 'H'` |
| `version` | auto | force a table version |
| `shape` | `'auto'` | `'auto' | 'square'` — square forces a ~1:1 aspect grid |
| `field` | `'rect'` | `'rect' | 'circle' | 3…12` |
| `palettePreset` | `'classic'` | see below |
| `customPalette` | — | exact palette; must have `colours` entries |
| `dualChannel` | `false` | +1 bit/cell via centre pips |
| `interstitial` | `false` | (square) pocket cells on shaped fields |

Library palettes (`LATTICE_PALETTE_PRESETS`): `classic`, `neon`, `matte`,
`vivid`, `retro`, `pastel`. The studio adds more presets, and `customPalette`
accepts any RGB hex list of the right length.

## Rendering API

```ts
import { encodeHexBarcode, renderHexBarcodeSvg } from "./src/core/qrgen/lattice-barcode/hex";

const code = encodeHexBarcode("https://example.com", {
  colours: 8,
  ecLevel: "M",
  field: 8, // octagon; omit for a rectangle
});

const svg = renderHexBarcodeSvg(code, { pixelSize: 1024 });
```

Every `render*Svg` takes `{ pixelSize?: number }` plus a `LatticeRenderStyle`:

| Option | Default | Meaning |
| --- | --- | --- |
| `background` | `#FFFFFF` | page colour |
| `finderColor` | `#000000` | locator / calibration-bar colour |
| `finderShape` | — | `sharp | rounded | chamfer` |
| `cellShape` / `cellStyle` | `sharp` | module pattern (9 styles) |
| `cellScale` | `1` | 0.45–1 cell size |
| `cellGap` | `0` | 0–0.4 spacing between cells |
| `cellRadius` | `0.5` | roundness for rounded/squircle cells (0–1) |
| `logo` | — | 1–3 char monogram on a reserved plaque |
| `plate` | — | background shape as a `LatticePlate` |

Rendered SVGs carry machine-readable attributes: `data-qrafix-hex-barcode`,
`data-qrafix-square-barcode`, `data-qrafix-triangle-barcode`,
`data-qrafix-stacked-hex`, `data-qrafix-stacked-barcode`,
`data-qrafix-banded-barcode`, plus `data-qrafix-lattice-plate` and
`data-qrafix-lattice-finders` for plate/finder groups.

## Decoding API

```ts
import { decodeLatticeFrame } from "./src/core/qrgen/lattice-barcode/scan";

const hit = decodeLatticeFrame(rgba, width, height, { rotations: true });
// { text, cells: "hex" | "triangle" | "square", colours: 2 | 4 | 8 | 16 } | null
```

`decodeLatticeFrame` is geometry-agnostic: it tries triangle, then hex, then
square. The three grids are not confusable, so a miss on one is a genuine miss.

`LatticeScanOptions`:

| Option | Default | Meaning |
| --- | --- | --- |
| `rotations` | `false` | retry quarter turns; pass `true` for static images. Live camera frames pass `false` and rely on the skew pass instead |
| `palette` | — | exact palette the symbol was printed with. **The header stores no palette**, so a custom palette must be supplied here; without it, the reference palette is assumed |

Pipeline: locate the frame (calibration strip + corner L-finders or vertex
chevrons) → sample cell colours → classify against candidate palettes in order
of likelihood (8, then 4, then 2, then 16 colours) → verify the header (magic,
bits, rows/cols) → RS-decode → CRC-check → decompress if flagged. If the first
attempt fails, the frame is straightened by estimating in-plane skew (±20°,
fine sweep to 0.1°) and retried; with `rotations: true`, quarter turns are
also tried.

Two lower-level decode entry points are exported for tests/tools:

- `decodeLattice(symbols, bits, rows, cols)` → `LatticeOutcome` — decodes an
  already-classified symbol array.
- `decodeSamples(samples, rows, cols, useAdaptive?)` → `LatticeOutcome` —
  classifies RGBA cell samples. `useAdaptive` (default true) falls back to
  adaptive clustering when no reference palette matches.

`LatticeOutcome` is `{ ok: true, result: LatticeDecodeResult }` or
`{ ok: false, reason: string }`; the result includes `text`, `items`, `rows`,
`cols`, `colours`, `ecLevel`, and `errorsCorrected`.

## Capacity & versions

Capacity formula (equivalent to the Spec page's):

```
capacity = floor(cells × bits ÷ 8) − 8 (header) − blocks × EC bytes
```

Standard versions:

| Geometry | v1 | v2 | v3 |
| --- | --- | --- | --- |
| Hex | 12×22 | 16×30 | 20×38 |
| Triangle | 10×34 | 14×50 | 18×66 |
| Square | 12×22 | 16×30 | 20×38 |

Versions are guaranteed minimums. At 8 colours, EC M, rect the floors are
v1 ≥ 61 B, v2 ≥ 142 B, v3 ≥ 217 B; triangle's larger grids exceed them
(89 / 217 / 377 B) rather than being cut down. Symbols rendered before the
dotless layout (finder pips with the wider timing gutter / pad) still decode:
the finder pip selects the legacy geometry.

Auto-fit will go off-table (up to 128 columns, version 0) when the payload needs
more cells than the largest standard version, or when `shape: "square"` / a
shaped field is requested. `latticeCapacity(rows, cols, bits, ecLevel, cells?)`
computes the exact byte capacity for any grid — `versionCapacities()` and
`fieldCosts()` in `src/features/studio/cosmac.ts` produce the full per-version and
per-shape tables rendered by the Spec page.

Compression typically buys 35–50% on URLs, JSON, and vCards; the baked
dictionary also helps strings as short as 20–80 bytes.

## Low-level modules

- `encoder/galois.ts` — `gfMultiply` over GF(2^8), primitive polynomial
  `0x11D`, generator α = 2 (Russian-peasant formulation, no tables).
- `encoder/reed-solomon.ts` — `rsComputeDivisor(degree)` (cached generator
  polynomial) and `rsComputeRemainder(data, degree)` (EC codewords).
- `colour-barcode/prng.ts` — deterministic PRNG (`getByteWhiteningMask`,
  `getSpatialPermutation`) for filler scattering; seeded, not cryptographic.
- `colour-barcode/rs-codec.ts` — `rsEncodeBlock` / `rsDecodeBlock` with full
  error correction (Berlekamp–Massey, Chien search, Forney), returns
  `errorsCorrected`.
- `lattice-barcode/compress.ts` — `compressPayload` / `decompressPayload`,
  zero-dependency LZSS (window 4096, match 3–18) with the baked dictionary.

## Showcase site

`src/features/` and `src/pages/` form the React app (Vite):

- `features/studio/Customise.tsx` — live encoder playground: pattern, colours,
  EC level, field, palette, cell scale/gap, logo, plate, dual channel,
  interstitial.
- `pages/Spec.tsx` — format notes and capacity tables (`versionCapacities`,
  `fieldCosts`).
- `features/decoder/Decoder.tsx` — image and live-camera decode
  (`decode.worker.ts` runs `decodeLatticeFrame` off the main thread).
- `features/studio/cosmac.ts` — shared config/helpers: `DEFAULT_CONFIG`,
  `MODULE_PATTERNS`, `MODULE_STYLES`, `PALETTE_PRESETS`, `FIELD_OPTIONS`,
  `encodeSymbol`, `dynamicCellScale`, `findColorWarnings`, `imageFileToFrame`,
  `videoToFrame`, `svgToPng`, `SPEC_CONSTANTS`.

## Tests

`npm test` runs `vitest` round trips: SVG → raster (`@resvg/resvg-js`) →
`decodeLatticeFrame`, covering all three geometries, 2/4/8/16 colours, shaped
fields (3–12-gon and circle), rotations, camera tilt (±15°), dark and
edge-cut frames, palette-aware decoding, multi-block payloads past 255 bytes,
compression, dual channel, interstitial pockets, and dense cell scaling.

## License

- Reference code: [Apache-2.0](LICENSE), including an explicit patent grant.
- Specification, documentation and site copy: [CC BY 4.0](LICENSE-docs).
- Space Grotesk font: SIL OFL 1.1, see `public/fonts/OFL.txt`.

Attribution notes are in [NOTICE](NOTICE). Trademark and brand guidelines are in [TRADEMARK.md](TRADEMARK.md).
