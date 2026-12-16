/** On/off switch for monitoring a trip. On = Monitoring, off = Paused. Never deletes. */
export function MonitorToggle({
  on,
  onChange,
  label,
  disabled,
}: {
  on: boolean;
  onChange: (next: boolean) => void;
  /** Accessible name, e.g. "Monitor Lisbon". */
  label: string;
  disabled?: boolean;
}) {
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
        width: 40,
        height: 24,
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
          left: on ? 19 : 3,
          width: 18,
          height: 18,
          borderRadius: 999,
          background: "var(--bg)",
          transition: "left 0.15s ease",
        }}
      />
    </button>
  );
}
