// The simulated company: a product-led data platform that sells credits and seats, with 1,000 customer
// workspaces, 12 months of history, and 12 weeks of product usage.
//
// This is the only file that knows the "truth" (how features drive outcomes and how much each play really
// helps). Everything else has to learn it from the data, like it would in production.
import type { DB } from "../lib/db.ts";
import { addDays, hash01, isoDate, rng, sigmoid, today } from "../lib/rng.ts";
import { eligible, valueOf, type Features, type PlaySpec } from "../plays/dsl.ts";
import { CATALOG } from "../plays/catalog.ts";

export const TEAM = [
  { id: "maya", name: "Maya Chen", role: "ae", team: "Sales" },
  { id: "diego", name: "Diego Alvarez", role: "ae", team: "Sales" },
  { id: "priya", name: "Priya Natarajan", role: "ae", team: "Sales" },
  { id: "tom", name: "Tom Becker", role: "csm", team: "CS" },
  { id: "aisha", name: "Aisha Rahman", role: "csm", team: "CS" },
  { id: "leo", name: "Leo Martins", role: "csm", team: "CS" },
  { id: "nina", name: "Nina Park", role: "sdr", team: "Sales" },
  { id: "omar", name: "Omar Haddad", role: "sdr", team: "Sales" },
  { id: "grace", name: "Grace Liu", role: "marketing", team: "Marketing" },
] as const;

const PLANS = {
  free: { share: 0.45, arr: [0, 0], credits: 100, seats: [1, 5] },
  starter: { share: 0.15, arr: [1800, 3600], credits: 2000, seats: [2, 4] },
  explorer: { share: 0.15, arr: [4800, 9600], credits: 10000, seats: [5, 10] },
  pro: { share: 0.17, arr: [9600, 30000], credits: 50000, seats: [10, 25] },
  enterprise: { share: 0.08, arr: [40000, 180000], credits: 200000, seats: [25, 120] },
} as const;
type Plan = keyof typeof PLANS;

const A = ["Acorn", "Beacon", "Cinder", "Drift", "Ember", "Fathom", "Grove", "Harbor", "Inlet", "Juniper", "Kestrel",
  "Lumen", "Meadow", "Nimbus", "Orbit", "Pioneer", "Quarry", "Ridge", "Summit", "Tandem", "Upland", "Vantage",
  "Willow", "Yonder", "Zephyr", "Atlas", "Bramble", "Cobalt", "Delta", "Evergreen"];
const B = ["Labs", "Health", "Logistics", "Cloud", "Robotics", "Analytics", "Security", "Commerce", "Energy",
  "Learning", "Finance", "Systems", "Media", "Bio", "Works", "AI", "Payments", "Mobility", "Foods", "HR"];
const INDUSTRIES = ["Software", "Fintech", "Healthcare", "Logistics", "E-commerce", "Security", "Education",
  "Media", "Manufacturing", "Staffing"];
const FIRST = ["Alex", "Jamie", "Sam", "Robin", "Chris", "Pat", "Morgan", "Taylor", "Jordan", "Casey", "Drew", "Avery"];
const LAST = ["Kim", "Lopez", "Wright", "Singh", "Muller", "Rossi", "Novak", "Ito", "Baker", "Osei", "Haas", "Duarte"];

// ---- the truth: how features drive each outcome, and what acting adds (log-odds) ----
const ln = Math.log;
export const TRUE_EFFECT: Record<string, number> = {
  expand_credits: 0.9, rescue_usage_drop: 0.6, convert_pql: 0.6, rethread_champion: 0.45,
  crm_sync_adoption: 1.1, hiring_campaign: 0.12,
};
function baseLogit(outcome: string, f: Features): number {
  switch (outcome) {
    case "expanded": return -3.5 + 3.4 * (f.burn_ratio - 0.6) + 2.0 * (f.credit_trend - 1) + 1.3 * f.seats_util +
      0.2 * ln(f.active_users + 1) + 0.3 * ln(f.employees / 100);
    case "retained": return 0.5 + 2.4 * f.active_users_change + 0.8 * f.seats_util + 0.7 * f.crm_sync +
      0.15 * f.integrations + 0.02 * f.tenure_months - 1.4 * f.champion_left;
    case "converted": return -4.2 + 0.35 * Math.min(f.active_users, 12) + 0.02 * Math.min(f.agent_runs_4w, 200) +
      0.55 * ln(Math.max(f.employees, 10) / 50) + 0.15 * f.integrations + 0.1 * f.gtm_roles_open;
    case "adopted_crm_sync": return -3.3 + 0.12 * Math.min(f.active_users, 30) + 0.38 * f.integrations +
      0.01 * Math.min(f.agent_runs_4w, 300);
    case "engaged": return -3.6 + 0.25 * f.gtm_roles_open + 0.3 * ln(Math.max(f.employees, 10) / 100) + 0.8 * f.funding_recent;
  }
  return -3;
}

export function armFor(accountId: string, playId: string, holdout: number, snapshot: string): "treatment" | "holdout" {
  return hash01(`${accountId}|${playId}|${snapshot}`) < holdout ? "holdout" : "treatment";
}

interface Acct {
  id: string; name: string; domain: string; industry: string; employees: number; region: string; segment: string;
  plan: Plan; arr: number; seats: number; credits_plan: number; signup: Date; renewal: Date | null;
  owner_ae: string; owner_csm: string; health: number; growth: number; ai: number; crm: number;
}

export function buildWorld(db: DB, opts: { accounts?: number; seed?: number; months?: number } = {}) {
  const N = opts.accounts ?? 1000, months = opts.months ?? 12;
  const r = rng(opts.seed ?? 42);
  const now = today();
  db.tx(() => {
    for (const t of ["accounts", "contacts", "opportunities", "team", "usage_weekly", "feature_snapshots", "enrichment",
      "action_history", "sfdc_tasks", "slack_outbox", "actions", "features_current", "models", "runs", "events"]) db.exec(`DELETE FROM ${t}`);
  });
  db.insertMany("team", TEAM.map((t) => ({ ...t, slack_id: `U0${t.id.toUpperCase()}` })));

  const aes = TEAM.filter((t) => t.role === "ae"), csms = TEAM.filter((t) => t.role === "csm");
  const accts: Acct[] = [];
  const used = new Set<string>();
  for (let i = 0; i < N; i++) {
    // 600 two-word names exist; past that, add a third word so the loop always ends
    let name = "";
    for (let tries = 0; ; tries++) {
      name = tries < 50 ? `${r.pick(A)} ${r.pick(B)}` : `${r.pick(A)} ${r.pick(A)} ${r.pick(B)}`;
      if (!used.has(name)) break;
      if (tries > 10_000) throw new Error("could not generate a unique account name");
    }
    used.add(name);
    const employees = Math.round(Math.exp(r.normal(5.0, 1.3)));
    const roll = r.next();
    let acc = 0, plan: Plan = "free";
    const bigBoost = employees > 1000 ? 0.12 : 0;
    for (const [p, v] of Object.entries(PLANS) as [Plan, (typeof PLANS)[Plan]][]) {
      acc += p === "enterprise" ? v.share + bigBoost : p === "free" ? v.share - bigBoost : v.share;
      if (roll < acc) { plan = p; break; }
      plan = p;
    }
    const P = PLANS[plan];
    const signup = addDays(now, -r.int(60, 1000));
    const renewal = plan === "free" ? null : (() => {
      let d = new Date(signup);
      while (d <= now) d = addDays(d, 365);
      return d;
    })();
    accts.push({
      id: `001${String(i).padStart(5, "0")}`, name, domain: `${name.toLowerCase().replace(/\s+/g, "")}.example`,
      industry: r.pick(INDUSTRIES), employees: Math.max(5, employees), region: r.pick(["NA", "NA", "EMEA", "APAC"]),
      segment: employees >= 1000 ? "Enterprise" : employees >= 200 ? "Mid-market" : "SMB",
      plan, arr: plan === "free" ? 0 : Math.round(r.int(P.arr[0], P.arr[1]) / 100) * 100,
      seats: r.int(P.seats[0], P.seats[1]), credits_plan: P.credits, signup, renewal,
      owner_ae: aes[i % aes.length].id, owner_csm: csms[(i * 7) % csms.length].id,
      health: r.normal(), growth: r.normal(), ai: r.normal(), crm: r.normal(),
    });
  }
  db.insertMany("accounts", accts.map((a) => ({
    id: a.id, name: a.name, domain: a.domain, industry: a.industry, employees: a.employees, region: a.region,
    segment: a.segment, plan: a.plan, arr: a.arr, seats: a.seats, credits_plan: a.credits_plan,
    signup_date: isoDate(a.signup), renewal_date: a.renewal ? isoDate(a.renewal) : null,
    owner_ae: a.owner_ae, owner_csm: a.owner_csm,
  })));
  db.insertMany("contacts", accts.map((a) => {
    const f = r.pick(FIRST), l = r.pick(LAST);
    return { id: `003${a.id.slice(3)}`, account_id: a.id, name: `${f} ${l}`, email: `${f}.${l}@${a.domain}`.toLowerCase(),
      title: r.pick(["Head of RevOps", "VP Growth", "GTM Engineer", "Director of Sales Ops", "Head of Marketing Ops"]),
      is_champion: 1 };
  }));

  // ---- monthly feature snapshots with outcomes (history) ----
  const snaps: Record<string, unknown>[] = [];
  const history: Record<string, unknown>[] = [];
  const featuresAt = (a: Acct, m: number, snapDate: Date): Features | null => {
    if (a.signup > addDays(snapDate, -28)) return null;
    const drift = (x: number, k: number) => x + 0.35 * Math.sin(m * 0.9 + k) + r.normal(0, 0.25);
    const health = drift(a.health, a.ai), growth = drift(a.growth, a.health);
    const paid = a.plan === "free" ? 0 : 1;
    const active = Math.max(0, Math.round(a.seats * Math.min(1.1, Math.max(0.05, 0.5 + 0.22 * health + r.normal(0, 0.1)))));
    const renewalDays = a.renewal ? (() => {
      let d = new Date(a.renewal);
      while (addDays(d, -365) > snapDate) d = addDays(d, -365);
      return Math.round((d.getTime() - snapDate.getTime()) / 864e5);
    })() : 999;
    return {
      paid, arr: a.arr,
      burn_ratio: +Math.min(1.6, Math.max(0.02, 0.45 + 0.28 * growth + r.normal(0, 0.12))).toFixed(3),
      credit_trend: +Math.exp(0.16 * growth + r.normal(0, 0.12)).toFixed(3),
      active_users: active,
      active_users_change: +Math.min(1, Math.max(-0.9, 0.02 + 0.2 * health + r.normal(0, 0.2))).toFixed(3),
      seats_util: +Math.min(1.2, active / a.seats).toFixed(3),
      agent_runs_4w: Math.round(Math.exp(2.4 + 0.6 * a.ai + 0.45 * Math.log(active + 1) + r.normal(0, 0.35))),
      crm_sync: paid && a.crm + 0.3 * health > 0.5 ? 1 : 0,
      integrations: Math.max(0, Math.min(8, Math.round(1.5 + 1.1 * health + 0.6 * paid + r.normal(0, 0.8)))),
      days_to_renewal: renewalDays,
      employees: a.employees,
      tenure_months: Math.round((snapDate.getTime() - a.signup.getTime()) / (30.4 * 864e5)),
      champion_left: paid && r.chance(0.05) ? 1 : 0,
      gtm_roles_open: Math.max(0, Math.round(Math.exp(r.normal(-0.6 + 0.35 * a.growth + 0.45 * Math.log10(a.employees), 0.6)) - 1)),
      funding_recent: r.chance(0.07) ? 1 : 0,
    };
  };

  for (let m = months; m >= 1; m--) {
    const snapDate = addDays(now, -30 * m);
    const snap = isoDate(snapDate);
    for (const a of accts) {
      const f = featuresAt(a, m, snapDate);
      if (!f) continue;
      const treatedOutcomes: Record<string, number> = {};
      for (const p of CATALOG) {
        if (!eligible(p, f)) continue;
        const arm = armFor(a.id, p.id, p.holdout, snap);
        if (arm === "treatment") treatedOutcomes[p.outcome] = Math.max(treatedOutcomes[p.outcome] ?? 0, TRUE_EFFECT[p.id]);
        history.push({ snapshot: snap, account_id: a.id, play_id: p.id, arm, outcome: null, value: valueOf(p, f) });
      }
      const outcomes: Record<string, number> = {};
      for (const o of ["expanded", "retained", "converted", "adopted_crm_sync", "engaged"]) {
        const applicable = o === "retained" || o === "expanded" || o === "adopted_crm_sync" ? f.paid === 1 : f.paid === 0;
        outcomes[o] = applicable ? (r.chance(sigmoid(baseLogit(o, f) + (treatedOutcomes[o] ?? 0))) ? 1 : 0) : 0;
      }
      snaps.push({ snapshot: snap, account_id: a.id, features: f, outcomes });
    }
  }
  db.insertMany("feature_snapshots", snaps);
  // attach outcomes to the history rows, plus reps' feedback on the alerts they received (simulated)
  const byKey = new Map(snaps.map((s) => [`${s.snapshot}|${s.account_id}`, s.outcomes as Record<string, number>]));
  for (const h of history) {
    const p = CATALOG.find((x) => x.id === h.play_id)!;
    h.outcome = byKey.get(`${h.snapshot}|${h.account_id}`)![p.outcome];
    h.feedback = h.arm === "treatment"
      ? (h.outcome ? (r.chance(0.7) ? "helpful" : null) : r.pick(["helpful", "not_relevant", "not_relevant", null]))
      : null;
  }
  db.insertMany("action_history", history);

  // ---- current period: 12 weeks of usage that roll up to this month's features ----
  const weekly: Record<string, unknown>[] = [];
  const enrichment: Record<string, unknown>[] = [];
  for (const a of accts) {
    const f = featuresAt(a, 0, now);
    if (!f) continue;
    const perWeekPlan = a.credits_plan / 4.33;
    const last4 = f.burn_ratio * perWeekPlan, prev4 = last4 / f.credit_trend;
    const usersLast = f.active_users, usersPrev = Math.max(0, Math.round(f.active_users / (1 + f.active_users_change)));
    for (let w = 11; w >= 0; w--) {
      const recent = w < 4, mid = w < 8;
      const credits = (recent ? last4 : mid ? prev4 : prev4 * r.next() * 0.4 + prev4 * 0.8) * (1 + r.normal(0, 0.05));
      weekly.push({
        account_id: a.id, week_start: isoDate(addDays(now, -7 * (w + 1))),
        credits_used: Math.max(0, Math.round(credits)), active_users: recent ? usersLast : usersPrev,
        tables_created: Math.max(0, Math.round((recent ? usersLast : usersPrev) * 1.5 + r.normal(0, 1))),
        agent_runs: Math.max(0, Math.round(f.agent_runs_4w / 4 + r.normal(0, 1))),
        crm_sync: f.crm_sync, integrations: f.integrations,
      });
    }
    const left = f.paid === 1 && r.chance(0.07);
    enrichment.push({
      account_id: a.id, champion_left: left ? 1 : 0,
      champion_new_company: left ? `${r.pick(A)} ${r.pick(B)}` : null,
      gtm_roles_open: f.gtm_roles_open, funding: f.funding_recent ? r.pick(["Seed", "Series A", "Series B", "Series C"]) : null,
      funding_date: f.funding_recent ? isoDate(addDays(now, -r.int(5, 85))) : null,
      source: "clay (simulated)", updated_at: isoDate(now),
    });
  }
  db.insertMany("usage_weekly", weekly);
  db.insertMany("enrichment", enrichment);

  // Salesforce opportunities: renewals in the next six months, some open expansions
  const opps: Record<string, unknown>[] = [];
  for (const a of accts) {
    if (!a.renewal) continue;
    const days = (a.renewal.getTime() - now.getTime()) / 864e5;
    if (days <= 180) opps.push({ id: `006R${a.id.slice(3)}`, account_id: a.id, type: "Renewal", stage: days < 45 ? "Negotiation" : "Discovery",
      amount: a.arr, close_date: isoDate(a.renewal), owner: a.owner_csm });
    if (r.chance(0.12)) opps.push({ id: `006E${a.id.slice(3)}`, account_id: a.id, type: "Expansion", stage: "Qualification",
      amount: Math.round(a.arr * 0.3), close_date: isoDate(addDays(now, r.int(20, 90))), owner: a.owner_ae });
  }
  db.insertMany("opportunities", opps);
  db.kvSet("world", { accounts: N, months, seed: opts.seed ?? 42, built_at: new Date().toISOString() });
  return { accounts: accts.length, snapshots: snaps.length, history: history.length, weekly: weekly.length, opportunities: opps.length };
}
