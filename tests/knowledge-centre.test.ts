import { describe, expect, it } from "vitest";
import {
  KNOWLEDGE_ENTRIES,
  KNOWLEDGE_ROLES,
  KNOWLEDGE_TOPICS,
  filterAndPrioritiseEntries,
  type KnowledgeRoleId,
} from "@/features/knowledge/knowledgeData";

describe("Knowledge Centre data & filtering", () => {
  it("loads 7 general 5W2H entries plus 33 single-topic entries across 8 roles and 12 topics", () => {
    expect(KNOWLEDGE_ROLES.length).toBe(8);
    expect(KNOWLEDGE_TOPICS.length).toBe(12);
    expect(KNOWLEDGE_ENTRIES.filter((entry) => entry.generalTag).length).toBe(7);
    expect(KNOWLEDGE_ENTRIES.length).toBe(40);
  });

  it("returns all entries when no roles, topic, or query are active", () => {
    const { matched, other } = filterAndPrioritiseEntries(
      KNOWLEDGE_ENTRIES,
      new Set(),
      "",
      false,
      null,
    );
    expect(matched.length).toBe(KNOWLEDGE_ENTRIES.length);
    expect(other.length).toBe(0);
  });

  it("prioritises featured and multi-role matches while keeping remaining questions", () => {
    const roles = new Set<KnowledgeRoleId>(["print"]);
    const { matched, other } = filterAndPrioritiseEntries(
      KNOWLEDGE_ENTRIES,
      roles,
      "",
      false,
      null,
    );
    expect(matched.length).toBeGreaterThan(0);
    expect(matched[0].roles).toContain("print");
    expect(matched.length + other.length).toBe(KNOWLEDGE_ENTRIES.length);
  });

  it("filters by cross-category topic and matchedOnly toggle", () => {
    const roles = new Set<KnowledgeRoleId>(["standards"]);
    const { matched, other } = filterAndPrioritiseEntries(
      KNOWLEDGE_ENTRIES,
      roles,
      "",
      true,
      "Security",
    );
    expect(matched.length).toBeGreaterThan(0);
    expect(matched.every((entry) => entry.roles.includes("standards"))).toBe(true);
    expect(matched.every((entry) => entry.topics.includes("Security"))).toBe(true);
    expect(other.length).toBe(0);
  });

  it("searches universally across questions, answers, 5W2H tags, topics, and role labels", () => {
    const { matched } = filterAndPrioritiseEntries(
      KNOWLEDGE_ENTRIES,
      new Set(),
      "colour-blind",
      false,
      null,
    );
    expect(matched.map((e) => e.id)).toContain("colour-blind-accessibility");
  });
});
