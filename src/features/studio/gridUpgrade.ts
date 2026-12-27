import type { ModulePattern, SymbolConfig } from "./cosmac";

export interface GridSnapshot {
  readonly layoutKey: string;
  readonly rows: number;
  readonly cols: number;
  readonly payloadBytes: number;
  readonly capacityBytes: number;
}

export interface GridUpgrade {
  readonly fromRows: number;
  readonly fromCols: number;
  readonly toRows: number;
  readonly toCols: number;
  readonly fromCapacityBytes: number;
}

export function gridLayoutKey(config: SymbolConfig, pattern: ModulePattern): string {
  return [
    pattern,
    config.field,
    config.colours,
    config.ecLevel,
    Boolean(config.dualChannel),
    Boolean(config.interstitial),
    config.version === undefined ? "auto" : `v${config.version}`,
  ].join("|");
}

export function detectGridUpgrade(
  previous: GridSnapshot | null,
  current: GridSnapshot,
  failed: boolean,
): GridUpgrade | null {
  if (failed || !previous) return null;
  if (previous.layoutKey !== current.layoutKey) return null;
  if (current.rows * current.cols <= previous.rows * previous.cols) return null;
  if (current.payloadBytes <= previous.capacityBytes) return null;
  return {
    fromRows: previous.rows,
    fromCols: previous.cols,
    toRows: current.rows,
    toCols: current.cols,
    fromCapacityBytes: previous.capacityBytes,
  };
}
