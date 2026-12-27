import { gfMultiply } from './galois';

/**
 * Reed–Solomon error-correction codeword computation over GF(2^8).
 *
 * The divisor polynomial is rebuilt per degree and cached — the degree stays
 * bounded, so the cache stays tiny and hot.
 */

const divisorCache = new Map<number, Uint8Array>();

/**
 * Computes the generator polynomial of the given degree for the
 * Reed–Solomon code (roots α^0 … α^(degree-1)).
 * @throws {RangeError} If degree is outside 1..255.
 */
export function rsComputeDivisor(degree: number): Uint8Array {
  if (!Number.isInteger(degree) || degree < 1 || degree > 255) {
    throw new RangeError(`degree: expected an integer 1-255 - got ${degree}`);
  }
  const cached = divisorCache.get(degree);
  if (cached) return cached;

  const result = new Uint8Array(degree);
  result[degree - 1] = 1; // monomial x^0 coefficient layout (lowest first)
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < result.length; j++) {
      result[j] = gfMultiply(result[j], root);
      if (j + 1 < result.length) result[j] ^= result[j + 1];
    }
    root = gfMultiply(root, 0x02);
  }
  divisorCache.set(degree, result);
  return result;
}

/**
 * Computes the EC codewords (polynomial remainder) for one data block.
 * @security Pure function; inputs are never mutated.
 */
export function rsComputeRemainder(data: Uint8Array, degree: number): Uint8Array {
  const divisor = rsComputeDivisor(degree);
  const result = new Uint8Array(divisor.length);
  for (const byte of data) {
    const factor = byte ^ result[0];
    result.copyWithin(0, 1);
    result[result.length - 1] = 0;
    for (let i = 0; i < divisor.length; i++) {
      result[i] ^= gfMultiply(divisor[i], factor);
    }
  }
  return result;
}
