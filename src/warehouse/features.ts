// Feature store: one row of model features per account, computed in SQL from product usage (the Snowflake
// side), CRM fields (Salesforce) and enrichment (Clay). The same SQL runs on Snowflake in live mode.
import type { DB } from "../lib/db.ts";
import type { Features } from "../plays/dsl.ts";

export const FEATURE_SQL = `
WITH weeks AS (
  SELECT account_id, week_start,
         ROW_NUMBER() OVER (PARTITION BY account_id ORDER BY week_start DESC) AS rn,
         credits_used, active_users, agent_runs, crm_sync, integrations
  FROM usage_weekly),
roll AS (
  SELECT account_id,
    SUM(CASE WHEN rn <= 4 THEN credits_used END)                AS credits_4w,
    SUM(CASE WHEN rn BETWEEN 5 AND 8 THEN credits_used END)     AS credits_prev_4w,
    AVG(CASE WHEN rn <= 4 THEN active_users END)                AS users_4w,
    AVG(CASE WHEN rn BETWEEN 5 AND 8 THEN active_users END)     AS users_prev_4w,
    SUM(CASE WHEN rn <= 4 THEN agent_runs END)                  AS agent_runs_4w,
    MAX(CASE WHEN rn = 1 THEN crm_sync END)                     AS crm_sync,
    MAX(CASE WHEN rn = 1 THEN integrations END)                 AS integrations
  FROM weeks GROUP BY account_id)
SELECT a.id AS account_id,
  CASE WHEN a.plan = 'free' THEN 0 ELSE 1 END                                         AS paid,
  a.arr                                                                               AS arr,
  ROUND(r.credits_4w / (a.credits_plan / 4.33 * 4.0), 3)                              AS burn_ratio,
  ROUND(r.credits_4w * 1.0 / NULLIF(r.credits_prev_4w, 0), 3)                         AS credit_trend,
  ROUND(r.users_4w, 1)                                                                AS active_users,
  ROUND((r.users_4w - r.users_prev_4w) / NULLIF(r.users_prev_4w, 0), 3)               AS active_users_change,
  ROUND(MIN(1.2, r.users_4w / a.seats), 3)                                            AS seats_util,
  r.agent_runs_4w                                                                     AS agent_runs_4w,
  r.crm_sync                                                                          AS crm_sync,
  r.integrations                                                                      AS integrations,
  CASE WHEN a.renewal_date IS NULL THEN 999
       ELSE CAST(julianday(a.renewal_date) - julianday('now') AS INTEGER) END         AS days_to_renewal,
  a.employees                                                                         AS employees,
  CAST((julianday('now') - julianday(a.signup_date)) / 30.4 AS INTEGER)               AS tenure_months,
  COALESCE(e.champion_left, 0)                                                        AS champion_left,
  COALESCE(e.gtm_roles_open, 0)                                                       AS gtm_roles_open,
  CASE WHEN e.funding_date IS NOT NULL AND julianday('now') - julianday(e.funding_date) <= 90 THEN 1 ELSE 0 END AS funding_recent
FROM accounts a
JOIN roll r ON r.account_id = a.id
LEFT JOIN enrichment e ON e.account_id = a.id`;

export function computeFeatures(db: DB): number {
  const rows = db.all<Record<string, number | string>>(FEATURE_SQL);
  const now = new Date().toISOString();
  db.tx(() => {
    db.exec("DELETE FROM features_current");
    for (const row of rows) {
      const { account_id, ...rest } = row;
      const f: Record<string, number> = {};
      for (const [k, v] of Object.entries(rest)) f[k] = v === null ? (k === "credit_trend" ? 1 : 0) : Number(v);
      db.run("INSERT INTO features_current (account_id, features, computed_at) VALUES (?, ?, ?)", account_id, f, now);
    }
  });
  return rows.length;
}

export function currentFeatures(db: DB): Map<string, Features> {
  return new Map(db.all<{ account_id: string; features: string }>("SELECT account_id, features FROM features_current")
    .map((r) => [r.account_id, JSON.parse(r.features) as Features]));
}
