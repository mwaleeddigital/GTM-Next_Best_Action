// Wires the pieces together. Everything that talks to the outside world hangs off one App object, so tests can
// swap any of it.
import { openDb, type DB } from "./lib/db.ts";
import { settings as loadSettings, type Settings } from "./config.ts";
import { Claude } from "./llm/claude.ts";
import { Salesforce } from "./integrations/salesforce.ts";
import { Snowflake } from "./integrations/snowflake.ts";
import { Slack } from "./integrations/slack.ts";
import { Clay } from "./integrations/clay.ts";
import { seedPlays } from "./plays/store.ts";

export interface App {
  db: DB; settings: Settings; claude: Claude; noClaude: Claude;
  salesforce: Salesforce; snowflake: Snowflake; slack: Slack; clay: Clay;
}

export function createApp(over: Partial<Settings> = {}, claudeClient?: ConstructorParameters<typeof Claude>[1]): App {
  const settings = { ...loadSettings(), ...over };
  const db = openDb(settings.dbPath);
  seedPlays(db);
  return {
    db, settings,
    claude: new Claude(settings, claudeClient),
    noClaude: new Claude(settings, null),
    salesforce: new Salesforce(db, settings.salesforce),
    snowflake: new Snowflake(db, settings.snowflake),
    slack: new Slack(db, settings.slack),
    clay: new Clay(db, settings.clay),
  };
}
