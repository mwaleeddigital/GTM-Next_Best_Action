// Snowflake: where product usage lives. Mock mode runs the feature SQL on the local SQLite copy; live mode sends
// the Snowflake dialect of the same query through the SQL API (v2) and writes the result to the feature store.
import type { DB } from "../lib/db.ts";
import type { Settings } from "../config.ts";
import { computeFeatures } from "../warehouse/features.ts";

export const FEATURE_SQL_SNOWFLAKE = `
WITH weeks AS (
  SELECT account_id, week_start, credits_used, active_users, agent_runs, crm_sync, integrations,
         ROW_NUMBER() OVER (PARTITION BY account_id ORDER BY week_start DESC) AS rn
  FROM product.usage_weekly),
roll AS (
  SELECT account_id,
    SUM(IFF(rn <= 4, credits_used, NULL)) AS credits_4w, SUM(IFF(rn BETWEEN 5 AND 8, credits_used, NULL)) AS credits_prev_4w,
    AVG(IFF(rn <= 4, active_users, NULL)) AS users_4w, AVG(IFF(rn BETWEEN 5 AND 8, active_users, NULL)) AS users_prev_4w,
    SUM(IFF(rn <= 4, agent_runs, NULL)) AS agent_runs_4w,
    MAX(IFF(rn = 1, crm_sync, NULL)) AS crm_sync, MAX(IFF(rn = 1, integrations, NULL)) AS integrations
  FROM weeks GROUP BY account_id)
SELECT a.id AS account_id, IFF(a.plan = 'free', 0, 1) AS paid, a.arr,
  ROUND(r.credits_4w / (a.credits_plan / 4.33 * 4.0), 3) AS burn_ratio,
  ROUND(r.credits_4w / NULLIF(r.credits_prev_4w, 0), 3) AS credit_trend,
  ROUND(r.users_4w, 1) AS active_users,
  ROUND((r.users_4w - r.users_prev_4w) / NULLIF(r.users_prev_4w, 0), 3) AS active_users_change,
  ROUND(LEAST(1.2, r.users_4w / a.seats), 3) AS seats_util,
  r.agent_runs_4w, r.crm_sync, r.integrations,
  IFF(a.renewal_date IS NULL, 999, DATEDIFF('day', CURRENT_DATE, a.renewal_date)) AS days_to_renewal,
  a.employees, DATEDIFF('month', a.signup_date, CURRENT_DATE) AS tenure_months,
  COALESCE(e.champion_left, 0) AS champion_left, COALESCE(e.gtm_roles_open, 0) AS gtm_roles_open,
  IFF(DATEDIFF('day', e.funding_date, CURRENT_DATE) <= 90, 1, 0) AS funding_recent
FROM crm.accounts a JOIN roll r ON r.account_id = a.id LEFT JOIN enrichment.clay_accounts e ON e.account_id = a.id`;

export class Snowflake {
  readonly mode: "mock" | "live";
  constructor(private db: DB, private s: Settings["snowflake"]) {
    this.mode = s.token && s.account ? "live" : "mock";
  }

  async query(sql: string): Promise<Record<string, unknown>[]> {
    if (this.mode === "mock") return this.db.all(sql);
    const r = await fetch(`https://${this.s.account}.snowflakecomputing.com/api/v2/statements`, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.s.token}`, "X-Snowflake-Authorization-Token-Type": "PROGRAMMATIC_ACCESS_TOKEN",
                 "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ statement: sql, timeout: 120, warehouse: this.s.warehouse, database: this.s.database, schema: this.s.schema }),
    });
    if (!r.ok) throw new Error(`Snowflake ${r.status}: ${(await r.text()).slice(0, 300)}`);
    const body = (await r.json()) as { resultSetMetaData: { rowType: { name: string }[] }; data: (string | null)[][] };
    const cols = body.resultSetMetaData.rowType.map((c) => c.name.toLowerCase());
    return body.data.map((row) => Object.fromEntries(row.map((v, i) => [cols[i], v === null ? null : isNaN(Number(v)) ? v : Number(v)])));
  }

  /** Refresh the feature store. Returns the number of accounts with features. */
  async refreshFeatures(): Promise<number> {
    if (this.mode === "mock") return computeFeatures(this.db);
    const rows = await this.query(FEATURE_SQL_SNOWFLAKE);
    const now = new Date().toISOString();
    this.db.tx(() => {
      this.db.exec("DELETE FROM features_current");
      for (const { account_id, ...f } of rows) this.db.run("INSERT INTO features_current VALUES (?, ?, ?)", account_id, f, now);
    });
    return rows.length;
  }
}
