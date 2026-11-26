// Settings come from the environment (.env is loaded by the CLI). Every integration is "mock" until its keys are set.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

export const ROOT = resolve(import.meta.dirname, "..");

export function loadEnv(path = resolve(ROOT, ".env")) {
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

export interface Settings {
  dbPath: string;
  anthropicKey: string;
  smartModel: string;
  fastModel: string;
  claudeWrites: number;            // how many top actions per run get a Claude-written note
  perOwnerCap: number;             // most new actions one person gets per run
  salesforce: { instanceUrl: string; token: string; apiVersion: string };
  snowflake: { account: string; token: string; warehouse: string; database: string; schema: string };
  slack: { botToken: string; signingSecret: string; fallbackChannel: string };
  clay: { webhookUrl: string; callbackSecret: string };
  publicUrl: string;
}

export function settings(): Settings {
  const e = process.env;
  return {
    dbPath: e.NBA_DB ?? resolve(ROOT, "data", "nba.db"),
    anthropicKey: e.ANTHROPIC_API_KEY ?? "",
    smartModel: e.NBA_SMART_MODEL ?? "claude-sonnet-5-5",
    fastModel: e.NBA_FAST_MODEL ?? "claude-haiku-5-5",
    claudeWrites: Number(e.NBA_CLAUDE_WRITES ?? 25),
    perOwnerCap: Number(e.NBA_PER_OWNER_CAP ?? 6),
    salesforce: { instanceUrl: e.SF_INSTANCE_URL ?? "", token: e.SF_ACCESS_TOKEN ?? "", apiVersion: e.SF_API_VERSION ?? "v62.0" },
    snowflake: { account: e.SNOWFLAKE_ACCOUNT ?? "", token: e.SNOWFLAKE_TOKEN ?? "", warehouse: e.SNOWFLAKE_WAREHOUSE ?? "",
                 database: e.SNOWFLAKE_DATABASE ?? "", schema: e.SNOWFLAKE_SCHEMA ?? "" },
    slack: { botToken: e.SLACK_BOT_TOKEN ?? "", signingSecret: e.SLACK_SIGNING_SECRET ?? "", fallbackChannel: e.SLACK_CHANNEL ?? "#gtm-next-best-action" },
    clay: { webhookUrl: e.CLAY_WEBHOOK_URL ?? "", callbackSecret: e.CLAY_CALLBACK_SECRET ?? "change-me" },
    publicUrl: e.NBA_PUBLIC_URL ?? "http://localhost:8787",
  };
}

export const modeOf = (s: Settings) => ({
  claude: s.anthropicKey ? "live" : "templates",
  salesforce: s.salesforce.token && s.salesforce.instanceUrl ? "live" : "mock",
  snowflake: s.snowflake.token && s.snowflake.account ? "live" : "mock",
  slack: s.slack.botToken ? "live" : "mock",
  clay: s.clay.webhookUrl ? "live" : "mock",
});
