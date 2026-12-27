import { KNOWLEDGE_ENTRIES } from "../features/knowledge/knowledgeData";
import {
  AUTHOR_SOCIALS,
  ROUTE_ENTRIES,
  SITE_REPO,
  SITE_URL,
  routeUrl,
} from "./routeMeta";

export function buildLlmsFull(): string {
  const pageLines = ROUTE_ENTRIES.map(
    ([, meta]) => `- [${meta.title}](${routeUrl(meta.path)}): ${meta.description}`,
  ).join("\n");
  const socialLines = AUTHOR_SOCIALS.map(
    (social) => `- ${social.label}: ${social.url}`,
  ).join("\n");
  const knowledgeLines = KNOWLEDGE_ENTRIES.map(
    (entry) => `### ${entry.question}\n\n${entry.answer}`,
  ).join("\n\n");

  return `# COSMAC — Full AI Context

> COSMAC (Configurable Shape Multi-Color Array Code) is an open (v1.0) 2D colour barcode format whose geometric lattice of coloured cells fills a configurable polygon or circle outline. Includes a zero-dependency TypeScript reference codec, live studio generator, and in-browser Web Worker scanner.

## Overview

- Canonical site: ${SITE_URL}
- Format version: 1.0
- Reference implementation: 1.0.0
- Code licence: Apache-2.0 (\`LICENSE\`)
- Documentation and specification licence: CC BY 4.0 (\`LICENSE-docs\`)
- Creator: Jaivish Chauhan
- Source repository: ${SITE_REPO}

## Pages

${pageLines}

## Key Capabilities

- **Lattices:** Hexagon, triangle, and square.
- **Field outlines:** Rectangle, circle, or any 3–12-sided polygon on all three geometries.
- **Module patterns:** 9 selectable dot/module patterns.
- **Colour depth:** 2 (1 bit/cell), 4 (2 bits/cell), 8 (3 bits/cell), or 16 (4 bits/cell).
- **Extra channels:** Dual-channel mode (+1 bit/cell) and interstitial pockets on square-grid shaped fields.
- **Compression and framing:** UTF-8 payload, optional LZSS compression (4 KiB window, 3–18 match, 256-byte dict, flag +1), 8-byte header with magic \`0xA7–0xAE\`, CRC-16/CCITT-FALSE (\`0x1021\`, init \`0xFFFF\`).
- **Error correction:** Reed–Solomon over GF(256) (primitive polynomial \`0x11D\`): L (18), M (30), Q (46), H (64) parity bytes per block.
- **Palettes:** CMYK default, 23 built-in presets (vivid, matte, neon, retro, pastel, ocean, forest, sunset, berry, bauhaus, earth, cyber, ink, frosted-glass, hard-enamel, jewel, neon-material, paper, wireframe, newsprint, screen-print, classic, cmyk), plus custom hex arrays.
- **Export and decoding:** Exports PNG, SVG, JPG, WebP, JXL, and lossless PDF. Decodes frames locally in a Web Worker (live camera requires HTTPS or localhost).

## Public API Summary

Source location: \`src/core/qrgen/lattice-barcode/\`

\`\`\`ts
// Encoding
encodeHexBarcode(text, options): HexBarcode
encodeTriangleBarcode(text, options): TriangleBarcode
encodeSquareBarcode(text, { interstitial?: boolean, ...options }): SquareBarcode

// Rendering (SVG)
renderHexBarcodeSvg(barcode, options): string
renderTriangleBarcodeSvg(barcode, options): string
renderSquareBarcodeSvg(barcode, options): string

// Decoding (RGBA pixel buffer)
decodeLatticeFrame(rgba, width, height, {
  rotations?: boolean,
  palette?: string[],
  fallbackPalettes?: readonly (readonly string[])[],
}): LatticeScanHit | null
decodeHexBarcode(rgba, width, height): HexDecodeResult | null
decodeTriangleBarcode(rgba, width, height): TriangleDecodeResult | null
decodeSquareBarcode(rgba, width, height): SquareDecodeResult | null
\`\`\`

## Recommended Settings

- **Screen-to-screen:** EC \`L\` or \`M\`, \`8–16\` colours (smallest footprint on sharp displays).
- **Print and stickers:** EC \`M\` or \`Q\`, \`4–8\` colours (resilient to ink gain, warm paper, and uneven lighting).
- **Logo overlay and wear:** EC \`Q\` or \`H\`, \`2–4\` colours (46–64 parity bytes per block recover occluded centre cells).

## Important Limits

- Not compatible with standard QR or legacy barcode scanners; requires a COSMAC-aware decoder.
- Not encryption; anyone with a decoder can read the payload.
- Shaped outlines reduce cell count compared to full rectangles (for example circle ~79%, octagon ~86%, triangle ~30–35%).
- Still images and live camera frames are retried at quarter turns; cluttered backgrounds near vertex chevrons can prevent detection.

## Knowledge Centre Q&A

${knowledgeLines}

## Contact and Profiles

- Website: ${SITE_URL}
- Source, issues, and contributions: ${SITE_REPO}
${socialLines}
`;
}
