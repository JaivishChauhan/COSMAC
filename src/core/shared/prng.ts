const permCache = new Map<number, Int32Array>();
const maskCache = new Map<number, Uint8Array>();

function imul32(a: number, b: number): number {
  return Math.imul(a, b) >>> 0;
}

function hashSeed(tag: number, len: number): number {
  let h = 0x51524658;
  for (const n of [tag, len]) {
    h = imul32((h ^ (n >>> 0)) >>> 0, 0x9e3779b1);
    h = (h ^ (h >>> 15)) >>> 0;
  }
  return h >>> 0;
}

function nextU32(state: { v: number }): number {
  state.v = (state.v + 0x9e3779b9) >>> 0;
  let z = state.v;
  z = imul32((z ^ (z >>> 16)) >>> 0, 0x85ebca6b);
  z = imul32((z ^ (z >>> 13)) >>> 0, 0xc2b2ae35);
  return (z ^ (z >>> 16)) >>> 0;
}

/**
 * Deterministic PRNG byte whitening mask (50/50 bit distribution).
 */
export function getByteWhiteningMask(byteLen: number): Uint8Array {
  let mask = maskCache.get(byteLen);
  if (!mask) {
    mask = new Uint8Array(byteLen);
    const state = { v: hashSeed(23594, byteLen) };
    for (let i = 0; i < byteLen; i++) {
      mask[i] = nextU32(state) & 0xff;
    }
    maskCache.set(byteLen, mask);
  }
  return mask;
}

/**
 * Deterministic Fisher-Yates spatial permutation for scattering symbols across the 2D grid.
 */
export function getSpatialPermutation(symbolCount: number): Int32Array {
  let perm = permCache.get(symbolCount);
  if (!perm) {
    perm = new Int32Array(symbolCount);
    for (let i = 0; i < symbolCount; i++) perm[i] = i;
    const state = { v: hashSeed(6782, symbolCount) };
    for (let i = symbolCount - 1; i > 0; i--) {
      const j = nextU32(state) % (i + 1);
      const tmp = perm[i];
      perm[i] = perm[j];
      perm[j] = tmp;
    }
    permCache.set(symbolCount, perm);
  }
  return perm;
}
