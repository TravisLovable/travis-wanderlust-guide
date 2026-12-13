/** Trusted traveler programs on the profile (users.travel_programs). No member numbers. */
export type ProgramKey = 'global_entry' | 'precheck' | 'clear' | 'nexus' | 'mpc';
export type TravelPrograms = Partial<Record<ProgramKey, { expires: string | null }>>;

export const PROGRAMS: { key: ProgramKey; label: string; note?: string; noExpiry?: boolean }[] = [
  { key: 'global_entry', label: 'Global Entry', note: 'Includes TSA PreCheck' },
  { key: 'precheck', label: 'TSA PreCheck' },
  { key: 'clear', label: 'CLEAR' },
  { key: 'nexus', label: 'NEXUS', note: 'Includes Global Entry' },
  { key: 'mpc', label: 'Mobile Passport Control', note: 'CBP app', noExpiry: true },
];

/** Keep only known keys and valid YYYY-MM expiries (the column has a CHECK). */
export function cleanPrograms(p: unknown): TravelPrograms {
  const out: TravelPrograms = {};
  if (!p || typeof p !== 'object') return out;
  for (const { key } of PROGRAMS) {
    const v = (p as Record<string, unknown>)[key] as { expires?: unknown } | undefined;
    if (!v || typeof v !== 'object') continue;
    const e = typeof v.expires === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v.expires) ? v.expires : null;
    out[key] = { expires: e };
  }
  return out;
}
