import { gfMultiply } from '@/core/shared/galois';
import { rsComputeRemainder } from '@/core/shared/reed-solomon';

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x = gfMultiply(x, 2);
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfAdd(a: number, b: number): number {
  return a ^ b;
}

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function gfDiv(a: number, b: number): number {
  if (b === 0) throw new RangeError('GF division by zero');
  if (a === 0) return 0;
  return GF_EXP[(GF_LOG[a] - GF_LOG[b] + 255) % 255];
}

function polyEval(poly: Uint8Array, x: number): number {
  let y = poly[0];
  for (let i = 1; i < poly.length; i++) {
    y = gfMul(y, x) ^ poly[i];
  }
  return y;
}

function polyScale(poly: Uint8Array, x: number): Uint8Array {
  const res = new Uint8Array(poly.length);
  for (let i = 0; i < poly.length; i++) {
    res[i] = gfMul(poly[i], x);
  }
  return res;
}

function polyAdd(p: Uint8Array, q: Uint8Array): Uint8Array {
  const len = Math.max(p.length, q.length);
  const res = new Uint8Array(len);
  for (let i = 0; i < p.length; i++) {
    res[i + len - p.length] = p[i];
  }
  for (let i = 0; i < q.length; i++) {
    res[i + len - q.length] ^= q[i];
  }
  return res;
}

function polyMul(p: Uint8Array, q: Uint8Array): Uint8Array {
  const res = new Uint8Array(p.length + q.length - 1);
  for (let i = 0; i < p.length; i++) {
    for (let j = 0; j < q.length; j++) {
      res[i + j] ^= gfMul(p[i], q[j]);
    }
  }
  return res;
}

export function rsEncodeBlock(data: Uint8Array, ecCount: number): Uint8Array {
  const ec = rsComputeRemainder(data, ecCount);
  const out = new Uint8Array(data.length + ecCount);
  out.set(data, 0);
  out.set(ec, data.length);
  return out;
}

export interface RsDecodeResult {
  readonly data: Uint8Array;
  readonly errorsCorrected: number;
}

/**
 * Decodes a Reed–Solomon codeword block (data + ecCount parity bytes) over GF(2^8).
 * Uses Berlekamp–Massey, Chien search, and Forney's algorithm. Optional erasure
 * positions spend one parity byte each instead of two, so a decoder that knows
 * which cells are unreliable can correct roughly twice as much damage.
 * @throws {Error} If 2 × errors + erasures exceeds ecCount and cannot be repaired.
 */
export function rsDecodeBlock(
  received: Uint8Array,
  ecCount: number,
  erasures: readonly number[] = [],
): RsDecodeResult {
  const n = received.length;
  const k = n - ecCount;
  if (k <= 0 || n > 255) {
    throw new RangeError(`Invalid RS block length ${n} with ${ecCount} EC bytes`);
  }

  const hasErasures = erasures.length > 0;
  if (!hasErasures) {
    let hasError = false;
    const syndromes = new Uint8Array(ecCount);
    for (let i = 0; i < ecCount; i++) {
      const root = GF_EXP[i];
      let y = received[0];
      for (let j = 1; j < n; j++) {
        y = (y === 0 ? 0 : GF_EXP[GF_LOG[y] + GF_LOG[root]]) ^ received[j];
      }
      syndromes[i] = y;
      if (y !== 0) hasError = true;
    }
    if (!hasError) {
      return { data: received.slice(0, k), errorsCorrected: 0 };
    }
    return rsDecodeWithSyndromes(received, k, ecCount, syndromes, []);
  }

  const syndromes = new Uint8Array(ecCount);
  let hasError = false;
  for (let i = 0; i < ecCount; i++) {
    const root = GF_EXP[i];
    let y = received[0];
    for (let j = 1; j < n; j++) {
      y = (y === 0 ? 0 : GF_EXP[GF_LOG[y] + GF_LOG[root]]) ^ received[j];
    }
    syndromes[i] = y;
    if (y !== 0) hasError = true;
  }

  const erased: number[] = [];
  const seen = new Uint8Array(n);
  for (const pos of erasures) {
    if (Number.isInteger(pos) && pos >= 0 && pos < n && !seen[pos]) {
      seen[pos] = 1;
      erased.push(pos);
    }
  }
  if (erased.length > ecCount) {
    throw new Error('Reed–Solomon: too many erasures');
  }

  if (!hasError && erased.length === 0) {
    return { data: received.slice(0, k), errorsCorrected: 0 };
  }
  return rsDecodeWithSyndromes(received, k, ecCount, syndromes, erased);
}

function rsDecodeWithSyndromes(
  received: Uint8Array,
  k: number,
  ecCount: number,
  syndromes: Uint8Array,
  erased: readonly number[],
): RsDecodeResult {
  const n = received.length;

  // Erasure locator Γ(x) = ∏ (1 + X_i·x), X_i the erasure position's power.
  let erasureLoc = new Uint8Array([1]);
  for (const pos of erased) {
    const x = GF_EXP[(n - 1 - pos) % 255];
    const next = new Uint8Array(erasureLoc.length + 1);
    for (let i = 0; i < erasureLoc.length; i++) {
      next[i] ^= gfMul(x, erasureLoc[i]);
      next[i + 1] ^= erasureLoc[i];
    }
    erasureLoc = next;
  }

  // Forney syndromes strip the known erasures so Berlekamp–Massey only sees
  // the unknown errors.
  let fsynd = syndromes.slice();
  for (const pos of erased) {
    const x = GF_EXP[(n - 1 - pos) % 255];
    for (let j = 0; j < fsynd.length - 1; j++) {
      fsynd[j] = gfMul(fsynd[j], x) ^ fsynd[j + 1];
    }
    fsynd = fsynd.slice(0, -1);
  }

  let errLoc: Uint8Array = new Uint8Array([1]);
  let oldLoc: Uint8Array = new Uint8Array([1]);
  let fsyndHasError = false;
  for (let i = 0; i < fsynd.length; i++) {
    if (fsynd[i] !== 0) fsyndHasError = true;
  }

  if (fsyndHasError) {
    for (let i = 0; i < fsynd.length; i++) {
      let delta = fsynd[i];
      for (let j = 1; j < errLoc.length; j++) {
        delta ^= gfMul(errLoc[errLoc.length - 1 - j], fsynd[i - j]);
      }
      const nextOld = new Uint8Array(oldLoc.length + 1);
      nextOld.set(oldLoc, 0);
      oldLoc = nextOld;

      if (delta !== 0) {
        if (oldLoc.length > errLoc.length) {
          const newLoc = polyScale(oldLoc, delta);
          oldLoc = polyScale(errLoc, gfDiv(1, delta));
          errLoc = newLoc;
        }
        errLoc = polyAdd(errLoc, polyScale(oldLoc, delta));
      }
    }
  }

  let leadingZeros = 0;
  while (leadingZeros < errLoc.length && errLoc[leadingZeros] === 0) {
    leadingZeros++;
  }
  const trimmedErrors = errLoc.slice(leadingZeros);
  const numErrors = trimmedErrors.length - 1;
  if (numErrors < 0 || numErrors * 2 + erased.length > ecCount) {
    throw new Error('Reed–Solomon: uncorrectable error count');
  }

  let locator = polyMul(erasureLoc, trimmedErrors);
  let locatorLead = 0;
  while (locatorLead < locator.length && locator[locatorLead] === 0) {
    locatorLead++;
  }
  locator = locator.slice(locatorLead);
  const numErrata = locator.length - 1;
  if (numErrata === 0) {
    throw new Error('Reed–Solomon: no locator');
  }

  const errPos: number[] = [];
  for (let pos = 0; pos < n; pos++) {
    const xInv = GF_EXP[(255 - (n - 1 - pos)) % 255];
    if (polyEval(locator, xInv) === 0) {
      errPos.push(pos);
    }
  }
  if (errPos.length !== numErrata) {
    throw new Error('Reed–Solomon: Chien search failed to locate all errors');
  }

  // Errata evaluator Ω(x) = (S(x) · Λ(x)) mod x^ecCount
  const revSyn = new Uint8Array(ecCount);
  for (let i = 0; i < ecCount; i++) {
    revSyn[i] = syndromes[ecCount - 1 - i];
  }
  const prod = polyMul(revSyn, locator);
  const errEval = prod.slice(prod.length - ecCount);

  const corrected = new Uint8Array(received);
  for (const pos of errPos) {
    const xInv = GF_EXP[(255 - (n - 1 - pos)) % 255];
    const x = GF_EXP[n - 1 - pos];

    // Formal derivative Λ'(x^-1)
    let deriv = 0;
    for (let j = locator.length - 2; j >= 0; j -= 2) {
      const power = locator.length - 1 - j;
      if (power % 2 === 1) {
        let term = locator[j];
        for (let p = 0; p < power - 1; p++) {
          term = gfMul(term, xInv);
        }
        deriv = gfAdd(deriv, term);
      }
    }
    if (deriv === 0) {
      throw new Error('Reed–Solomon: zero derivative in Forney step');
    }

    const num = polyEval(errEval, xInv);
    const mag = gfMul(x, gfDiv(num, deriv));
    corrected[pos] ^= mag;
  }

  for (let i = 0; i < ecCount; i++) {
    if (polyEval(corrected, GF_EXP[i]) !== 0) {
      throw new Error('Reed–Solomon: post-correction syndrome check failed');
    }
  }

  return { data: corrected.slice(0, k), errorsCorrected: numErrata };
}
