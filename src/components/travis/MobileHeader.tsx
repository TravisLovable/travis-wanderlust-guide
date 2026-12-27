import * as React from "react";
import { Logo } from "./Logo";
import { UserMenu } from "./UserMenu";
import { LiveChip } from "./LiveChip";

/**
 * Mobile-only persistent header (<768px); desktop uses the sticky Topbar.
 * Travis wordmark · LIVE (only while Travis is monitoring) · account avatar.
 * Shared by the homepage and the resolve screen so the row stays identical.
 * Where the trip starts from is on the page ("From Tampa · Change"); the
 * passport is in the account menu and on the Entry card.
 */
export function MobileHeader() {
  return (
    <header
      className="flex md:hidden items-center justify-between gap-3 px-5 border-b border-travis-hair"
      // Safe-area top so the wordmark clears the status bar / Dynamic Island.
      // Content row stays 56px; the inset is added on top (border-box).
      style={{ height: "calc(56px + var(--sat))", paddingTop: "var(--sat)" }}
    >
      <Logo />
      <div className="flex items-center gap-2.5">
        <LiveChip />
        <UserMenu />
      </div>
    </header>
  );
}
