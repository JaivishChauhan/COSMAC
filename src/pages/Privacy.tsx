import { ArrowLeft, Camera, Cookie, ExternalLink, HardDrive, Server, ShieldCheck } from "lucide-react";
import SpotlightCard from "@/components/SpotlightCard";

const PROMISES = [
  { label: "Payloads uploaded", value: "0 bytes" },
  { label: "Tracking cookies", value: "None" },
  { label: "User accounts", value: "None" },
  { label: "Processing", value: "Local" },
] as const;

const SECTIONS = [
  {
    icon: HardDrive,
    index: "01",
    title: "Local-only processing",
    body: "Symbol generation, verification, image export, and decoding run locally on your device using JavaScript, Web Workers, and WebAssembly. Your text payloads, uploaded images, and exported files never leave your browser.",
  },
  {
    icon: Camera,
    index: "02",
    title: "Camera access",
    body: "When you enable live camera scanning in the Decoder, frames are processed strictly in memory on your device. Camera access stops immediately when you stop the camera or close the tab. Nothing is recorded or transmitted.",
  },
  {
    icon: Cookie,
    index: "03",
    title: "Cookies & local storage",
    body: "COSMAC™ does not use advertising cookies, analytics trackers, or user accounts. Your browser stores only basic UI preferences locally (such as theme and studio defaults), which you can clear anytime in browser settings.",
  },
  {
    icon: Server,
    index: "04",
    title: "Static hosting",
    body: "The site is delivered as static files via Cloudflare Pages. As with any website, standard infrastructure logs (IP address, timestamp, and requested path) may be processed temporarily by the host for security and reliability.",
  },
  {
    icon: ExternalLink,
    index: "05",
    title: "External links",
    body: "Decoded payloads or links to licenses and documentation may point to third-party sites. Always inspect decoded URLs before opening them in your browser.",
  },
  {
    icon: ShieldCheck,
    index: "06",
    title: "Policy updates",
    body: "If this policy changes, updates will be published directly at https://cosmac.pages.dev/privacy with no hidden tracking introduced silently.",
  },
] as const;

export function Privacy() {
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
            <span>COSMAC™ · Legal</span>
          </div>
          <h1 className="legal-title">Privacy Policy.</h1>
          <p className="legal-lead">
            COSMAC™ runs entirely in your browser. We do not collect, upload, sell, or track the
            payloads you encode or the images you scan.
          </p>

          <div className="legal-stats" aria-label="Privacy summary">
            {PROMISES.map((item) => (
              <div key={item.label} className="legal-stat">
                <span className="legal-stat-value">{item.value}</span>
                <span className="legal-stat-label">{item.label}</span>
              </div>
            ))}
          </div>
        </header>

        <div className="legal-bento">
          {SECTIONS.map((section) => {
            const Icon = section.icon;
            return (
              <SpotlightCard key={section.index} className="legal-card">
                <div className="legal-card-top">
                  <span className="legal-card-icon" aria-hidden="true">
                    <Icon size={16} strokeWidth={1.9} />
                  </span>
                  <span className="legal-card-num">{section.index}</span>
                </div>
                <h2>{section.title}</h2>
                <p>{section.body}</p>
              </SpotlightCard>
            );
          })}
        </div>

        <nav className="legal-links" aria-label="Related pages">
          <a href="/terms">Terms &amp; Brand</a>
          <a href="/about">About</a>
          <a href="/changelog">Changelog</a>
        </nav>
      </div>
    </section>
  );
}
