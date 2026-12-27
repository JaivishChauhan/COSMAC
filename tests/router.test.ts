import { describe, expect, it } from "vitest";
import { pathForRoute, resolveRouteFromLocation } from "@/utils/router";

describe("resolveRouteFromLocation", () => {
  it("resolves clean History API paths", () => {
    expect(resolveRouteFromLocation("/", "")).toBe("home");
    expect(resolveRouteFromLocation("/how-it-works", "")).toBe("how-it-works");
    expect(resolveRouteFromLocation("/how-it-works/", "")).toBe("how-it-works");
    expect(resolveRouteFromLocation("/knowledge", "")).toBe("knowledge");
  });

  it("maps legacy /spec, /faq, and hash URLs to canonical routes", () => {
    expect(resolveRouteFromLocation("/spec", "")).toBe("how-it-works");
    expect(resolveRouteFromLocation("/faq", "")).toBe("knowledge");
    expect(resolveRouteFromLocation("/", "#/spec")).toBe("how-it-works");
    expect(resolveRouteFromLocation("/", "#/how-it-works")).toBe("how-it-works");
    expect(resolveRouteFromLocation("/", "#/faq")).toBe("knowledge");
    expect(resolveRouteFromLocation("/", "#/knowledge")).toBe("knowledge");
  });

  it("falls back unknown paths and section fragments to home", () => {
    expect(resolveRouteFromLocation("/unknown", "")).toBe("home");
    expect(resolveRouteFromLocation("/", "#main")).toBe("home");
  });

  it("keeps canonical paths without hashes", () => {
    expect(pathForRoute("home")).toBe("/");
    expect(pathForRoute("how-it-works")).toBe("/how-it-works");
    expect(pathForRoute("knowledge")).toBe("/knowledge");
  });
});
