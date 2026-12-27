import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildRouteJsonLd, serializeJsonLd } from "@/seo/structuredData";
import { ROUTE_ENTRIES, routeUrl } from "@/seo/routeMeta";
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
    expect(lines).toContain("/spec /how-it-works 301");
    expect(lines).toContain("/faq /knowledge 301");
    expect(lines).toContain("/trademarks /trademark 301");
  });

  it("emits valid JSON-LD with breadcrumb trails for subpages", () => {
    for (const [route, meta] of ROUTE_ENTRIES) {
      const data = buildRouteJsonLd(route);
      const graph = data["@graph"] as Record<string, unknown>[];
      expect(data["@context"]).toBe("https://schema.org");
      expect(graph.some((node) => node["@type"] === "WebSite")).toBe(true);
      expect(graph.some((node) => node["url"] === routeUrl(meta.path))).toBe(true);
      const breadcrumb = graph.find((node) => node["@type"] === "BreadcrumbList");
      if (route === "home") expect(breadcrumb).toBeUndefined();
      else expect(breadcrumb).toBeDefined();
      const serialized = serializeJsonLd(route);
      expect(serialized).not.toContain("<");
      expect(() => JSON.parse(serialized)).not.toThrow();
    }
  });

  it("ships a no-JS fallback block in index.html", () => {
    const html = read("index.html");
    expect(html).toContain('<link rel="canonical" href="https://cosmac.pages.dev/" />');
    expect(html).toContain('<noscript id="seo-fallback">');
  });
});
