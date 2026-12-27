import * as React from "react";
import { cn } from "@/lib/utils";
import { Logo } from "./Logo";
import { LiveChip } from "./LiveChip";
import { UserMenu } from "./UserMenu";

type TopbarProps = {
  trailing?: React.ReactNode;
  className?: string;
};

/**
 * Desktop top bar — 52px, sticky, glass background. Hidden under `md`;
 * the mobile shell uses IOSNavBar instead.
 */
export function Topbar({
  trailing,
  className,
}: TopbarProps) {
  return (
    <header
      className={cn(
        "hidden md:flex sticky top-0 z-40 items-center justify-between gap-6",
        "border-b border-travis-hair backdrop-blur-md",
        className,
      )}
      style={{
        // Safe-area top for tablet/landscape where this bar is visible and sticky.
        height: "calc(52px + var(--sat))",
        paddingTop: "var(--sat)",
        paddingLeft: 24,
        paddingRight: 24,
        background: "color-mix(in oklch, var(--bg) 88%, transparent)",
      }}
    >
      <Logo />

      <div className="flex items-center gap-4">
        <LiveChip />
        {trailing}
        {/* Self-gates: renders only when useAuth() reports an authenticated user.
            Lives in Topbar so it appears on every page that uses the bar (/, /search). */}
        <UserMenu />
      </div>
    </header>
  );
}
