import { beforeAll, describe, expect, it } from "vitest";
import { createApp, type App } from "../src/app.ts";
import { buildWorld } from "../src/sim/world.ts";
import { computeFeatures, currentFeatures } from "../src/warehouse/features.ts";
import { auc, explain, predict, train } from "../src/model/logistic.ts";
import { trainPlay } from "../src/model/train.ts";
import { eligible, PlaySpec, test as testCond } from "../src/plays/dsl.ts";
import { CATALOG } from "../src/plays/catalog.ts";
import { runNBA } from "../src/plays/engine.ts";
import { backtest } from "../src/plays/backtest.ts";
import { analyze, twoProp } from "../src/experiments/analyze.ts";
import { check, writeNote, type Facts } from "../src/llm/notes.ts";
import { Claude } from "../src/llm/claude.ts";
import { draftPlay, keywordDraft } from "../src/llm/draftPlay.ts";
import { handleInteraction, sign, verifySlack } from "../src/integrations/slack.ts";
import { server } from "../src/server/app.ts";
import { rng } from "../src/lib/rng.ts";

process.removeAllListeners("warning");

function fresh(over: Parameters<typeof createApp>[0] = {}, client?: any): App {
  const app = createApp({ dbPath: ":memory:", ...over }, client);
  buildWorld(app.db);
  computeFeatures(app.db);
  for (const p of CATALOG) trainPlay(app.db, p);
  return app;
}

/** A stand-in for the Anthropic client that returns a fixed tool input. */
const fakeClient = (input: unknown) => ({
  messages: { create: async (req: any) => ({ content: [{ type: "tool_use", id: "t", name: req.tools[0].name, input }],
    usage: { input_tokens: 500, output_tokens: 80 } }) },
});

describe("model", () => {
  it("learns a clear signal and explains it", () => {
    const r = rng(1);
    const rows = Array.from({ length: 600 }, () => { const x = r.normal(); return { x: { burn_ratio: x, employees: r.int(10, 500) }, y: r.chance(x > 0 ? 0.85 : 0.15) ? 1 : 0 }; });
    const m = train(["burn_ratio", "employees"], rows);
    const scores = rows.map((row) => predict(m, row.x));
    expect(auc(scores, rows.map((row) => row.y))).toBeGreaterThan(0.75);
    expect(explain(m, { burn_ratio: 2, employees: 100 })[0].feature).toBe("burn_ratio");
    expect(predict(m, { burn_ratio: 2, employees: 100 })).toBeGreaterThan(predict(m, { burn_ratio: -2, employees: 100 }));
  });
  it("scores ties fairly in AUC", () => {
    expect(auc([0.5, 0.5, 0.5, 0.5], [1, 0, 1, 0])).toBe(0.5);
    expect(auc([0.1, 0.2, 0.8, 0.9], [0, 0, 1, 1])).toBe(1);
  });
});

describe("plays", () => {
  it("evaluates conditions and validates specs", () => {
    expect(testCond({ feature: "burn_ratio", op: ">=", value: 0.8 }, { burn_ratio: 0.8 })).toBe(true);
    expect(testCond({ feature: "burn_ratio", op: ">=", value: 0.8 }, {})).toBe(false);
    expect(eligible(CATALOG[0], { paid: 1, burn_ratio: 0.9, credit_trend: 1.1 } as any)).toBe(true);
    expect(PlaySpec.safeParse({ ...CATALOG[0], id: "Bad Id" }).success).toBe(false);
    expect(PlaySpec.safeParse({ ...CATALOG[0], when: [{ feature: "made_up", op: ">=", value: 1 }] }).success).toBe(false);
  });
  it("reads a plain-English play without Claude", () => {
    const p = keywordDraft("Paid accounts with at least 3 integrations whose seats are over 90% used and renewal is more than 6 months away: AE offers a seat expansion");
    expect(p.team).toBe("Sales");
    expect(p.when).toEqual(expect.arrayContaining([{ feature: "seats_util", op: ">=", value: 0.9 },
      { feature: "integrations", op: ">=", value: 3 }, { feature: "days_to_renewal", op: ">=", value: 180 }]));
    expect(p.when.some((c) => c.feature === "agent_runs_4w")).toBe(false); // "paid" must not match "AI"
  });
});

describe("end to end", () => {
  let app: App;
  beforeAll(() => { app = fresh(); });

  it("computes features for every account in SQL", () => {
    const f = currentFeatures(app.db);
    expect(f.size).toBe(1000);
    const any = [...f.values()][0];
    expect(Object.keys(any)).toEqual(expect.arrayContaining(["burn_ratio", "active_users_change", "champion_left"]));
  });

  it("runs next best action: holdout, per-owner cap, Slack and Salesforce for every delivered action", async () => {
    const s = await runNBA(app);
    expect(s.treatment + s.holdout).toBe(s.eligible - s.skipped_cooldown);
    expect(s.holdout / (s.treatment + s.holdout)).toBeGreaterThan(0.1);
    expect(s.holdout / (s.treatment + s.holdout)).toBeLessThan(0.3);
    const perOwner = app.db.all<{ n: number }>("SELECT COUNT(*) n FROM actions WHERE status = 'sent' GROUP BY owner");
    expect(Math.max(...perOwner.map((r) => r.n))).toBeLessThanOrEqual(app.settings.perOwnerCap);
    const sent = app.db.get<{ n: number }>("SELECT COUNT(*) n FROM actions WHERE status = 'sent'")!.n;
    expect(app.db.get<{ n: number }>("SELECT COUNT(*) n FROM slack_outbox")!.n).toBe(sent);
    expect(app.db.get<{ n: number }>("SELECT COUNT(*) n FROM sfdc_tasks")!.n).toBe(sent);
    // every delivered note passes the fact check
    for (const r of app.db.all<{ checks: string }>("SELECT checks FROM actions WHERE status = 'sent'")) expect(JSON.parse(r.checks)).toEqual([]);
  });

  it("does not repeat an action inside the cooldown", async () => {
    const s = await runNBA(app);
    expect(s.treatment + s.holdout).toBe(0);
    expect(s.skipped_cooldown).toBeGreaterThan(0);
  });

  it("measures each play against its holdout", () => {
    const r = new Map(analyze(app.db).map((x) => [x.play_id, x]));
    expect(r.get("expand_credits")!.verdict).toBe("keep");
    expect(r.get("crm_sync_adoption")!.conclusive).toBe(true);
    expect(r.get("hiring_campaign")!.verdict).not.toBe("keep");
    const t = twoProp(60, 100, 40, 100);
    expect(t.diff).toBeCloseTo(0.2);
    expect(t.p).toBeLessThan(0.01);
  });

  it("backtests a new rule over history", () => {
    const b = backtest(app.db, keywordDraft("Paid accounts whose seats are over 90% used: AE offers a seat expansion"));
    expect(b.fired).toBeGreaterThan(0);
    expect(b.per_month.length).toBeGreaterThan(6);
  });

  it("turns Slack clicks into feedback", () => {
    const a = app.db.get<{ id: number }>("SELECT id FROM actions WHERE status = 'sent' LIMIT 1")!;
    const res = handleInteraction(app.db, { user: { name: "maya" }, actions: [{ action_id: "not_relevant", value: String(a.id) }] });
    expect(res.ok).toBe(true);
    expect(app.db.get<any>("SELECT status, feedback, feedback_by FROM actions WHERE id = ?", a.id)).toEqual({ status: "dismissed", feedback: "not_relevant", feedback_by: "maya" });
  });
});

describe("notes and Claude", () => {
  const facts: Facts = { account: "Acorn Labs", plan: "pro", arr: 24000, segment: "SMB", employees: 120, owner: "Maya Chen", contact: "Sam",
    play: "Expand", goal: "Upgrade", probability: 0.71, value: 8400, signals: [{ label: "credits used vs plan (4 wks)", value: "92%" }] };

  it("flags numbers that are not in the facts", () => {
    expect(check({ why: "Credits at 92% and $24K ARR.", draft: "Want to upgrade?" }, facts)).toEqual([]);
    expect(check({ why: "They will grow 40% next quarter.", draft: "Upgrade now." }, facts).length).toBe(2);
  });

  it("uses Claude's note when it passes the check, and the template when it doesn't", async () => {
    const ok = await writeNote(new Claude({ smartModel: "m", fastModel: "f" } as any, fakeClient({ why: "Acorn Labs used 92% of its credits.", draft: "Sam, want a bigger plan before you run out?" }) as any), CATALOG[0], facts);
    expect(ok.mode).toBe("claude");
    const bad = await writeNote(new Claude({ smartModel: "m", fastModel: "f" } as any, fakeClient({ why: "Acorn Labs tripled usage (300%).", draft: "Upgrade?" }) as any), CATALOG[0], facts);
    expect(bad.mode).toBe("template");
    expect(bad.checks[0]).toMatch(/replaced/);
  });

  it("drafts a play with Claude and validates it", async () => {
    const spec = { ...CATALOG[0], id: "seat_expansion", name: "Seat expansion" };
    const r = await draftPlay(new Claude({ smartModel: "m" } as any, fakeClient(spec) as any), "seat expansion");
    expect(r.mode).toBe("claude");
    expect(r.spec.id).toBe("seat_expansion");
    const bad = await draftPlay(new Claude({ smartModel: "m" } as any, fakeClient({ id: "x" }) as any), "paid accounts with seats over 95% used");
    expect(bad.mode).toBe("keywords");
  });
});

describe("HTTP", () => {
  it("verifies Slack signatures and rejects replays", () => {
    const body = "payload=%7B%7D", ts = String(Math.floor(Date.now() / 1000));
    expect(verifySlack("s3cret", body, ts, sign("s3cret", body, ts))).toBe(true);
    expect(verifySlack("s3cret", body, ts, sign("wrong", body, ts))).toBe(false);
    expect(verifySlack("s3cret", body, String(Number(ts) - 600), sign("s3cret", body, String(Number(ts) - 600)))).toBe(false);
  });

  it("serves the API, Slack interactivity, and a Clay callback that fires a play", async () => {
    const app = fresh({ slack: { botToken: "", signingSecret: "s3cret", fallbackChannel: "#x" }, clay: { webhookUrl: "", callbackSecret: "clay" } });
    const h = server(app);
    expect((await h.request("/api/overview")).status).toBe(200);
    await runNBA(app);
    const a = app.db.get<{ id: number }>("SELECT id FROM actions WHERE status = 'sent' LIMIT 1")!;
    const body = `payload=${encodeURIComponent(JSON.stringify({ user: { name: "tom" }, actions: [{ action_id: "take", value: String(a.id) }] }))}`;
    const ts = String(Math.floor(Date.now() / 1000));
    expect((await h.request("/slack/interactions", { method: "POST", body, headers: { "x-slack-request-timestamp": ts, "x-slack-signature": "v0=bad" } })).status).toBe(401);
    const ok = await h.request("/slack/interactions", { method: "POST", body, headers: { "x-slack-request-timestamp": ts, "x-slack-signature": sign("s3cret", body, ts) } });
    expect(ok.status).toBe(200);
    expect(app.db.get<any>("SELECT status FROM actions WHERE id = ?", a.id).status).toBe("taken");

    // a paid account whose champion has not left, and that has no rethread action yet
    const target = app.db.get<{ id: string }>(`SELECT a.id FROM accounts a JOIN enrichment e ON e.account_id = a.id
      WHERE a.plan <> 'free' AND e.champion_left = 0 AND a.id NOT IN (SELECT account_id FROM actions WHERE play_id = 'rethread_champion') LIMIT 1`)!;
    expect((await h.request("/hooks/clay", { method: "POST", body: JSON.stringify({ account_id: target.id, champion_left: 1 }), headers: { "x-clay-secret": "nope" } })).status).toBe(401);
    const res = await h.request("/hooks/clay", { method: "POST", body: JSON.stringify({ account_id: target.id, champion_left: 1, champion_new_company: "Elsewhere" }),
      headers: { "x-clay-secret": "clay", "content-type": "application/json" } });
    const out = await res.json() as any;
    expect(out.actions.map((x: any) => x.play_id)).toContain("rethread_champion");
  });
});
