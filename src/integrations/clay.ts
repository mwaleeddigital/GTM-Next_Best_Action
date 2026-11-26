// Clay: accounts go out to a Clay table (webhook source), Clay enriches them (champion job changes, open GTM roles,
// funding) and an HTTP API column posts each row back to /hooks/clay. A row coming back can fire a play at once.
import type { DB } from "../lib/db.ts";
import type { Settings } from "../config.ts";
import { rng } from "../lib/rng.ts";

export interface ClayRow {
  account_id: string; domain?: string; champion_left?: number | boolean; champion_new_company?: string | null;
  gtm_roles_open?: number; funding?: string | null; funding_date?: string | null;
}

export class Clay {
  readonly mode: "mock" | "live";
  constructor(private db: DB, private s: Settings["clay"]) {
    this.mode = s.webhookUrl ? "live" : "mock";
  }

  /** Send accounts to the Clay table. In mock mode Clay's answer is simulated and applied straight away. */
  async push(accountIds: string[], callbackUrl: string): Promise<{ sent: number; applied: number }> {
    const accts = accountIds.length ? this.db.all<{ id: string; name: string; domain: string }>(
      `SELECT id, name, domain FROM accounts WHERE id IN (${accountIds.map(() => "?").join(",")})`, ...accountIds) : [];
    if (this.mode === "live") {
      for (const a of accts) {
        const r = await fetch(this.s.webhookUrl, { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ account_id: a.id, company: a.name, domain: a.domain, callback_url: callbackUrl }) });
        if (!r.ok) throw new Error(`Clay webhook ${r.status}`);
      }
      return { sent: accts.length, applied: 0 };
    }
    const r = rng(Date.now() % 100000);
    let applied = 0;
    for (const a of accts) {
      const cur = this.db.get<Record<string, any>>("SELECT * FROM enrichment WHERE account_id = ?", a.id) ?? {};
      applyClayRow(this.db, { account_id: a.id, gtm_roles_open: Math.max(0, (cur.gtm_roles_open ?? 0) + r.int(-1, 2)),
        champion_left: cur.champion_left ?? 0, champion_new_company: cur.champion_new_company ?? null,
        funding: cur.funding ?? null, funding_date: cur.funding_date ?? null }, "clay (simulated)");
      applied++;
    }
    return { sent: accts.length, applied };
  }
}

export function applyClayRow(db: DB, row: ClayRow, source = "clay") {
  db.run(`INSERT INTO enrichment (account_id, champion_left, champion_new_company, gtm_roles_open, funding, funding_date, source, updated_at)
          VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(account_id) DO UPDATE SET champion_left = excluded.champion_left,
          champion_new_company = excluded.champion_new_company, gtm_roles_open = excluded.gtm_roles_open,
          funding = excluded.funding, funding_date = excluded.funding_date, source = excluded.source, updated_at = excluded.updated_at`,
    row.account_id, row.champion_left ? 1 : 0, row.champion_new_company ?? null, row.gtm_roles_open ?? 0,
    row.funding ?? null, row.funding_date ?? null, source, new Date().toISOString().slice(0, 10));
  db.run("INSERT INTO events (source, kind, payload, created_at) VALUES ('clay', 'enrichment', ?, ?)", row, new Date().toISOString());
}
