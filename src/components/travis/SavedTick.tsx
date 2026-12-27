import * as React from "react";

/** Quiet "✓ Saved", shown for 2 s after `flash()`. */
export function useSavedFlash() {
  const [on, setOn] = React.useState(false);
  const t = React.useRef<number>();
  const flash = React.useCallback(() => {
    setOn(true);
    window.clearTimeout(t.current);
    t.current = window.setTimeout(() => setOn(false), 2000);
  }, []);
  React.useEffect(() => () => window.clearTimeout(t.current), []);
  return { saved: on, flash };
}

export function SavedTick({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <span className="font-travis inline-flex items-center gap-1" style={{ fontSize: 12, color: "var(--ink-3)" }}>
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
        <path d="M5 12.5l4.5 4.5L19 7.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      Saved
    </span>
  );
}
