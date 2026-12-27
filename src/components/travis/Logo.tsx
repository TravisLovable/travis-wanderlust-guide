import * as React from "react";
import { cn } from "@/lib/utils";

type LogoProps = React.HTMLAttributes<HTMLSpanElement> & {
  size?: number;
};

/**
 * The Travis wordmark, used by every header (Topbar, MobileHeader).
 * Until a real logo exists it is "Travis" set in the hero display face;
 * swap the mark here and every header picks it up.
 */
export function Logo({ size = 17, className, style, ...rest }: LogoProps) {
  return (
    <span
      {...rest}
      className={cn("font-travis-display uppercase text-travis-ink", className)}
      style={{
        fontSize: size,
        fontWeight: 500,
        letterSpacing: "-0.03em",
        lineHeight: 1,
        ...style,
      }}
    >
      Travis
    </span>
  );
}
