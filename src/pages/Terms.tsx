import { AlertTriangle, ArrowLeft, BookOpen, GitPullRequest, Scale, ShieldAlert, Tag } from "lucide-react";
import SpotlightCard from "@/components/SpotlightCard";

const LICENSES = [
  { label: "Source code", value: "Apache-2.0", href: "https://www.apache.org/licenses/LICENSE-2.0" },
  { label: "Spec & docs", value: "CC BY 4.0", href: "https://creativecommons.org/licenses/by/4.0/" },
  { label: "Typography", value: "SIL OFL 1.1", href: "/fonts/OFL.txt" },
] as const;

const TERMS = [
  {
    icon: Scale,
    index: "01",
    title: "Open-source licensing",
    body: "Software source code is licensed under Apache License 2.0, the specification and documentation under CC BY 4.0, and bundled Space Grotesk fonts under SIL OFL 1.1.",
  },
  {
    icon: Tag,
    index: "02",
    title: "Trademark & naming",
    body: "COSMAC™ is a trademark of Jaivish Chauhan (cosmac.pages.dev). Open-source licenses do not grant rights to the COSMAC name, wordmark, or official logos. See TRADEMARK.md for the full policy.",
  },
  {
    icon: ShieldAlert,
    index: "03",
    title: "Incompatible forks",
    body: "If you alter encoding math, grid geometry, framing, or error correction in a way that breaks interoperability with the official spec, you must rename the format and project.",
  },
  {
    icon: AlertTriangle,
    index: "04",
    title: "Provided as is",
    body: "COSMAC™ is provided without warranties of any kind. Always test printed symbols against your target material, lighting, and scanner before production use.",
  },
  {
    icon: GitPullRequest,
    index: "05",
    title: "Bug fixes & reporting",
    body: "The encoder and decoder are actively maintained. If you fix a bug or edge case, report back to the repository detailing what the bug was, its root cause, how you fixed it, and verification run.",
  },
  {
    icon: BookOpen,
    index: "06",
    title: "Canonical reference",
    body: "Treat cosmac.pages.dev and the repository docs as the single source of truth for the specification, licensing terms, and future trademark updates.",
  },
] as const;

export function Terms() {
  return (
    <section className="legal-page">
      <div className="legal-inner">
        <a className="legal-pill-back" href="/">
          <ArrowLeft size={13} strokeWidth={2.2} aria-hidden="true" />
          Back to home
        </a>

        <header className="legal-hero">
          <div className="legal-kicker">
            <span className="legal-dot" aria-hidden="true" />
            <span>COSMAC™ · Legal &amp; Brand</span>
          </div>
          <h1 className="legal-title">Terms &amp; Brand.</h1>
          <p className="legal-lead">
            Open-source licenses, trademark rules, warranty notice, and contribution expectations
            for COSMAC™ v1.0.
          </p>

          <div className="legal-license-row" aria-label="License badges">
            {LICENSES.map((lic) => (
              <a
                key={lic.label}
                className="legal-license-pill"
                href={lic.href}
                target="_blank"
                rel="noreferrer"
              >
                <span>{lic.label}</span>
                <strong>{lic.value}</strong>
              </a>
            ))}
          </div>
        </header>

        <div className="legal-bento">
          {TERMS.map((item) => {
            const Icon = item.icon;
            return (
              <SpotlightCard key={item.index} className="legal-card">
                <div className="legal-card-top">
                  <span className="legal-card-icon" aria-hidden="true">
                    <Icon size={16} strokeWidth={1.9} />
                  </span>
                  <span className="legal-card-num">{item.index}</span>
                </div>
                <h2>{item.title}</h2>
                <p>{item.body}</p>
              </SpotlightCard>
            );
          })}
        </div>

        <nav className="legal-links" aria-label="Related pages">
          <a href="/trademark">Trademark</a>
          <a href="/privacy">Privacy Policy</a>
          <a href="/about">About</a>
          <a href="/changelog">Changelog</a>
        </nav>
      </div>
    </section>
  );
}
