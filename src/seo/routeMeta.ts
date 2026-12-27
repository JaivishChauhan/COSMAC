import type { Route } from "../utils/router";

export const SITE_URL = "https://cosmac.pages.dev";
export const SITE_NAME = "COSMAC";
export const SITE_AUTHOR = "Jaivish Chauhan";
export const AUTHOR_GITHUB = "https://github.com/JaivishChauhan";
export const SITE_REPO = "https://github.com/JaivishChauhan/COSMAC";

export const AUTHOR_SOCIALS = [
  { id: "github", label: "GitHub", url: "https://github.com/JaivishChauhan" },
  { id: "linkedin", label: "LinkedIn", url: "https://www.linkedin.com/in/jaivishchauhan/" },
  { id: "instagram", label: "Instagram", url: "https://www.instagram.com/jaivish.chauhan" },
  { id: "linktree", label: "Linktree", url: "https://linktr.ee/Jaivish" },
] as const;

export const AUTHOR_SAME_AS = AUTHOR_SOCIALS.map((social) => social.url);

export interface RouteMeta {
  path: string;
  label: string;
  title: string;
  description: string;
  changefreq: "daily" | "weekly" | "monthly" | "yearly";
  priority: number;
}

export const ROUTE_META: Record<Route, RouteMeta> = {
  home: {
    path: "/",
    label: "Home",
    title: "COSMAC — Configurable Shape Multi-Color Array Code",
    description:
      "COSMAC (Configurable Shape Multi-Color Array Code) is an open colour barcode format: a geometric lattice of coloured cells whose outline follows a configurable polygon. Reference codec, live studio and scanner.",
    changefreq: "weekly",
    priority: 1.0,
  },
  "how-it-works": {
    path: "/how-it-works",
    label: "How it works",
    title: "How it works — COSMAC v1.0",
    description:
      "Interactive guide to COSMAC v1.0: dot patterns, shaped outlines, colour depths, error correction, and practical limits.",
    changefreq: "weekly",
    priority: 0.9,
  },
  knowledge: {
    path: "/knowledge",
    label: "Knowledge Centre",
    title: "Knowledge Centre — COSMAC™ v1.0",
    description:
      "Role-based Knowledge Centre for COSMAC™ v1.0 across 8 audiences: Everyday Users, Creative & Marketing, Print & Manufacturing, Business & Industry, Developers, Hardware, Research, and Standards.",
    changefreq: "weekly",
    priority: 0.8,
  },
  about: {
    path: "/about",
    label: "About",
    title: "About — COSMAC™ v1.0",
    description:
      "About COSMAC™ (Configurable Shape Multi-Color Array Code): goals, architecture, licensing, and creator.",
    changefreq: "monthly",
    priority: 0.6,
  },
  changelog: {
    path: "/changelog",
    label: "Changelog",
    title: "Changelog — COSMAC™ v1.0",
    description:
      "Public release notes and highlights for COSMAC™ Studio, decoder, renderer, and specification.",
    changefreq: "weekly",
    priority: 0.5,
  },
  privacy: {
    path: "/privacy",
    label: "Privacy",
    title: "Privacy Policy — COSMAC™ v1.0",
    description:
      "COSMAC™ runs locally in your browser. No payloads uploaded, no tracking cookies, and no camera recording.",
    changefreq: "yearly",
    priority: 0.3,
  },
  terms: {
    path: "/terms",
    label: "Terms",
    title: "Terms & Brand Notice — COSMAC™ v1.0",
    description:
      "Open-source licensing (Apache-2.0 / CC BY 4.0), COSMAC™ trademark rules, and contribution guidelines.",
    changefreq: "yearly",
    priority: 0.3,
  },
  trademark: {
    path: "/trademark",
    label: "Trademark",
    title: "Trademark Policy — COSMAC™ v1.0",
    description:
      "Official COSMAC™ trademark and brand usage policy: permitted uses, prohibited uses, mark notation, and attribution.",
    changefreq: "yearly",
    priority: 0.3,
  },
};

export const ROUTE_ENTRIES = Object.entries(ROUTE_META) as [Route, RouteMeta][];

export function routeUrl(path: string): string {
  return path === "/" ? `${SITE_URL}/` : `${SITE_URL}${path}`;
}
