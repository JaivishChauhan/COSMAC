const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_PALETTE_KEYWORD = "cosmac-palette";
const SVG_PALETTE_ATTR = "data-cosmac-palette";
const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array, start = 0, end = bytes.length): number {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

function writeUint32BE(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = (value >>> 24) & 0xff;
  bytes[offset + 1] = (value >>> 16) & 0xff;
  bytes[offset + 2] = (value >>> 8) & 0xff;
  bytes[offset + 3] = value & 0xff;
}

function hasPngSignature(bytes: Uint8Array): boolean {
  if (bytes.length < PNG_SIGNATURE.length) return false;
  for (let i = 0; i < PNG_SIGNATURE.length; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return false;
  }
  return true;
}

function normalizePalette(raw: readonly string[] | undefined): string[] | undefined {
  if (!raw) return undefined;
  if (raw.length !== 2 && raw.length !== 4 && raw.length !== 8 && raw.length !== 16) {
    return undefined;
  }
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const clean = item.trim().toUpperCase();
    if (!HEX_COLOR_RE.test(clean) || seen.has(clean)) return undefined;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

function parsePaletteList(value: string): string[] | undefined {
  if (!value) return undefined;
  return normalizePalette(value.split(","));
}

/**
 * Attaches `data-cosmac-palette="#RRGGBB,..."` to the root `<svg>` element
 * so exported SVGs carry their exact colour-index mapping portably.
 */
export function embedPaletteInSvg(svg: string, palette: readonly string[]): string {
  const valid = normalizePalette(palette);
  if (!valid) return svg;
  const serialized = valid.join(",");
  if (svg.includes(`${SVG_PALETTE_ATTR}=`)) {
    return svg.replace(
      new RegExp(`${SVG_PALETTE_ATTR}="[^"]*"`),
      `${SVG_PALETTE_ATTR}="${serialized}"`,
    );
  }
  return svg.replace("<svg ", `<svg ${SVG_PALETTE_ATTR}="${serialized}" `);
}

/**
 * Reads and validates `data-cosmac-palette` from a COSMAC SVG string.
 */
export function extractPaletteFromSvg(svg: string): string[] | undefined {
  const match = svg.match(/data-cosmac-palette="([^"]+)"/);
  return match ? parsePaletteList(match[1]) : undefined;
}

/**
 * Inserts a standard lossless PNG `tEXt` chunk (`cosmac-palette`) right before
 * `IEND` with a valid IEEE CRC-32 so exported PNGs self-describe custom palettes
 * across devices without altering pixels.
 */
export function embedPaletteInPng(pngBytes: Uint8Array, palette: readonly string[]): Uint8Array {
  const valid = normalizePalette(palette);
  if (!valid || !hasPngSignature(pngBytes)) return pngBytes;

  const encoder = new TextEncoder();
  const keywordBytes = encoder.encode(PNG_PALETTE_KEYWORD);
  const textBytes = encoder.encode(valid.join(","));
  const dataLen = keywordBytes.length + 1 + textBytes.length;
  const chunk = new Uint8Array(4 + 4 + dataLen + 4);
  writeUint32BE(chunk, 0, dataLen);
  chunk[4] = 0x74; // 't'
  chunk[5] = 0x45; // 'E'
  chunk[6] = 0x58; // 'X'
  chunk[7] = 0x74; // 't'
  chunk.set(keywordBytes, 8);
  chunk[8 + keywordBytes.length] = 0;
  chunk.set(textBytes, 8 + keywordBytes.length + 1);
  writeUint32BE(chunk, 8 + dataLen, crc32(chunk, 4, 8 + dataLen));

  let offset = PNG_SIGNATURE.length;
  let iendOffset = -1;
  while (offset + 12 <= pngBytes.length) {
    const length = readUint32BE(pngBytes, offset);
    if (offset + 12 + length > pngBytes.length) return pngBytes;
    const isIend =
      pngBytes[offset + 4] === 0x49 &&
      pngBytes[offset + 5] === 0x45 &&
      pngBytes[offset + 6] === 0x4e &&
      pngBytes[offset + 7] === 0x44;
    if (isIend) {
      iendOffset = offset;
      break;
    }
    offset += 12 + length;
  }
  if (iendOffset < 0) return pngBytes;

  const out = new Uint8Array(pngBytes.length + chunk.length);
  out.set(pngBytes.subarray(0, iendOffset), 0);
  out.set(chunk, iendOffset);
  out.set(pngBytes.subarray(iendOffset), iendOffset + chunk.length);
  return out;
}

/**
 * Extracts and validates the `cosmac-palette` PNG `tEXt` chunk if present.
 * Bounds-checked against malformed/truncated chunk lengths.
 */
export function extractPaletteFromPng(pngBytes: Uint8Array): string[] | undefined {
  if (!hasPngSignature(pngBytes)) return undefined;
  const decoder = new TextDecoder("latin1");
  let offset = PNG_SIGNATURE.length;
  while (offset + 12 <= pngBytes.length) {
    const length = readUint32BE(pngBytes, offset);
    if (offset + 12 + length > pngBytes.length) return undefined;
    const isText =
      pngBytes[offset + 4] === 0x74 &&
      pngBytes[offset + 5] === 0x45 &&
      pngBytes[offset + 6] === 0x58 &&
      pngBytes[offset + 7] === 0x74;
    if (isText) {
      const payload = pngBytes.subarray(offset + 8, offset + 8 + length);
      const sep = payload.indexOf(0);
      if (sep > 0) {
        const keyword = decoder.decode(payload.subarray(0, sep));
        if (keyword === PNG_PALETTE_KEYWORD) {
          const text = decoder.decode(payload.subarray(sep + 1));
          return parsePaletteList(text);
        }
      }
    }
    const isIend =
      pngBytes[offset + 4] === 0x49 &&
      pngBytes[offset + 5] === 0x45 &&
      pngBytes[offset + 6] === 0x4e &&
      pngBytes[offset + 7] === 0x44;
    if (isIend) break;
    offset += 12 + length;
  }
  return undefined;
}
