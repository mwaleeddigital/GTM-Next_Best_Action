// HTTP: the UI and its JSON API, Slack interactivity, and the Clay callback.
import { Hono } from "hono";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { App } from "../app.ts";
import { ROOT } from "../config.ts";
import { handleInteraction, verifySlack } from "../integrations/slack.ts";
import { applyClayRow, type ClayRow } from "../integrations/clay.ts";
import { runNBA } from "../plays/engine.ts";
import { backtest } from "../plays/backtest.ts";
import { PlaySpec } from "../plays/dsl.ts";
import { listPlays, savePlay } from "../plays/store.ts";
import { trainPlay } from "../model/train.ts";
import { draftPlay } from "../llm/draftPlay.ts";
import { computeFeatures } from "../warehouse/features.ts";
import * as api from "./api.ts";

const DIST = resolve(ROOT, "web", "dist");
const TYPES: Record<string, string> = { js: "text/javascript", css: "text/css", woff2: "font/woff2", svg: "image/svg+xml", html: "text/html" };

export function server(app: App) {
  const h = new Hono();
  let running = false;

  h.get("/api/overview", (c) => c.json(api.overview(app)));
  h.get("/api/actions", (c) => c.json(api.actions(app, { team: c.req.query("team"), status: c.req.query("status"), owner: c.req.query("owner") })));
  h.get("/api/actions/:id", (c) => {
    const a = api.action(app, Number(c.req.param("id")));
    return a ? c.json(a) : c.json({ error: "not found" }, 404);
  });
  h.post("/api/actions/:id/feedback", async (c) => {
    const { kind, user } = await c.req.json<{ kind: string; user?: string }>();
    return c.json(handleInteraction(app.db, { user: { name: user ?? "web" }, actions: [{ action_id: kind, value: c.req.param("id") }] }));
  });
  h.get("/api/plays", (c) => c.json(api.plays(app)));
  h.get("/api/experiments", (c) => c.json(api.experiments(app)));
  h.get("/api/models", (c) => c.json(api.models(app)));
  h.get("/api/integrations", (c) => c.json(api.integrations(app)));

  h.post("/api/run", async (c) => {
    if (running) return c.json({ error: "a run is already in progress" }, 409);
    running = true;
    try { return c.json(await runNBA(app, { trigger: "manual" })); } finally { running = false; }
  });

  // ---- Play Studio
  h.post("/api/plays/draft", async (c) => c.json(await draftPlay(app.claude, (await c.req.json<{ text: string }>()).text ?? "")));
  h.post("/api/plays/backtest", async (c) => {
    const parsed = PlaySpec.safeParse((await c.req.json<{ spec: unknown }>()).spec);
    if (!parsed.success) return c.json({ error: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") }, 400);
    return c.json({ spec: parsed.data, result: backtest(app.db, parsed.data, listPlays(app.db, "live")) });
  });
  h.post("/api/plays", async (c) => {
    const { spec, status } = await c.req.json<{ spec: unknown; status?: "live" | "draft" }>();
    const parsed = PlaySpec.safeParse(spec);
    if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message }, 400);
    const saved = savePlay(app.db, parsed.data, status ?? "draft");
    const { metrics } = trainPlay(app.db, parsed.data);
    return c.json({ play: saved, model: metrics });
  });

  // ---- Slack interactivity (application/x-www-form-urlencoded with a JSON `payload`)
  h.post("/slack/interactions", async (c) => {
    const raw = await c.req.text();
    if (!verifySlack(app.settings.slack.signingSecret, raw, c.req.header("x-slack-request-timestamp"), c.req.header("x-slack-signature")))
      return c.json({ error: "bad signature" }, 401);
    const payload = JSON.parse(new URLSearchParams(raw).get("payload") ?? "{}");
    const res = handleInteraction(app.db, payload);
    return c.json({ replace_original: false, text: res.ok ? res.text : res.error });
  });

  // ---- Clay callback: enrichment lands, features refresh, plays re-run for that account only
  h.post("/hooks/clay", async (c) => {
    if (c.req.header("x-clay-secret") !== app.settings.clay.callbackSecret) return c.json({ error: "bad secret" }, 401);
    const row = await c.req.json<ClayRow>();
    if (!row.account_id || !app.db.get("SELECT 1 FROM accounts WHERE id = ?", row.account_id)) return c.json({ error: "unknown account" }, 404);
    applyClayRow(app.db, row);
    computeFeatures(app.db);
    const stats = await runNBA(app, { onlyAccounts: [row.account_id], trigger: "clay" });
    const fired = app.db.all("SELECT id, play_id, arm, status FROM actions WHERE account_id = ? AND run_id = (SELECT MAX(id) FROM runs)", row.account_id);
    return c.json({ ok: true, eligible: stats.eligible, actions: fired });
  });

  // ---- UI
  h.get("/assets/*", (c) => {
    const p = resolve(DIST, "." + c.req.path);
    if (!p.startsWith(DIST) || !existsSync(p)) return c.notFound();
    return c.body(readFileSync(p), 200, { "Content-Type": TYPES[p.split(".").pop() ?? ""] ?? "application/octet-stream" });
  });
  h.get("*", (c) => existsSync(resolve(DIST, "index.html"))
    ? c.html(readFileSync(resolve(DIST, "index.html"), "utf8"))
    : c.text("UI not built yet: run `npm run build:web`.", 503));
  return h;
}
