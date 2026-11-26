// Read models for the UI. Kept apart from the HTTP layer so the static export can call the same functions.
import type { App } from "../app.ts";
import { modeOf } from "../config.ts";
import { analyze } from "../experiments/analyze.ts";
import { eligible } from "../plays/dsl.ts";
import { listPlays } from "../plays/store.ts";
import { currentFeatures } from "../warehouse/features.ts";
import { LABEL, show } from "../plays/engine.ts";
import type { FeatureKey } from "../plays/dsl.ts";

const J = (s: string | null | undefined, d: any = null) => (s ? JSON.parse(s) : d);

export function overview(app: App) {
  const { db } = app;
  const by = db.all<{ status: string; n: number; v: number }>("SELECT status, COUNT(*) n, SUM(priority) v FROM actions GROUP BY status");
  const team = db.all<any>(`SELECT t.id, t.name, t.role, t.team, COUNT(a.id) n, SUM(a.status = 'sent') sent, SUM(a.status = 'queued') queued
                            FROM team t LEFT JOIN actions a ON a.owner = t.id AND a.arm = 'treatment' GROUP BY t.id ORDER BY t.team, t.name`);
  const world = db.kvGet("world", null);
  const exp = analyze(db);
  return {
    modes: modeOf(app.settings), world,
    counts: Object.fromEntries(by.map((r) => [r.status, r.n])),
    expected_value: Math.round(by.filter((r) => ["sent", "taken"].includes(r.status)).reduce((s, r) => s + (r.v ?? 0), 0)),
    accounts: db.get<{ n: number }>("SELECT COUNT(*) n FROM accounts")!.n,
    team,
    runs: db.all("SELECT id, kind, started, finished, summary FROM runs ORDER BY id DESC LIMIT 8"),
    proven: exp.filter((e) => e.verdict === "keep").length, plays: exp.length,
    incremental_value: exp.filter((e) => e.conclusive).reduce((s, e) => s + e.incremental_value, 0),
  };
}

export function actions(app: App, q: { team?: string; status?: string; owner?: string } = {}) {
  const where = ["a.arm = 'treatment'"], params: unknown[] = [];
  if (q.team && q.team !== "all") { where.push("a.team = ?"); params.push(q.team); }
  if (q.status && q.status !== "all") { where.push("a.status = ?"); params.push(q.status); }
  if (q.owner) { where.push("a.owner = ?"); params.push(q.owner); }
  return app.db.all<any>(`
    SELECT a.id, a.account_id, ac.name AS account, ac.plan, ac.arr, ac.segment, a.play_id, json_extract(p.spec, '$.name') AS play,
           a.team, a.owner, t.name AS owner_name, a.probability, a.value, a.priority, a.status, a.mode, a.why, a.created_at, a.feedback
    FROM actions a JOIN accounts ac ON ac.id = a.account_id JOIN plays p ON p.id = a.play_id LEFT JOIN team t ON t.id = a.owner
    WHERE ${where.join(" AND ")} ORDER BY CASE a.status WHEN 'sent' THEN 0 WHEN 'queued' THEN 1 ELSE 2 END, a.priority DESC LIMIT 400`, ...params);
}

export function action(app: App, id: number) {
  const { db } = app;
  const a = db.get<any>(`SELECT a.*, json_extract(p.spec, '$.name') AS play, json_extract(p.spec, '$.goal') AS goal, t.name AS owner_name, t.slack_id
                         FROM actions a JOIN plays p ON p.id = a.play_id LEFT JOIN team t ON t.id = a.owner WHERE a.id = ?`, id);
  if (!a) return null;
  const acct = db.get<any>("SELECT * FROM accounts WHERE id = ?", a.account_id);
  const f = currentFeatures(db).get(a.account_id) ?? {};
  const slack = db.get<any>("SELECT channel, blocks, ts, mode, created_at FROM slack_outbox WHERE action_id = ? ORDER BY id DESC", id);
  const task = db.get<any>("SELECT * FROM sfdc_tasks WHERE account_id = ? AND subject LIKE '[NBA]%' ORDER BY id DESC", a.account_id);
  return {
    ...a, drivers: J(a.drivers, []), checks: J(a.checks, []), account: acct,
    contact: db.get("SELECT name, title, email FROM contacts WHERE account_id = ? AND is_champion = 1", a.account_id),
    enrichment: db.get("SELECT * FROM enrichment WHERE account_id = ?", a.account_id),
    opportunities: db.all("SELECT type, stage, amount, close_date FROM opportunities WHERE account_id = ?", a.account_id),
    features: Object.entries(f).filter(([k]) => k !== "arr" && k !== "paid")
      .map(([k, v]) => ({ key: k, label: LABEL[k as FeatureKey], value: show(k as FeatureKey, v as number) })),
    slack: slack ? { ...slack, blocks: J(slack.blocks, []) } : null, task,
  };
}

export function plays(app: App) {
  const { db } = app;
  const feats = [...currentFeatures(db).values()];
  const exp = new Map(analyze(db).map((e) => [e.play_id, e]));
  const models = new Map(db.all<any>("SELECT play_id, metrics FROM models").map((m) => [m.play_id, J(m.metrics)]));
  const counts = new Map(db.all<any>(`SELECT play_id, SUM(status IN ('sent','taken','snoozed','dismissed')) sent, SUM(status = 'queued') queued,
    SUM(arm = 'holdout') held FROM actions GROUP BY play_id`).map((r) => [r.play_id, r]));
  return listPlays(db).map((p) => ({ ...p, eligible_now: feats.filter((f) => eligible(p, f)).length,
    experiment: exp.get(p.id) ?? null, model: models.get(p.id) ?? null, run: counts.get(p.id) ?? null }));
}

export function experiments(app: App) {
  const names = new Map(listPlays(app.db).map((p) => [p.id, { name: p.name, team: p.team }]));
  return analyze(app.db).map((e) => ({ ...e, ...names.get(e.play_id) }));
}

export function models(app: App) {
  const names = new Map(listPlays(app.db).map((p) => [p.id, p.name]));
  return app.db.all<any>("SELECT play_id, metrics, trained_at FROM models").map((m) => ({ play_id: m.play_id, name: names.get(m.play_id),
    trained_at: m.trained_at, ...J(m.metrics) }));
}

export function integrations(app: App) {
  const { db } = app;
  const n = (sql: string) => db.get<{ n: number }>(sql)!.n;
  const m = modeOf(app.settings);
  return [
    { id: "snowflake", name: "Snowflake", mode: m.snowflake, role: "Product usage: credits, active users, agent runs, CRM sync",
      stats: [["Weekly usage rows", n("SELECT COUNT(*) n FROM usage_weekly")], ["Accounts with features", n("SELECT COUNT(*) n FROM features_current")]],
      env: ["SNOWFLAKE_ACCOUNT", "SNOWFLAKE_TOKEN", "SNOWFLAKE_WAREHOUSE", "SNOWFLAKE_DATABASE", "SNOWFLAKE_SCHEMA"] },
    { id: "salesforce", name: "Salesforce", mode: m.salesforce, role: "Accounts, owners, renewals and opportunities in; a Task per action out",
      stats: [["Accounts", n("SELECT COUNT(*) n FROM accounts")], ["Open opportunities", n("SELECT COUNT(*) n FROM opportunities")],
              ["Tasks written", n("SELECT COUNT(*) n FROM sfdc_tasks")]],
      env: ["SF_INSTANCE_URL", "SF_ACCESS_TOKEN"] },
    { id: "clay", name: "Clay", mode: m.clay, role: "Enrichment: champion job changes, open GTM roles, funding. Rows post back to /hooks/clay",
      stats: [["Enriched accounts", n("SELECT COUNT(*) n FROM enrichment")], ["Champions who left", n("SELECT COUNT(*) n FROM enrichment WHERE champion_left = 1")],
              ["Callbacks received", n("SELECT COUNT(*) n FROM events WHERE source = 'clay'")]],
      env: ["CLAY_WEBHOOK_URL", "CLAY_CALLBACK_SECRET"] },
    { id: "slack", name: "Slack", mode: m.slack, role: "A DM per action with Take action, Snooze and Not relevant; clicks come back to /slack/interactions",
      stats: [["Messages", n("SELECT COUNT(*) n FROM slack_outbox")], ["Feedback received", n("SELECT COUNT(*) n FROM actions WHERE feedback IS NOT NULL")]],
      env: ["SLACK_BOT_TOKEN", "SLACK_SIGNING_SECRET"] },
    { id: "claude", name: "Claude", mode: m.claude, role: "Writes each action's why and message from facts only; drafts plays from plain English",
      stats: [["Notes by Claude", n("SELECT COUNT(*) n FROM actions WHERE mode = 'claude'")], ["Notes from templates", n("SELECT COUNT(*) n FROM actions WHERE mode = 'template'")]],
      env: ["ANTHROPIC_API_KEY"] },
  ];
}
