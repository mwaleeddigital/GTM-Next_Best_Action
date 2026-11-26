// Plays live in the database so the team can draft, backtest and ship new ones without a deploy.
import type { DB } from "../lib/db.ts";
import { PlaySpec } from "./dsl.ts";
import { CATALOG } from "./catalog.ts";

export function seedPlays(db: DB) {
  for (const p of CATALOG) {
    if (!db.get("SELECT 1 FROM plays WHERE id = ?", p.id))
      db.run("INSERT INTO plays (id, spec, status, version, updated_at) VALUES (?, ?, 'live', 1, ?)", p.id, p, new Date().toISOString());
  }
}

export function listPlays(db: DB, status?: "live" | "draft"): (PlaySpec & { status: string; version: number })[] {
  const rows = status ? db.all<{ spec: string; status: string; version: number }>("SELECT * FROM plays WHERE status = ? ORDER BY rowid", status)
    : db.all<{ spec: string; status: string; version: number }>("SELECT * FROM plays ORDER BY rowid");
  return rows.map((r) => ({ ...PlaySpec.parse(JSON.parse(r.spec)), status: r.status, version: r.version }));
}

export function getPlay(db: DB, id: string) {
  return listPlays(db).find((p) => p.id === id) ?? null;
}

export function savePlay(db: DB, spec: unknown, status: "live" | "draft" = "draft") {
  const p = PlaySpec.parse(spec);
  const prev = db.get<{ version: number }>("SELECT version FROM plays WHERE id = ?", p.id);
  db.run(`INSERT INTO plays (id, spec, status, version, updated_at) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET spec = excluded.spec, status = excluded.status, version = excluded.version,
          updated_at = excluded.updated_at`, p.id, p, status, (prev?.version ?? 0) + 1, new Date().toISOString());
  return { ...p, status, version: (prev?.version ?? 0) + 1 };
}
