export {
  encodeHexBarcode,
  encodeStackedHexBarcode,
  hexFieldCells,
  hexFieldMask,
  HEX_PALETTES,
  HEX_VERSIONS,
  type HexBarcode,
  type HexColours,
  type HexEcLevel,
  type HexField,
  type HexVersion,
  type StackedHexBarcode,
} from '@/core/shared/hex';

export {
  encodeSquareBarcode,
  squareFieldCells,
  squareFieldMask,
  squarePocketMask,
  squareTotalCells,
  SQUARE_PALETTES,
  SQUARE_VERSIONS,
  type SquareBarcode,
  type SquareColours,
  type SquareEcLevel,
  type SquareVersion,
} from '@/core/shared/square';

export {
  encodeBandedBarcode,
  encodeStackedBarcode,
  encodeTriangleBarcode,
  encodeTriangleBarcodeItems,
  triangleFieldCells,
  triangleFieldMask,
  TRIANGLE_PALETTES,
  TRIANGLE_VERSIONS,
  type BandedBarcode,
  type StackedBarcode,
  type TriangleBarcode,
  type TriangleColours,
  type TriangleEcLevel,
  type TriangleVersion,
} from '@/core/shared/triangle';

export { compressPayload } from '@/core/shared/compress';
export { rsEncodeBlock } from '@/core/shared/rs-codec';
export { VERSION_GRIDS } from '@/core/shared/versions';
