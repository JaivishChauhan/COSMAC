/**
 * Zero-dependency LZSS + static dictionary payload compressor for COSMAC.
 * Prepends a 256-byte dictionary of common URL, vCard, JSON, and English
 * fragments so even short strings (20-80 bytes) compress before RS encoding.
 */

const DICT_TEXT =
  'https://www.' +
  'https://' +
  'http://' +
  '.com/' +
  '.dev/' +
  '.org/' +
  '.net/' +
  '.io/' +
  'BEGIN:VCARD\nVERSION:3.0\n' +
  'END:VCARD' +
  'FN:' +
  'TEL:' +
  'EMAIL:' +
  'ORG:' +
  'URL:' +
  '{"' +
  '":"' +
  '","' +
  '"}' +
  'true' +
  'false' +
  'null' +
  'the ' +
  'and ' +
  'for ' +
  'with ' +
  'from ' +
  'that ' +
  'this ' +
  'items/' +
  '?utm_' +
  '&' +
  '=' +
  '0123456789' +
  '          ';

const BAKED_DICT = new TextEncoder().encode(DICT_TEXT).slice(0, 256);
const DICT_LEN = BAKED_DICT.length;
const WINDOW_SIZE = 4096;
const MIN_MATCH = 3;
const MAX_MATCH = 18;

/**
 * Compresses `raw` using LZSS with a baked static dictionary.
 * Returns `{ data: raw, compressed: false }` whenever compression does not
 * strictly reduce byte length.
 */
export function compressPayload(raw: Uint8Array): {
  readonly data: Uint8Array;
  readonly compressed: boolean;
} {
  if (raw.length < 6) return { data: raw, compressed: false };

  const buf = new Uint8Array(DICT_LEN + raw.length);
  buf.set(BAKED_DICT, 0);
  buf.set(raw, DICT_LEN);

  const out: number[] = [];
  let pos = DICT_LEN;
  const end = buf.length;

  while (pos < end) {
    const flagIndex = out.length;
    out.push(0);
    let flags = 0;

    for (let bit = 0; bit < 8 && pos < end; bit++) {
      const searchStart = Math.max(0, pos - WINDOW_SIZE);
      let bestLen = 0;
      let bestDist = 0;
      const maxLen = Math.min(MAX_MATCH, end - pos);

      if (maxLen >= MIN_MATCH) {
        const b0 = buf[pos];
        const b1 = buf[pos + 1];
        const b2 = buf[pos + 2];
        for (let cand = pos - 1; cand >= searchStart; cand--) {
          if (buf[cand] !== b0 || buf[cand + 1] !== b1 || buf[cand + 2] !== b2) continue;
          let len = 3;
          while (len < maxLen && buf[cand + len] === buf[pos + len]) len++;
          if (len > bestLen) {
            bestLen = len;
            bestDist = pos - cand;
            if (bestLen === maxLen) break;
          }
        }
      }

      if (bestLen >= MIN_MATCH && bestDist >= 1 && bestDist <= WINDOW_SIZE) {
        flags |= 1 << bit;
        const encodedDist = bestDist - 1;
        const encodedLen = bestLen - MIN_MATCH;
        out.push(encodedDist & 0xff, ((encodedDist >> 8) & 0x0f) | ((encodedLen & 0x0f) << 4));
        pos += bestLen;
      } else {
        out.push(buf[pos]);
        pos++;
      }
    }

    out[flagIndex] = flags;
    if (out.length >= raw.length) {
      return { data: raw, compressed: false };
    }
  }

  return { data: new Uint8Array(out), compressed: true };
}

/**
 * Decompresses an LZSS + baked-dictionary payload produced by `compressPayload`.
 * Returns `null` if the stream is truncated or references out-of-bounds offsets.
 */
export function decompressPayload(input: Uint8Array, maxOut = 65535): Uint8Array | null {
  const out: number[] = Array.from(BAKED_DICT);
  let i = 0;

  while (i < input.length) {
    const flags = input[i++];
    for (let bit = 0; bit < 8 && i < input.length; bit++) {
      if ((flags & (1 << bit)) === 0) {
        out.push(input[i++]);
      } else {
        if (i + 1 >= input.length) return null;
        const lo = input[i++];
        const hi = input[i++];
        const dist = (lo | ((hi & 0x0f) << 8)) + 1;
        const len = ((hi >> 4) & 0x0f) + MIN_MATCH;
        const start = out.length - dist;
        if (start < 0) return null;
        for (let k = 0; k < len; k++) {
          out.push(out[start + k]);
        }
      }
      if (out.length - DICT_LEN > maxOut) return null;
    }
  }

  return new Uint8Array(out.slice(DICT_LEN));
}
