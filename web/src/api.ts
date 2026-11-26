// Data access for the UI. The static demo (docs/demo.html) sets window.__SNAPSHOT__ and becomes read-only.
declare global { interface Window { __SNAPSHOT__?: Record<string, unknown> } }

export const DEMO = typeof window !== "undefined" && !!window.__SNAPSHOT__;

export async function get<T>(path: string): Promise<T> {
  if (window.__SNAPSHOT__) {
    const v = window.__SNAPSHOT__[path];
    if (v === undefined) throw new Error("Not included in the recorded demo.");
    return structuredClone(v) as T;
  }
  const r = await fetch(path);
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? r.statusText);
  return r.json();
}

export async function post<T>(path: string, body: unknown): Promise<T> {
  if (window.__SNAPSHOT__) {
    const v = window.__SNAPSHOT__[`POST ${path}`];
    if (v !== undefined) return structuredClone(v) as T;
    throw new Error("This is a recorded demo. Clone the repo and run `npm run serve` to use it.");
  }
  const r = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const out = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(out.error ?? r.statusText);
  return out as T;
}

export const money = (v: number) => (v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : v >= 1000 ? `$${Math.round(v / 1000)}K` : `$${Math.round(v ?? 0)}`);
export const pct = (v: number, d = 0) => `${(v * 100).toFixed(d)}%`;
export const pts = (v: number) => `${v >= 0 ? "+" : ""}${(v * 100).toFixed(1)} pts`;
