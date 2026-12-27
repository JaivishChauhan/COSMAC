import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath, URL } from "node:url";
import { join } from "node:path";
import { defineConfig, configDefaults, type Plugin } from "vitest/config";
import react from "@vitejs/plugin-react";
import { ROUTE_ENTRIES, ROUTE_META, routeUrl } from "./src/seo/routeMeta";
import { serializeJsonLd } from "./src/seo/structuredData";
import type { Route } from "./src/utils/router";

const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

function replaceMeta(html: string, selector: string, value: string): string {
  const pattern = new RegExp(`(<meta\\s+${selector}\\s+content=")[^"]*(")`);
  return html.replace(pattern, `$1${escapeHtml(value)}$2`);
}

function renderFallback(route: Route): string {
  const meta = ROUTE_META[route];
  const links = ROUTE_ENTRIES.map(
    ([, item]) => `<a href="${item.path}">${escapeHtml(item.label)}</a>`,
  ).join(" · ");
  return `<noscript id="seo-fallback">
      <h1>${escapeHtml(meta.title)}</h1>
      <p>${escapeHtml(meta.description)}</p>
      <nav aria-label="Site pages">
        ${links}
      </nav>
    </noscript>`;
}

function renderRouteHtml(template: string, route: Route): string {
  const meta = ROUTE_META[route];
  const url = routeUrl(meta.path);
  let html = template
    .replace(/<title>[^<]*<\/title>/, `<title>${escapeHtml(meta.title)}</title>`)
    .replace(/(<link rel="canonical" href=")[^"]*(")/, `$1${escapeHtml(url)}$2`);
  html = replaceMeta(html, 'name="description"', meta.description);
  html = replaceMeta(html, 'property="og:url"', url);
  html = replaceMeta(html, 'property="og:title"', meta.title);
  html = replaceMeta(html, 'property="og:description"', meta.description);
  html = replaceMeta(html, 'name="twitter:title"', meta.title);
  html = replaceMeta(html, 'name="twitter:description"', meta.description);
  html = html.replace(
    /<noscript id="seo-fallback">[\s\S]*?<\/noscript>/,
    renderFallback(route),
  );
  const jsonLd = `<script type="application/ld+json" id="cosmac-jsonld">${serializeJsonLd(route)}</script>`;
  html = html.replace("</head>", `    ${jsonLd}\n  </head>`);
  return html;
}

function seoRouteHtmlPlugin(): Plugin {
  return {
    name: "cosmac-seo-route-html",
    apply: "build",
    closeBundle() {
      const outDir = fileURLToPath(new URL("./dist", import.meta.url));
      const template = readFileSync(join(outDir, "index.html"), "utf8");
      for (const [route, meta] of ROUTE_ENTRIES) {
        const html = renderRouteHtml(template, route);
        if (meta.path === "/") {
          writeFileSync(join(outDir, "index.html"), html);
        } else {
          const dir = join(outDir, meta.path.replace(/^\//, ""));
          mkdirSync(dir, { recursive: true });
          writeFileSync(join(dir, "index.html"), html);
        }
      }
    },
  };
}

export default defineConfig({
  base: "/",
  plugins: [react(), seoRouteHtmlPlugin()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  build: {
    sourcemap: false,
  },
  optimizeDeps: {
    exclude: ["@jsquash/jxl"],
  },
  test: {
    // Project-local OpenCode skills carry their own test files; they are not this project's suites.
    exclude: [...configDefaults.exclude, "**/.opencode/**"],
  },
  server: {
    host: "0.0.0.0",
    port: 5199,
    strictPort: true,
  },
  preview: {
    host: true,
  },
});
