import { useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  Briefcase,
  ChevronDown,
  Code2,
  Cpu,
  Microscope,
  Palette,
  Printer,
  RotateCcw,
  Search,
  ShieldCheck,
  User,
  X,
} from "lucide-react";
import SpotlightCard from "@/components/SpotlightCard";
import {
  KNOWLEDGE_ENTRIES,
  KNOWLEDGE_ROLES,
  KNOWLEDGE_ROLE_MAP,
  filterAndPrioritiseEntries,
  type KnowledgeEntry,
  type KnowledgeRoleId,
} from "./knowledgeData";

const ROLE_ICON: Record<KnowledgeRoleId, typeof Palette> = {
  everyday: User,
  creative: Palette,
  print: Printer,
  business: Briefcase,
  developers: Code2,
  hardware: Cpu,
  research: Microscope,
  standards: ShieldCheck,
};

function renderQuestionWithHighlight(question: string, tag?: string) {
  if (!tag) return question;
  if (!question.toLowerCase().startsWith(tag.toLowerCase())) return question;
  const lead = question.slice(0, tag.length);
  const rest = question.slice(tag.length);
  return (
    <>
      <span className="kc-5w2h-word">{lead}</span>
      {rest}
    </>
  );
}

function EntryRow({
  entry,
  number,
  defaultOpen = false,
}: {
  entry: KnowledgeEntry;
  number: number;
  defaultOpen?: boolean;
}) {
  return (
    <details className="kc-entry-card" open={defaultOpen || undefined}>
      <summary className="kc-entry-summary">
        <span className="kc-entry-head">
          <span className="kc-entry-question">
            <span className="kc-entry-num" aria-hidden="true">
              {String(number).padStart(2, "0")}
            </span>
            {renderQuestionWithHighlight(entry.question, entry.generalTag)}
          </span>
        </span>
        <span className="kc-entry-chevron" aria-hidden="true">
          <ChevronDown size={16} />
        </span>
      </summary>
      <div className="kc-entry-body">
        <p>{entry.answer}</p>
        {entry.links && entry.links.length > 0 && (
          <div className="kc-entry-links">
            {entry.links.map((link) => (
              <a
                key={`${entry.id}-${link.label}`}
                className="kc-entry-link"
                href={link.href}
                target={link.external ? "_blank" : undefined}
                rel={link.external ? "noreferrer" : undefined}
              >
                {link.label}
                <ArrowUpRight size={12} aria-hidden="true" />
              </a>
            ))}
          </div>
        )}
      </div>
    </details>
  );
}

export function KnowledgePage() {
  const [activeRole, setActiveRole] = useState<KnowledgeRoleId | null>(null);
  const [query, setQuery] = useState("");

  const roleCounts = useMemo(() => {
    const counts = {} as Record<KnowledgeRoleId, number>;
    for (const role of KNOWLEDGE_ROLES) counts[role.id] = 0;
    for (const entry of KNOWLEDGE_ENTRIES) {
      for (const roleId of entry.roles) counts[roleId] += 1;
    }
    return counts;
  }, []);

  const selectedSet = useMemo(
    () => (activeRole ? new Set<KnowledgeRoleId>([activeRole]) : new Set<KnowledgeRoleId>()),
    [activeRole],
  );

  const { matched: entries } = useMemo(
    () => filterAndPrioritiseEntries(KNOWLEDGE_ENTRIES, selectedSet, query, true),
    [selectedSet, query],
  );

  const hasFilters = activeRole !== null || query.trim().length > 0;

  return (
    <article className="sp-page kc-page">
      <a className="back-link sp-back" href="/">
        <ArrowLeft size={14} aria-hidden="true" />
        Back to home
      </a>

      <header className="sp-hero-split kc-hero">
        <div className="sp-hero-copy">
          <p className="eyebrow">
            <span className="led led-orange" aria-hidden="true" />
            COSMAC™ · v1.0
          </p>
          <h1>Knowledge Centre.</h1>
          <p className="kc-mantra">
            Same technology. Different perspectives. Relevant answers.
          </p>
          <p className="sp-lede">
            Pick your role below or search across every question about COSMAC.
          </p>
          <div className="sp-hero-actions">
            <a className="btn" href="/">
              Open Studio
            </a>
            <a className="btn btn-ghost" href="/how-it-works">
              How it works
            </a>
          </div>
        </div>
      </header>

      <section className="sp-section kc-roles-section" aria-labelledby="kc-roles-heading">
        <div className="kc-section-bar">
          <div>
            <p className="kc-eyebrow-sm">Choose a role</p>
            <h2 id="kc-roles-heading">Who are you?</h2>
          </div>
          {activeRole && (
            <button
              type="button"
              className="kc-clear-btn"
              onClick={() => setActiveRole(null)}
            >
              <RotateCcw size={12} aria-hidden="true" />
              Show all
            </button>
          )}
        </div>

        <div className="kc-role-grid" role="group" aria-label="Filter answers by role">
          {KNOWLEDGE_ROLES.map((role, index) => {
            const Icon = ROLE_ICON[role.id];
            const active = activeRole === role.id;
            return (
              <SpotlightCard
                key={role.id}
                className={`kc-role-card${active ? " is-active" : ""}`}
                spotlightColor="#ff4d00"
                intensity={0.1}
                borderGlow={0.45}
                spotlightSize={220}
                flare={false}
              >
                <button
                  type="button"
                  className="kc-role-card-btn"
                  aria-pressed={active}
                  onClick={() => setActiveRole((current) => (current === role.id ? null : role.id))}
                >
                  <span className="kc-role-top">
                    <span className="kc-role-icon" aria-hidden="true">
                      <Icon size={16} />
                    </span>
                    <span className="kc-role-idx">{String(index + 1).padStart(2, "0")}</span>
                  </span>
                  <strong>{role.label}</strong>
                  <span className="kc-role-summary">{role.summary}</span>
                  <span className="kc-role-footer">{roleCounts[role.id]} answers</span>
                </button>
              </SpotlightCard>
            );
          })}
        </div>
      </section>

      <section className="sp-section kc-answers-section" aria-labelledby="kc-answers-heading">
        <div className="kc-section-bar">
          <div>
            <h2 id="kc-answers-heading">
              {activeRole ? KNOWLEDGE_ROLE_MAP[activeRole].label : "All questions"}
            </h2>
          </div>
          {hasFilters && (
            <button
              type="button"
              className="kc-clear-btn"
              onClick={() => {
                setActiveRole(null);
                setQuery("");
              }}
            >
              <RotateCcw size={12} aria-hidden="true" />
              Reset
            </button>
          )}
        </div>

        <label className="kc-search" style={{ marginBottom: 14 }}>
          <Search size={15} className="kc-search-icon" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search questions or answers…"
            aria-label="Search Knowledge Centre"
          />
          {query && (
            <button
              type="button"
              className="kc-search-clear"
              aria-label="Clear search"
              onClick={() => setQuery("")}
            >
              <X size={13} aria-hidden="true" />
            </button>
          )}
        </label>

        {entries.length === 0 ? (
          <div className="kc-empty">
            <p>No answers match “{query}”.</p>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setActiveRole(null);
                setQuery("");
              }}
            >
              Reset
            </button>
          </div>
        ) : (
          <div className="kc-entries-list">
            {entries.map((entry, idx) => (
              <EntryRow
                key={entry.id}
                entry={entry}
                number={idx + 1}
                defaultOpen={query.trim().length > 0 && idx === 0 && entries.length <= 2}
              />
            ))}
          </div>
        )}
      </section>
    </article>
  );
}
