/**
 * Standard version grids (dotless layout: one module ring beyond the legacy
 * grids, reaching the finder frame). A version guarantees a minimum payload
 * class across geometries; minimums at 8 colours, EC M, rect: v1 >= 61 B,
 * v2 >= 142 B, v3 >= 217 B. Triangle grids are larger at the same version, so
 * triangle exceeds the floor instead of being cut down to it.
 */
export interface VersionGrid {
  readonly version: number;
  readonly rows: number;
  readonly cols: number;
}

export const VERSION_GRIDS: Record<'hex' | 'square' | 'triangle', readonly VersionGrid[]> = {
  hex: [
    { version: 1, rows: 12, cols: 22 },
    { version: 2, rows: 16, cols: 30 },
    { version: 3, rows: 20, cols: 38 },
  ],
  square: [
    { version: 1, rows: 12, cols: 22 },
    { version: 2, rows: 16, cols: 30 },
    { version: 3, rows: 20, cols: 38 },
  ],
  triangle: [
    { version: 1, rows: 10, cols: 34 },
    { version: 2, rows: 14, cols: 50 },
    { version: 3, rows: 18, cols: 66 },
  ],
};
