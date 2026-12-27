import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { KNOWLEDGE_ENTRIES } from "@/features/knowledge/knowledgeData";
import { buildLlmsFull } from "@/seo/llmsFull";
import { buildRouteFallback, buildKnowledgeFaqJsonLd } from "@/seo/routeFallback";
import { buildRouteJsonLd, serializeJsonLd } from "@/seo/structuredData";
import { AUTHOR_SAME_AS, ROUTE_ENTRIES, routeUrl } from "@/seo/routeMeta";
import { resolveRouteFromLocation } from "@/utils/router";

const read = (relativePath: string) =>
  readFileSync(new URL(`../${relativePath}`, import.meta.url), "utf8");

describe("SEO route metadata", () => {
  it("covers every route with a self-resolving canonical path", () => {
    for (const [route, meta] of ROUTE_ENTRIES) {
      expect(resolveRouteFromLocation(meta.path, "")).toBe(route);
      expect(meta.label.length).toBeGreaterThan(1);
      expect(meta.title.length).toBeGreaterThan(10);
      expect(meta.description.length).toBeGreaterThan(40);
    }
  });

  it("keeps sitemap.xml in sync with route metadata", () => {
    const sitemap = read("public/sitemap.xml");
    const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
    expect(locs).toEqual(ROUTE_ENTRIES.map(([, meta]) => routeUrl(meta.path)));
    expect(sitemap).toContain("<lastmod>2026-12-27</lastmod>");
    for (const [, meta] of ROUTE_ENTRIES) {
      expect(sitemap).toContain(`<changefreq>${meta.changefreq}</changefreq>`);
      expect(sitemap).toContain(`<priority>${meta.priority.toFixed(1)}</priority>`);
    }
  });

  it("lists every canonical page in llms.txt", () => {
    const llms = read("public/llms.txt");
    for (const [, meta] of ROUTE_ENTRIES) {
      expect(llms).toContain(routeUrl(meta.path));
    }
    expect(llms).toContain("/llms-full.txt");
    expect(llms).toContain("## Contact");
  });

  it("rewrites routes to static shells before the SPA fallback", () => {
    const lines = read("public/_redirects")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    expect(lines.at(-1)).toBe("/* /index.html 200");
    for (const [, meta] of ROUTE_ENTRIES) {
      if (meta.path === "/") continue;
      expect(lines).toContain(`${meta.path} ${meta.path}/index.html 200`);
    }
    expect(lines).toContain("/google90c9310aa55e83e2.html /google90c9310aa55e83e2 200");
    expect(lines).toContain("/spec /how-it-works 301");
    expect(lines).toContain("/faq /knowledge 301");
    expect(lines).toContain("/trademarks /trademark 301");
  });

  it("allows major AI crawlers and sets security headers", () => {
    const robots = read("public/robots.txt");
    for (const bot of [
      "GPTBot",
      "OAI-SearchBot",
      "ChatGPT-User",
      "ClaudeBot",
      "PerplexityBot",
      "Google-Extended",
      "Applebot-Extended",
      "CCBot",
    ]) {
      expect(robots).toContain(`User-agent: ${bot}`);
    }
    expect(robots).toContain("Sitemap: https://cosmac.codes/sitemap.xml");
    const headers = read("public/_headers");
    expect(headers).toContain("Strict-Transport-Security: max-age=31536000");
    expect(headers).toContain("/llms-full.txt");
  });

  it("emits valid JSON-LD with breadcrumb trails for subpages", () => {
    for (const [route, meta] of ROUTE_ENTRIES) {
      const data = buildRouteJsonLd(route);
      const graph = data["@graph"] as Record<string, unknown>[];
      expect(data["@context"]).toBe("https://schema.org");
      expect(graph.some((node) => node["@type"] === "WebSite")).toBe(true);
      expect(graph.some((node) => node["url"] === routeUrl(meta.path))).toBe(true);
      const person = graph.find((node) => node["@type"] === "Person");
      expect(person?.sameAs).toEqual(AUTHOR_SAME_AS);
      const breadcrumb = graph.find((node) => node["@type"] === "BreadcrumbList");
      if (route === "home") expect(breadcrumb).toBeUndefined();
      else expect(breadcrumb).toBeDefined();
      const serialized = serializeJsonLd(route);
      expect(serialized).not.toContain("<");
      expect(() => JSON.parse(serialized)).not.toThrow();
    }
  });

  it("ships substantive no-JS fallback content for every route", () => {
    for (const [route] of ROUTE_ENTRIES) {
      const html = buildRouteFallback(route);
      const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      expect(html).toContain('<noscript id="seo-fallback">');
      expect(html).toContain("<h1>");
      expect(html).toContain("<h2>");
      expect(text.split(" ").length).toBeGreaterThan(40);
      expect(html).toContain('href="/how-it-works"');
    }
    const knowledge = buildRouteFallback("knowledge");
    for (const entry of KNOWLEDGE_ENTRIES) {
      expect(knowledge).toContain(entry.question.replace(/&/g, "&amp;").slice(0, 20));
    }
  });

  it("builds a complete FAQPage JSON-LD for the Knowledge Centre", () => {
    const parsed = JSON.parse(buildKnowledgeFaqJsonLd()) as {
      "@type": string;
      mainEntity: { name: string }[];
    };
    expect(parsed["@type"]).toBe("FAQPage");
    expect(parsed.mainEntity).toHaveLength(KNOWLEDGE_ENTRIES.length);
    expect(parsed.mainEntity[0]?.name).toBe(KNOWLEDGE_ENTRIES[0]?.question);
    expect(buildKnowledgeFaqJsonLd()).not.toContain("<");
  });

  it("builds llms-full.txt with every page and knowledge answer", () => {
    const full = buildLlmsFull();
    expect(full.split("\n").length).toBeGreaterThan(150);
    for (const [, meta] of ROUTE_ENTRIES) {
      expect(full).toContain(routeUrl(meta.path));
    }
    for (const entry of KNOWLEDGE_ENTRIES) {
      expect(full).toContain(entry.question);
      expect(full).toContain(entry.answer);
    }
  });

  it("ships a no-JS fallback block in index.html", () => {
    const html = read("index.html");
    expect(html).toContain('<link rel="canonical" href="https://cosmac.codes/" />');
    expect(html).toContain('<noscript id="seo-fallback">');
  });
});
