// nba <command>. Run `npm run cli -- help` for the list.
import { loadEnv, modeOf } from "./config.ts";
loadEnv();
process.removeAllListeners("warning"); // node:sqlite prints an experimental warning on every start

const { createApp } = await import("./app.ts");
const { buildWorld } = await import("./sim/world.ts");
const { trainPlay } = await import("./model/train.ts");
const { runNBA } = await import("./plays/engine.ts");
const { listPlays, getPlay } = await import("./plays/store.ts");
const { backtest } = await import("./plays/backtest.ts");
const { analyze } = await import("./experiments/analyze.ts");
const { draftPlay } = await import("./llm/draftPlay.ts");

const [cmd = "help", ...args] = process.argv.slice(2);
const app = createApp();
const log = (...x: unknown[]) => console.log(...x);

async function trainAll() {
  for (const p of listPlays(app.db)) {
    const { metrics } = trainPlay(app.db, p);
    log(`  ${p.id.padEnd(20)} AUC ${metrics.auc.toFixed(2)}  base rate ${(metrics.base_rate * 100).toFixed(0)}%  ` +
        `(${metrics.train_rows} train / ${metrics.test_rows} test, ${metrics.source})`);
  }
}

switch (cmd) {
  case "demo": {
    log("Building the simulated company (1,000 workspaces, 12 months)…");
    log(" ", buildWorld(app.db));
    log(`Refreshing features from ${app.snowflake.mode === "live" ? "Snowflake" : "the local warehouse"}…`, await app.snowflake.refreshFeatures());
    log("Training one model per play:"); await trainAll();
    log("Running next best action…");
    const s = await runNBA(app, { trigger: "demo" });
    log(`  ${s.treatment} actions for the team: ${s.slack} delivered to Slack and Salesforce, ${s.queued} queued by the per-owner cap; ` +
        `${s.holdout} held out; ${s.claude_notes} notes by Claude`);
    for (const [id, b] of Object.entries(s.by_play)) log(`    ${id.padEnd(20)} eligible ${b.eligible}, for the team ${b.sent}, held out ${b.held}`);
    log("Experiments (12 months of holdouts):");
    for (const r of analyze(app.db)) log(`  ${r.play_id.padEnd(20)} ${(r.rate_treated * 100).toFixed(1)}% vs ${(r.rate_holdout * 100).toFixed(1)}%  ` +
      `lift ${(r.lift * 100).toFixed(1)} pts, p = ${r.p.toFixed(3)}  → ${r.verdict}`);
    log("Integrations:", modeOf(app.settings));
    break;
  }
  case "world": log(buildWorld(app.db)); break;
  case "features": log(await app.snowflake.refreshFeatures(), "accounts"); break;
  case "train": await trainAll(); break;
  case "run": log(await runNBA(app, { trigger: "manual" })); break;
  case "experiments": console.table(analyze(app.db)); break;
  case "backtest": {
    const spec = args[0]?.startsWith("{") ? JSON.parse(args[0]) : getPlay(app.db, args[0] ?? "");
    if (!spec) { log("usage: backtest <play-id | JSON spec>"); break; }
    const b = backtest(app.db, spec);
    log({ ...b, per_month: undefined, examples: undefined });
    break;
  }
  case "draft": log(JSON.stringify(await draftPlay(app.claude, args.join(" ")), null, 2)); break;
  case "clay": log(await app.clay.push(app.db.all<{ id: string }>("SELECT id FROM accounts WHERE plan <> 'free' LIMIT 25").map((a) => a.id),
    `${app.settings.publicUrl}/hooks/clay`)); break;
  case "sync": log(await app.salesforce.sync()); break;
  case "status": log(modeOf(app.settings)); break;
  case "serve": {
    const { serve } = await import("@hono/node-server");
    const { server } = await import("./server/app.ts");
    const port = Number(process.env.PORT ?? 8787);
    serve({ fetch: server(app).fetch, port });
    log(`Next Best Action on http://localhost:${port}`);
    break;
  }
  default:
    log(`commands:
  demo                 build the simulated company, train, run, report
  run                  run next best action on current features
  train                retrain the per-play models
  experiments          treatment vs holdout for every play
  backtest <id|json>   backtest a play over 12 months of history
  draft "<english>"    turn a description into a play (Claude, or keywords without a key)
  features             refresh features (Snowflake or local)
  clay                 send accounts to Clay for enrichment
  sync                 pull accounts and opportunities from Salesforce (live mode)
  serve                web app, Slack interactivity and the Clay callback
  status               which integrations are live`);
}
