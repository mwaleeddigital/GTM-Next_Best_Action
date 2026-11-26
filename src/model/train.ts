// One propensity model per play: P(outcome | account features, the team acted). Trained on the play's past
// treatment arm, tested on the most recent two months it never saw.
import type { DB } from "../lib/db.ts";
import { eligible, type Features, type PlaySpec } from "../plays/dsl.ts";
import { auc, calibration, predict, train, type Model } from "./logistic.ts";

export interface ModelMetrics {
  train_rows: number; test_rows: number; base_rate: number; auc: number;
  calibration: { predicted: number; actual: number; n: number }[]; source: "treated history" | "all eligible history";
  top_features: { feature: string; weight: number }[];
}

export function historyRows(db: DB, spec: PlaySpec) {
  const snaps = db.all<{ snapshot: string; account_id: string; features: string; outcomes: string }>(
    "SELECT snapshot, account_id, features, outcomes FROM feature_snapshots ORDER BY snapshot");
  const arms = new Map(db.all<{ k: string; arm: string }>(
    "SELECT snapshot || '|' || account_id AS k, arm FROM action_history WHERE play_id = ?", spec.id).map((r) => [r.k, r.arm]));
  return snaps.flatMap((s) => {
    const f = JSON.parse(s.features) as Features;
    if (!eligible(spec, f)) return [];
    return [{ snapshot: s.snapshot, account_id: s.account_id, x: f, y: (JSON.parse(s.outcomes) as Record<string, number>)[spec.outcome] ?? 0,
              arm: arms.get(`${s.snapshot}|${s.account_id}`) ?? null }];
  });
}

export function trainPlay(db: DB, spec: PlaySpec): { model: Model; metrics: ModelMetrics } {
  const all = historyRows(db, spec);
  const treated = all.filter((r) => r.arm === "treatment");
  const rows = treated.length >= 60 ? treated : all;
  const snaps = [...new Set(rows.map((r) => r.snapshot))].sort();
  const cut = snaps[Math.max(0, snaps.length - 2)];
  const trainSet = rows.filter((r) => r.snapshot < cut), testSet = rows.filter((r) => r.snapshot >= cut);
  const model = train(spec.model_features, trainSet.length ? trainSet : rows);
  const scores = testSet.map((r) => predict(model, r.x)), labels = testSet.map((r) => r.y);
  const metrics: ModelMetrics = {
    train_rows: trainSet.length, test_rows: testSet.length,
    base_rate: +(rows.reduce((s, r) => s + r.y, 0) / Math.max(rows.length, 1)).toFixed(3),
    auc: +auc(scores, labels).toFixed(3), calibration: calibration(scores, labels, 4),
    source: rows === treated ? "treated history" : "all eligible history",
    top_features: model.features.map((f, i) => ({ feature: f, weight: +model.weights[i].toFixed(3) }))
      .sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight)),
  };
  db.run(`INSERT INTO models (play_id, model, metrics, trained_at) VALUES (?, ?, ?, ?)
          ON CONFLICT(play_id) DO UPDATE SET model = excluded.model, metrics = excluded.metrics, trained_at = excluded.trained_at`,
         spec.id, model, metrics, new Date().toISOString());
  return { model, metrics };
}

export function loadModel(db: DB, playId: string): Model | null {
  const r = db.get<{ model: string }>("SELECT model FROM models WHERE play_id = ?", playId);
  return r ? (JSON.parse(r.model) as Model) : null;
}
