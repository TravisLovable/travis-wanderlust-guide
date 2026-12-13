# Backlog

Not scheduled. Move an item out of here when it's picked up.

## Multi-city (on hold, Dec 12, 2026)

Scoped, not built. On hold by product decision.

| Part | What it involves | Effort |
|---|---|---|
| Trips → ordered stops | New stops table; today's trips become 1-stop trips; alerts and flight watching work per stop | 2–3 days |
| Stops from texted flights | Each stay of 20+ hours between flights becomes a stop; the reply lists the stops to confirm | 1–2 days |
| Stop switcher on results | Tabs for each stop in the header, cards per stop, a brief per stop plus a whole-trip line | 2–3 days |
| Schengen 90/180 | Count days across the trip's Schengen stops. Earlier trips only count if Travis knows about them | 1–2 days |
| Passport validity from final departure | Apply the rule from the last stop's departure date | ½ day |
| Transit visas at connections | Needs a source; our visa data may not cover transit. Research first | 1 day research + 1–2 build |
| Onward-ticket requirements | No free trusted source known. Research before committing | research |
| "Add a stop" in search | New search UI | ~2 days |

Total: about 2½–3½ weeks, plus the two research items.

## Later (agreed, not yet started)

- "What this changes": the one text on a cancellation, heavy delay or schedule change (connections, entry, arrival day, customs, other bookings, Level 1 alternatives). Test with injected fake changes.
- Departure-airport alerts: PreCheck checkpoint table, then wait alerts (disruptions now come from the Ground live layer, departure stop) (needs ~4 weeks of wait history, from about Jan 9, 2027).
- Program reminder texts: PreCheck 6 months and 60 days before expiry; Global Entry and NEXUS 12 months and 3 months before (NEXUS to verify). Don't state the Global Entry grace period.
- Hotel and rental-car confirmations by text (no confirmation numbers, image not stored).
- Out of scope: Duffel (Level 2 rebooking) and refunds.
