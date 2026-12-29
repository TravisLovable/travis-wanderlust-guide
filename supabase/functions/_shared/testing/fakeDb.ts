// An in-memory stand-in for the Supabase client, enough for Ground's reads
// and writes in tests: eq filters match, other filters and ordering are
// ignored (a replay serves what was recorded). Every read is logged, so a
// test can check which places were queried.

// deno-lint-ignore-file no-explicit-any
type Row = Record<string, any>;
const KEYS: Record<string, string> = { aviation_feeds: "key", source_health: "source", embassy_alerts: "country_code", canada_travel_advice: "country_code" };

export class FakeDb {
  tables: Record<string, Row[]> = {};
  reads: { table: string; eq: Record<string, unknown> }[] = [];
  constructor(seed: Record<string, Row[]> = {}) {
    for (const [t, rows] of Object.entries(seed)) this.tables[t] = rows.map((r) => ({ ...r }));
  }
  rows(t: string): Row[] {
    return (this.tables[t] ??= []);
  }
  from(table: string) {
    return new Query(this, table);
  }
  rpc() {
    return Promise.resolve({ data: null, error: null });
  }
}

class Query {
  private eqs: Record<string, unknown> = {};
  private op: "select" | "update" | "delete" = "select";
  private patch: Row | null = null;
  constructor(private db: FakeDb, private table: string) {}
  select(_cols?: string) { return this; }
  eq(c: string, v: unknown) { this.eqs[c] = v; return this; }
  neq() { return this; } gte() { return this; } lte() { return this; } gt() { return this; } lt() { return this; }
  in() { return this; } not() { return this; } is() { return this; } ilike() { return this; } like() { return this; }
  order() { return this; } limit() { return this; } range() { return this; } filter() { return this; } or() { return this; }
  private match(): Row[] {
    const rows = this.db.rows(this.table).filter((r) => Object.entries(this.eqs).every(([c, v]) => r[c] === v));
    // Newest first, like the queries in the code.
    return [...rows].sort((a, b) => String(b.checked_at ?? b.fetched_at ?? "").localeCompare(String(a.checked_at ?? a.fetched_at ?? "")));
  }
  maybeSingle() {
    this.db.reads.push({ table: this.table, eq: { ...this.eqs } });
    return Promise.resolve({ data: this.match()[0] ?? null, error: null });
  }
  single() { return this.maybeSingle(); }
  insert(row: Row | Row[]) {
    for (const r of Array.isArray(row) ? row : [row]) this.db.rows(this.table).push({ ...r });
    return Promise.resolve({ data: null, error: null });
  }
  upsert(row: Row | Row[]) {
    const k = KEYS[this.table];
    for (const r of Array.isArray(row) ? row : [row]) {
      const rows = this.db.rows(this.table);
      const i = k ? rows.findIndex((x) => x[k] === r[k]) : -1;
      if (i >= 0) rows[i] = { ...rows[i], ...r };
      else rows.push({ ...r });
    }
    return Promise.resolve({ data: null, error: null });
  }
  update(patch: Row) { this.op = "update"; this.patch = patch; return this; }
  delete() { this.op = "delete"; return this; }
  then(res: (v: { data: Row[] | null; error: null }) => unknown, rej?: (e: unknown) => unknown) {
    try {
      if (this.op === "update") {
        for (const r of this.match()) Object.assign(r, this.patch);
        return Promise.resolve({ data: null, error: null }).then(res, rej);
      }
      if (this.op === "delete") {
        const keep = this.db.rows(this.table).filter((r) => !Object.entries(this.eqs).every(([c, v]) => r[c] === v));
        this.db.tables[this.table] = keep;
        return Promise.resolve({ data: null, error: null }).then(res, rej);
      }
      this.db.reads.push({ table: this.table, eq: { ...this.eqs } });
      return Promise.resolve({ data: this.match(), error: null }).then(res, rej);
    } catch (e) {
      return Promise.reject(e).then(res, rej);
    }
  }
}

/** No network in replays: any fetch fails (a source that isn't recorded counts as down). */
export function offline(): () => void {
  const real = globalThis.fetch;
  globalThis.fetch = (() => Promise.reject(new Error("offline (golden replay)"))) as typeof fetch;
  return () => void (globalThis.fetch = real);
}
