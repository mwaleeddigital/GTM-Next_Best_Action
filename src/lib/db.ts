// Thin wrapper over node:sqlite. In this project SQLite plays the warehouse (Snowflake's role) and the app database.
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

type Param = string | number | bigint | null | Uint8Array;
const norm = (p: unknown): Param =>
  p === undefined ? null : typeof p === "boolean" ? (p ? 1 : 0) :
  typeof p === "object" && p !== null && !(p instanceof Uint8Array) ? JSON.stringify(p) : (p as Param);

export class DB {
  readonly raw: DatabaseSync;
  constructor(readonly path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.raw = new DatabaseSync(path);
    this.raw.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = OFF;");
  }
  exec(sql: string) { this.raw.exec(sql); }
  all<T = Record<string, any>>(sql: string, ...params: unknown[]): T[] {
    return this.raw.prepare(sql).all(...params.map(norm)) as T[];
  }
  get<T = Record<string, any>>(sql: string, ...params: unknown[]): T | undefined {
    return this.raw.prepare(sql).get(...params.map(norm)) as T | undefined;
  }
  run(sql: string, ...params: unknown[]) {
    return this.raw.prepare(sql).run(...params.map(norm));
  }
  /** Insert many rows into a table in one transaction. */
  insertMany(table: string, rows: Record<string, unknown>[]) {
    if (!rows.length) return;
    const cols = Object.keys(rows[0]);
    const stmt = this.raw.prepare(`INSERT INTO ${table} (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`);
    this.tx(() => { for (const r of rows) stmt.run(...cols.map((c) => norm(r[c]))); });
  }
  tx<T>(fn: () => T): T {
    this.raw.exec("BEGIN");
    try { const out = fn(); this.raw.exec("COMMIT"); return out; } catch (e) { this.raw.exec("ROLLBACK"); throw e; }
  }
  kvGet<T>(k: string, fallback: T): T {
    const r = this.get<{ v: string }>("SELECT v FROM kv WHERE k = ?", k);
    return r ? (JSON.parse(r.v) as T) : fallback;
  }
  kvSet(k: string, v: unknown) {
    this.run("INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", k, JSON.stringify(v));
  }
  close() { this.raw.close(); }
}

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT);
-- Salesforce (accounts, contacts, opportunities, tasks)
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY, name TEXT, domain TEXT, industry TEXT, employees INTEGER, region TEXT, segment TEXT,
  plan TEXT, arr REAL, seats INTEGER, credits_plan INTEGER, signup_date TEXT, renewal_date TEXT,
  owner_ae TEXT, owner_csm TEXT);
CREATE TABLE IF NOT EXISTS contacts (id TEXT PRIMARY KEY, account_id TEXT, name TEXT, email TEXT, title TEXT, is_champion INTEGER);
CREATE TABLE IF NOT EXISTS opportunities (id TEXT PRIMARY KEY, account_id TEXT, type TEXT, stage TEXT, amount REAL, close_date TEXT, owner TEXT);
CREATE TABLE IF NOT EXISTS sfdc_tasks (id INTEGER PRIMARY KEY, account_id TEXT, owner TEXT, subject TEXT, description TEXT, created_at TEXT, remote_id TEXT);
CREATE TABLE IF NOT EXISTS team (id TEXT PRIMARY KEY, name TEXT, role TEXT, team TEXT, slack_id TEXT);
-- Snowflake (product usage)
CREATE TABLE IF NOT EXISTS usage_weekly (
  account_id TEXT, week_start TEXT, credits_used REAL, active_users INTEGER, tables_created INTEGER,
  agent_runs INTEGER, crm_sync INTEGER, integrations INTEGER, PRIMARY KEY (account_id, week_start));
CREATE TABLE IF NOT EXISTS feature_snapshots (
  snapshot TEXT, account_id TEXT, features TEXT, outcomes TEXT, PRIMARY KEY (snapshot, account_id));
-- Clay enrichment
CREATE TABLE IF NOT EXISTS enrichment (
  account_id TEXT PRIMARY KEY, champion_left INTEGER, champion_new_company TEXT, gtm_roles_open INTEGER,
  funding TEXT, funding_date TEXT, source TEXT, updated_at TEXT);
-- App
CREATE TABLE IF NOT EXISTS features_current (account_id TEXT PRIMARY KEY, features TEXT, computed_at TEXT);
CREATE TABLE IF NOT EXISTS plays (id TEXT PRIMARY KEY, spec TEXT, status TEXT, version INTEGER, updated_at TEXT);
CREATE TABLE IF NOT EXISTS models (play_id TEXT PRIMARY KEY, model TEXT, metrics TEXT, trained_at TEXT);
CREATE TABLE IF NOT EXISTS actions (
  id INTEGER PRIMARY KEY, run_id INTEGER, account_id TEXT, play_id TEXT, arm TEXT, owner TEXT, team TEXT,
  probability REAL, value REAL, priority REAL, drivers TEXT, why TEXT, draft TEXT, checks TEXT, mode TEXT,
  status TEXT, created_at TEXT, slack_ts TEXT, sfdc_task TEXT, feedback TEXT, feedback_by TEXT, feedback_at TEXT);
CREATE TABLE IF NOT EXISTS action_history (
  id INTEGER PRIMARY KEY, snapshot TEXT, account_id TEXT, play_id TEXT, arm TEXT, outcome INTEGER, value REAL, feedback TEXT);
CREATE TABLE IF NOT EXISTS slack_outbox (id INTEGER PRIMARY KEY, action_id INTEGER, channel TEXT, blocks TEXT, text TEXT, ts TEXT, mode TEXT, created_at TEXT);
CREATE TABLE IF NOT EXISTS runs (id INTEGER PRIMARY KEY, kind TEXT, started TEXT, finished TEXT, summary TEXT, stats TEXT);
CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY, source TEXT, kind TEXT, payload TEXT, created_at TEXT);
`;

export function openDb(path: string) {
  const db = new DB(path);
  db.exec(SCHEMA);
  return db;
}
