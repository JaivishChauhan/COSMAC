import type { Route } from "../utils/router";
import {
  AUTHOR_GITHUB,
  AUTHOR_SAME_AS,
  ROUTE_META,
  SITE_AUTHOR,
  SITE_NAME,
  SITE_REPO,
  SITE_URL,
  routeUrl,
} from "./routeMeta";

type JsonLdNode = Record<string, unknown>;

const WEBSITE_ID = `${SITE_URL}/#website`;
const PERSON_ID = `${SITE_URL}/#author`;
const STUDIO_ID = `${SITE_URL}/#studio`;

const PAGE_TYPES: Record<Route, string> = {
  home: "WebPage",
  "how-it-works": "TechArticle",
  knowledge: "CollectionPage",
  about: "AboutPage",
  changelog: "CollectionPage",
  privacy: "WebPage",
  terms: "WebPage",
  trademark: "WebPage",
};

function breadcrumb(route: Route, url: string): JsonLdNode {
  return {
    "@type": "BreadcrumbList",
    "@id": `${url}#breadcrumb`,
    itemListElement: [
      { "@type": "ListItem", position: 1, name: SITE_NAME, item: routeUrl("/") },
      { "@type": "ListItem", position: 2, name: ROUTE_META[route].title, item: url },
    ],
  };
}

export function buildRouteJsonLd(route: Route): JsonLdNode {
  const meta = ROUTE_META[route];
  const url = routeUrl(meta.path);
  const graph: JsonLdNode[] = [
    {
      "@type": "WebSite",
      "@id": WEBSITE_ID,
      url: routeUrl("/"),
      name: SITE_NAME,
      alternateName: "Configurable Shape Multi-Color Array Code",
      description: ROUTE_META.home.description,
      inLanguage: "en",
      publisher: { "@id": PERSON_ID },
    },
    {
      "@type": "Person",
      "@id": PERSON_ID,
      name: SITE_AUTHOR,
      url: AUTHOR_GITHUB,
      sameAs: AUTHOR_SAME_AS,
    },
    {
      "@type": "WebApplication",
      "@id": STUDIO_ID,
      name: "COSMAC Studio",
      url: `${routeUrl("/")}#customise`,
      applicationCategory: "DeveloperApplication",
      operatingSystem: "Any",
      browserRequirements: "Requires JavaScript and Web Workers",
      isAccessibleForFree: true,
      codeRepository: SITE_REPO,
      softwareVersion: "1.0.0",
      programmingLanguage: "TypeScript",
      featureList: [
        "Hexagon, triangle, and square lattices",
        "Rectangle, circle, and 3-12 sided polygon field outlines",
        "2, 4, 8, or 16 colour depths",
        "Reed-Solomon error correction (L, M, Q, H)",
        "PNG, SVG, JPG, WebP, JXL, and PDF export",
        "Local Web Worker decoding",
      ],
      isPartOf: { "@id": WEBSITE_ID },
      author: { "@id": PERSON_ID },
      license: "https://www.apache.org/licenses/LICENSE-2.0",
      offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
    },
  ];

  const page: JsonLdNode = {
    "@type": PAGE_TYPES[route],
    "@id": `${url}#webpage`,
    url,
    name: meta.title,
    description: meta.description,
    inLanguage: "en",
    isPartOf: { "@id": WEBSITE_ID },
    author: { "@id": PERSON_ID },
  };
  if (route === "how-it-works") page.headline = meta.title;
  graph.push(page);
  if (route !== "home") graph.push(breadcrumb(route, url));

  return { "@context": "https://schema.org", "@graph": graph };
}

export function serializeJsonLd(route: Route): string {
  return JSON.stringify(buildRouteJsonLd(route)).replace(/</g, "\\u003c");
}
