// A play is data, not code: who it is for, when it fires, what it is worth, and how much is held out.
// GTM teams can draft one in plain English (Claude turns it into this shape), backtest it, then ship it.
import { z } from "zod";

export const FEATURES = {
  paid: "On a paid plan (1) or free (0)",
  arr: "Annual recurring revenue, USD",
  burn_ratio: "Credits used in the last 4 weeks ÷ credits included for 4 weeks",
  credit_trend: "Credits used, last 4 weeks ÷ the 4 weeks before",
  active_users: "Weekly active users, last 4 weeks average",
  active_users_change: "Change in weekly active users, last 4 weeks vs the 4 before (-0.4 = down 40%)",
  seats_util: "Seats in use ÷ seats paid for",
  agent_runs_4w: "AI research agent runs in the last 4 weeks",
  crm_sync: "CRM sync turned on (1) or not (0)",
  integrations: "Number of integrations connected",
  days_to_renewal: "Days until renewal (999 for free plans)",
  employees: "Company headcount",
  tenure_months: "Months since signup",
  champion_left: "Clay enrichment: the champion changed company (1) or not (0)",
  gtm_roles_open: "Clay enrichment: open sales, marketing and RevOps roles",
  funding_recent: "Clay enrichment: raised money in the last 90 days (1) or not (0)",
} as const;
export type FeatureKey = keyof typeof FEATURES;
export type Features = Record<FeatureKey, number>;
export const FEATURE_KEYS = Object.keys(FEATURES) as FeatureKey[];

export const Condition = z.object({
  feature: z.enum(FEATURE_KEYS as [FeatureKey, ...FeatureKey[]]),
  op: z.enum([">=", "<=", ">", "<", "==", "!="]),
  value: z.number(),
});
export type Condition = z.infer<typeof Condition>;

export const PlaySpec = z.object({
  id: z.string().regex(/^[a-z][a-z0-9_]{2,40}$/),
  name: z.string().min(3),
  team: z.enum(["Sales", "CS", "Marketing"]),
  owner: z.enum(["ae", "csm", "sdr", "marketing"]),
  goal: z.string().min(3),
  when: z.array(Condition).min(1),
  outcome: z.enum(["expanded", "retained", "converted", "adopted_crm_sync", "engaged"]),
  value: z.enum(["expansion", "arr", "pql", "adoption", "campaign"]),
  model_features: z.array(z.enum(FEATURE_KEYS as [FeatureKey, ...FeatureKey[]])).min(2),
  holdout: z.number().min(0).max(0.5).default(0.2),
  cooldown_days: z.number().int().min(0).default(30),
  channel: z.enum(["slack_dm", "slack_channel", "campaign"]).default("slack_dm"),
});
export type PlaySpec = z.infer<typeof PlaySpec>;

export function test(c: Condition, f: Partial<Features>): boolean {
  const v = f[c.feature];
  if (v === undefined || Number.isNaN(v)) return false;
  switch (c.op) {
    case ">=": return v >= c.value;
    case "<=": return v <= c.value;
    case ">": return v > c.value;
    case "<": return v < c.value;
    case "==": return v === c.value;
    case "!=": return v !== c.value;
  }
}

export const eligible = (p: PlaySpec, f: Partial<Features>) => p.when.every((c) => test(c, f));

/** Dollar value of a successful action, used for priority = probability × value. */
export function valueOf(p: PlaySpec, f: Partial<Features>): number {
  const arr = f.arr ?? 0;
  const emp = f.employees ?? 0;
  switch (p.value) {
    case "expansion": return Math.max(3000, 0.35 * arr);
    case "arr": return arr;
    case "pql": return Math.min(60000, 9000 + emp * 30);
    case "adoption": return 0.12 * arr;
    case "campaign": return 0.25 * Math.min(60000, 9000 + emp * 30);
  }
}

export function describe(c: Condition): string {
  const label: Record<string, string> = { ">=": "at least", "<=": "at most", ">": "above", "<": "below", "==": "is", "!=": "is not" };
  return `${c.feature} ${label[c.op]} ${c.value}`;
}
