// Slack: each action goes to its owner as a DM with three buttons. The click comes back to /slack/interactions,
// is verified with the signing secret, and becomes feedback on the play.
import { createHmac, timingSafeEqual } from "node:crypto";
import type { DB } from "../lib/db.ts";
import type { Settings } from "../config.ts";

export interface ActionCard {
  id: number; account: string; play: string; team: string; owner: string; ownerSlack: string;
  probability: number; value: number; why: string; draft: string; drivers: { label: string; impact: number }[];
  sfdcUrl?: string;
}

const money = (v: number) => (v >= 1000 ? `$${Math.round(v / 1000)}K` : `$${Math.round(v)}`);

export function blocks(c: ActionCard) {
  return [
    { type: "header", text: { type: "plain_text", text: `${c.play}: ${c.account}`.slice(0, 150) } },
    { type: "section", text: { type: "mrkdwn", text: c.why.slice(0, 2900) } },
    { type: "context", elements: [{ type: "mrkdwn", text:
      `*${Math.round(c.probability * 100)}%* likely to work, worth about *${money(c.value)}*. Drivers: ` +
      c.drivers.slice(0, 3).map((d) => `${d.impact >= 0 ? "↑" : "↓"} ${d.label}`).join(", ") }] },
    { type: "section", text: { type: "mrkdwn", text: `*Suggested message*\n>${c.draft.replace(/\n/g, "\n>").slice(0, 2800)}` } },
    { type: "actions", block_id: `nba_${c.id}`, elements: [
      { type: "button", style: "primary", text: { type: "plain_text", text: "Take action" }, action_id: "take", value: String(c.id) },
      { type: "button", text: { type: "plain_text", text: "Snooze 7 days" }, action_id: "snooze", value: String(c.id) },
      { type: "button", text: { type: "plain_text", text: "Not relevant" }, action_id: "not_relevant", value: String(c.id) },
      ...(c.sfdcUrl ? [{ type: "button", text: { type: "plain_text", text: "Open in Salesforce" }, url: c.sfdcUrl, action_id: "open_sfdc" }] : []),
    ] },
  ];
}

export class Slack {
  readonly mode: "mock" | "live";
  constructor(private db: DB, private s: Settings["slack"]) {
    this.mode = s.botToken ? "live" : "mock";
  }

  async post(actionId: number, channel: string, b: unknown[], text: string): Promise<string> {
    let ts = `mock.${Date.now()}.${actionId}`;
    if (this.mode === "live") {
      const r = await fetch("https://slack.com/api/chat.postMessage", {
        method: "POST", headers: { Authorization: `Bearer ${this.s.botToken}`, "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({ channel, text, blocks: b, unfurl_links: false }),
      });
      const body = (await r.json()) as { ok: boolean; ts?: string; error?: string };
      if (!body.ok) throw new Error(`Slack: ${body.error}`);
      ts = body.ts!;
    }
    this.db.run("INSERT INTO slack_outbox (action_id, channel, blocks, text, ts, mode, created_at) VALUES (?,?,?,?,?,?,?)",
      actionId, channel, b, text, ts, this.mode, new Date().toISOString());
    return ts;
  }
}

/** Slack request signing: v0=HMAC_SHA256(signing_secret, "v0:{timestamp}:{raw body}"). Rejects replays over 5 minutes. */
export function verifySlack(secret: string, rawBody: string, timestamp: string | undefined, signature: string | undefined, nowSec = Date.now() / 1000) {
  if (!secret || !timestamp || !signature) return false;
  if (Math.abs(nowSec - Number(timestamp)) > 300) return false;
  const mine = "v0=" + createHmac("sha256", secret).update(`v0:${timestamp}:${rawBody}`).digest("hex");
  const a = Buffer.from(mine), b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function sign(secret: string, rawBody: string, timestamp: string) {
  return "v0=" + createHmac("sha256", secret).update(`v0:${timestamp}:${rawBody}`).digest("hex");
}

/** Apply a button click: record feedback, update the action, and return the replacement message for Slack. */
export function handleInteraction(db: DB, payload: { user?: { id?: string; name?: string }; actions?: { action_id: string; value?: string }[] }) {
  const act = payload.actions?.[0];
  if (!act || !act.value) return { ok: false, error: "no action" };
  const id = Number(act.value);
  const row = db.get<{ id: number; status: string }>("SELECT id, status FROM actions WHERE id = ?", id);
  if (!row) return { ok: false, error: "unknown action" };
  const map: Record<string, [string, string]> = { take: ["taken", "helpful"], snooze: ["snoozed", "snoozed"], not_relevant: ["dismissed", "not_relevant"] };
  const [status, feedback] = map[act.action_id] ?? ["sent", ""];
  db.run("UPDATE actions SET status = ?, feedback = ?, feedback_by = ?, feedback_at = ? WHERE id = ?",
    status, feedback, payload.user?.name ?? payload.user?.id ?? "unknown", new Date().toISOString(), id);
  const label = { taken: "✅ Taken", snoozed: "💤 Snoozed for 7 days", dismissed: "Marked not relevant" }[status] ?? status;
  return { ok: true, status, replace_original: true, text: `${label} by ${payload.user?.name ?? "you"}` };
}
