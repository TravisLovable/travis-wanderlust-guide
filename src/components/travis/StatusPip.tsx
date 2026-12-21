import * as React from "react";
import { cn } from "@/lib/utils";

export type StatusKind = "cleared" | "favorable" | "note" | "attention" | "blocker";

const META: Record<StatusKind, { label: string; color: string }> = {
  cleared:   { label: "Cleared",   color: "var(--signal-ok)" },
  favorable: { label: "Favorable", color: "var(--signal-ok)" },
  note:      { label: "Note",      color: "var(--signal-warn)" },
  attention: { label: "Attention", color: "var(--signal-warn)" },
  blocker:   { label: "Blocker",   color: "var(--signal-stop)" },
};

type StatusPipProps = React.HTMLAttributes<HTMLSpanElement> & {
  kind: StatusKind;
  label?: string;
};

export function StatusPip({ kind, label, className, ...rest }: StatusPipProps) {
  const meta = META[kind];
  return (
    <span
      {...rest}
      className={cn(
        "inline-flex items-center gap-1.5 font-travis",
        className,
      )}
      style={{
        fontSize: 12.5,
        color: meta.color,
      }}
    >
      <span
        aria-hidden
        className="inline-block"
        style={{
          width: 6,
          height: 6,
          borderRadius: 999,
          background: meta.color,
          boxShadow: `0 0 0 2px color-mix(in oklch, ${meta.color} 18%, transparent)`,
        }}
      />
      {label ?? meta.label}
    </span>
  );
}
