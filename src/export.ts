// Writes docs/demo.html: the built UI with one run's API responses baked in, read-only. Publish docs/ with GitHub Pages.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { loadEnv, ROOT } from "./config.ts";
loadEnv();
process.removeAllListeners("warning");
const { createApp } = await import("./app.ts");
const api = await import("./server/api.ts");
const { keywordDraft, draftPlay } = await import("./llm/draftPlay.ts");
const { backtest } = await import("./plays/backtest.ts");
const { listPlays } = await import("./plays/store.ts");

const app = createApp();
const snap: Record<string, unknown> = {
  "/api/overview": api.overview(app), "/api/plays": api.plays(app), "/api/experiments": api.experiments(app),
  "/api/models": api.models(app), "/api/integrations": api.integrations(app),
};
for (const team of ["all", "Sales", "CS", "Marketing"])
  for (const status of ["sent", "queued", "taken", "dismissed", "all"]) snap[`/api/actions?team=${team}&status=${status}`] = api.actions(app, { team, status });
for (const { id } of app.db.all<{ id: number }>("SELECT id FROM actions WHERE arm = 'treatment'")) snap[`/api/actions/${id}`] = api.action(app, id);
// the Play Studio example works in the demo too
const example = "Paid accounts with at least 3 integrations whose seats are over 90% used and renewal is more than 6 months away: AE offers a seat expansion";
const drafted = await draftPlay(app.claude, example);
snap["POST /api/plays/draft"] = drafted;
snap["POST /api/plays/backtest"] = { spec: drafted.spec, result: backtest(app.db, drafted.spec ?? keywordDraft(example), listPlays(app.db, "live")) };

const dist = resolve(ROOT, "web", "dist");
let html = readFileSync(resolve(dist, "index.html"), "utf8");
html = html.replace(/<link rel="stylesheet"[^>]*href="\/assets\/([^"]+)"[^>]*>/, (_, f) => `<style>${readFileSync(resolve(dist, "assets", f), "utf8")}</style>`);
html = html.replace(/<script type="module"[^>]*src="\/assets\/([^"]+)"[^>]*><\/script>/, (_, f) =>
  `<script type="module">${readFileSync(resolve(dist, "assets", f), "utf8").replace(/<\/script/g, "<\\/script")}</script>`);
html = html.replace("<!--__SNAPSHOT__-->", `<script>window.__SNAPSHOT__ = ${JSON.stringify(snap).replace(/</g, "\\u003c")};</script>`);
mkdirSync(resolve(ROOT, "docs"), { recursive: true });
writeFileSync(resolve(ROOT, "docs", "demo.html"), html);
console.log(`docs/demo.html written (${Math.round(html.length / 1024)} KB, ${Object.keys(snap).length} recorded responses)`);
