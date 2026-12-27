import { SectionHead } from "./SectionHead";
import SpotlightCard from "@/components/SpotlightCard";

const STEPS = [
  {
    index: "01",
    title: "Payload",
    body: "Text is encoded as UTF-8 bytes. Optional LZSS dictionary compression shrinks repetitive URLs and JSON before framing.",
  },
  {
    index: "02",
    title: "Header",
    body: "Eight bytes carry the magic number 0xA7, flags, rows, columns, payload length and a CRC-16 of the payload.",
  },
  {
    index: "03",
    title: "Reed–Solomon",
    body: "Header and payload become RS blocks over GF(256). EC L/M/Q/H add 18, 30, 46 or 64 parity bytes per block.",
  },
  {
    index: "04",
    title: "Symbols",
    body: "The codeword is packed into 1–4 bit symbols (or +1 bit with dual-channel pips) and laid into cells via a spatial permutation.",
  },
  {
    index: "05",
    title: "Lattice",
    body: "Cells are hexagons, triangles or squares. Calibration bars along every edge fix the cell pitch for the decoder.",
  },
  {
    index: "06",
    title: "Outline",
    body: "A shaped field drops cells outside a 3–12-gon or circle. The lattice fills the polygon silhouette edge to edge, with vertex chevrons, pips and timing ticks as locators.",
  },
];

const HEADER_FIELDS = [
  { byte: "0", field: "Magic", detail: "Fixed 0xA7 marker for fast candidate rejection." },
  { byte: "1", field: "Flags", detail: "Colour depth (1–4 bits), EC level, compression, dual-channel & pocket bits." },
  { byte: "2–3", field: "Dimensions", detail: "Grid row and column counts (supports rectangular & custom grids)." },
  { byte: "4–5", field: "Length", detail: "Encoded payload byte length before Reed–Solomon parity." },
  { byte: "6–7", field: "CRC-16", detail: "Payload checksum verified after RS decoding to stop false reads." },
];

const LATTICE_COMPARE = [
  {
    name: "Hexagon",
    density: "Highest packing",
    locator: "Timing ring + vertex chevrons",
    extras: "Dual-channel (+1 bit/cell)",
    bestFor: "Compact badges, circular & polygonal seals",
  },
  {
    name: "Square",
    density: "Grid-native",
    locator: "Corner L-finders or vertex chevrons",
    extras: "Dual-channel + interstitial pockets",
    bestFor: "High-capacity labels, dot/cross/star styling",
  },
  {
    name: "Triangle",
    density: "Interlocking rows",
    locator: "Edge calibration + vertex brackets",
    extras: "Dual-channel (+1 bit/cell)",
    bestFor: "Sharp geometric silhouettes & dense 12–48 strips",
  },
];

export function Story() {
  return (
    <section id="story" className="section">
      <SectionHead
        index="03"
        title="Process"
        intro="Six stages from bytes to silhouette. The format is deliberately small enough to read in one sitting."
      />

      <ol className="pipeline">
        {STEPS.map((step) => (
          <li key={step.index}>
            <span className="pipeline-index">{step.index}</span>
            <h3>{step.title}</h3>
            <p>{step.body}</p>
          </li>
        ))}
      </ol>

      <div className="story-details-grid">
        <SpotlightCard
          className="story-panel"
          spotlightColor="#ff4d00"
          intensity={0.12}
          borderGlow={0.45}
          spotlightSize={260}
          flare={false}
        >
          <div className="story-panel-head">
            <span className="eyebrow">Frame layout</span>
            <h3>8-byte header</h3>
          </div>
          <dl className="story-byte-list">
            {HEADER_FIELDS.map((item) => (
              <div key={item.byte}>
                <dt>Byte {item.byte} · {item.field}</dt>
                <dd>{item.detail}</dd>
              </div>
            ))}
          </dl>
        </SpotlightCard>

        <SpotlightCard
          className="story-panel"
          spotlightColor="#ff4d00"
          intensity={0.12}
          borderGlow={0.45}
          spotlightSize={260}
          flare={false}
        >
          <div className="story-panel-head">
            <span className="eyebrow">Lattice trade-offs</span>
            <h3>Three geometries</h3>
          </div>
          <div className="story-table-wrap">
            <table className="story-table">
              <thead>
                <tr>
                  <th>Lattice</th>
                  <th>Packing</th>
                  <th>Extra channel</th>
                  <th>Best for</th>
                </tr>
              </thead>
              <tbody>
                {LATTICE_COMPARE.map((row) => (
                  <tr key={row.name}>
                    <td><strong>{row.name}</strong></td>
                    <td>{row.density}</td>
                    <td>{row.extras}</td>
                    <td>{row.bestFor}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SpotlightCard>
      </div>

      <div className="story-split">
        <article>
          <h3>A self-contained colour symbology.</h3>
          <p>
            COSMAC is an open format with a reference encoder and decoder in plain TypeScript. It
            carries a short payload, survives print and screen capture through Reed–Solomon error
            correction, and can take a polygonal outline on any of its three lattices.
          </p>
          <p>
            The decoder needs no model, no network and no proprietary library: palette matching,
            grid location and error correction all run on the CPU inside a Web Worker.
          </p>
        </article>
        <article>
          <h3>Not a legacy barcode.</h3>
          <p>
            COSMAC is not compatible with legacy barcode standards. It is at v1.0: symbols are
            readable with the built-in scanner, and the core format is stable.
          </p>
          <p>
            It is not encryption. Anyone with the decoder can read the payload. Do not put secrets
            in a symbol.
          </p>
        </article>
      </div>

      <div className="story-note">
        <span className="story-note-mark" aria-hidden="true">!</span>
        <p>
          <strong>Shaped fields are a trade.</strong> A triangular outline at v2 (12×48) keeps 192 of
          576 cells — roughly a third of the rectangle&apos;s payload. Shape is a design decision,
          not a free upgrade.
        </p>
      </div>
    </section>
  );
}
