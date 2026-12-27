/**
 * Galois field GF(2^8) arithmetic used by the Reed–Solomon error correction.
 *
 * GF(256) polynomials use the primitive polynomial 0x11D and generator
 * α = 2. The multiplication below is the classic Russian-peasant formulation
 * (Nayuki) — it needs no 512-entry exp/log tables and is trivially correct,
 * which matters more than micro-speed at COSMAC payload sizes.
 */

/**
 * Multiplies two elements of GF(2^8) modulo the 0x11D primitive polynomial.
 * @security Pure arithmetic; no input can corrupt state.
 */
export function gfMultiply(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z & 0xff;
}
