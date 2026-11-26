// Backtest a play before shipping it: run its rule over nine months of feature snapshots and see how often it
// would have fired, for whom, and how those accounts turned out compared with everyone else.
import type { DB } from "../lib/db.ts";
import { eligible, valueOf, type Features, type PlaySpec } from "./dsl.ts";
import { CATALOG } from "./catalog.ts";

export interface Backtest {
  fired: number; per_month: { snapshot: string; fired: number }[]; accounts: number;
  outcome_rate_fired: number; outcome_rate_population: number; lift_vs_population: number;
  overlap: { play_id: string; shared: number }[]; avg_value: number; owners: Record<string, number>;
  examples: { account_id: string; name: string; snapshot: string; outcome: number }[];
  note: string;
}

export function backtest(db: DB, spec: PlaySpec, live: PlaySpec[] = CATALOG): Backtest {
  const rows = db.all<{ snapshot: string; account_id: string; features: string; outcomes: string; name: string; owner_ae: string; owner_csm: string }>(`
    SELECT s.snapshot, s.account_id, s.features, s.outcomes, a.name, a.owner_ae, a.owner_csm
    FROM feature_snapshots s JOIN accounts a ON a.id = s.account_id ORDER BY s.snapshot`);
  const applicable = (f: Features) =>
    ["retained", "expanded", "adopted_crm_sync"].includes(spec.outcome) ? f.paid === 1 : f.paid === 0;
  const perMonth = new Map<string, number>();
  const overlap = new Map<string, number>();
  const owners: Record<string, number> = {};
  const accounts = new Set<string>();
  const examples: Backtest["examples"] = [];
  let fired = 0, firedPos = 0, pop = 0, popPos = 0, value = 0;
  for (const r of rows) {
    const f = JSON.parse(r.features) as Features;
    const y = (JSON.parse(r.outcomes) as Record<string, number>)[spec.outcome] ?? 0;
    if (applicable(f)) { pop++; popPos += y; }
    if (!eligible(spec, f)) continue;
    fired++; firedPos += y; value += valueOf(spec, f);
    accounts.add(r.account_id);
    perMonth.set(r.snapshot, (perMonth.get(r.snapshot) ?? 0) + 1);
    const owner = spec.owner === "ae" ? r.owner_ae : spec.owner === "csm" ? r.owner_csm : spec.owner;
    owners[owner] = (owners[owner] ?? 0) + 1;
    for (const p of live) if (p.id !== spec.id && eligible(p, f)) overlap.set(p.id, (overlap.get(p.id) ?? 0) + 1);
    if (examples.length < 6 && r.snapshot === rows[rows.length - 1].snapshot) examples.push({ account_id: r.account_id, name: r.name, snapshot: r.snapshot, outcome: y });
  }
  const rf = fired ? firedPos / fired : 0, rp = pop ? popPos / pop : 0;
  return {
    fired, accounts: accounts.size, per_month: [...perMonth].map(([snapshot, n]) => ({ snapshot, fired: n })),
    outcome_rate_fired: +rf.toFixed(4), outcome_rate_population: +rp.toFixed(4), lift_vs_population: +(rf - rp).toFixed(4),
    overlap: [...overlap].map(([play_id, shared]) => ({ play_id, shared })).sort((a, b) => b.shared - a.shared),
    avg_value: fired ? Math.round(value / fired) : 0, owners, examples,
    note: "Outcomes here are what happened, including the effect of plays that were already running; a backtest says who " +
          "the rule finds and how they behave, and the holdout after launch says whether acting on them helps.",
  };
}
