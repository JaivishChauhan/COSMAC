export type Route =
  | "home"
  | "how-it-works"
  | "knowledge"
  | "about"
  | "changelog"
  | "privacy"
  | "terms"
  | "trademark";

const ROUTE_PATHS: Record<Route, string> = {
  home: "/",
  "how-it-works": "/how-it-works",
  knowledge: "/knowledge",
  about: "/about",
  changelog: "/changelog",
  privacy: "/privacy",
  terms: "/terms",
  trademark: "/trademark",
};

/**
 * Normalizes a pathname or legacy hash fragment into a known route.
 * Legacy `/spec`, `/faq`, `#/spec`, and `#/faq` URLs map to canonical routes.
 */
export function resolveRouteFromLocation(pathname: string, hash: string): Route {
  const cleanHash = hash.replace(/^#\/?/, "").split("?")[0].replace(/\/+$/, "");
  if (cleanHash === "how-it-works" || cleanHash === "spec") return "how-it-works";
  if (cleanHash === "knowledge" || cleanHash === "faq") return "knowledge";
  if (cleanHash === "about") return "about";
  if (cleanHash === "changelog") return "changelog";
  if (cleanHash === "privacy") return "privacy";
  if (cleanHash === "terms") return "terms";
  if (cleanHash === "trademark" || cleanHash === "trademarks") return "trademark";

  const cleanPath = pathname.replace(/\/+$/, "") || "/";
  if (cleanPath === "/how-it-works" || cleanPath === "/spec") return "how-it-works";
  if (cleanPath === "/knowledge" || cleanPath === "/faq") return "knowledge";
  if (cleanPath === "/about") return "about";
  if (cleanPath === "/changelog") return "changelog";
  if (cleanPath === "/privacy") return "privacy";
  if (cleanPath === "/terms") return "terms";
  if (cleanPath === "/trademark" || cleanPath === "/trademarks") return "trademark";
  return "home";
}

export function readRoute(): Route {
  return resolveRouteFromLocation(window.location.pathname, window.location.hash);
}

export function pathForRoute(route: Route): string {
  return ROUTE_PATHS[route];
}

/**
 * Navigates via History API and notifies `App` via a synthetic `popstate` event
 * so single-page route transitions never reload or append hash fragments.
 */
export function navigateTo(to: string, options?: { replace?: boolean }): void {
  const url = new URL(to, window.location.origin);
  if (url.origin !== window.location.origin) {
    window.location.assign(url.href);
    return;
  }
  const target = `${url.pathname}${url.search}${url.hash}`;
  const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (target === current) {
    if (!url.hash) window.scrollTo({ top: 0 });
    return;
  }
  if (options?.replace) {
    window.history.replaceState(null, "", target);
  } else {
    window.history.pushState(null, "", target);
  }
  window.dispatchEvent(new PopStateEvent("popstate"));
}

/**
 * Upgrades legacy `/spec` or `#/...` entry URLs to clean canonical pathnames once on mount.
 */
export function canonicalizeLegacyUrl(): void {
  const hash = window.location.hash;
  const pathname = window.location.pathname;
  const isLegacyHash = hash.startsWith("#/");
  const cleanPath = pathname.replace(/\/+$/, "");
  const isLegacyPath = cleanPath === "/spec" || cleanPath === "/faq";
  if (!isLegacyHash && !isLegacyPath) return;
  const route = resolveRouteFromLocation(pathname, hash);
  window.history.replaceState(null, "", pathForRoute(route));
}

export function isPlainSameOriginLinkClick(
  event: React.MouseEvent<HTMLElement>,
): string | null {
  if (event.defaultPrevented || event.button !== 0) return null;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
  const target = event.target;
  if (!(target instanceof Element)) return null;
  const anchor = target.closest("a[href]");
  if (!(anchor instanceof HTMLAnchorElement)) return null;
  if (anchor.target && anchor.target !== "_self") return null;
  if (anchor.hasAttribute("download")) return null;
  const rawHref = anchor.getAttribute("href");
  if (!rawHref || rawHref.startsWith("#") || rawHref.startsWith("mailto:") || rawHref.startsWith("tel:")) {
    return null;
  }
  const url = new URL(anchor.href, window.location.origin);
  if (url.origin !== window.location.origin) return null;
  // Let static files (e.g. /fonts/OFL.txt, /llms.txt) load normally.
  if (/\.[a-z0-9]+$/i.test(url.pathname)) return null;
  return `${url.pathname}${url.search}${url.hash}`;
}
