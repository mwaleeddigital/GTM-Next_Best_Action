// Small, dependency-free logistic regression: standardised inputs, L2, gradient descent.
// Enough for per-play propensity models, and every prediction can be explained feature by feature.
import { sigmoid } from "../lib/rng.ts";

export interface Model {
  features: string[];
  mean: number[];
  sd: number[];
  weights: number[];
  bias: number;
}

const transform = (name: string, v: number) =>
  name === "employees" || name === "agent_runs_4w" || name === "arr" ? Math.log1p(Math.max(0, v)) :
  name === "days_to_renewal" ? Math.min(v, 400) : v;

export function vector(m: Pick<Model, "features">, f: Record<string, number>): number[] {
  return m.features.map((k) => transform(k, f[k] ?? 0));
}

export function train(features: string[], rows: { x: Record<string, number>; y: number }[],
                      opts: { l2?: number; epochs?: number; lr?: number } = {}): Model {
  const l2 = opts.l2 ?? 0.01, epochs = opts.epochs ?? 400, lr = opts.lr ?? 0.3;
  const X = rows.map((r) => vector({ features }, r.x));
  const Y = rows.map((r) => r.y);
  const d = features.length, n = X.length;
  const mean = Array.from({ length: d }, (_, j) => X.reduce((s, x) => s + x[j], 0) / Math.max(n, 1));
  const sd = Array.from({ length: d }, (_, j) => Math.sqrt(X.reduce((s, x) => s + (x[j] - mean[j]) ** 2, 0) / Math.max(n, 1)) || 1);
  const Z = X.map((x) => x.map((v, j) => (v - mean[j]) / sd[j]));
  const w = new Array(d).fill(0);
  const p0 = Y.reduce((s, y) => s + y, 0) / Math.max(n, 1);
  let b = Math.log((p0 + 1e-3) / (1 - p0 + 1e-3));
  for (let e = 0; e < epochs; e++) {
    const gw = new Array(d).fill(0);
    let gb = 0;
    for (let i = 0; i < n; i++) {
      const err = sigmoid(b + Z[i].reduce((s, z, j) => s + z * w[j], 0)) - Y[i];
      for (let j = 0; j < d; j++) gw[j] += err * Z[i][j];
      gb += err;
    }
    for (let j = 0; j < d; j++) w[j] -= lr * (gw[j] / n + l2 * w[j]);
    b -= lr * (gb / n);
  }
  return { features, mean, sd, weights: w, bias: b };
}

export function predict(m: Model, f: Record<string, number>): number {
  const x = vector(m, f);
  return sigmoid(m.bias + x.reduce((s, v, j) => s + ((v - m.mean[j]) / m.sd[j]) * m.weights[j], 0));
}

/** Contribution of each feature to this prediction, in log-odds relative to an average account. */
export function explain(m: Model, f: Record<string, number>) {
  const x = vector(m, f);
  return m.features
    .map((k, j) => ({ feature: k, value: f[k] ?? 0, impact: +(((x[j] - m.mean[j]) / m.sd[j]) * m.weights[j]).toFixed(3) }))
    .sort((a, b) => Math.abs(b.impact) - Math.abs(a.impact));
}

/** Area under the ROC curve (rank-based). 0.5 = no better than chance. */
export function auc(scores: number[], labels: number[]): number {
  const pairs = scores.map((s, i) => ({ s, y: labels[i] })).sort((a, b) => a.s - b.s);
  let rank = 0, sumPos = 0, pos = 0;
  for (let i = 0; i < pairs.length; ) {
    let j = i;
    while (j < pairs.length && pairs[j].s === pairs[i].s) j++;
    const avg = (i + 1 + j) / 2;
    for (let k = i; k < j; k++) if (pairs[k].y) { sumPos += avg; pos++; }
    rank = j; i = j;
  }
  const neg = pairs.length - pos;
  return pos && neg ? (sumPos - (pos * (pos + 1)) / 2) / (pos * neg) : 0.5;
}

/** Predicted vs actual rate in score buckets, to check the probabilities mean what they say. */
export function calibration(scores: number[], labels: number[], buckets = 5) {
  const idx = scores.map((s, i) => i).sort((a, b) => scores[a] - scores[b]);
  const size = Math.ceil(idx.length / buckets);
  return Array.from({ length: buckets }, (_, b) => {
    const part = idx.slice(b * size, (b + 1) * size);
    return { predicted: +(part.reduce((s, i) => s + scores[i], 0) / Math.max(part.length, 1)).toFixed(3),
             actual: +(part.reduce((s, i) => s + labels[i], 0) / Math.max(part.length, 1)).toFixed(3), n: part.length };
  }).filter((x) => x.n > 0);
}
