// Onboarding: each step opens at its top (heading visible), and a searchable
// list sits above the keyboard.

/** How tall a dropdown under a field can be without going under the keyboard. */
export function listRoom(a: { viewportBottom: number; fieldBottom: number; min?: number; max?: number; gap?: number }): {
  height: number;
  /** Too little room: scroll the field up first. */
  scrollUp: boolean;
} {
  const min = a.min ?? 180, max = a.max ?? 300, gap = a.gap ?? 12;
  const room = a.viewportBottom - a.fieldBottom - gap;
  return { height: Math.max(min, Math.min(max, Math.floor(room))), scrollUp: room < min };
}
