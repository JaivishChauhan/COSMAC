import { ArrowLeft, Cpu, FileCode2, Globe2, HeartHandshake, Lock, Shapes, Sparkles } from "lucide-react";
import SpotlightCard from "@/components/SpotlightCard";

const PILLARS = [
  {
    icon: Shapes,
    index: "01",
    title: "Built for real surfaces",
    body: "Configurable polygons, circles, and rectangular lattices across hex, square, and triangle grids — with 9 dot patterns and 23+ curated palettes.",
  },
  {
    icon: Cpu,
    index: "02",
    title: "100% local engine",
    body: "Encoding, Reed-Solomon error correction, compression, exports, and Web Worker decoding all run on your device. No backend, no accounts, no uploads.",
  },
  {
    icon: FileCode2,
    index: "03",
    title: "Open specification",
    body: "Source code ships under Apache-2.0 and the specification and docs under CC BY 4.0 so anyone can inspect, audit, and build interoperable tools.",
  },
  {
    icon: HeartHandshake,
    index: "04",
    title: "Community fixes",
    body: "Encoder, decoder, and design improvements are welcome. When fixing a bug, report back with the root cause, fix summary, and verification results.",
  },
] as const;

const STATS = [
  { label: "Lattices", value: "3" },
  { label: "Dot patterns", value: "9" },
  { label: "Colour depths", value: "2–16" },
  { label: "Export formats", value: "6" },
] as const;

export function About() {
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
            <span>COSMAC™ · Project Overview</span>
          </div>
          <h1 className="legal-title">About COSMAC.</h1>
          <p className="legal-lead">
            Configurable Shape Multi-Color Array Code — an open, polygon-shaped 2D colour symbology
            with an in-browser reference studio, exporter, and live scanner.
          </p>

          <div className="legal-stats" aria-label="COSMAC highlights">
            {STATS.map((stat) => (
              <div key={stat.label} className="legal-stat">
                <span className="legal-stat-value">{stat.value}</span>
                <span className="legal-stat-label">{stat.label}</span>
              </div>
            ))}
          </div>
        </header>

        <div className="legal-bento">
          {PILLARS.map((item) => {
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

        <div className="legal-meta-strip">
          <div className="legal-meta-item">
            <Globe2 size={15} strokeWidth={1.9} aria-hidden="true" />
            <div>
              <span>Canonical site</span>
              <strong>cosmac.pages.dev</strong>
            </div>
          </div>
          <div className="legal-meta-item">
            <Sparkles size={15} strokeWidth={1.9} aria-hidden="true" />
            <div>
              <span>Created &amp; maintained by</span>
              <strong>Jaivish Chauhan</strong>
            </div>
          </div>
          <div className="legal-meta-item">
            <Lock size={15} strokeWidth={1.9} aria-hidden="true" />
            <div>
              <span>Data leaves your device</span>
              <strong>Never</strong>
            </div>
          </div>
        </div>

        <nav className="legal-links" aria-label="Related pages">
          <a href="/how-it-works">How it works</a>
          <a href="/changelog">Changelog</a>
          <a href="/privacy">Privacy Policy</a>
          <a href="/terms">Terms &amp; Brand</a>
        </nav>
      </div>
    </section>
  );
}
