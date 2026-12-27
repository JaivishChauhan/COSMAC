import { ArrowLeft, Ban, CheckCircle2, Globe2, Mail, ShieldCheck, Tag } from "lucide-react";
import SpotlightCard from "@/components/SpotlightCard";

const STATUS_STATS = [
  { label: "Owner", value: "Jaivish Chauhan" },
  { label: "Code license", value: "Apache-2.0" },
  { label: "Canonical", value: "cosmac.pages.dev" },
] as const;

const PERMITTED = [
  "Truthful references such as \"compatible with COSMAC\" or \"implements the COSMAC specification\".",
  "Spec-compliant encoders, decoders, and scanners that interoperate with cosmac.pages.dev.",
  "Editorial, educational, academic, benchmark, and review content.",
  "Unmodified redistribution of official releases under Apache-2.0.",
  "Descriptive package suffixes or scopes (e.g. yourname-cosmac-adapter, @yourorg/cosmac-rust).",
] as const;

const PROHIBITED = [
  "Calling incompatible forks (altered math, geometry, palettes, framing, or ECC) \"COSMAC\", \"COSMAC Pro\", \"COSMAC+\", or \"COSMAC 2.0\".",
  "Labelling partial or experimental implementations as \"COSMAC compliant\" instead of \"experimental\".",
  "Registering domains, handles, app titles, or company names implying official affiliation.",
  "Displaying, modifying, or redistributing the official COSMAC logo, emblem, or SVG wordmark on third-party products.",
  "Using \"Official COSMAC\", \"COSMAC Certified\", \"COSMAC Verified\", or composite marks combining COSMAC with another logo.",
] as const;

export function Trademark() {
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
            <span>COSMAC™ · Brand Policy</span>
          </div>
          <h1 className="legal-title">Trademark.</h1>
          <p className="legal-lead">
            Policy governing the COSMAC™ name, wordmark, and logos. Open-source licenses
            (Apache-2.0 / CC BY 4.0) do not grant rights to use the COSMAC Marks.
          </p>

          <div className="legal-stats legal-stats--3" aria-label="Trademark summary">
            {STATUS_STATS.map((stat) => (
              <div key={stat.label} className="legal-stat">
                <span className="legal-stat-value">{stat.value}</span>
                <span className="legal-stat-label">{stat.label}</span>
              </div>
            ))}
          </div>
        </header>

        <div className="legal-bento">
          <SpotlightCard className="legal-card">
            <div className="legal-card-top">
              <span className="legal-card-icon" aria-hidden="true">
                <CheckCircle2 size={16} strokeWidth={1.9} />
              </span>
              <span className="legal-card-num">01</span>
            </div>
            <h2>Permitted uses</h2>
            <ul className="cl-list">
              {PERMITTED.map((item) => (
                <li key={item}>
                  <CheckCircle2 size={13} strokeWidth={2} aria-hidden="true" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </SpotlightCard>

          <SpotlightCard className="legal-card">
            <div className="legal-card-top">
              <span className="legal-card-icon" aria-hidden="true">
                <Ban size={16} strokeWidth={1.9} />
              </span>
              <span className="legal-card-num">02</span>
            </div>
            <h2>Prohibited uses</h2>
            <ul className="cl-list">
              {PROHIBITED.map((item) => (
                <li key={item}>
                  <Ban size={13} strokeWidth={2} aria-hidden="true" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </SpotlightCard>

          <SpotlightCard className="legal-card">
            <div className="legal-card-top">
              <span className="legal-card-icon" aria-hidden="true">
                <Tag size={16} strokeWidth={1.9} />
              </span>
              <span className="legal-card-num">03</span>
            </div>
            <h2>Mark status &amp; notation</h2>
            <p>
              COSMAC™ is currently an unregistered trademark claimed under common-law prior-use
              rights. Use ™ on the first prominent mention — do not use ®. Do not alter, abbreviate,
              pluralize, or stylize the wordmark in plain text.
            </p>
          </SpotlightCard>

          <SpotlightCard className="legal-card">
            <div className="legal-card-top">
              <span className="legal-card-icon" aria-hidden="true">
                <ShieldCheck size={16} strokeWidth={1.9} />
              </span>
              <span className="legal-card-num">04</span>
            </div>
            <h2>Required attribution</h2>
            <p>
              COSMAC™ is a trademark of Jaivish Chauhan (cosmac.pages.dev). Third-party projects
              referencing COSMAC must clarify that they are independent and not affiliated with or
              endorsed by COSMAC.
            </p>
          </SpotlightCard>
        </div>

        <div className="legal-meta-strip">
          <div className="legal-meta-item">
            <Globe2 size={15} strokeWidth={1.9} aria-hidden="true" />
            <div>
              <span>Primary canonical site</span>
              <strong>cosmac.pages.dev</strong>
            </div>
          </div>
          <div className="legal-meta-item">
            <Tag size={15} strokeWidth={1.9} aria-hidden="true" />
            <div>
              <span>Secondary alias</span>
              <strong>cosmac.codes</strong>
            </div>
          </div>
          <div className="legal-meta-item">
            <Mail size={15} strokeWidth={1.9} aria-hidden="true" />
            <div>
              <span>Permissions</span>
              <strong>Repository issue / discussion</strong>
            </div>
          </div>
        </div>

        <nav className="legal-links" aria-label="Related pages">
          <a href="/terms">Terms &amp; Brand</a>
          <a href="/privacy">Privacy Policy</a>
          <a href="/about">About</a>
          <a href="/changelog">Changelog</a>
        </nav>
      </div>
    </section>
  );
}
