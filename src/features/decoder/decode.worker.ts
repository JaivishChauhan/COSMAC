import { decodeLatticeFrame, type LatticeScanHit } from "@/core/decoder/scan";

export interface DecodeRequest {
  readonly id: number;
  readonly rgba: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
  readonly palette?: readonly string[];
  readonly fallbackPalettes?: readonly (readonly string[])[];
  readonly rotations?: boolean;
}

export interface DecodeResponse {
  readonly id: number;
  readonly hit: LatticeScanHit | null;
  readonly ms: number;
  readonly error?: string;
}

interface WorkerScope {
  onmessage: ((event: MessageEvent<DecodeRequest>) => void) | null;
  postMessage(message: DecodeResponse): void;
}

const scope = self as unknown as WorkerScope;

scope.onmessage = (event) => {
  const { id, rgba, width, height, palette, fallbackPalettes, rotations = true } = event.data;
  const started = performance.now();
  try {
    const hit = decodeLatticeFrame(rgba, width, height, {
      rotations,
      palette,
      fallbackPalettes,
    });
    scope.postMessage({ id, hit, ms: performance.now() - started });
  } catch (err) {
    scope.postMessage({
      id,
      hit: null,
      ms: performance.now() - started,
      error: err instanceof Error ? err.message : "Worker decode failed",
    });
  }
};
