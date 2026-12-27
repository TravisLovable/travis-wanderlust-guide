/** On/off switch for monitoring a trip. On = Monitoring, off = Paused. Never deletes. */
export function MonitorToggle({
  on,
  onChange,
  label,
  disabled,
  size = "md",
}: {
  on: boolean;
  onChange: (next: boolean) => void;
  /** Accessible name, e.g. "Monitor Lisbon". */
  label: string;
  disabled?: boolean;
  /** "sm" for the results page's bottom row. */
  size?: "sm" | "md";
}) {
  const w = size === "sm" ? 32 : 40, h = size === "sm" ? 20 : 24, k = h - 6;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        onChange(!on);
      }}
      className="relative shrink-0 cursor-pointer border-0 p-0"
      style={{
        width: w,
        height: h,
        borderRadius: 999,
        background: on ? "var(--signal-ok)" : "var(--hair-strong)",
        transition: "background 0.15s ease",
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <span
        aria-hidden
        style={{
          position: "absolute",
          top: 3,
          left: on ? w - k - 3 : 3,
          width: k,
          height: k,
          borderRadius: 999,
          background: "var(--bg)",
          transition: "left 0.15s ease",
        }}
      />
    </button>
  );
}
