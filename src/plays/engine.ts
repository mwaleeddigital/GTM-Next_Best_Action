// The next-best-action run: features → eligible plays → holdout → model probability × value → note → Slack + Salesforce.
import type { App } from "../app.ts";
import { addDays, isoDate, today } from "../lib/rng.ts";
import { predict, explain } from "../model/logistic.ts";
import { loadModel, trainPlay } from "../model/train.ts";
import { armFor } from "../sim/world.ts";
import { currentFeatures } from "../warehouse/features.ts";
import { blocks } from "../integrations/slack.ts";
import { writeNote, type Facts } from "../llm/notes.ts";
import { eligible, valueOf, type Features, type FeatureKey, type PlaySpec } from "./dsl.ts";
import { listPlays } from "./store.ts";

export const LABEL: Record<FeatureKey, string> = {
  paid: "paid plan", arr: "ARR", burn_ratio: "credits used vs plan (4 wks)", credit_trend: "credit use vs prior 4 wks",
  active_users: "weekly active users", active_users_change: "active users vs prior 4 wks", seats_util: "seats in use",
  agent_runs_4w: "research agent runs (4 wks)", crm_sync: "CRM sync", integrations: "integrations connected",
  days_to_renewal: "days to renewal", employees: "employees", tenure_months: "months as a customer",
  champion_left: "champion left", gtm_roles_open: "open GTM roles", funding_recent: "raised in last 90 days",
};

export function show(k: FeatureKey, v: number): string {
  switch (k) {
    case "burn_ratio": case "seats_util": return `${Math.round(v * 100)}%`;
    case "credit_trend": return `${v >= 1 ? "+" : ""}${Math.round((v - 1) * 100)}%`;
    case "active_users_change": return `${v >= 0 ? "+" : ""}${Math.round(v * 100)}%`;
    case "arr": return `$${Math.round(v / 1000)}K`;
    case "crm_sync": return v ? "on" : "off";
    case "champion_left": case "funding_recent": case "paid": return v ? "yes" : "no";
    default: return String(Math.round(v * 10) / 10);
  }
}

export function ownerFor(app: App, play: PlaySpec, acct: { id: string; owner_ae: string; owner_csm: string }) {
  if (play.owner === "ae") return acct.owner_ae;
  if (play.owner === "csm") return acct.owner_csm;
  if (play.owner === "marketing") return "grace";
  const sdrs = app.db.all<{ id: string }>("SELECT id FROM team WHERE role = 'sdr' ORDER BY id");
  return sdrs[parseInt(acct.id.slice(-3), 10) % sdrs.length].id;
}

export interface RunStats { eligible: number; treatment: number; holdout: number; queued: number; skipped_cooldown: number; claude_notes: number;
  slack: number; sfdc_tasks: number; by_play: Record<string, { eligible: number; sent: number; held: number }> }

export async function runNBA(app: App, opts: { onlyAccounts?: string[]; trigger?: string } = {}): Promise<RunStats> {
  const { db } = app;
  const started = new Date().toISOString();
  const runId = Number(db.run("INSERT INTO runs (kind, started) VALUES (?, ?)", opts.trigger ?? "scheduled", started).lastInsertRowid);
  const plays = listPlays(db, "live");
  const feats = currentFeatures(db);
  const accounts = new Map(db.all<any>("SELECT * FROM accounts").map((a) => [a.id, a]));
  const contacts = new Map(db.all<any>("SELECT account_id, name FROM contacts WHERE is_champion = 1").map((c) => [c.account_id, c.name.split(" ")[0]]));
  const enrich = new Map(db.all<any>("SELECT * FROM enrichment").map((e) => [e.account_id, e]));
  const team = new Map(db.all<any>("SELECT * FROM team").map((t) => [t.id, t]));
  const key = isoDate(today()).slice(0, 7);
  const stats: RunStats = { eligible: 0, treatment: 0, holdout: 0, queued: 0, skipped_cooldown: 0, claude_notes: 0, slack: 0, sfdc_tasks: 0, by_play: {} };
  const created: { id: number; play: PlaySpec; facts: Facts; priority: number; drivers: { label: string; impact: number }[] }[] = [];

  for (const play of plays) {
    const model = loadModel(db, play.id) ?? trainPlay(db, play).model;
    const bp = (stats.by_play[play.id] = { eligible: 0, sent: 0, held: 0 });
    for (const [id, f] of feats) {
      if (opts.onlyAccounts && !opts.onlyAccounts.includes(id)) continue;
      if (!eligible(play, f)) continue;
      stats.eligible++; bp.eligible++;
      const since = isoDate(addDays(today(), -play.cooldown_days));
      if (db.get("SELECT 1 FROM actions WHERE account_id = ? AND play_id = ? AND created_at >= ?", id, play.id, since)) {
        stats.skipped_cooldown++; continue;
      }
      const a = accounts.get(id);
      const arm = armFor(id, play.id, play.holdout, key);
      const p = predict(model, f), value = valueOf(play, f);
      const drivers = explain(model, f).slice(0, 4).map((d) => ({ feature: d.feature, label: `${LABEL[d.feature as FeatureKey]}: ${show(d.feature as FeatureKey, d.value)}`, impact: d.impact }));
      const owner = ownerFor(app, play, a);
      const row = db.run(`INSERT INTO actions (run_id, account_id, play_id, arm, owner, team, probability, value, priority, drivers, status, created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, runId, id, play.id, arm, owner, play.team, +p.toFixed(4), Math.round(value),
        Math.round(p * value), drivers, arm === "holdout" ? "held_out" : "new", isoDate(today()));
      if (arm === "holdout") { stats.holdout++; bp.held++; continue; }
      stats.treatment++; bp.sent++;
      const e = enrich.get(id);
      const facts: Facts = {
        account: a.name, plan: a.plan, arr: a.arr, segment: a.segment, employees: a.employees, owner: team.get(owner)?.name ?? owner,
        contact: contacts.get(id) ?? "there", play: play.name, goal: play.goal, probability: +p.toFixed(2), value: Math.round(value),
        signals: [...new Set([...play.when.map((c) => c.feature), ...drivers.map((d) => d.feature)])]
          .filter((k) => k !== "paid").slice(0, 5).map((k) => ({ label: LABEL[k as FeatureKey], value: show(k as FeatureKey, (f as Features)[k as FeatureKey]) })),
        champion_new_company: e?.champion_new_company ?? null, funding: e?.funding ?? null, renewal_date: a.renewal_date,
      };
      created.push({ id: Number(row.lastInsertRowid), play, facts, priority: p * value, drivers });
    }
  }

  // Each owner gets at most `perOwnerCap` new actions per run, highest priority first; the rest wait in the inbox
  // as "queued", so nobody gets forty Slack DMs on a Monday.
  created.sort((x, y) => y.priority - x.priority);
  const perOwner = new Map<string, number>();
  const deliver = created.filter((c) => {
    const o = db.get<{ owner: string }>("SELECT owner FROM actions WHERE id = ?", c.id)!.owner;
    const n = (perOwner.get(o) ?? 0) + 1;
    perOwner.set(o, n);
    if (n > app.settings.perOwnerCap) { db.run("UPDATE actions SET status = 'queued' WHERE id = ?", c.id); stats.queued++; return false; }
    return true;
  });
  // Notes: Claude for the highest-priority actions (cost stays bounded), templates for the rest.
  for (const [i, c] of deliver.entries()) {
    const useClaude = app.claude.available && i < app.settings.claudeWrites;
    const note = await writeNote(useClaude ? app.claude : app.noClaude, c.play, c.facts);
    if (note.mode === "claude") stats.claude_notes++;
    db.run("UPDATE actions SET why = ?, draft = ?, checks = ?, mode = ? WHERE id = ?", note.why, note.draft, note.checks, note.mode, c.id);

    // Deliver: Slack DM to the owner (or the campaign channel), and a Salesforce task on the account.
    const owner = db.get<any>("SELECT a.owner, t.slack_id, t.name FROM actions a JOIN team t ON t.id = a.owner WHERE a.id = ?", c.id);
    const card = { id: c.id, account: c.facts.account, play: c.play.name, team: c.play.team, owner: owner.name, ownerSlack: owner.slack_id,
      probability: c.facts.probability, value: c.facts.value, why: note.why, draft: note.draft, drivers: c.drivers };
    const channel = c.play.channel === "slack_dm" ? owner.slack_id : app.settings.slack.fallbackChannel;
    const ts = await app.slack.post(c.id, channel, blocks(card), `${c.play.name}: ${c.facts.account}`);
    stats.slack++;
    const accountId = db.get<{ account_id: string }>("SELECT account_id FROM actions WHERE id = ?", c.id)!.account_id;
    const task = await app.salesforce.createTask({ accountId, owner: owner.name, subject: `[NBA] ${c.play.name}`,
      description: `${note.why}\n\nSuggested message:\n${note.draft}\n\nProbability ${Math.round(c.facts.probability * 100)}%, value $${c.facts.value}.` });
    stats.sfdc_tasks++;
    db.run("UPDATE actions SET status = 'sent', slack_ts = ?, sfdc_task = ? WHERE id = ?", ts, task, c.id);
  }
  db.run("UPDATE runs SET finished = ?, summary = ?, stats = ? WHERE id = ?", new Date().toISOString(),
    `${stats.slack} actions delivered, ${stats.queued} queued by the per-owner cap, ${stats.holdout} held out, ` +
    `${stats.claude_notes} notes by Claude`, stats, runId);
  return stats;
}
