import { Suspense, useEffect, useRef, type ReactNode } from "react";

function ContentReady() {
  useEffect(() => {
    window.dispatchEvent(new Event("resize"));
  }, []);
  return null;
}

export function LazySection({
  id,
  shown,
  onNear,
  children,
}: {
  id: string;
  shown: boolean;
  onNear: (id: string) => void;
  children: ReactNode;
}) {
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const nearRef = useRef(onNear);

  useEffect(() => {
    nearRef.current = onNear;
  });

  useEffect(() => {
    if (shown) return;
    const sentinel = sentinelRef.current;
    if (!sentinel) return;
    if (!("IntersectionObserver" in window)) {
      nearRef.current(id);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        nearRef.current(id);
      },
      { rootMargin: "800px 0px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [id, shown]);

  if (!shown) return <div ref={sentinelRef} aria-hidden="true" />;
  return (
    <Suspense fallback={<div className="lazy-fallback" aria-hidden="true" />}>
      <ContentReady />
      {children}
    </Suspense>
  );
}
