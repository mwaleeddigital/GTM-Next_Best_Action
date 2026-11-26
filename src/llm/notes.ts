// The note on each action: why this account, why now, and a message the owner can send. Claude writes it from the
// facts only; a check then makes sure every number in the note is one of the facts. Templates cover the no-key case.
import type { Claude } from "./claude.ts";
import type { PlaySpec } from "../plays/dsl.ts";

export interface Facts {
  account: string; plan: string; arr: number; segment: string; employees: number; owner: string; contact: string;
  play: string; goal: string; probability: number; value: number;
  signals: { label: string; value: string }[];
  champion_new_company?: string | null; funding?: string | null; renewal_date?: string | null;
}
export interface Note { why: string; draft: string; mode: "claude" | "template"; checks: string[] }

const money = (v: number) => (v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : v >= 1000 ? `$${Math.round(v / 1000)}K` : `$${Math.round(v)}`);
const pct = (v: number) => `${Math.round(v * 100)}%`;

export function factsText(f: Facts): string {
  return JSON.stringify(f);
}

/** Every number in the note must appear in the facts (money and percentages are compared in their written forms). */
export function check(note: { why: string; draft: string }, f: Facts): string[] {
  const allowed = new Set<string>();
  const add = (s: string) => { for (const m of s.match(/\d[\d,.]*/g) ?? []) allowed.add(m.replace(/[,.]$/, "")); };
  add(factsText(f));
  [f.arr, f.value].forEach((v) => add(money(v)));
  add(pct(f.probability));
  f.signals.forEach((s) => add(s.value));
  const issues: string[] = [];
  for (const [field, text] of Object.entries(note)) {
    for (const n of text.match(/\d[\d,.]*/g) ?? []) {
      const k = n.replace(/[,.]$/, "");
      if (!allowed.has(k) && !["1", "2", "3", "7", "15", "20", "30"].includes(k)) issues.push(`${field}: "${n}" is not in the facts`);
    }
    if (text.length > (field === "why" ? 600 : 900)) issues.push(`${field}: too long`);
  }
  if (!/\?/.test(note.draft)) issues.push("draft: no question to reply to");
  return issues;
}

const TEMPLATES: Record<string, (f: Facts) => { why: string; draft: string }> = {
  expand_credits: (f) => ({
    why: `${f.account} is on track to run out of credits: ${f.signals.map((s) => `${s.label} ${s.value}`).slice(0, 2).join(", ")}. ` +
         `An upgrade now avoids a hard stop mid-campaign.`,
    draft: `Hi ${f.contact}, your team's credit use has climbed fast this month and you're close to the plan limit. ` +
           `Want me to set up a plan that fits how you're using it now, before anything pauses?`,
  }),
  rescue_usage_drop: (f) => ({
    why: `Usage at ${f.account} has dropped (${f.signals[0]?.value ?? "down"} active users) with renewal on ${f.renewal_date}. ` +
         `Accounts like this renew less often unless someone steps in now.`,
    draft: `Hi ${f.contact}, I noticed fewer people in the workspace over the last few weeks. Is something blocking the team, ` +
           `or did priorities shift? Happy to do a 20-minute working session on whatever you're building next.`,
  }),
  convert_pql: (f) => ({
    why: `A free workspace at ${f.account} (${f.employees} employees) is behaving like a paying team: ` +
         `${f.signals.map((s) => `${s.label} ${s.value}`).slice(0, 2).join(", ")}.`,
    draft: `Hi ${f.contact}, looks like your team is getting real use out of the research agent. Teams your size usually ` +
           `hit the free limits soon; want a quick walkthrough of what the paid plan adds for a team?`,
  }),
  rethread_champion: (f) => ({
    why: `Clay shows the champion at ${f.account} moved to ${f.champion_new_company ?? "another company"}. ` +
         `The account needs a new owner on their side before renewal${f.renewal_date ? ` (${f.renewal_date})` : ""}.`,
    draft: `Hi team, ${f.contact} was our main contact and has moved on. Who's the best person to keep things running ` +
           `smoothly on your side? I'd like to make sure nothing they set up breaks in the handover.`,
  }),
  crm_sync_adoption: (f) => ({
    why: `${f.account} uses the product heavily (${f.signals.map((s) => `${s.label} ${s.value}`).slice(0, 2).join(", ")}) ` +
         `but hasn't turned on CRM sync, the feature most linked to renewal.`,
    draft: `Hi ${f.contact}, your team runs a lot of research in the workspace but copies results into the CRM by hand. ` +
           `Want me to turn on CRM sync with you? It takes about 15 minutes.`,
  }),
  hiring_campaign: (f) => ({
    why: `${f.account} is building a GTM team (${f.signals[0]?.value ?? "several"} open sales, marketing and RevOps roles)` +
         `${f.funding ? ` after a ${f.funding} round` : ""}. Add them to the hiring-GTM campaign.`,
    draft: `Hi ${f.contact}, congrats on growing the team. New reps ramp faster when research and lists are already ` +
           `automated; would a template for a new team's first month be useful?`,
  }),
};

export async function writeNote(claude: Claude, play: PlaySpec, f: Facts): Promise<Note> {
  const out = await claude.structured<{ why: string; draft: string }>({
    system: "You write short, specific notes for a B2B GTM team. Use only the facts given. Never invent numbers, " +
            "names or events. Plain words, no hype.",
    prompt: `Play: ${play.name}. Goal: ${play.goal}. The owner (${f.owner}) will read "why" in Slack and may send "draft" ` +
            `to ${f.contact}. "why": 1-2 sentences, cite the facts that matter. "draft": under 70 words, one question.\n\nFacts: ${factsText(f)}`,
    name: "submit_note", description: "Return the note for this action.",
    schema: { type: "object", properties: { why: { type: "string" }, draft: { type: "string" } }, required: ["why", "draft"] },
    model: "smart", maxTokens: 600,
  });
  if (out) {
    const checks = check(out, f);
    if (!checks.length) return { ...out, mode: "claude", checks };
    const t = TEMPLATES[play.id]?.(f) ?? fallback(play, f);
    return { ...t, mode: "template", checks: [`Claude's note failed the check and was replaced: ${checks.join("; ")}`] };
  }
  const t = TEMPLATES[play.id]?.(f) ?? fallback(play, f);
  return { ...t, mode: "template", checks: check(t, f) };
}

function fallback(play: PlaySpec, f: Facts) {
  return { why: `${f.account} matches "${play.name}": ${f.signals.map((s) => `${s.label} ${s.value}`).slice(0, 3).join(", ")}.`,
           draft: `Hi ${f.contact}, ${play.goal.toLowerCase()}. Is this a good time to talk about it?` };
}
