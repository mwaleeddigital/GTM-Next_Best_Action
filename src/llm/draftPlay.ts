// Play Studio: describe a play in plain English, get a PlaySpec back to backtest. Claude fills the schema; without a
// key, a small keyword reader builds a starting point the user edits as JSON.
import { FEATURES, FEATURE_KEYS, PlaySpec, type Condition, type FeatureKey } from "../plays/dsl.ts";
import type { Claude } from "./claude.ts";

const SCHEMA = {
  type: "object",
  properties: {
    id: { type: "string", description: "snake_case id, 3-40 chars" },
    name: { type: "string" }, goal: { type: "string" },
    team: { type: "string", enum: ["Sales", "CS", "Marketing"] },
    owner: { type: "string", enum: ["ae", "csm", "sdr", "marketing"] },
    when: { type: "array", items: { type: "object", properties: {
      feature: { type: "string", enum: FEATURE_KEYS }, op: { type: "string", enum: [">=", "<=", ">", "<", "==", "!="] },
      value: { type: "number" } }, required: ["feature", "op", "value"] } },
    outcome: { type: "string", enum: ["expanded", "retained", "converted", "adopted_crm_sync", "engaged"] },
    value: { type: "string", enum: ["expansion", "arr", "pql", "adoption", "campaign"] },
    model_features: { type: "array", items: { type: "string", enum: FEATURE_KEYS } },
    holdout: { type: "number" }, cooldown_days: { type: "integer" },
    channel: { type: "string", enum: ["slack_dm", "slack_channel", "campaign"] },
  },
  required: ["id", "name", "goal", "team", "owner", "when", "outcome", "value", "model_features"],
};

export async function draftPlay(claude: Claude, text: string): Promise<{ spec: PlaySpec; mode: "claude" | "keywords"; notes: string[] }> {
  const out = await claude.structured<unknown>({
    system: "You turn a GTM team's description of a play into a precise rule over the available account features. " +
            "Use only listed features. Pick thresholds that match the description; if it is vague, choose sensible ones and say so in the goal.",
    prompt: `Features:\n${Object.entries(FEATURES).map(([k, v]) => `- ${k}: ${v}`).join("\n")}\n\nPlay description: ${text}`,
    name: "submit_play", description: "Return the play definition.", schema: SCHEMA, model: "smart", maxTokens: 900,
  });
  if (out) {
    const parsed = PlaySpec.safeParse(out);
    if (parsed.success) return { spec: parsed.data, mode: "claude", notes: [] };
    return { spec: keywordDraft(text), mode: "keywords", notes: [`Claude's draft did not validate: ${parsed.error.issues[0]?.message}`] };
  }
  return { spec: keywordDraft(text), mode: "keywords", notes: ["No Claude key: this is a keyword-based starting point. Edit the JSON before backtesting."] };
}

const WORDS: [RegExp, FeatureKey, Condition["op"], number][] = [
  [/free|trial/i, "paid", "==", 0], [/paid|customer/i, "paid", "==", 1],
  [/credit|burn|limit/i, "burn_ratio", ">=", 0.8], [/drop|declin|churn|quiet/i, "active_users_change", "<=", -0.3],
  [/renewal/i, "days_to_renewal", "<=", 90], [/champion|left|job change/i, "champion_left", "==", 1],
  [/hiring|roles/i, "gtm_roles_open", ">=", 3], [/fund|raised/i, "funding_recent", "==", 1],
  [/crm/i, "crm_sync", "==", 0], [/\bagents?\b|\bresearch\b|\bAI\b/, "agent_runs_4w", ">=", 20],
  [/seat/i, "seats_util", ">=", 0.9], [/integration/i, "integrations", ">=", 3],
];

export function keywordDraft(text: string): PlaySpec {
  const when: Condition[] = [];
  for (const [re, feature, op, value] of WORDS) if (re.test(text) && !when.some((c) => c.feature === feature)) when.push({ feature, op, value });
  // numbers written next to a feature override the defaults above
  const set = (feature: FeatureKey, op: Condition["op"], value: number) => {
    const i = when.findIndex((c) => c.feature === feature);
    if (i >= 0) when[i] = { feature, op, value }; else when.push({ feature, op, value });
  };
  let m = text.match(/(\d{2,6})\s*(\+|or more)?\s*(employees|people)/i);
  if (m) set("employees", ">=", Number(m[1]));
  if ((m = text.match(/(?:at least|over|more than)?\s*(\d+)\s*integrations/i))) set("integrations", ">=", Number(m[1]));
  if ((m = text.match(/seats?[^.,:]*?(\d{2,3})\s*%/i))) set("seats_util", ">=", Number(m[1]) / 100);
  if ((m = text.match(/credits?[^.,:]*?(\d{2,3})\s*%/i))) set("burn_ratio", ">=", Number(m[1]) / 100);
  if ((m = text.match(/renewal[^.,:]*?(more than|over|at least)\s*(\d+)\s*(day|month)/i))) set("days_to_renewal", ">=", Number(m[2]) * (m[3].startsWith("month") ? 30 : 1));
  else if ((m = text.match(/renewal[^.,:]*?(within|in the next|less than|under)\s*(\d+)\s*(day|month)/i))) set("days_to_renewal", "<=", Number(m[2]) * (m[3].startsWith("month") ? 30 : 1));
  if (!when.length) when.push({ feature: "paid", op: "==", value: 1 });
  const paid = when.find((c) => c.feature === "paid")?.value;
  const team = /market|campaign|\bads\b/i.test(text) ? "Marketing" : /\bAEs?\b|sales|expan|upsell|upgrade|seat/i.test(text) ? "Sales" :
    /\bCSMs?\b|success|churn|adopt|rescue|retain/i.test(text) ? "CS" : "Sales";
  const outcome = team === "Marketing" ? "engaged" : /churn|drop|retain|rescue|at risk/i.test(text) ? "retained" :
    /crm/i.test(text) && team === "CS" ? "adopted_crm_sync" : paid === 0 ? "converted" : "expanded";
  const name = (text.split(/[:.]/)[1]?.trim() || text).slice(0, 70).replace(/^\w/, (c) => c.toUpperCase());
  const id = name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 32) || "new_play";
  return PlaySpec.parse({
    id: /^[a-z]/.test(id) && id.length >= 3 ? id : `play_${id}`.slice(0, 40),
    name, goal: text.slice(0, 160), team,
    owner: team === "Marketing" ? "marketing" : team === "CS" ? "csm" : paid === 0 ? "sdr" : "ae", when, outcome,
    value: outcome === "expanded" ? "expansion" : outcome === "retained" ? "arr" : outcome === "converted" ? "pql" :
      outcome === "adopted_crm_sync" ? "adoption" : "campaign",
    model_features: [...new Set([...when.map((c) => c.feature).filter((f) => f !== "paid"), "active_users", "employees"])].slice(0, 6) as FeatureKey[],
    holdout: 0.2, cooldown_days: 30, channel: team === "Marketing" ? "campaign" : "slack_dm",
  });
}
