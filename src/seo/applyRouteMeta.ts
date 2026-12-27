import type { Route } from "../utils/router";
import { ROUTE_META, routeUrl } from "./routeMeta";
import { serializeJsonLd } from "./structuredData";

function setMetaContent(selector: string, content: string): void {
  document.querySelector<HTMLMetaElement>(selector)?.setAttribute("content", content);
}

export function applyRouteMeta(route: Route): void {
  const meta = ROUTE_META[route];
  const url = routeUrl(meta.path);
  document.title = meta.title;
  setMetaContent('meta[name="description"]', meta.description);
  setMetaContent('meta[property="og:url"]', url);
  setMetaContent('meta[property="og:title"]', meta.title);
  setMetaContent('meta[property="og:description"]', meta.description);
  setMetaContent('meta[name="twitter:title"]', meta.title);
  setMetaContent('meta[name="twitter:description"]', meta.description);
  document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.setAttribute("href", url);
  let script: HTMLElement | null = document.getElementById("cosmac-jsonld");
  if (!script) {
    script = document.createElement("script");
    script.id = "cosmac-jsonld";
    script.setAttribute("type", "application/ld+json");
    document.head.appendChild(script);
  }
  script.textContent = serializeJsonLd(route);
}
