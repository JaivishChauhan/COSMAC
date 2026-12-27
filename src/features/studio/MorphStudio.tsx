import {
  ColourControls,
  DownloadActions,
  StyleControls,
  TuneControls,
  type Patch,
} from "./StudioControls";
import { fieldLabel, type ModulePattern, type SymbolConfig, type SymbolResult } from "./cosmac";

export function MorphStudio({
  config,
  patch,
  result,
  expanded,
}: {
  config: SymbolConfig;
  patch: Patch;
  result: SymbolResult;
  expanded: boolean;
}) {
  const activePattern: ModulePattern = config.pattern ?? config.cells ?? "hex";

  return (
    <div className={expanded ? "morph-app is-open" : "morph-app"} inert={!expanded}>
      <div className="morph-app-bar">
        <span className="morph-app-title">Studio</span>
        <span className="morph-app-meta">
          {fieldLabel(config.field)} · {activePattern} · {result.rows}×{result.cols} ·{" "}
          {config.colours} colours · EC {config.ecLevel}
        </span>
        <DownloadActions
          result={result}
          field={config.field}
          colorVariant={
            config.customPalette?.length ? "custom" : (config.palettePreset ?? "classic")
          }
          colours={config.colours}
          className="morph-app-actions"
        />
      </div>
      <div className="morph-app-grid">
        <section className="morph-app-panel" aria-label="Style">
          <StyleControls config={config} patch={patch} />
        </section>
        <section className="morph-app-panel" aria-label="Colours">
          <ColourControls config={config} patch={patch} />
        </section>
        <section className="morph-app-panel" aria-label="Tune">
          <TuneControls
            config={config}
            patch={patch}
            result={result}
            activePattern={activePattern}
          />
        </section>
      </div>
    </div>
  );
}
