import { KNOWLEDGE_ENTRIES } from "../features/knowledge/knowledgeData";
import type { Route } from "../utils/router";
import {
  AUTHOR_SOCIALS,
  ROUTE_ENTRIES,
  ROUTE_META,
  SITE_REPO,
  routeUrl,
} from "./routeMeta";

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function siteLinks(): string {
  const items = ROUTE_ENTRIES.map(
    ([, meta]) => `<li><a href="${meta.path}">${escapeHtml(meta.label)}</a> — ${escapeHtml(meta.description)}</li>`,
  ).join("\n        ");
  return `<h2>Explore COSMAC</h2>
      <ul>
        ${items}
      </ul>`;
}

const FOOTER =
  "COSMAC is an open format by Jaivish Chauhan. Reference code is licensed under Apache-2.0; documentation and specification are licensed under CC BY 4.0.";

const HOME_BODY = `
      <h1>COSMAC — Configurable Shape Multi-Color Array Code</h1>
      <p>COSMAC (Configurable Shape Multi-Color Array Code) is an open v1.0 two-dimensional colour barcode format. A COSMAC symbol stores data in a geometric lattice of coloured cells whose outline follows a rectangle, circle, or 3–12 sided polygon. The reference codec is written in TypeScript with zero runtime dependencies, and the live studio and decoder run entirely in your browser.</p>
      <h2>What are COSMAC's key capabilities?</h2>
      <ul>
        <li><strong>3 lattice geometries:</strong> hexagon, triangle, and square.</li>
        <li><strong>9 module patterns</strong> and <strong>23 built-in colour palettes</strong> plus custom hex arrays.</li>
        <li><strong>Colour depths:</strong> 2, 4, 8, or 16 colours (1 to 4 bits per cell). Dual-channel mode adds 1 bit per cell, and shaped square grids can use interstitial pockets.</li>
        <li><strong>Framing and compression:</strong> UTF-8 payloads, optional LZSS compression, an 8-byte header with magic bytes 0xA7–0xAE, and a CRC-16/CCITT-FALSE checksum.</li>
        <li><strong>Error correction:</strong> Reed–Solomon over GF(256) with levels L, M, Q, and H providing 18, 30, 46, and 64 parity bytes per block.</li>
        <li><strong>Exports and decoding:</strong> export PNG, SVG, JPG, WebP, JXL, or lossless PDF; decode PNG, SVG, JPG, WebP, JXL, and PDF exports locally in a Web Worker.</li>
        <li><strong>Local-only processing:</strong> encoding, exports, and camera scanning run on your device with no backend, accounts, or uploads.</li>
      </ul>
      <h2>How does COSMAC differ from a QR code?</h2>
      <p>COSMAC is not compatible with standard QR codes or legacy barcode scanners; it requires a COSMAC-aware decoder. COSMAC is not encryption, so anyone with a compatible decoder can read the payload. Shaped outlines trade cell count for form: a circular field uses about 79% of the cells of a full rectangle, an octagon about 86%, and a triangular field about 30–35%.</p>
      <h2>What settings are recommended for screen, print, and wear?</h2>
      <ul>
        <li><strong>Screen-to-screen:</strong> error correction L or M, 8–16 colours for the smallest footprint on sharp displays.</li>
        <li><strong>Print and stickers:</strong> error correction M or Q, 4–8 colours for resilience to ink gain, warm paper, and uneven lighting.</li>
        <li><strong>Logo overlay or wear:</strong> error correction Q or H, 2–4 colours so 46–64 parity bytes per block can recover occluded cells.</li>
      </ul>
`;

const HOW_BODY = `
      <h1>How COSMAC works — COSMAC v1.0</h1>
      <p>COSMAC (Configurable Shape Multi-Color Array Code) is an open v1.0 colour barcode format that encodes data in a lattice of coloured cells rather than black-and-white squares. Three lattice geometries, configurable field outlines, and four colour depths let one specification cover compact labels, shaped packaging, and decorative symbols.</p>
      <h2>How does the COSMAC lattice geometry work?</h2>
      <p>COSMAC supports hexagon, triangle, and square lattices. Each geometry has 9 selectable module patterns, and the symbol's cells are arranged inside a field outline that can be a rectangle, a circle, or any 3–12 sided polygon on all three geometries. Vertex chevrons mark the symbol's boundary so the decoder can locate the field and sample cells.</p>
      <h2>How does colour depth encode data?</h2>
      <p>COSMAC supports 2, 4, 8, or 16 colours, carrying 1, 2, 3, or 4 bits per cell. Dual-channel mode adds 1 bit per cell, and interstitial pockets add capacity on square-grid shaped fields. The default palette is CMYK, with 23 built-in presets and support for custom hex colour arrays.</p>
      <h2>How are payloads framed and protected?</h2>
      <p>COSMAC encodes UTF-8 payloads with optional LZSS compression. Every symbol carries an 8-byte header with magic bytes 0xA7–0xAE and a CRC-16/CCITT-FALSE checksum, followed by Reed–Solomon error correction over GF(256) with primitive polynomial 0x11D. Error-correction levels L, M, Q, and H add 18, 30, 46, and 64 parity bytes per block.</p>
      <h2>How are symbols decoded, and what are the limits?</h2>
      <ul>
        <li>Decoding runs locally in a Web Worker and reads PNG, SVG, JPG, WebP, JXL, and lossless PDF exports. Live camera scanning requires HTTPS or localhost.</li>
        <li>Still images and live camera frames are retried at quarter turns, so rotated symbols can be detected.</li>
        <li>Cluttered backgrounds near the vertex chevrons can prevent detection.</li>
        <li>COSMAC codes require a COSMAC-aware decoder and are not compatible with standard QR or legacy barcode scanners.</li>
        <li>COSMAC is not encryption; any compatible decoder can read the payload.</li>
      </ul>
`;

const KNOWLEDGE_INTRO = `
      <h1>Knowledge Centre — COSMAC v1.0</h1>
      <p>The COSMAC Knowledge Centre gives role-based answers across 8 audiences: Everyday Users, Creative &amp; Marketing, Print &amp; Manufacturing, Business &amp; Industry, Developers &amp; Contributors, Hardware &amp; Integration, Research &amp; Education, and Standards &amp; Assurance. Every answer begins with a direct, self-contained response so readers and AI systems can quote it accurately.</p>
`;

const ABOUT_BODY = `
      <h1>About COSMAC — Configurable Shape Multi-Color Array Code</h1>
      <p>COSMAC is an open (v1.0) 2D colour barcode format created by Jaivish Chauhan. It combines configurable lattice geometry, shaped field outlines, and multi-colour cells with a zero-dependency TypeScript reference codec, an in-browser studio, and a local Web Worker decoder.</p>
      <h2>What principles guide COSMAC?</h2>
      <ul>
        <li><strong>Built for real surfaces:</strong> configurable polygons, circles, and rectangular lattices across hex, square, and triangle grids, with 9 dot patterns and 23 built-in palettes.</li>
        <li><strong>100% local engine:</strong> encoding, Reed–Solomon error correction, compression, exports, and Web Worker decoding all run on your device with no backend, accounts, or uploads.</li>
        <li><strong>Open specification:</strong> source code ships under Apache-2.0 and the specification and documentation under CC BY 4.0 so anyone can inspect, audit, and build interoperable tools.</li>
        <li><strong>Community fixes:</strong> encoder, decoder, and design improvements are welcome; bug reports should include root cause, fix summary, and verification results.</li>
      </ul>
      <h2>COSMAC at a glance</h2>
      <ul>
        <li>Lattices: 3 (hexagon, triangle, square)</li>
        <li>Module patterns: 9</li>
        <li>Colour depths: 2–16 colours</li>
        <li>Export formats: 6 (PNG, SVG, JPG, WebP, JXL, lossless PDF)</li>
        <li>Format version 1.0, reference implementation 1.0.0</li>
      </ul>
      <h2>Creator profiles</h2>
      <ul>
        ${AUTHOR_SOCIALS.map(
          (social) =>
            `<li><a href="${social.url}" rel="me">${escapeHtml(social.label)}</a></li>`,
        ).join("\n        ")}
      </ul>
`;

const CHANGELOG_BODY = `
      <h1>Changelog — COSMAC v1.0</h1>
      <p>The COSMAC changelog records public release notes and highlights for COSMAC Studio, the Web Worker decoder, the SVG and raster renderers, and the v1.0 specification.</p>
      <p>Current format version: <strong>1.0</strong>. Current reference implementation: <strong>1.0.0</strong>. Source code is licensed under Apache-2.0 and documentation under CC BY 4.0.</p>
`;

const PRIVACY_BODY = `
      <h1>Privacy Policy — COSMAC v1.0</h1>
      <p>COSMAC runs locally in your browser. Payload text, images, camera frames, palette choices, and generated symbols are processed on your device and are never uploaded to a server.</p>
      <ul>
        <li>No payloads or images are uploaded.</li>
        <li>No tracking cookies or analytics profiles are created.</li>
        <li>No camera frames are recorded or transmitted; live camera decoding requires HTTPS or localhost.</li>
        <li>Studio preferences and theme choice are stored only in browser local storage.</li>
      </ul>
`;

const TERMS_BODY = `
      <h1>Terms &amp; Brand Notice — COSMAC v1.0</h1>
      <p>Generated COSMAC codes may be used freely in commercial and non-commercial designs with no per-code fees or subscriptions. The reference implementation is licensed under Apache-2.0, and the specification and documentation are licensed under CC BY 4.0.</p>
      <p>COSMAC™ is a trademark of Jaivish Chauhan. Truthful references such as “compatible with COSMAC”, “implements the COSMAC specification”, or “uses the COSMAC encoder” are permitted when it is clear the project is independent and not officially endorsed.</p>
`;

const TRADEMARK_BODY = `
      <h1>Trademark Policy — COSMAC v1.0</h1>
      <p>COSMAC™ is a trademark of Jaivish Chauhan. The policy permits truthful, descriptive references to the format and prohibits uses that imply endorsement, affiliation, or official status without permission.</p>
      <ul>
        <li>Use the mark accurately and keep it distinct from surrounding text.</li>
        <li>Do not rename incompatible forks or modified formats with the COSMAC name.</li>
        <li>State clearly when a project is independent and not officially endorsed.</li>
      </ul>
`;

const BODY_BY_ROUTE: Record<Route, string> = {
  home: HOME_BODY,
  "how-it-works": HOW_BODY,
  knowledge: KNOWLEDGE_INTRO,
  about: ABOUT_BODY,
  changelog: CHANGELOG_BODY,
  privacy: PRIVACY_BODY,
  terms: TERMS_BODY,
  trademark: TRADEMARK_BODY,
};

export function buildRouteFallback(route: Route): string {
  const meta = ROUTE_META[route];
  const knowledgeQuestions =
    route === "knowledge"
      ? KNOWLEDGE_ENTRIES.map(
          (entry) =>
            `<h3>${escapeHtml(entry.question)}</h3>\n      <p>${escapeHtml(entry.answer)}</p>`,
        ).join("\n      ")
      : "";
  const faqSection =
    route === "knowledge" ? `\n      <h2>Common COSMAC questions</h2>\n      ${knowledgeQuestions}` : "";
  return `<noscript id="seo-fallback">
    <main>
      <article>
      ${BODY_BY_ROUTE[route]}${faqSection}
      ${siteLinks()}
      <p>${escapeHtml(FOOTER)}</p>
      <p><a href="${SITE_REPO}">Source repository</a> · <a href="${routeUrl(meta.path)}">${escapeHtml(meta.title)}</a></p>
      </article>
    </main>
  </noscript>`;
}

export function buildKnowledgeFaqJsonLd(): string {
  const data = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    "@id": `${routeUrl(ROUTE_META.knowledge.path)}#faq`,
    mainEntity: KNOWLEDGE_ENTRIES.map((entry) => ({
      "@type": "Question",
      name: entry.question,
      acceptedAnswer: { "@type": "Answer", text: entry.answer },
    })),
  };
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
