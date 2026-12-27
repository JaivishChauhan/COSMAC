import { useState } from "react";

export function useLogoReplay() {
  const [logoRun, setLogoRun] = useState(0);

  const replayLogo = () => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    setLogoRun((n) => n + 1);
  };

  return { logoRun, replayLogo };
}
