import { ArrowLeft, CheckCircle2, Layers, Rocket, Shield, Sparkles } from "lucide-react";
import SpotlightCard from "@/components/SpotlightCard";

const RELEASES = [
  {
    version: "v1.0.0",
    tag: "Latest",
    date: "2026-12-27",
    title: "Public Launch Release",
    summary:
      "First public release of the COSMAC™ Studio, Web Worker Decoder, Knowledge Centre, and reorganized reference codec.",
    groups: [
      {
        icon: Layers,
        heading: "Symbology & Studio",
        items: [
          "Hexagonal, square, and triangular lattices with rect, circle, and polygon (3–12) outlines.",
          "9 dot patterns, 2 / 4 / 8 / 16 colour depths, 23+ curated palettes, dual-channel pips, and interstitial pockets.",
          "Auto-growing grid capacity, dynamic rotating tips, floating mobile dock, and light/dark themes.",
        ],
      },
      {
        icon: Sparkles,
        heading: "Exports & Decoder",
        items: [
          "Lossless and web exports (SVG, PNG, JPG, WebP, JXL, PDF) with short, payload-free filenames.",
          "Local Web Worker verification plus upload and live camera decoding with tilt and lighting recovery.",
        ],
      },
      {
        icon: Shield,
        heading: "Architecture & Launch Docs",
        items: [
          "Framework-agnostic core split cleanly into encoder, decoder, renderer, and shared modules.",
          "Added About, Changelog, Privacy Policy, and Terms & Brand pages plus Security and Contributing guides.",
        ],
      },
    ],
  },
] as const;

export function Changelog() {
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
            <span>COSMAC™ · Release History</span>
          </div>
          <h1 className="legal-title">Changelog.</h1>
          <p className="legal-lead">
            Public release highlights for the COSMAC™ Studio, reference codec, exporter, and
            documentation.
          </p>
        </header>

        <div className="cl-timeline">
          {RELEASES.map((release) => (
            <article key={release.version} className="cl-entry">
              <div className="cl-rail">
                <span className="cl-version-pill">
                  <Rocket size={12} strokeWidth={2.1} aria-hidden="true" />
                  {release.version}
                </span>
                <span className="cl-tag">{release.tag}</span>
                <time className="cl-date">{release.date}</time>
              </div>

              <div className="cl-content">
                <h2 className="cl-entry-title">{release.title}</h2>
                <p className="cl-entry-summary">{release.summary}</p>

                <div className="cl-groups">
                  {release.groups.map((group) => {
                    const Icon = group.icon;
                    return (
                      <SpotlightCard key={group.heading} className="legal-card cl-group-card">
                        <div className="cl-group-head">
                          <span className="legal-card-icon" aria-hidden="true">
                            <Icon size={15} strokeWidth={1.9} />
                          </span>
                          <h3>{group.heading}</h3>
                        </div>
                        <ul className="cl-list">
                          {group.items.map((item) => (
                            <li key={item}>
                              <CheckCircle2 size={13} strokeWidth={2} aria-hidden="true" />
                              <span>{item}</span>
                            </li>
                          ))}
                        </ul>
                      </SpotlightCard>
                    );
                  })}
                </div>
              </div>
            </article>
          ))}
        </div>

        <nav className="legal-links" aria-label="Related pages">
          <a href="/about">About</a>
          <a href="/how-it-works">How it works</a>
          <a href="/privacy">Privacy Policy</a>
          <a href="/terms">Terms &amp; Brand</a>
        </nav>
      </div>
    </section>
  );
}
