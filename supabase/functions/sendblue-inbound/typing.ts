// Typing bubble while Travis works on a reply (iMessage only).
// Each start shows the bubble for SHOW_MS; we refresh every REFRESH_MS, so if
// the function dies mid-reply the bubble clears itself within SHOW_MS.
import { sendblueTyping } from "../_shared/sendblue.ts";

const SHOW_MS = 25_000;
const REFRESH_MS = 20_000;

export type Typing = {
  /** Show it again now (an incoming message clears the bubble on the phone). */
  kick(): void;
  /** Stop refreshing and clear it. Safe to call more than once. */
  stop(): Promise<void>;
};

export function startTyping(phone: string, line: string | null): Typing {
  let stopped = false;
  let legacy = false;
  const start = () => {
    if (stopped) return;
    void sendblueTyping(phone, line, "start", SHOW_MS).then((r) => { if (r.legacy) legacy = true; }).catch(() => {});
  };
  start();
  const timer = setInterval(start, REFRESH_MS);
  return {
    kick: start,
    async stop() {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
      if (!legacy) await sendblueTyping(phone, line, "stop").catch(() => {});
    },
  };
}
