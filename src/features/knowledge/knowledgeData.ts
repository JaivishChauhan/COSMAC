export type KnowledgeRoleId =
  | "everyday"
  | "creative"
  | "print"
  | "business"
  | "developers"
  | "hardware"
  | "research"
  | "standards";

export type KnowledgeTopic =
  | "Getting Started"
  | "Compatibility"
  | "Customization"
  | "Data Capacity"
  | "Printing"
  | "Performance"
  | "Privacy"
  | "Security"
  | "Accessibility"
  | "Licensing"
  | "Integration"
  | "Limitations";

export interface KnowledgeRole {
  readonly id: KnowledgeRoleId;
  readonly label: string;
  readonly summary: string;
}

export interface KnowledgeLink {
  readonly label: string;
  readonly href: string;
  readonly external?: boolean;
}

export interface KnowledgeEntry {
  readonly id: string;
  readonly question: string;
  readonly answer: string;
  readonly roles: readonly KnowledgeRoleId[];
  readonly topics: readonly KnowledgeTopic[];
  readonly generalTag?: "What" | "Why" | "Who" | "Where" | "When" | "How" | "How much";
  readonly featuredFor?: readonly KnowledgeRoleId[];
  readonly links?: readonly KnowledgeLink[];
}

export const KNOWLEDGE_TOPICS: readonly KnowledgeTopic[] = [
  "Getting Started",
  "Compatibility",
  "Customization",
  "Data Capacity",
  "Printing",
  "Performance",
  "Privacy",
  "Security",
  "Accessibility",
  "Licensing",
  "Integration",
  "Limitations",
];

export const KNOWLEDGE_ROLES: readonly KnowledgeRole[] = [
  {
    id: "everyday",
    label: "Everyday Users",
    summary: "Individuals and beginners.",
  },
  {
    id: "creative",
    label: "Creative & Marketing",
    summary: "Designers, brands and advertisers.",
  },
  {
    id: "print",
    label: "Print & Manufacturing",
    summary: "Printers, packaging and production.",
  },
  {
    id: "business",
    label: "Business & Industry",
    summary: "Retail, logistics and enterprises.",
  },
  {
    id: "developers",
    label: "Developers & Contributors",
    summary: "Software and open-source community.",
  },
  {
    id: "hardware",
    label: "Hardware & Integration",
    summary: "Scanners, embedded systems and devices.",
  },
  {
    id: "research",
    label: "Research & Education",
    summary: "Researchers, teachers and students.",
  },
  {
    id: "standards",
    label: "Standards & Assurance",
    summary: "Security, accessibility and compliance.",
  },
];

export const KNOWLEDGE_ROLE_MAP: Record<KnowledgeRoleId, KnowledgeRole> = KNOWLEDGE_ROLES.reduce(
  (acc, role) => {
    acc[role.id] = role;
    return acc;
  },
  {} as Record<KnowledgeRoleId, KnowledgeRole>,
);

/**
 * Single source of truth for the Knowledge Centre:
 * 7 universal 5W2H entries + 33 single-topic multi-role entries (40 total).
 * Answers follow a 3-layer structure: direct answer, brief explanation, practical limit/next step.
 */
export const KNOWLEDGE_ENTRIES: readonly KnowledgeEntry[] = [
  // ---------- General — 5W2H ----------
  {
    id: "general-what",
    generalTag: "What",
    question: "What is COSMAC?",
    answer:
      "COSMAC™ (Configurable Shape Multi-Color Array Code) is a two-dimensional barcode format that stores data using colours and geometric shapes instead of only black-and-white squares. It supports rectangles, circles, and polygons with 2, 4, 8, or 16 colours.",
    roles: ["everyday", "research"],
    featuredFor: ["everyday"],
    topics: ["Getting Started"],
    links: [{ label: "How it works", href: "/how-it-works" }],
  },
  {
    id: "general-why",
    generalTag: "Why",
    question: "Why was COSMAC created?",
    answer:
      "COSMAC was created to give designers and builders more data density and visual flexibility than standard black-and-white barcodes. Instead of forcing every code into the same square block, COSMAC adapts to the shape and colour palette of its surroundings.",
    roles: ["everyday", "creative", "research"],
    featuredFor: ["research"],
    topics: ["Getting Started", "Customization"],
  },
  {
    id: "general-who",
    generalTag: "Who",
    question: "Who can use COSMAC?",
    answer:
      "Anyone can use COSMAC — individuals, designers, developers, businesses, educators, researchers, and manufacturers. There are no per-code fees or subscriptions required to create or scan symbols.",
    roles: ["everyday", "business", "developers", "research"],
    topics: ["Getting Started", "Licensing"],
  },
  {
    id: "general-where",
    generalTag: "Where",
    question: "Where can COSMAC be used?",
    answer:
      "COSMAC fits digital media, posters, packaging, event tickets, product labels, advertisements, and internal apps wherever a compatible scanner is available.",
    roles: ["everyday", "creative", "business", "print"],
    topics: ["Getting Started", "Integration"],
    links: [{ label: "Open Studio", href: "/" }],
  },
  {
    id: "general-when",
    generalTag: "When",
    question: "When should I use COSMAC instead of a QR code?",
    answer:
      "Use COSMAC when you control the scanner experience — your own app, website, packaging flow, or workplace — and want multicolour capacity or custom shapes. Use a standard QR code when any stranger needs to scan it instantly with their phone's default camera app.",
    roles: ["everyday", "creative", "business", "research"],
    featuredFor: ["creative", "business"],
    topics: ["Compatibility", "Limitations"],
  },
  {
    id: "general-how",
    generalTag: "How",
    question: "How does COSMAC work?",
    answer:
      "COSMAC turns your information into a structured pattern of coloured cells. A compatible scanner finds the edge markers around the shape, reads each cell's colour, and reconstructs the original data.",
    roles: ["everyday", "developers", "research"],
    topics: ["Getting Started", "Performance"],
    links: [{ label: "How it works", href: "/how-it-works" }],
  },
  {
    id: "general-how-much",
    generalTag: "How much",
    question: "How much information can COSMAC store?",
    answer:
      "COSMAC can store anything from a short website address to several kilobytes of data. Larger grids and more colours increase capacity, while stronger error correction trades some space for durability.",
    roles: ["everyday", "developers", "hardware", "research"],
    featuredFor: ["developers", "research"],
    topics: ["Data Capacity"],
    links: [{ label: "How it works", href: "/how-it-works" }],
  },

  // ---------- Practical Getting Started ----------
  {
    id: "create-first-code",
    question: "How do I create my first COSMAC code?",
    answer:
      "Open the Studio on the home page, enter your text or link, pick a shape and colour palette, and download the result. The live check tells you right away whether the symbol decodes cleanly.",
    roles: ["everyday", "creative"],
    featuredFor: ["everyday"],
    topics: ["Getting Started"],
    links: [{ label: "Open Studio", href: "/" }],
  },
  {
    id: "how-to-scan",
    question: "How do I scan a COSMAC code?",
    answer:
      "Open the Decode section on this site and either upload/paste an image or start your camera. Default phone camera apps and standard QR readers do not recognize COSMAC yet.",
    roles: ["everyday", "business", "hardware"],
    featuredFor: ["everyday"],
    topics: ["Getting Started", "Compatibility"],
    links: [{ label: "Open Decoder", href: "/" }],
  },
  {
    id: "scan-screenshot",
    question: "Can I scan a COSMAC code from a screenshot?",
    answer:
      "Yes. Drop or paste the screenshot directly into the Decode section. Sharp, uncropped screenshots with a clean border around the code read fastest.",
    roles: ["everyday", "creative"],
    topics: ["Compatibility", "Getting Started"],
    links: [{ label: "Open Decoder", href: "/" }],
  },
  {
    id: "why-not-scanning",
    question: "Why is my COSMAC code not scanning?",
    answer:
      "Most failed scans come from low contrast, similar colours bleeding together, clutter touching the outer border, blur, glare, or a tiny symbol in the frame. Try leaving a plain border around the shape, flattening glare, and moving closer.",
    roles: ["everyday", "print", "hardware", "creative"],
    featuredFor: ["everyday", "print", "hardware"],
    topics: ["Performance", "Limitations"],
    links: [{ label: "Open Decoder", href: "/" }],
  },
  {
    id: "edit-after-generate",
    question: "Can I change the information inside a code after generating it?",
    answer:
      "No. The data is baked directly into the pattern of cells, so changing the text or link requires generating a new code. If you expect to update a destination later, encode a short redirect link that you control.",
    roles: ["everyday", "creative", "business"],
    topics: ["Getting Started", "Limitations"],
  },
  {
    id: "resize-code",
    question: "Can I resize a generated COSMAC code?",
    answer:
      "Yes — export as SVG for lossless scaling to any size. Raster formats like PNG or JPG can be enlarged slightly, but heavy upscaling blurs cell edges and hurts scanning.",
    roles: ["everyday", "creative", "print"],
    topics: ["Printing", "Customization"],
    links: [{ label: "Open Studio", href: "/" }],
  },
  {
    id: "current-limitations",
    question: "What are the current limitations of COSMAC?",
    answer:
      "COSMAC requires a compatible decoder, is not an ISO-certified standard, does not encrypt data by itself, and relies on distinct colour reproduction in print. Multicolour codes also lose their data if converted to black and white.",
    roles: ["everyday", "business", "standards", "research"],
    featuredFor: ["standards"],
    topics: ["Limitations", "Compatibility"],
  },

  // ---------- Privacy, Security & Trust ----------
  {
    id: "scan-safe",
    question: "Is it safe to scan a COSMAC code?",
    answer:
      "Yes, with normal link awareness. A COSMAC code only stores data such as text or a website address, so check the decoded preview before opening an unfamiliar link.",
    roles: ["everyday", "standards"],
    topics: ["Security"],
  },
  {
    id: "data-uploaded",
    question: "Is my information uploaded to a server when I create or scan a code?",
    answer:
      "No. The browser Studio and Decoder run locally on your device. Once the site is loaded, your text, images, and camera frames stay on your machine and do not require an internet connection.",
    roles: ["everyday", "developers", "standards"],
    featuredFor: ["everyday", "standards"],
    topics: ["Privacy", "Security"],
  },
  {
    id: "codes-expire",
    question: "Do COSMAC codes expire?",
    answer:
      "No. Data stored inside a symbol never expires on its own. Only external resources, such as a website link encoded inside it, can change or go offline.",
    roles: ["everyday", "business"],
    topics: ["Getting Started"],
  },
  {
    id: "track-scans",
    question: "Can COSMAC track how many people scan a code?",
    answer:
      "No. COSMAC does not collect analytics or track users. If you need scan counts, encode a trackable website link managed by your own analytics tool.",
    roles: ["creative", "business"],
    topics: ["Privacy", "Limitations"],
  },
  {
    id: "encryption",
    question: "Does COSMAC encrypt stored information?",
    answer:
      "No. Encoding is not encryption — anyone using a COSMAC scanner can read what is inside a symbol. Encrypt sensitive information separately before generating the code.",
    roles: ["standards", "developers", "business", "everyday"],
    featuredFor: ["standards"],
    topics: ["Security", "Privacy", "Limitations"],
  },
  {
    id: "tampering",
    question: "Can someone tamper with or replace a COSMAC code?",
    answer:
      "Yes — just like any printed or digital barcode, a code can be replaced with a different one. Use digital signatures or server-side verification if you need to prove authenticity.",
    roles: ["standards", "business", "developers"],
    topics: ["Security", "Limitations"],
  },

  // ---------- Design & Branding ----------
  {
    id: "brand-colours",
    question: "Can I use my own brand colours?",
    answer:
      "Yes. COSMAC includes built-in presets and supports custom hex colours. Just make sure the colours stay clearly distinct from one another so the decoder can tell them apart reliably.",
    roles: ["creative", "print"],
    featuredFor: ["creative"],
    topics: ["Customization", "Printing"],
    links: [{ label: "Open Studio", href: "/" }],
  },
  {
    id: "customization-reliability",
    question: "Does styling or shaping affect capacity and scan reliability?",
    answer:
      "Yes. Shaped outlines remove corner cells, so circles and triangles hold less data than a rectangle of the same grid size. Very small cells, similar colours, or graphics touching the border also reduce reliability.",
    roles: ["creative", "print", "research"],
    featuredFor: ["creative"],
    topics: ["Customization", "Data Capacity", "Limitations"],
    links: [{ label: "How it works", href: "/how-it-works" }],
  },
  {
    id: "colour-blind-accessibility",
    question: "Can a colour-blind designer still create and check COSMAC codes safely?",
    answer:
      "Yes. Use the built-in Studio presets and live decode check rather than judging colour separation by eye — the check confirms machine readability automatically. Also label surrounding instructions clearly without relying on colour alone.",
    roles: ["standards", "creative", "everyday"],
    featuredFor: ["standards", "creative"],
    topics: ["Accessibility"],
  },

  // ---------- Print & Manufacturing ----------
  {
    id: "min-print-size",
    question: "What is the smallest size I can print a COSMAC code?",
    answer:
      "It depends on grid density, colour count, printer sharpness (DPI), and scanning distance. Larger cells and fewer colours let you print smaller; always scan a physical test print at the intended distance before a full run.",
    roles: ["print", "creative", "hardware"],
    featuredFor: ["print"],
    topics: ["Printing", "Limitations"],
    links: [{ label: "How it works", href: "/how-it-works" }],
  },
  {
    id: "colour-shift-cmyk",
    question: "What happens if my printer shifts the colours or converts RGB to CMYK?",
    answer:
      "Mild ink shift is handled by edge calibration markers, which let the scanner re-measure the palette under real light. Strong colour shifts can still merge nearby shades, so validate a CMYK proof print before mass production.",
    roles: ["print", "creative", "hardware"],
    featuredFor: ["print"],
    topics: ["Printing", "Performance"],
  },
  {
    id: "grayscale-print",
    question: "Can I print a multicolour COSMAC code in black and white?",
    answer:
      "No. Converting a multicolour code to grayscale collapses colour differences and destroys the encoded data. If you only have monochrome or standard thermal printing, generate a 2-colour code instead.",
    roles: ["print", "creative", "business"],
    featuredFor: ["print"],
    topics: ["Printing", "Limitations"],
  },
  {
    id: "surfaces-curved",
    question: "Do glossy, textured, or curved packaging surfaces affect scanning?",
    answer:
      "Yes. Glare, heavy texture, transparency, and tight curves distort cells and colour reading. Print a sample on the actual packaging material and test it under real store or warehouse lighting first.",
    roles: ["print", "business", "hardware"],
    topics: ["Printing", "Performance"],
  },
  {
    id: "damage-recovery",
    question: "Can damaged or scratched COSMAC codes still be scanned?",
    answer:
      "Yes, in many cases. COSMAC uses error correction to rebuild missing or misread cells. Higher error-correction settings handle more wear or a centre logo plaque, though severe damage can still make a code unreadable.",
    roles: ["everyday", "print", "business", "hardware"],
    featuredFor: ["print", "business"],
    topics: ["Performance", "Limitations"],
    links: [{ label: "How it works", href: "/how-it-works" }],
  },
  {
    id: "export-formats",
    question: "Which exported image formats does the Decoder support?",
    answer:
      "The reference Decoder reads PNG, SVG, JPG, WebP, JXL, and lossless COSMAC PDF exports verified by the project's test suite. Transparent exports are placed onto a white background automatically.",
    roles: ["print", "creative", "developers", "everyday"],
    topics: ["Printing", "Compatibility"],
    links: [{ label: "Open Studio", href: "/" }],
  },

  // ---------- Business & Industry ----------
  {
    id: "commercial-use",
    question: "Can I use COSMAC commercially without paying royalties?",
    answer:
      "Yes. Generated codes can be used freely in commercial designs, packaging, and products with no per-code fees or subscriptions. Embedding the reference software follows its Apache-2.0 licence.",
    roles: ["business", "creative", "developers"],
    featuredFor: ["business"],
    topics: ["Licensing"],
  },
  {
    id: "inventory-use",
    question: "Can COSMAC be used for inventory and product identification?",
    answer:
      "Yes. COSMAC stores identifiers, serial numbers, or structured text that an inventory system can read once connected to a compatible scanner.",
    roles: ["business", "hardware"],
    topics: ["Integration", "Data Capacity"],
  },
  {
    id: "payments-use",
    question: "Can COSMAC process payments?",
    answer:
      "No — like any barcode, it only carries text or payment links (such as a URI or URL). Your external payment app handles the actual transaction.",
    roles: ["business", "standards"],
    topics: ["Integration", "Limitations"],
  },
  {
    id: "bulk-generation",
    question: "Can I generate COSMAC codes in bulk?",
    answer:
      "Yes. Developers can integrate the encoder to automate symbol generation for labels, tickets, or product runs.",
    roles: ["business", "developers"],
    topics: ["Integration"],
  },

  // ---------- Developers, Hardware & Standards ----------
  {
    id: "dev-binary-data",
    question: "Can COSMAC encode raw binary data instead of plain text?",
    answer:
      "Yes. The framing layer stores data as bytes rather than plain strings, with optional compression and integrity checking before error correction is applied.",
    roles: ["developers", "research"],
    featuredFor: ["developers"],
    topics: ["Data Capacity", "Integration"],
    links: [{ label: "How it works", href: "/how-it-works" }],
  },
  {
    id: "dev-licenses",
    question: "What licences govern COSMAC code, docs, and branding?",
    answer:
      "Three separate layers apply in this repository: Apache-2.0 for the reference software (including an explicit patent grant), CC BY 4.0 for the specification and documentation, and TRADEMARK.md for the COSMAC™ name and logo.",
    roles: ["developers", "business", "standards"],
    featuredFor: ["developers", "standards"],
    topics: ["Licensing"],
    links: [{ label: "GitHub", href: "https://github.com/JaivishChauhan/COSMAC", external: true }],
  },
  {
    id: "dev-forks-trademark",
    question: "Can I fork COSMAC or use its logo on my own project?",
    answer:
      "You can fork the code freely under Apache-2.0. However, TRADEMARK.md requires renaming incompatible forks, and official logos or emblems may not be used on third-party products without written permission.",
    roles: ["developers", "business", "creative", "standards"],
    featuredFor: ["standards"],
    topics: ["Licensing"],
  },
  {
    id: "dev-own-impl",
    question: "Can I write my own COSMAC encoder or decoder in another language?",
    answer:
      "Yes. Under CC BY 4.0, you can implement the specification in Rust, Python, C++, or any other language without royalties or open-sourcing your own app — just follow TRADEMARK.md when naming it.",
    roles: ["developers", "hardware", "research"],
    featuredFor: ["developers"],
    topics: ["Integration", "Licensing"],
  },
  {
    id: "hw-camera-requirements",
    question: "Does COSMAC require special camera hardware?",
    answer:
      "No. Standard phone or webcam optics work in the browser Decoder. Focus, resolution, lighting, and colour accuracy determine how reliably small or dense codes scan.",
    roles: ["hardware", "everyday"],
    featuredFor: ["hardware"],
    topics: ["Compatibility", "Performance"],
  },
  {
    id: "hw-embedded",
    question: "Can COSMAC run on embedded devices?",
    answer:
      "Yes, with a native port tuned for the target device. The current reference codec is TypeScript running in a browser Web Worker; embedded hardware benefits from a lighter C, C++, or Rust implementation.",
    roles: ["hardware", "developers"],
    featuredFor: ["hardware"],
    topics: ["Integration", "Performance"],
  },
  {
    id: "research-beat-qr",
    question: "Does COSMAC always hold more data than a QR code?",
    answer:
      "No — it wins on density when using 4, 8, or 16 colours on a matching grid size, because each cell carries 2 to 4 bits instead of 1. A tiny 2-colour symbol carries overhead similar to a small QR code, so fair comparisons must match cell count and error correction.",
    roles: ["research", "developers", "business"],
    featuredFor: ["research"],
    topics: ["Data Capacity", "Limitations"],
    links: [{ label: "How it works", href: "/how-it-works" }],
  },
];

export function matchScoreForRoles(
  entry: KnowledgeEntry,
  selectedRoles: ReadonlySet<KnowledgeRoleId>,
): number {
  if (selectedRoles.size === 0) return 0;
  let score = 0;
  for (const role of entry.roles) {
    if (selectedRoles.has(role)) score += 1;
  }
  if (entry.featuredFor) {
    for (const role of entry.featuredFor) {
      if (selectedRoles.has(role)) score += 2;
    }
  }
  return score;
}

export function filterAndPrioritiseEntries(
  entries: readonly KnowledgeEntry[],
  selectedRoles: ReadonlySet<KnowledgeRoleId>,
  query: string,
  matchedOnly: boolean,
  selectedTopic: KnowledgeTopic | null = null,
): { matched: KnowledgeEntry[]; other: KnowledgeEntry[] } {
  const needle = query.trim().toLowerCase();

  const matchesFilters = (entry: KnowledgeEntry) => {
    if (selectedTopic && !entry.topics.includes(selectedTopic)) return false;
    if (!needle) return true;
    if (entry.question.toLowerCase().includes(needle)) return true;
    if (entry.answer.toLowerCase().includes(needle)) return true;
    if (entry.generalTag?.toLowerCase().includes(needle)) return true;
    if (entry.topics.some((topic) => topic.toLowerCase().includes(needle))) return true;
    return entry.roles.some((id) => KNOWLEDGE_ROLE_MAP[id].label.toLowerCase().includes(needle));
  };

  const searched = entries.filter(matchesFilters);
  if (selectedRoles.size === 0) {
    return { matched: searched, other: [] };
  }

  const scored = searched.map((entry, index) => ({
    entry,
    index,
    score: matchScoreForRoles(entry, selectedRoles),
  }));

  const matched = scored
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((item) => item.entry);

  const other = matchedOnly
    ? []
    : scored.filter((item) => item.score === 0).map((item) => item.entry);

  return { matched, other };
}
