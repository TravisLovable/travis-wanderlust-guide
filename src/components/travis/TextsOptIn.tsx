import * as React from "react";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { smsHref, type LinkText } from "@/lib/texting";

/**
 * "Turn on texts": one tap opens Messages with a pre-filled first text that
 * carries a one-time code. Sending it links the phone and opts it in, so the
 * consent line sits right above the button.
 */
export function TextsOptIn({
  text,
  title,
  description,
  onClose,
  onSent,
}: {
  text: LinkText | null;
  title: string;
  description: string;
  onClose: () => void;
  /** Called when "Text Travis" opens Messages. */
  onSent?: () => void;
}) {
  return (
    <Dialog open={!!text} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="max-w-[380px] focus:outline-none"
        style={{ background: "var(--bg)", color: "var(--ink)" }}
        // Focus the dialog itself (screen readers start at the title) instead of
        // ringing the first button on open.
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement | null)?.focus();
        }}
      >
        <DialogTitle className="font-travis" style={{ fontSize: 20, letterSpacing: "-0.01em" }}>
          {title}
        </DialogTitle>
        <DialogDescription className="font-travis" style={{ fontSize: 15, color: "var(--ink-2)", lineHeight: 1.5 }}>
          {description} Send one text to connect your phone.
        </DialogDescription>
        <p className="font-travis" style={{ fontSize: 12, color: "var(--ink-3)", lineHeight: 1.45, margin: 0 }}>
          By sending it you agree to get texts from Travis about your trips. Msg &amp; data rates may apply. Reply STOP anytime.
        </p>
        {text && (
          <a
            href={smsHref(text.number, text.body)}
            onClick={() => {
              onSent?.();
              setTimeout(onClose, 500);
            }}
            className="w-full font-travis flex items-center justify-center no-underline"
            style={{
              background: "var(--ink)",
              color: "var(--bg)",
              padding: "16px 22px",
              fontSize: 16,
              borderRadius: 8,
              marginTop: 4,
            }}
          >
            Text Travis
          </a>
        )}
        <button
          type="button"
          onClick={onClose}
          className="w-full cursor-pointer bg-transparent border-0 font-travis"
          style={{ fontSize: 14, color: "var(--ink-3)", padding: "6px 0" }}
        >
          Not now
        </button>
      </DialogContent>
    </Dialog>
  );
}
