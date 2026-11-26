// Did the play work? Every play holds out a random 20% of eligible accounts (same hash every time), so the
// difference in outcome between the two arms is the play's effect, not the account's.
import type { DB } from "../lib/db.ts";

export function twoProp(k1: number, n1: number, k2: number, n2: number) {
  const p1 = n1 ? k1 / n1 : 0, p2 = n2 ? k2 / n2 : 0;
  const pool = n1 + n2 ? (k1 + k2) / (n1 + n2) : 0;
  const se0 = Math.sqrt(pool * (1 - pool) * (1 / Math.max(n1, 1) + 1 / Math.max(n2, 1))) || 1e-9;
  const z = (p1 - p2) / se0;
  const p = erfc(Math.abs(z) / Math.SQRT2);
  const se = Math.sqrt((p1 * (1 - p1)) / Math.max(n1, 1) + (p2 * (1 - p2)) / Math.max(n2, 1));
  return { diff: p1 - p2, low: p1 - p2 - 1.645 * se, high: p1 - p2 + 1.645 * se, p };
}

// Complementary error function (Numerical Recipes), accurate to ~1e-7.
function erfc(x: number) {
  const t = 1 / (1 + 0.5 * Math.abs(x));
  const y = t * Math.exp(-x * x - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 +
    t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
  return x >= 0 ? y : 2 - y;
}

export interface PlayResult {
  play_id: string; treated: number; holdout: number; rate_treated: number; rate_holdout: number;
  lift: number; low: number; high: number; p: number; conclusive: boolean; incremental_value: number;
  helpful: number; not_relevant: number; precision: number | null;
  verdict: "keep" | "keep running" | "rework or retire";
}

export function analyze(db: DB): PlayResult[] {
  const rows = db.all<{ play_id: string; arm: string; n: number; k: number; v: number; helpful: number; nr: number }>(`
    SELECT play_id, arm, COUNT(*) n, SUM(outcome) k, AVG(value) v,
           SUM(feedback = 'helpful') helpful, SUM(feedback = 'not_relevant') nr
    FROM action_history GROUP BY play_id, arm`);
  const plays = [...new Set(rows.map((r) => r.play_id))];
  return plays.map((id) => {
    const t = rows.find((r) => r.play_id === id && r.arm === "treatment") ?? { n: 0, k: 0, v: 0, helpful: 0, nr: 0 };
    const h = rows.find((r) => r.play_id === id && r.arm === "holdout") ?? { n: 0, k: 0, v: 0, helpful: 0, nr: 0 };
    const s = twoProp(t.k, t.n, h.k, h.n);
    const rated = t.helpful + t.nr;
    return {
      play_id: id, treated: t.n, holdout: h.n,
      rate_treated: +(t.k / Math.max(t.n, 1)).toFixed(4), rate_holdout: +(h.k / Math.max(h.n, 1)).toFixed(4),
      lift: +s.diff.toFixed(4), low: +s.low.toFixed(4), high: +s.high.toFixed(4), p: +s.p.toFixed(4),
      conclusive: s.p < 0.05,
      incremental_value: Math.round(Math.max(0, s.diff) * t.n * (t.v || 0)),
      helpful: t.helpful, not_relevant: t.nr, precision: rated ? +(t.helpful / rated).toFixed(3) : null,
      // keep: proven lift. rework: a year of holdout data and no sign of an effect (lift at or below zero, or the
      // optimistic end of the interval under 3 points). Otherwise there isn't enough data yet.
      verdict: s.p < 0.05 && s.diff > 0 ? "keep" : h.n >= 60 && (s.diff <= 0 || s.high < 0.03) ? "rework or retire" : "keep running",
    };
  });
}
