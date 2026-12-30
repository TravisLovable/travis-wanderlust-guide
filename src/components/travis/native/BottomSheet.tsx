import * as React from "react";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerTitle,
} from "@/components/ui/drawer";
import { cn } from "@/lib/utils";
import { ChevronLeftIcon } from "../IconSet";

type BottomSheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: React.ReactNode;
  description?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  contentClassName?: string;
  /** Put focus back where it was when the sheet closes (default). False: focus nothing (no keyboard). */
  restoreFocus?: boolean;
  /** Sub-screen: a "‹ {backLabel}" button top-left. */
  onBack?: () => void;
  backLabel?: string;
};

/**
 * Travis-styled bottom sheet (vaul Drawer): swipe down to close, plus "Done"
 * top-right on every sheet. Title in the app's sans; a sub-screen gets a back
 * button top-left.
 */
export function BottomSheet({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  contentClassName,
  onBack,
  backLabel = "Back",
  restoreFocus = true,
}: BottomSheetProps) {
  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent
        onCloseAutoFocus={restoreFocus ? undefined : (e) => e.preventDefault()}
        className={cn(
          "bg-travis-bg-raised border-travis-hair-strong font-travis text-travis-ink max-h-[92dvh]",
          contentClassName,
        )}
      >
        <div className="grid items-center" style={{ gridTemplateColumns: "1fr auto 1fr", padding: "10px 12px 6px" }}>
          <div>
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="inline-flex items-center gap-0.5 bg-transparent border-0 cursor-pointer font-travis"
                style={{ fontSize: 15, color: "var(--ink-2)", padding: "6px 4px" }}
              >
                <ChevronLeftIcon width={16} height={16} />
                {backLabel}
              </button>
            )}
          </div>
          <DrawerTitle
            className="font-travis text-travis-ink text-center truncate"
            style={{ fontSize: 17, fontWeight: 600, letterSpacing: "-0.01em", margin: 0 }}
          >
            {title}
          </DrawerTitle>
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              className="bg-transparent border-0 cursor-pointer font-travis"
              style={{ fontSize: 15, fontWeight: 600, color: "var(--ink)", padding: "6px 4px" }}
            >
              Done
            </button>
          </div>
        </div>
        {description ? (
          <DrawerDescription className="text-travis-ink-3 text-center" style={{ fontSize: 13, padding: "0 16px 8px" }}>
            {description}
          </DrawerDescription>
        ) : (
          <DrawerDescription className="sr-only">{typeof title === "string" ? title : "Sheet"}</DrawerDescription>
        )}
        <div className="px-4 pb-4 overflow-auto" style={{ paddingBottom: "calc(16px + var(--sab))" }}>{children}</div>
        {footer && <DrawerFooter>{footer}</DrawerFooter>}
      </DrawerContent>
    </Drawer>
  );
}
