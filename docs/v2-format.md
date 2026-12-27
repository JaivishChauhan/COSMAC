# COSMAC v2 format

**Status: design proposal, not implemented.** This document specifies a clean-break
successor to the v0.1 codec in this repository. It is written to be implementable
without any new runtime dependency; every primitive it reuses is named with its
existing module.

- [1. Failure domains](#1-failure-domains)
- [2. Layout](#2-layout)
- [3. Format information](#3-format-information)
- [4. Payload](#4-payload)
- [5. Calibration bar](#5-calibration-bar)
- [6. Geometry pipeline](#6-geometry-pipeline)
- [7. Profiles](#7-profiles)
- [8. Capacity](#8-capacity)
- [9. Migration](#9-migration)
- [10. Decoder, failure modes, open questions](#10-decoder-failure-modes-open-questions)

---

## 1. Failure domains

v0.1 couples three jobs that fail for different reasons:

1. **finding the symbol** — corner L brackets whose interior carries a
   *colour* pip (`renderCornerLFindersSvg`), vertex chevrons on shaped fields,
   and a timing ring whose scale estimate depends on the same coloured cells it
   is trying to locate;
2. **knowing the palette** — the header stores no palette, so a reader guesses
   between 8, 4, 2 and 16 colours and between reference and custom palettes
   (`decodeSamples`, `withPaletteOverride`);
3. **carrying data** — the RS-protected payload contains an 8-byte header with
   magic, feature flags, grid size, payload length and CRC.

A colour cast, a clipped highlight or a smudged finder pip can therefore break
locating, palette identification and payload decoding at once. v0.1's recovery
paths (grey models, tone matching, adaptive k-means, skew sweeps, shaped-field
row sweeps) are evidence of that coupling, not of robustness.

v2 splits the symbol into three **failure domains**:

| Domain | Carries | Read with | If it fails |
| --- | --- | --- | --- |
| **Binary skeleton** | finders, timing ring, alignment pattern, format band | luma only, threshold + connected components | symbol is not found; no colour work is attempted |
| **Calibration bar** | one swatch per palette entry | known geometry after the homography, then RGB sampling | fall back to reference palette, then adaptive clustering |
| **Colour payload** | RS codewords | calibrated RGB + nearest palette + RS | erasures, then errors, then a reported failure |

The rule is one-way: **nothing in the colour path may be required to find the
skeleton, and nothing in the skeleton may depend on a colour decision.** The
skeleton is black and white. It never uses a palette entry. No finder carries a
pip. No timing decision uses saturation. A monochrome photocopy of a v2 symbol
still locates, times and reads its format information; only the payload fails,
and it fails with a reason instead of a wrong decode.

What moves out of the colour path:

- finder detection (was: coloured pips and luminance heuristics);
- timing/scale estimation (was: a bar strip whose contrast depends on the
  printed palette);
- grid version and field shape (was: header rows/cols plus a contour search);
- mask id, colour depth and EC level (was: header bits inside RS data);
- palette identification (was: guessing/reference palette or caller-supplied
  override).

What stays in the colour path: the payload symbols, the logo, the cosmetic cell
shape, and the calibration swatches. A damaged swatch degrades palette accuracy;
it cannot prevent the symbol from being found.

**Non-goal.** v2 does not make shaped outlines more robust. It removes shape
from the detection problem entirely (section 2.4). A shaped v2 symbol is a
rectangular skeleton with a shaped colour field inside it.

---

## 2. Layout

### 2.1 Grid and bands

All dimensions are in **cells**. A cell is one payload lattice site, not a pixel
and not a bit. `bits` payload bits fit in one cell (1, 2, 3 or 4).

A symbol carries:

- `R` payload rows, `C` payload columns (the deterministic grid);
- `bits` ∈ {1,2,3,4}, i.e. 2, 4, 8 or 16 colours;
- `field` ∈ {rect, 3…12-gon, circle};
- `profile` ∈ {Rugged, Studio} (rendering policy, not encoded);
- `lattice` ∈ {square, hex, triangle}: a **module style**, recorded in the
  payload header (section 4.1) for display and export, never a sampling input.
  All styles use the same rectangular cell grid and the same mask predicate.

The symbol grid is `H = R + 6` by `W = C + 6` cells. Three 1-cell bands surround
the payload on every side:

```
            W = C + 6
   +---------------------------------------+
   | ring   (1 cell)                       |  y = 0
   | format (1 cell)                       |  y = 1
   | sep    (1 cell, white)                |  y = 2
   | +-----------------------------------+ |
   | | payload R x C                     | |  y = 3 .. H-4
   | +-----------------------------------+ |
   | sep    (1 cell, white)                |  y = H-3
   | format (1 cell)                       |  y = H-2
   | ring   (1 cell)                       |  y = H-1
   +---------------------------------------+
```

A 1-cell **quiet zone** surrounds the symbol, so the printed footprint is
`(R+8) x (C+8)` cells. Cells are indexed `x = 0..W-1`, `y = 0..H-1` from the
outer top-left of the ring. Payload cell `(row, col)` has its centre at

```
cx = 3 + col + 0.5
cy = 3 + row + 0.5
```

in symbol cell units. The payload occupies `x = 3..C+2`, `y = 3..R+2`.

Bands:

| Band | Coordinates | Rule |
| --- | --- | --- |
| ring | `x∈{0,W-1}` or `y∈{0,H-1}` | timing checkerboard, finders, calibration bar |
| format | `x∈{1,W-2}` or `y∈{1,H-2}` | Golay format copies, white finder notches, filler |
| separator | `x∈{2,W-3}` or `y∈{2,H-3}` | white; isolates payload from format/timing |
| payload | `x=3..W-4`, `y=3..H-4` | colour cells, alignment pattern, shape mask |

The ring is a **closed loop**. It is not four independent strips, so a single
damaged edge still leaves a measurable pitch on the other three.

### 2.2 Binary skeleton

All skeleton ink is pure black (`#000000`) on pure white. The renderer may
anti-alias, but may not tint, gradient, or palette-colour any skeleton mark.
`finderColor` in `LatticeRenderStyle` is still honoured for v0.1 compatibility;
v2 ignores it for the skeleton and uses black.

**Timing ring.** Every ring cell not owned by a finder, a white gap or the
calibration bar is a checkerboard:

```
black  if (x + y) % 2 === 0
white  otherwise
```

The checkerboard gives 1-cell black and white runs in both axes, so a 1D
projection along a non-bar edge recovers cell pitch without knowing the palette.
It is deliberately phase-locked to the cell grid: the decoder can score a
candidate pitch/offset on the top and vertical sides by counting how many ring
samples agree with `(x+y)%2` (section 6.3).

**Finders.** Three L brackets and one solid square, all isolated by white:

```
TL  horizontal arm: x = 0..2, y = 0        vertical arm: x = 0, y = 0..2
TR  horizontal arm: x = W-3..W-1, y = 0     vertical arm: x = W-1, y = 0..2
BL  horizontal arm: x = 0..2, y = H-1       vertical arm: x = 0, y = H-3..H-1
BR  solid 3x3:      x = W-3..W-1, y = H-3..H-1
```

Each arm is 1 cell thick and 3 cells long; the L therefore covers 5 cells in a
3×3 bounding box (fill 5/9). BR covers 9 cells in a 3×3 box (fill 1). All three
Ls are rotations or mirrors of the same five-cell shape; what identifies the
corner is the empty quadrant of the box, not the arm shape. BR is the only solid
block, so any rotation that moves it is rejected; the empty-quadrant pattern
fixes the remaining orientation.

The two ring cells immediately after each arm are forced white (for example,
`(3,0)` and `(0,3)` for TL). The 2×2 format-band corner inside each L is also
forced white. Together these stop the finder from merging with timing or format
ink when the image is blurred.

No finder carries a colour pip. This is a deliberate break from
`renderCornerLFindersSvg`, which puts a chromatic pip inside every elbow and
`locateCornerLFrame`, which *requires* that pip (chroma ≥ 45 or, when
desaturated, a luma step ≥ 20). The v2 detector must not reuse those tests.

**Alignment pattern.** One 3×3 binary bullseye at the payload centre:

```
black black black
black white black
black black black
```

Centred on payload cell `(floor((R-1)/2), floor((C-1)/2))`. Its 9 cells are
function cells, never payload; the mask never removes the 3×3 block even when
the shape predicate would drop an edge cell. It supplies the fifth point for the
homography and a local residual estimate. It is black/white, so it is found by
luma, not palette.

The alignment pattern is the only skeleton ink inside the payload rectangle.
There is no grid of alignment patterns in v2.0. If field tests show residual
projective error at V4/V5, adding quarter-point patterns is an additive change
(section 10.4); it costs 9 cells each.

**Logo plaque.** When `field = rect`, a square plaque of side
`L = 2 * floor(min(R, C) / 6) + 1` cells — 3, 5 and 7 at the V1, V2 and V3 rect
grids — occupies the top-right corner of the payload: rows `0..L-1`, columns
`C-L..C-1`. It is always reserved, so the encoder never places a symbol there
and the decoder never samples it. Rugged fills it with the `(x+y)%2`
checkerboard; Studio may replace that checkerboard with artwork. Because `L`
derives from `R` and `C`, no format bit is needed, and the bitstream is identical
across profiles. Shaped fields have no plaque in v2.0: artwork and a
non-rectangular outline are not combined. That is a deliberate capacity cost
(section 8) and a product limitation (section 7.3).

### 2.3 Why the skeleton is shape-independent

The outer silhouette of every v2 symbol is a rectangle. Shaped fields never
move, scale or re-shape a finder, a timing edge, a format cell or the
calibration bar. This is the central layout decision.

v0.1 derives the field outline from the lattice and then uses the outline as a
locator: vertex chevrons (`renderPolygonViewfindersSvg`), perimeter ticks
(`perimeterTicks`), contour search (`locateShapedContour`), and a
`shapedFieldCandidates` sweep that tries the detected vertex count ±2. The shape
is simultaneously decoration, mask and finder. In v2 it is only a mask.

### 2.4 Shaped fields are a declared clip mask

For a shaped field, the encoder computes a **kept-cell mask** over the full
`R x C` payload grid:

```
keep(row, col) = insideField(row, col, field, R, C)
                 AND NOT alignmentCell(row, col)
```

`insideField` uses the payload **cell grid**, with one convention for every
module style:

```
nx = (col + 0.5 - C/2) / (C/2)
ny = (row + 0.5 - R/2) / (R/2)
keep = fieldShape(field).normals.every(([ax, ay]) => nx*ax + ny*ay <= limit)
```

The polygon is stretched to the payload rectangle, so the shape never changes
the symbol footprint. This deliberately does **not** reuse the geometry-specific
centre conventions in `hexFieldMask`, `squareFieldMask` and `triangleFieldMask`;
those belong to v0.1's lattices. In v2 the module style is cosmetic, so the mask
must not depend on it.

The `field` code (4 bits) is in format information, so the decoder derives the
same mask **before** sampling. Cells outside the mask are neither printed nor
sampled. They are not erasures and they cost no EC budget. This is v0.1's
capacity model (masked cells are not payload), with one convention for every
module style and the 9 new alignment cells.

Consequences:

- A shaped symbol has the same finders, timing, format band, calibration bar and
  physical size as a rectangular symbol with the same `R`, `C`. Only the
  coloured area changes.
- A shaped symbol loses payload cells but not skeleton cells. Capacity follows
  the v2 mask count minus the 9 alignment cells; `fieldCellCount` is not reused
  because its geometry-specific conventions would shift the mask.
- A circle clipped out of a rectangle drops about 20% of payload cells at V1
  (80% kept after cell-centre quantisation). It is not "free"; section 8 prices
  it.
- The Studio renderer's outline and chevrons are gone. The shape is a colour
  field inside a black rectangle. This is a visible product change and should be
  presented as such, not hidden.

**Conflict with existing code.** `renderShapedFieldSvg`, `locateShapedContour`,
`renderPolygonViewfindersSvg`, `timingTickScale` and the shaped-field sweeps in
`hex.ts`, `square.ts` and `codec.ts` have no role in v2. They stay for the v0.1
decoder and gallery assets. v2 must not call them.

---

## 3. Format information

### 3.1 Fields

Format information is **12 data bits**, protected by an extended Golay
(24,12,8) code and written twice. There is no payload length, CRC, row count,
column count, profile or compression flag in it.

| Bits | Field | Values |
| --- | --- | --- |
| 11 | `formatVersion` | `1` = v2.0; `0` reserved for a future incompatible revision |
| 10–9 | `colourDepth` | `0`=2 colours (1 bit/cell), `1`=4 (2), `2`=8 (3), `3`=16 (4) |
| 8–7 | `ecLevel` | `0`=L, `1`=M, `2`=Q, `3`=H |
| 6–4 | `maskId` | `0..7` (section 4.4) |
| 3–0 | `fieldShape` | `0`=rect, `1..10`=regular 3…12-gon, `11`=circle, `12..15` reserved |

That is 1 + 2 + 2 + 3 + 4 = 12 bits exactly. `formatVersion` is one bit, not a
byte, because the skeleton itself already distinguishes v2 from v0.1. It exists
so a future v2.x can redefine the remaining 11 bits without a new finder
geometry.

Profile is **not** encoded. Rugged and Studio share the same bitstream; the
decoder does not need to know which one produced it. Profile only constrains
what the encoder is allowed to emit (section 7).

**Declared vs derived.** `fieldShape`, `colourDepth`, `ecLevel` and `maskId`
are declared in the format word. `R` and `C` are declared by the timing ring.
The module style (square/hex/triangle) is recorded as two bits in the payload
header (section 4.1), but it arrives after RS and is never a sampling input: all
styles use the same rectangular cell grid and the same mask predicate. A decoder
therefore has the full `(R, C, field, depth, EC, mask)` tuple before it samples
one payload cell, and the style is metadata for display and export.

Version is **not** encoded. It is derived from the timing ring counts in
section 6.3 and validated against the table in section 8.2. This is deliberate:
v0.1 already carries rows/cols in its payload header and still has to locate the
grid from timing, so encoding a version adds no information to the search. The
canonical table is authoritative for encoders; a decoder may accept an off-table
`R x C` only in `lenient` mode (section 9.2).

### 3.2 Protection: extended Golay (24,12,8)

**Choice.** Extended binary Golay, 12 data bits → 24 code bits, minimum
distance 8, corrects 3 bit errors and detects 4. Golay is the `(23,12)` binary
BCH code with designed distance 7; one overall parity bit extends it to
`(24,12,8)`.

**Why not BCH(15,5).** 5 data bits cannot hold depth + EC + mask + shape.
Two copies of BCH(15,5) hold only 10 bits; four copies are 60 bits and still
require splitting fields across unrelated words.

**Why not BCH(31,21).** It corrects only 2 errors per word and produces 31 bits.
Two copies are 62 cells. The format band at V1 (10×20 payload) has 72 cells
before finder notches; 48 bits fit comfortably, 62 bits force V1 to grow or
force a third band. Golay's 24-bit word is also byte-aligned (3 bytes), which
makes test vectors and debugging simpler.

**Why not RS over GF(256).** The repo already has `rsEncodeBlock` /
`rsDecodeBlock`, and a shortened RS(5,2) or RS(6,3) would work. But RS is
byte-oriented: one flipped bit corrupts a whole byte and consumes a full parity
byte. Format bits are sampled from single cells; a speck of dust typically
flips one or two bits, not a whole byte. Golay treats bits as bits, so 3
scattered cell errors cost 3 parity bits, not 3 bytes. Format information is the
one place where bit-level protection is clearly worth the new codec.

**Construction (concrete).**

1. Take the 12 data bits as a polynomial `m(x)` of degree < 12, bit 11 = MSB.
2. Multiply by `x^11` and divide by the binary Golay generator
   `g(x) = x^11 + x^10 + x^6 + x^5 + x^4 + x^2 + 1` (`0xC75`).
3. Append the 11-bit remainder. This is the [23,12] perfect Golay code.
4. Append one overall parity bit so the 24-bit word has even parity. This is the
   extended [24,12,8] code.

Decoding:

1. Build the systematic generator `G = [I12 | P]` from the construction above, and
   the parity-check matrix `H = [P^T | I12]`.
2. Compute the 12-bit syndrome `s = H r` for the 24 received bits.
3. A 4096-entry table maps `s` to the unique weight ≤ 3 error pattern that
   produces it. If no such pattern exists (the syndrome belongs to a weight-4
   coset), reject the word. Otherwise XOR the pattern out and verify `H c = 0`.
4. If the corrected 12-bit data has `formatVersion = 0`, reserved depth/EC/shape
   values, or an impossible combination, reject.

The table is generated once at module load by running every weight-0..3 error
pattern (2325 of them) through `H`; it is deterministic and needs no external
data. This is new code. It does not replace or modify the GF(256) RS primitives.

**Two copies.** `formatVersion`, depth, EC, mask and shape are duplicated
verbatim. Copy A and Copy B are protected independently. A local defect can
destroy at most one copy; the other still decodes. If both copies decode but
disagree, the symbol is rejected: a format disagreement means the timing counts
or the reads are wrong, and guessing is worse than failing.

### 3.3 Fixed positions

The format band is the 1-cell ring at `x∈{1,W-2}` or `y∈{1,H-2}`. Its perimeter
is `2(R+4) + 2(C+4) - 4 = 2R + 2C + 12` cells. Four 2×2 corner regions are
excluded from the format path. Under the three L finders they are white notches
(three format cells each); at BR the solid block occupies them. Either way,
`2R + 2C` format-band cells remain usable. At V1 (10×20) that is 60 cells; 48
format bits plus 12 filler cells. At V2 (14×28) it is 84 usable cells; 48 bits
plus 36 filler.

Reading order is defined in the canonical orientation fixed by BR:

**Copy A — 24 bits, MSB first:**

1. top format row `y = 1`, `x = 3..W-4` (that is `C` cells);
2. then left format column `x = 1`, `y = 3..H-4` (that is `R` cells).

Take the first 24 cells of that path. At V1 the path is `C + R = 30` cells, so
the last 6 are not part of Copy A.

**Copy B — 24 bits, MSB first:**

1. bottom format row `y = H-2`, `x = W-4..3` (right to left);
2. then right format column `x = W-2`, `y = H-4..3` (bottom to top).

Take the first 24 cells. This is the 180° mirror of Copy A, so a rotation or a
transposed read cannot silently produce a valid copy at the wrong position.

`black = 1`, `white = 0`. Every remaining usable format cell is filler:

```
black if (x + y) % 2 === 0, else white
```

Filler is not data. The decoder knows the path lengths from `R`, `C` and the
notch rule, so it never mistakes filler for format bits.

**Conflict with existing code.** `parseLatticeHeader` and `encodeLatticePayload`
have no v2 equivalent. `MAGIC`, `MAGIC_COMPRESSED`, `MAGIC_DUAL`,
`MAGIC_INTERSTITIAL`, `HEADER_BYTES = 8` and the bit-packed `header[1]` layout
are v0.1 only. v2 must not write them, and a v2 decoder must not accept them as
format information.

---

## 4. Payload

### 4.1 What the old header became

v0.1's 8-byte header mixed physical layout and payload metadata. v2 separates
them:

| v0.1 header field | v2 home |
| --- | --- |
| magic + compressed/dual/interstitial flags | gone; skeleton identifies v2, compression is a payload flag |
| bits/cell | format `colourDepth` |
| EC level | format `ecLevel` |
| version | timing ring counts + version table |
| rows, cols | timing ring counts |
| payload length | 2 bytes inside RS data (section 4.1) |
| CRC-16 | 2 bytes inside RS data |
| multi-item flag | payload flags |
| dual-channel flag | removed from v2; it is a colour-path feature with no skeleton equivalent |
| interstitial flag | removed from v2; pockets are a Studio rendering feature only if re-specified later |

v2 symbols therefore do **not** carry `MAGIC` or an 8-byte header. The RS data
starts with a 5-byte payload header:

| Offset | Size | Meaning |
| --- | --- | --- |
| 0 | 1 | high nibble = `payloadHeaderVersion` (2), low nibble flags: bit0 compressed, bit1 multi-item, bits2–3 lattice style (0=square, 1=hex, 2=triangle, 3=reserved) |
| 1–2 | 2 | `storedLength`, big-endian: bytes of payload after optional compression |
| 3–4 | 2 | CRC-16/CCITT-FALSE of the `storedLength` payload bytes |

The lattice style is display/export metadata. The decoder samples the rectangular
cell grid the same way for all three values; it never re-derives geometry from
this field.

The CRC covers the stored bytes, exactly like v0.1's `crc16(payload)`. It is a
final guard against a rare RS false accept, not an error-correcting code.
`decompressPayload` returns the original bytes; the item table format is
unchanged (`packItems` / `parseItems`: count byte, then type/length/UTF-8 per
item).

Padding after the payload, up to the version's data capacity, is the repeating
pair `0xEC 0x11`. The decoder ignores bytes past `storedLength`. Padding is
inside RS, so it is protected like data.

### 4.2 RS block layout from cells

Let:

- `K` = kept payload cells = `v2FieldCellCount(R, C, field) - 9 - P`, where
  `v2FieldCellCount` counts the cells kept by the section 2.4 predicate (and is
  `R*C` for `rect`), 9 is the alignment pattern, and `P = L*L` when
  `field = rect` (the logo plaque, section 2.2) and `P = 0` otherwise;
- `bits` = format colour depth;
- `T = floor(K * bits / 8)` = total codewords the grid can hold;
- `B = max(1, ceil(T / 255))` = number of RS blocks (255-codeword limit);
- `E = max(4, ceil(T * ratio / B))` = parity bytes per block;
- `D = T - B * E` = data codewords.

`ratio` is a ratio of total codewords, not a fixed byte count:

| EC level | ratio | v0.1 fixed bytes (for comparison) |
| --- | --- | --- |
| L | 0.07 | 18 |
| M | 0.12 | 30 |
| Q | 0.18 | 46 |
| H | 0.25 | 64 |

`E` is floored at 4. The encoder rejects any grid where `D < 5`, because the
payload header would not fit. Block `i` gets `base = floor(D/B)` data bytes, and
the first `D % B` blocks get one extra. Each block is `data_i + E` codewords, so
no block exceeds 255.

This replaces `EC_BYTES` and `rsBlockLayout(dataLength, ecBytes)`. The RS
primitives (`rsEncodeBlock`, `rsDecodeBlock`) are unchanged: the caller still
passes a data block and a parity count.

**Why ratio-based.** v0.1 always adds 30 parity bytes at M, even for a 10-byte
payload. That is why 2-colour V1 at M has negative capacity: 200 cells = 25
bytes, minus 8 header, minus 30 parity. A ratio scales parity with the grid:
4–12 bytes at V1, 27 at V3/8-colour, 18 per block at V3/16-colour. v0.1's fixed
30 made V1 impossible and over-protected large symbols.

### 4.3 Block interleaving

The encoder splits the `D` data codewords into `B` blocks, computes `E` parity
bytes per block, then interleaves:

```
out = []
for i in 0 .. max(len(block))-1:
    for b in 0 .. B-1:
        if i < len(block[b]): out.push(block[b][i])
for i in 0 .. E-1:
    for b in 0 .. B-1:
        out.push(parity[b][i])
```

The decoder reverses this: it knows `T`, `B`, `E`, `D` from `(R, C, bits, ecLevel)`
before reading a single codeword, so it can rebuild the block boundaries without
the payload length. This is the reason the layout is derived from the grid, not
from `dataLength`.

**Conflict with v0.1.** v0.1 writes block 0 data, block 0 parity, block 1 data,
block 1 parity (`encodeLatticePayload`). A scratch that crosses block 0's parity
can exceed its budget even when the total parity budget is fine. Interleaving
spreads a contiguous scratch across blocks. A v2 decoder must not call
`decodeLattice`; a v1 decoder must not be pointed at v2.

### 4.4 Spatial permutation and mask

**Permutation.** After interleaving, the codeword bytes are packed MSB-first
into `bits`-wide symbols with `bytesToSymbols`. The symbol sequence is then
scattered by the existing Fisher–Yates permutation:

```
sym  = bytesToSymbols(codewords, bits)   // length ceil(T*8/bits)
perm = getSpatialPermutation(K)          // existing, cached by K
for i in 0..K-1:
    cell[perm[i]] = i < len(sym) ? sym[i] : perm[i] % 2^bits
```

The tail cells beyond `len(sym)` are filler. v0.1 fills them with
`getSpatialPermutation(K)[i] % 2^bits`; v2 keeps that rule, so a partially filled
grid looks like noise rather than a flat colour.

`getSpatialPermutation(K)` is deterministic and cached by `K`; the decoder
computes the same inverse. This is a real change from v0.1, which uses raster
order for data and only permutes the filler. A smudge now hits scattered
codewords instead of a contiguous run.

**Mask.** Masks are applied **after** placement, as a function of cell
coordinates `(x, y)` and `bits`. The mask value is built bit-plane by bit-plane:

```
p0 = (x + y) & 1
p1 = y & 1
p2 = x & 1
maskValue(x, y, bits, id) =
    for b in 0..bits-1:
        bit = ((id >> (b % 3)) & 1) ? p[b % 3] : 0
        value |= bit << b
```

For 3- and 4-bit cells this yields 8 distinct masks; for 1- and 2-bit cells it
yields 2 and 4 distinct masks, and the encoder only considers that distinct
subset (`id < 2^min(bits, 3)`). All 8 ids remain legal to read. Apply
`masked = symbol XOR maskValue`, unmask with the same XOR. The mask id is in
format information, so the decoder does not search.

**Selection.** The encoder tries all 8 masks and scores the final cell values
(not the colours) with a readability penalty:

1. runs of equal symbol value, horizontal and vertical, length ≥ 2:
   `penalty += 3 + (runLength - 2)`;
2. 2×2 blocks of equal symbol value: `penalty += 3` per block;
3. global imbalance: `penalty += floor((maxCount - minCount) * 10 / K)`.

Pick the lowest penalty; ties go to the lower id. This is deterministic and
cheap (8 passes over at most a few thousand cells). It has no effect on
correctness, only on symbol readability and print uniformity.

### 4.5 Erasure-aware decoding and confidence

The calibration bar makes palette classification a **measurement**, not a
search. For each payload cell, sample RGB and compute the two nearest palette
entries `d1 <= d2`:

```
confidence = d2 / (d1 + 1)
```

Distances are Euclidean in sRGB, channels 0–255.

Mark the cell **erased** when any of:

- `confidence < 1.6` (the two palette entries are too close);
- `d1 > 0.35 * paletteSpread`, where `paletteSpread` is the RMS distance of the
  palette entries from their mean;
- the 5 sub-samples (centre plus four offsets at ±0.18 cell) have luma range
  greater than half the local cell contrast.

Thresholds are starting points to calibrate on the test corpus, not physics.

Erasures are propagated to **bytes**: each codeword byte covers `8/bits` cells
(for 1, 2, 4 bits/cell; fractional for 3 bits). A byte is erased if any cell that
contributes a bit to it is erased. This can over-erase when one bad cell touches
two bytes, but it never under-erases.

The decoder then decodes each block with errors-and-erasures Berlekamp–Massey:

1. build the erasure locator `Λ_e(x) = Π (1 - x X_i)` for erased positions;
2. run BM on the modified syndrome to find `Λ(x)`;
3. Chien search and Forney as in `rsDecodeBlock`;
4. if `2*errors + erasures > E`, fail that block.

`rsDecodeBlock(received, ecCount, erasures = [])` in this repository already
takes the optional erasure list and implements steps 1–4, so v2 reuses it as-is.
The default empty list keeps every v0.1 call site on the errors-only path.

**Retry order.** Decode with erasures first. If a block fails, retry it treating
low-confidence cells as their nearest palette value (errors instead of erasures),
because erasures and errors consume the parity budget differently and a wrong
"erased" flag is common on clean but low-contrast prints. If that fails, fail
the symbol with the block and erasure count in the reason. Do not brute-force
alternative palette assignments; that turns a correctable symbol into an
unbounded search.

---

## 5. Calibration bar

### 5.1 Placement and size

The bar is a row of `N = 2^bits` swatches in the **bottom ring band**, centred
between the BL and BR finders. Each swatch is exactly one cell wide and one cell
tall. The bar span is `N + 2` cells; with the mandatory one-cell gaps after each
finder, it occupies `N + 4` cells between the finders:

```
BL arm | gap | guard | swatch 0 | ... | swatch N-1 | guard | gap | BR block
  3    |  1  |   1   |     N cells             |   1   |  1  |    3
```

At V1 (`C = 20`, `W = 26`) the span between the finders is `W - 6 = 20` cells.
At 16 colours the bar and its gaps consume `16 + 4 = 20`, leaving no timing
cells on the bottom side. At 8 colours they consume 12, leaving 8 timing cells;
at 2 colours they consume 6, leaving 14. The bar never forces a larger version
by itself, and the other three sides still time a 16-colour V1 symbol. When
`N < 16`, the spare cells are checkerboard timing, split evenly left and right;
the bar stays centred.

The two **white guards** are the binary framing. The finder arms and the quiet
zone outside them are the outer frame. The decoder does not segment the bar by
colour: it computes the span from `C`, `N` and the finder positions, samples the
expected centres, and validates that the guard cells are white. If a guard is
not white, the bar may be shifted or damaged; the decoder lowers confidence and
uses the fallback path.

`N` comes from format `colourDepth`. If format information is unreadable, the
bar is also unusable as a bootstrap (the decoder does not know how many swatches
to expect); the symbol fails at format, not at palette.

### 5.2 Swatch order

Swatches are in **palette index order**: swatch `i` is the RGB value the encoder
uses for symbol value `i`, left to right. This includes reference palettes,
preset palettes and custom palettes. The order is not sorted by luminance, hue
or popularity; index order is the only order that makes the bar a direct lookup
table for `nearestPaletteIndex`.

For the existing `LATTICE_PALETTES` and `LATTICE_PALETTE_PRESETS`, index order is
already defined by the arrays. For a custom palette, the caller's array order is
the index order. No new palette metadata is needed.

### 5.3 Sampling and colour correction

The bar is sampled **after** the homography is fitted (section 6.3), using the
same projective mapping as the payload. Each swatch is sampled at its centre
with a 5-point kernel (centre plus four points at ±0.2 cell) and averaged into
`O_i`.

The decoder does not need the encoder's palette to classify. The bar **is** the
palette: whichever observed swatch is nearest to a payload cell is that cell's
symbol value. Index order is enough. This is what makes custom palettes
first-class and removes `withPaletteOverride` from the normal path.

When the decoder does know the reference palette `P_i` (Rugged, or a named
preset), it additionally fits a 3×3 matrix `M` and offset `b`:

```
P_i ≈ M * O_i + b
```

- `N = 2`: per-channel gain and offset from the two swatches; no cross-channel
  terms.
- `N >= 4`: regularised least squares toward identity, so a poor swatch set
  cannot overfit.

Apply `M` and `b` to every payload sample before `nearestPaletteIndex`. That
corrects for light falling differently on the bar and the payload and gives a
common metric for the confidence test. For a custom palette the decoder has no
`P_i`, so it skips the fit and classifies directly against `O_i`. All distances
in this section are Euclidean in sRGB, channels 0–255.

### 5.4 Fallback when the bar is damaged

The decoder records each swatch's sample variance and flags it unreliable when
the 5-point luma range exceeds half the swatch's mean contrast.

1. **All `N` reliable:** primary path above.
2. **1–2 unreliable, reference palette known:** fit from the reliable swatches
   and substitute the missing `P_i` from the reference table. Mark cells
   classified as a substituted index at lower confidence, so a close call
   becomes an erasure.
3. **1–2 unreliable, custom palette:** seed `adaptiveClassifySymbols` with the
   reliable `O_i` plus one free centroid per missing index, and let it classify
   the payload. Cells below the confidence margin become erasures.
4. **3 or more unreliable, or fewer than `N/2` reliable:** fail with
   `palette_unknown` unless the caller supplied an explicit palette
   (`withPaletteOverride`), in which case use it and ignore the bar.
5. **Bar cropped entirely:** same as case 4. A v2 symbol without its bar is not a
   v2 symbol; do not guess 16 colours from the payload.

The fallback is deliberately conservative. A wrong palette can produce a
valid-looking RS codeword only with negligible probability, but it wastes time
and obscures the real failure. Reporting `palette_unknown` is more useful than
returning a wrong string after five retries.

---

## 6. Geometry pipeline

### 6.1 Stage order

Every stage runs in this order, and each stage may only use the output of the
stages before it:

| # | Stage | Input | Output | On failure |
| --- | --- | --- | --- | --- |
| 1 | binarise | luma | black/white bitmap | `resolution` |
| 2 | finders | bitmap | 4 finder corners, orientation | `no_finders` |
| 3 | coarse homography | 4 corners | `H` over the unit square | `degenerate_frame` |
| 4 | timing | luma + `H` | `R`, `C`, `H` at cell scale | `timing_disagree` |
| 5 | alignment | luma + `H` | refined `H` | warning only |
| 6 | format | luma + `H` | depth, EC, mask, field | `format_unreadable` |
| 7 | calibration | RGB + `H` | observed palette + colour fit | `palette_unknown` |
| 8 | payload | RGB + `H` + palette | symbols → codewords | `rs_fail` |

Stages 1–6 are luma only. A colour decision never runs before the format word
has been decoded. That is the failure-domain rule from section 1, expressed as
an execution order.

### 6.2 Finder detection

1. Convert to luma with BT.601 (`0.299 R + 0.587 G + 0.114 B`), blur with a 3×3
   box, and threshold with Otsu. If the two class means are closer than 40/255,
   retry with a local mean threshold over a 15×15 window. If still flat, fail
   `resolution`.
2. Label 8-connected black components.
3. A component is a **finder candidate** when its bounding box is roughly square
   (aspect 0.6–1.6), its side is at least 8 px, and its fill is one of:
   - **L**: 0.35–0.70 (ideal 5/9 = 0.556);
   - **solid**: at least 0.85 (ideal 1.0).
4. Keep the largest consistent set of exactly one solid and three L
   components. Scale is `p = solidSide / 3`; the three L sides must be within
   ±25% of the solid side. If several sets qualify, prefer the one with the
   largest total area and the smallest side spread.
5. Read chirality from the empty corner of each L bounding box:

   | Empty corner | Finder |
   | --- | --- |
   | bottom-right | TL |
   | bottom-left | TR |
   | top-right | BL |

   The solid block is BR. Any other arrangement is rejected as mirrored or
   rotated; a caller-enabled mirror retry flips the bitmap horizontally once and
   runs the same test.
6. Refine each corner: take the component boundary pixels on the two outer
   edges, fit each edge by total least squares, and intersect the lines. For TL
   the outer edges are the top and left edges of the L; for BR they are the
   bottom and right edges of the solid block. The four intersections are the
   corner points.

No colour, no pip, no contour is involved. A monochrome photocopy reaches this
point with the same result as the original.

### 6.3 Homography, timing and grid size

Fit an initial homography `H` with a normalised DLT from the four corner points
to the unit square. `H` is valid only if all four points are finite, the
quadrilateral is convex, and its area is at least 100 px².

Timing uses the ring, not the payload. The bottom side is excluded from the
count because the calibration bar's span depends on `bits`, which is not known
until the format word is decoded. Sample the top and the two vertical sides
between their finder corners at 1024 equidistant points and binarise with the
midpoint of the 10th and 90th percentile. Then:

1. Autocorrelate each profile to get the cell pitch `p_side`; estimate
   `N_side = round(sideLength / p_side)`.
2. Search `N_side ± 2` and, for each candidate, sample the ring cell centres
   through `H` and score agreement with the expected ring pattern:
   - finder arms black, the cell after each arm white;
   - checkerboard `(x + y) % 2`;
   - format cells are not used by timing.
3. The best candidate must reach ≥85% agreement on the top and both vertical
   sides. The top gives `C`; left and right must give the same `R`. A one-cell
   disagreement is a fail, not a vote.
4. Set `R = verticalCount - 6` and `C = topCount - 6`.

The bottom side is still checked for the finder arms, the white gaps and the
quiet zone, but it does not vote on the count.

`H` is then rescaled from the unit square to cell coordinates `(0..C+6, 0..R+6)`.
Validate the pair against section 8.2. `lenient` mode accepts an off-table pair
when `6 <= R <= 96`, `6 <= C <= 128` and `R*C <= 8192`; this keeps v0.1's
auto-fit behaviour without an unbounded search.

Finally check the quiet zone: sample a one-cell-wide band 0.5 cell outside the
symbol and require ≥80% white. A failed quiet zone is `no_quiet_zone`; it catches
false positives on textured backgrounds before any colour work.

### 6.4 Alignment refinement

Predict the alignment centre at payload cell
`(floor((R-1)/2), floor((C-1)/2))`. Search `dx, dy` in `[-0.7, +0.7]` cell in
0.05-cell steps and score the 3×3 bullseye by sampling its nine cell centres.
The best offset refines the point; fit a parabola through the three best scores
in each axis for a sub-step estimate.

Refit `H` by least squares over five correspondences (the four finder corners
plus the alignment centre). If the best score is below 0.75, keep the four-point
`H` and continue with an `alignment_missing` warning. Alignment improves
residual error; it never gates the decode.

### 6.5 Projective sampling

Map every kept cell centre `(x + 0.5, y + 0.5)` through `H` and sample bilinear
RGB at:

- the centre;
- four points at `(±0.2, 0)` and `(0, ±0.2)` cell, if the local cell pitch is at
  least 4 px;
- three points (centre plus two along the minor axis) at 2.5–4 px/cell;
- the centre only below 2.5 px/cell; below 2.0 px/cell the symbol fails
  `resolution`.

Sort the samples by luma and average the middle three (or the middle one at the
lowest density). Record the luma range. This is the per-cell variance used for
erasure marking in section 4.5.

Format cells are sampled the same way but only their luma is classified
(`black = 1`, `white = 0`). Calibration swatches use the same kernel at ±0.2
cell and average all five samples. No gamma conversion is applied; the whole
pipeline stays in sRGB, matching the existing `nearestPaletteIndex` metric.

Cells outside the field mask, the nine alignment cells and the `L x L` plaque
are never sampled. The mask is derived from `R`, `C` and the format word before
this stage (section 2.4), so a shaped symbol does not cost a search or a
per-cell decision here.

---

## 7. Profiles

A profile is **encoder policy and a QA label, not a field**. Both profiles emit
the same skeleton, the same format word and the same payload layout. A decoder
cannot tell which profile produced a symbol, and does not need to.

### 7.1 Rugged

| Setting | Value |
| --- | --- |
| module style | square |
| field | `rect` only |
| colour depth | 1–2 bits (2 or 4 colours) |
| EC level | Q or H |
| logo | none; plaque left as checkerboard |
| cell style | solid squares only |
| palette | reference `LATTICE_PALETTES`, or a custom palette passing 7.4 |
| calibration bar | mandatory |
| quiet zone | ≥ 1 cell |

**Promises.**

1. Detection, timing and format decode work on a **1-bit monochrome copy** of the
   symbol. The skeleton is black/white; the calibration bar collapses to greys
   but is not on the detection path.
2. A 2-colour payload decodes from that copy if the cells resolve. A 4-colour
   payload is *not* promised after colour loss; it fails `palette_unknown`
   instead of guessing.
3. No caller palette is needed. The calibration bar is the palette.
4. Q/H parity corrects errors and erasures up to `2*errors + erasures <= E` per
   block.
5. Printed at ≥ 3 px/cell (recommended ≥ 4) with a 1-cell quiet zone.

**Not promised:** shaped fields, logos, 8/16 colours, rounded or inset cells,
mirrored input by default.

### 7.2 Studio

| Setting | Value |
| --- | --- |
| geometry | square, hex or triangle **module style** (same rectangular cell grid) |
| field | any 3…12-gon, or circle |
| colour depth | 3–4 bits (8 or 16 colours) |
| EC level | any; the reliability promise applies at Q/H only |
| logo | plaque (section 2.2) when `field = rect` |
| cell style | solid, rounded or inset, with ≥ 60% centre coverage |
| palette | custom allowed, subject to 7.4 |
| calibration bar | mandatory |
| quiet zone | ≥ 1 cell |

**Promises.**

1. The skeleton is identical to Rugged, so finder detection, timing, format
   decode and calibration have the same behaviour. A shaped outline never
   changes a finder, a timing edge, the format band or the bar.
2. Logo cells are reserved; artwork costs capacity, never errors. The decoder
   does not need the artwork or a mask from the caller.
3. A shaped field is a declared clip mask. There is no contour search, no
   chevron detection and no ±2-side sweep.
4. Errors and erasures are handled exactly as in section 4.5.

**Not promised.**

1. 16 colours under uncontrolled or mixed lighting. Studio is cosmetic-first;
   use Q/H and the bar, and do not treat 16 colours as an archive format.
2. Shaped fields with a logo. v2.0 does not combine them.
3. Full rectangular capacity for shaped fields; section 8.6 prices the loss.
4. Pips, two-tone cells, dark backgrounds, gradients, or tinted skeleton ink.
   These break nearest-palette classification or centre sampling.

### 7.3 Logo and style limits

- The plaque is `L x L` cells at the top-right of the payload, with `L` derived
  from `min(R, C)` (section 2.2). It is white checkerboard in Rugged and artwork
  in Studio. It never overlaps the alignment pattern or a finder.
- Studio artwork must stay inside the plaque and must not touch the separator
  band. The decoder skips the plaque without inspecting it.
- A logo on a shaped field is not expressible in v2.0. Adding a logo-size field
  or a plaque-position field is a v2.1 format change, not a renderer option.
- Cell styles may change the outline inside a cell. At least 60% of the cell
  area at the centre must be the palette colour, and no chromatic ink may leave
  the cell. Pips, dual-tone cells and inverted (light-on-dark) cells are
  excluded because they change the sampled value.
- The calibration bar and quiet zone are mandatory in both profiles. Removing
  either is not a profile variant; it is a different, unsupported symbol.

### 7.4 Palette validity

The encoder rejects a custom palette when any pair of entries is closer than:

| Depth | Minimum CIEDE2000 ΔE00 |
| --- | --- |
| 2 or 4 colours | 15 |
| 8 or 16 colours | 22 |

These are starting thresholds to calibrate on the print corpus, not physics.
For the Rugged 2-colour promise, the two entries must also differ in luma by at
least 40/255, otherwise the monochrome path cannot separate them.

---

## 8. Capacity

### 8.1 Formula

For a rectangular field:

```
K = R*C - 9 - L*L
```

For a shaped field, `K = v2FieldCellCount(R, C, field) - 9` (no plaque). Then:

```
T = floor(K * bits / 8)          total codewords
B = max(1, ceil(T / 255))        RS blocks
E = max(4, ceil(T * ratio / B))  parity per block
D = T - B * E                    data codewords
payload bytes = D - 5            after the 5-byte payload header
```

Any bits that do not fill a whole byte are filler. The numbers below are
**stored payload bytes**, before optional compression, at EC M.

### 8.2 Version table

| Geometry | v | R | C | Cells | Plaque | K (rect) |
| --- | --- | --- | --- | --- | --- | --- |
| square / hex | 1 | 10 | 20 | 200 | 9 | 182 |
| square / hex | 2 | 14 | 28 | 392 | 25 | 358 |
| square / hex | 3 | 18 | 36 | 648 | 49 | 590 |
| triangle preset | 1 | 8 | 32 | 256 | 9 | 238 |
| triangle preset | 2 | 12 | 48 | 576 | 25 | 542 |
| triangle preset | 3 | 16 | 64 | 1024 | 25 | 990 |

The triangle rows are wider, shorter presets for the triangular module style.
Capacity depends only on `R`, `C` and `field`; the module style itself costs
nothing.

### 8.3 Capacity at EC M

Square/hex preset, rect field, usable payload bytes:

| Version | 2 colours | 4 colours | 8 colours | 16 colours |
| --- | --- | --- | --- | --- |
| 1 | **13** (v0.1 0) | **34** (12) | **54** (37) | **75** (62) |
| 2 | **33** (11) | **73** (60) | **112** (109) | **152** (158) |
| 3 | **59** (43) | **124** (124) | **189** (205) | **254** (256) |

Triangle preset, rect field, usable payload bytes:

| Version | 2 colours | 4 colours | 8 colours | 16 colours |
| --- | --- | --- | --- | --- |
| 1 | **20** (v0.1 0) | **46** (26) | **73** (58) | **99** (90) |
| 2 | **53** (34) | **113** (106) | **173** (178) | **232** (220) |
| 3 | **103** (90) | **212** (217) | **320** (316) | **430** (442) |

Numbers in parentheses are v0.1 at the same grid, EC M, after its 8-byte header.

### 8.4 Tight v1

At v1, 2 colours:

| EC | Payload bytes |
| --- | --- |
| L | 13 |
| M | 13 |
| Q | 13 |
| H | 11 |

Five of those bytes are the payload header, so v1 at 2 colours carries 8 bytes
of actual data at L/M/Q and 6 at H. That is an ID or serial-number symbol, not a
URL symbol. Compression may help a short repeated string, but the encoder should
prefer v2 for any text. The reason v1 is usable at all is the ratio-based parity:
v0.1's fixed 30 bytes made 2-colour v1 impossible. The reason it stays tight is
the 5-byte header and the reserved alignment/plaque cells.

### 8.5 Why some v2 capacities are lower

The largest regression is v3, 8 colours, rect: 189 bytes against v0.1's 205.
The 8-colour triangle v2 is also 5 bytes down (173 against 178), and the
16-colour rect v2 is 6 down (152 against 158). The causes are the same. For
v3/8-colour rect:

- alignment + plaque reserve 58 cells = 21.75 bytes at 3 bits/cell;
- the payload header shrinks by 3 bytes;
- ratio parity gives 27 bytes instead of 30, saving 3 bytes.

Net: about −16 bytes at v3/8-colour. At 16 colours the same 58 cells cost 29
bytes, but the two blocks save 24 parity bytes instead of 3, so v3 lands at 254
against 256 — essentially neutral. This is the honest trade: reserved skeleton
space costs more at low bit depth, ratio parity wins more at high bit depth.

### 8.6 Shaped-field cost

Measured with the `fieldShape` predicate on the v1 10×20 cell grid (v2
convention):

| Field | Kept cells | Share | 8-colour M payload |
| --- | --- | --- | --- |
| rect | 200 | 100% | 54 B |
| 8-gon | 164 | 82% | — |
| circle | 160 | 80% | 44 B |
| 6-gon | 136 | 68% | 36 B |
| 5-gon | 118 | 59% | — |
| 3-gon | 76 | 38% | 16 B |

A circle costs about **20%** of payload cells, a hexagon about **32%**, a
triangular field about **62–68%**. On the wider 8×32 triangle preset the same
predicate keeps 82 of 256 cells (32%) for a 3-gon. Shaped Studio symbols are
therefore a capacity feature, not a free style.

### 8.7 Off-table grids

The formula runs on the measured `R` and `C`; the table is a floor, not a cap.
An auto-fitting encoder may choose any `R x C` that fits the payload, subject to
the lenient limits in section 6.3. Off-table grids get no separate version
number; they are identified by their actual timing counts.

### 8.8 What the numbers exclude

- ring, format and separator cells (skeleton);
- quiet zone;
- calibration bar cells (they sit in the ring);
- shaped-field cells outside the mask;
- the 9 alignment cells and the `L x L` plaque;
- any partial byte at the end.

Compression is separate: `compressPayload` is applied before sizing and its flag
lives in the payload header, so a compressed symbol can carry more original text
than the table shows. The encoder should emit compressed bytes only when they
are shorter than the original.

---

## 9. Migration

### 9.1 Clean break

v2 shares no bitstream with v0.1: no compatibility flag, no dual header, no
magic. The skeletons are physically different, so the entry point can decide
before decoding any payload.

Decoder order:

1. Try the v2 finder quadruple (three L brackets, one solid block, no pips). If
   it is valid and the format word decodes, continue with v2.
2. If no v2 skeleton is present and legacy support is enabled, call the existing
   `decodeLatticeFrame` (hex → square → triangle, skew ±20°, quarter turns).
3. Never feed a v2 symbol to `decodeLattice`, and never feed a v0.1 symbol to
   the v2 decoder.

The reason is structural. v0.1's `MAGIC` lives inside RS-protected data, so a v2
decoder would have to decode the payload before it knows the format — exactly
the coupling v2 removes.

### 9.2 Version flag and lenient mode

`formatVersion = 1` is the only v2.0 value. v0.1 has no format band, so there is
no shared version flag to test. Two decoder modes:

- **strict** (default): only the canonical `(R, C)` table in section 8.2.
- **lenient**: off-table `(R, C)` with `6 <= R <= 96`, `6 <= C <= 128` and
  `R*C <= 8192`; same format, RS and reporting rules.

Both modes reject `formatVersion = 0` as `unsupported_format`.

### 9.3 Gallery and site

- The existing gallery `PRESETS` are v0.1. Keep them and keep the v0.1 decoder
  path; do not regenerate their SVGs, because that would change bytes that
  existing links and tests pin.
- Add a separate v2 preset set and gallery section. Do not relabel v0.1 symbols
  as v2.
- The site's spec tables gain a v2 section using section 8. The v0.1 tables stay
  in place, labelled as v0.1.
- `README.md` remains the v0.1 technical document. Add a link to this file at the
  top rather than rewriting v0.1 behaviour as if v2 had shipped.

### 9.4 Code reuse and conflicts

| Existing | v2 use |
| --- | --- |
| `rsEncodeBlock` | reuse as-is |
| `rsDecodeBlock` | reuse; already accepts an optional erasure list |
| `compressPayload` / `decompressPayload` | reuse as-is |
| `crc16` | reuse as-is |
| `getSpatialPermutation` | reuse, but freeze the algorithm and add golden vectors |
| `fieldShape` | reuse |
| `fieldCellCount` | **do not reuse** for v2 shaped masks; its geometry-specific centre conventions differ |
| `LATTICE_PALETTES` / presets | reuse |
| `packItems` / `parseItems` | reuse |
| `encodeLatticePayload` / `decodeLattice` / `parseLatticeHeader` | **do not use** (8-byte header, `MAGIC`) |
| `rsBlockLayout` | **do not use** (layout derived from `dataLength`) |
| `renderCornerLFindersSvg` / `locateCornerLFrame` | **do not use** (finder pips) |
| `renderPolygonViewfindersSvg` / `locateShapedContour` / `timingTickScale` | **do not use** (shape is a mask, not a finder) |
| `latticeCapacity` | **do not use** (`EC_BYTES`, `HEADER_BYTES` are v0.1) |
| dual channel, interstitial pockets | **not in v2** |

New code required: the extended Golay codec and syndrome table, a v2 format
writer/reader, a v2 layout and renderer, the calibration-bar sampler and colour
fit, the v2 finder detector, and the cell-to-byte erasure mapper.

Specific conflicts to keep visible:

- `rsDecodeBlock` throws on an uncorrectable block rather than returning a
  failure value. The v2 block loop must translate that throw into `rs_fail` and
  keep going, or one bad block aborts the whole symbol report.
- `latticeCapacity` subtracts fixed `EC_BYTES` and `HEADER_BYTES`. v2 capacity
  must come from a new function with `(R, C, bits, field, plaque)` inputs.
- `renderCornerLFindersSvg` puts a chromatic pip in every elbow and
  `locateCornerLFrame` requires it. The v2 detector must be new, not a flag on
  the old one.
- `hexFieldMask`, `squareFieldMask` and `triangleFieldMask` use geometry-specific
  centre conventions. v2 uses one cell-grid convention for all module styles
  (section 2.4); do not reuse those functions for the v2 mask.
- `getSpatialPermutation(K)` is keyed only by `K` and is now on the data path.
  Any future change breaks both v2 encode and decode; freeze it.
- `bytesToSymbols` / `symbolsToBytes` packing must stay MSB-first. If they are
  not exported, extract them into a shared module rather than duplicating the
  bit order.

### 9.5 User-visible break

- v0.1 decoders cannot read v2, and v2 decoders cannot read v0.1 unless the app
  ships both paths. The UI must say which decoder handles which symbol.
- Studio v2 shaped symbols look different: a black rectangular skeleton with a
  coloured shape inside, no outline chevrons. Present this as a product change,
  not a rendering bug.
- Export names should distinguish the families (for example `cosmac-v2-…`) so
  mixed galleries and downloads cannot be confused.
- Add `encodeV2` / `decodeV2` rather than silently changing the meaning of the
  existing `encodeLatticeBarcode` options. A `format: 'v2'` option is acceptable
  if it is explicit.

### 9.6 Test plan required before v2 ships

- Golay: encode/decode all 4096 data words; inject every weight-1..3 error
  pattern; verify weight-4 patterns are rejected, not mis-corrected.
- Round-trip: every version, module style, field, depth, EC level, profile,
  with/without plaque artwork, reference and custom palettes.
- Synthetic capture: perspective ±20°, 90/180/270° rotations, blur, JPEG q40,
  exposure and colour cast, 1-bit photocopy, 2.5 px/cell.
- Erasure injection: 1..E erasures, mixed errors and erasures, verify the retry
  path and the `2e + f <= E` boundary.
- Negative: mirror, cropped bar, wrong depth, format-copy conflict, off-table
  out of range, textured background.
- The existing v0.1 tests must keep passing; the legacy path must not change.

---

## 10. Decoder, failure modes, open questions

### 10.1 Pseudocode

```
decodeV2(rgba, width, height, opts):
  luma = BT601(rgba)
  bin  = otsuOrLocal(luma)
  f    = findFinders(bin)                  // 3 L + 1 solid
  if !f: return fail('no_finders')
  H    = dlt(f.corners, unitSquare)
  if !H: return fail('degenerate_frame')
  t    = timingScore(luma, H)              // top + vertical sides, N ± 2
  if !t: return fail('timing_disagree')
  R, C = t.rows - 6, t.cols - 6
  if !legalGrid(R, C, opts.lenient): return fail('bad_grid')
  H    = rescale(H, C + 6, R + 6)
  H    = refineAlignment(luma, H, R, C)    // warning if score < 0.75
  fmt  = sampleFormat(luma, H, R, C)
  a    = golayDecode(fmt.a)
  b    = golayDecode(fmt.b)
  if !a && !b: return fail('format_unreadable')
  if a && b && a != b: return fail('format_conflict')
  fw   = a || b
  if fw.formatVersion != 1: return fail('unsupported_format')
  keep = keptMask(R, C, fw.field) - alignment - plaque
  bar  = sampleBar(rgba, H, C, fw.bits)
  pal  = calibrate(bar, fw.bits, opts.palette)
  if !pal: return fail('palette_unknown')
  cells = sampleCells(rgba, H, R, C, keep, pal)
  syms  = classify(cells, pal)
  bytes = deinterleave(unmask(desymbol(syms, fw.bits), fw.maskId))
  data  = rsDecodeBlocks(bytes, R, C, fw.bits, fw.ec, cells.erased)
  if !data: return fail('rs_fail')
  hdr   = parsePayloadHeader(data)
  if !hdr || hdr.version != 2: return fail('payload_header')
  body  = data[5 .. 5 + hdr.storedLength]
  if crc16(body) != hdr.crc: return fail('crc')
  payload = hdr.compressed ? decompress(body) : body
  return ok(parseItems(payload) || decodeUtf8(payload), warnings)
```

`rsDecodeBlocks` derives `B`, `E` and `D` from `(R, C, bits, ec)` before reading
a codeword (section 4.2), so this path never depends on a length written in the
symbol.

### 10.2 Failure modes

| Reason | Stage | Meaning | Action |
| --- | --- | --- | --- |
| `resolution` | 1/5 | cell pitch below 2 px or flat threshold | rescan closer |
| `no_finders` | 2 | no consistent 3 L + 1 solid set | optional mirror retry |
| `no_quiet_zone` | 4 | < 80% white at 0.5 cell outside | reject false positive |
| `degenerate_frame` | 3 | collinear or non-convex quad | reject |
| `timing_disagree` | 4 | sides disagree or < 85% ring agreement | reject, never guess `R,C` |
| `bad_grid` | 4 | outside strict/lenient bounds | reject |
| `format_unreadable` | 6 | both Golay copies fail | reject |
| `format_conflict` | 6 | copies decode but disagree | reject |
| `unsupported_format` | 6 | `formatVersion != 1` | reject |
| `palette_unknown` | 7 | bar damaged, < N/2 reliable | reject unless caller override |
| `rs_fail` | 8 | block uncorrectable | report block and erasure count |
| `payload_header` | 8 | bad version or flags | reject |
| `crc` | 8 | CRC mismatch | reject (RS false accept or wrong palette) |
| `decompress` | 8 | corrupt LZSS stream | reject |
| `alignment_missing` | 5 | warning only | continue with 4-point `H` |
| `low_confidence` | 4.5/7 | warning only | cells were erased or substituted |

### 10.3 Open questions

1. **Golay codec provenance.** The `(24,12,8)` construction and 4096-entry
   syndrome table are new code. They need cross-checking against a reference
   implementation and exhaustive weight-1..3 tests before they are trusted.
2. **Erasure propagation at 3 bits/cell.** A cell contributes bits to two
   neighbouring bytes when `8 / bits` is fractional, so the "any contributing
   cell erases the byte" rule over-erases. Measure whether mapping a 3-bit cell
   only to the first byte it touches is safe, or whether the 3-bit path needs a
   bit-level erasure model.
3. **Logo size.** The formula gives 3×3, 5×5 and 7×7 cells. Is 3×3 enough for a
   real brand at v1/v2? If not, v2.1 needs a logo-size field rather than a bigger
   fixed plaque that taxes every Rugged symbol.
4. **Calibration bar at v1/16 colours.** The bar uses the entire 18-cell bottom
   span with no slack, so the guards sit next to the finders. Print/scan tests
   should confirm the guards stay white; otherwise widen v1 or split the bar
   across two sides in v2.1.
5. **Palette thresholds.** ΔE00 15/22 and the 40/255 luma floor are guesses until
   measured on the print corpus. Too tight rejects usable palettes; too loose
   produces erasures and `rs_fail`.
6. **Mirror support.** Default off. A horizontal flip is cheap but doubles the
   false-positive surface; decide whether the public decoder retries
   automatically or only on request.
7. **Off-table limits.** `96 × 128` and 8192 cells are starting bounds. Measure
   decode time and memory before shipping lenient mode.
8. **1-bit depth.** Keep 2-colour symbols for IDs, or require 2 bits minimum to
   simplify the format matrix? Keeping it is cheap, but it doubles the profile
   cases to test.
9. **Colour metric.** sRGB Euclidean matches existing code and is cheap. CIELAB
   or ΔE00 may improve 16-colour margins but adds conversion and test load.
10. **Second alignment pattern.** One centre pattern is enough for the table
    versions? If V4/V5 off-table symbols show residual error, quarter-point
    patterns are an additive change at 9 cells each.
11. **Shaped field + logo.** Not expressible in v2.0. Needs a plaque position or
    a "keep plaque inside every shape" rule, both of which are format changes.
12. **Compression benefit.** The baked LZSS dictionary is URL-oriented; measure
    whether v2 payloads actually shrink before advertising a compressed
    capacity.
13. **BR adjacency.** The 3×3 solid at BR has no white notch at its inner corner,
    unlike the Ls, so the last format cells and the last payload cell sit next
    to it. Print/scan tests should measure format-copy errors and payload
    erasures there. If they matter, either replace BR with an 8/9 block (white
    inner corner) or start format Copy B away from BR. Both are layout changes,
    not renderer tweaks.

### 10.4 Deliberately out of scope for v2.0

- quarter-point alignment patterns;
- a third format copy for very large symbols;
- logo size or position fields;
- dual-channel (pip) payloads;
- interstitial pockets;
- non-rectangular skeleton or footprint;
- multi-frame or animated symbols.

Any of these can be added without moving a finder, changing the timing ring, or
invalidating the existing format word. That is the point of the split.

