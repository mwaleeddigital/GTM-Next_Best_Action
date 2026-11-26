import { useEffect, useState } from "react";
import { get, money, pct, pts } from "./api.ts";
import { LiftBar, Section, TeamTag } from "./ui.tsx";

export function Experiments({ setError }: { setError: (e: string) => void }) {
  const [rows, setRows] = useState<any[]>([]);
  useEffect(() => { get<any[]>("/api/experiments").then((r) => setRows(r.sort((a, b) => b.lift - a.lift))).catch((e) => setError(e.message)); }, []);
  return (
    <Section title="Did the plays work?" sub="Each play holds out 20% of eligible accounts, picked by a stable hash. The difference between the two groups is the play's effect. Bars show the 90% interval for the lift.">
      <div className="panel overflow-x-auto">
        <table className="w-full min-w-[860px] text-[13px]">
          <thead><tr className="hair-b text-left text-[12px] text-ink-3">
            <th className="px-4 py-2.5 font-normal">Play</th><th className="px-3 text-right font-normal">Acted on</th><th className="px-3 text-right font-normal">Held out</th>
            <th className="w-[220px] px-3 font-normal"><span className="flex justify-between"><span>−30</span><span>0</span><span>+30 pts</span></span></th>
            <th className="px-3 text-right font-normal">Lift</th><th className="px-3 text-right font-normal">p</th><th className="px-3 text-right font-normal">Added value</th><th className="px-4 font-normal">Verdict</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.play_id} className="hair-b">
                <td className="px-4 py-3"><p className="font-medium">{r.name}</p><TeamTag team={r.team} /></td>
                <td className="num px-3 text-right">{pct(r.rate_treated, 1)}<span className="block text-[11px] text-ink-3">of {r.treated}</span></td>
                <td className="num px-3 text-right">{pct(r.rate_holdout, 1)}<span className="block text-[11px] text-ink-3">of {r.holdout}</span></td>
                <td className="px-3"><LiftBar lift={r.lift} low={r.low} high={r.high} conclusive={r.conclusive} span={0.3} /></td>
                <td className="num px-3 text-right font-medium">{pts(r.lift)}</td>
                <td className={`num px-3 text-right ${r.conclusive ? "text-good" : "text-ink-3"}`}>{r.p.toFixed(3)}</td>
                <td className="num px-3 text-right">{r.conclusive ? money(r.incremental_value) : "–"}</td>
                <td className={`px-4 text-[12.5px] font-medium ${r.verdict === "keep" ? "text-good" : r.verdict === "rework or retire" ? "text-bad" : "text-ink-3"}`}>{r.verdict}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-[12px] text-ink-3">Added value counts only conclusive plays: lift × accounts acted on × average value of a success. Simulated history.</p>
    </Section>
  );
}

export function Models({ setError }: { setError: (e: string) => void }) {
  const [rows, setRows] = useState<any[]>([]);
  useEffect(() => { get<any[]>("/api/models").then(setRows).catch((e) => setError(e.message)); }, []);
  return (
    <Section title="Models" sub="One logistic regression per play, trained on the accounts the team acted on, tested on the last two months it never saw. Calibration compares predicted and actual success in four buckets.">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {rows.map((m) => {
          const maxW = Math.max(...m.top_features.map((f: any) => Math.abs(f.weight)), 0.1);
          return (
            <div key={m.play_id} className="panel p-5">
              <p className="font-medium">{m.name}</p>
              <div className="mt-3 flex gap-6 text-[12.5px]">
                <div><p className="num text-[1.3rem] font-medium">{m.auc.toFixed(2)}</p><p className="label">AUC on held-back months</p></div>
                <div><p className="num text-[1.3rem] font-medium">{pct(m.base_rate)}</p><p className="label">base success rate</p></div>
                <div><p className="num text-[1.3rem] font-medium">{m.train_rows}</p><p className="label">training rows</p></div>
              </div>
              <p className="mt-4 label">Calibration (predicted, actual)</p>
              <div className="mt-1.5 flex h-16 items-end gap-2" role="img" aria-label="Calibration buckets">
                {m.calibration.map((c: any, i: number) => (
                  <div key={i} className="flex h-full flex-1 items-end gap-0.5" title={`predicted ${pct(c.predicted)}, actual ${pct(c.actual)}, n=${c.n}`}>
                    <div className="flex-1 rounded-t bg-[var(--hair-strong)]" style={{ height: `${Math.max(3, c.predicted * 100)}%` }} />
                    <div className="flex-1 rounded-t bg-accent" style={{ height: `${Math.max(3, c.actual * 100)}%` }} />
                  </div>))}
              </div>
              <p className="mt-4 label">Weights (standardised)</p>
              <ul className="mt-1.5 space-y-1.5">
                {m.top_features.map((f: any) => (
                  <li key={f.feature} className="grid grid-cols-[1fr_90px_44px] items-center gap-2 text-[12px]">
                    <span className="truncate text-ink-2">{f.feature}</span>
                    <span className="relative h-2"><span className="absolute inset-y-0 left-1/2 w-px bg-[var(--hair-strong)]" />
                      <span className={`absolute inset-y-0 rounded-full ${f.weight >= 0 ? "bg-good" : "bg-bad"}`} style={f.weight >= 0 ? { left: "50%", width: `${(f.weight / maxW) * 50}%` } : { right: "50%", width: `${(-f.weight / maxW) * 50}%` }} /></span>
                    <span className="num text-right text-ink-3">{f.weight.toFixed(2)}</span>
                  </li>))}
              </ul>
            </div>
          );
        })}
      </div>
    </Section>
  );
}

export function Integrations({ setError }: { setError: (e: string) => void }) {
  const [rows, setRows] = useState<any[]>([]);
  useEffect(() => { get<any[]>("/api/integrations").then(setRows).catch((e) => setError(e.message)); }, []);
  return (
    <Section title="Integrations" sub="Every connector runs in mock mode until its keys are set; the same code path then talks to the real API.">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {rows.map((i) => (
          <div key={i.id} className="panel flex flex-col p-5">
            <div className="flex items-center justify-between"><p className="text-[15px] font-medium">{i.name}</p>
              <span className={`pill ${i.mode === "live" ? "!text-good" : ""}`}><span className={`size-1.5 rounded-full ${i.mode === "live" ? "bg-good" : "bg-[var(--ink-3)]"}`} />{i.mode}</span></div>
            <p className="mt-1 text-[13px] text-ink-2">{i.role}</p>
            <dl className="mt-4 space-y-1.5 text-[12.5px]">
              {i.stats.map(([k, v]: [string, number]) => <div key={k} className="flex justify-between"><dt className="text-ink-3">{k}</dt><dd className="num">{v.toLocaleString()}</dd></div>)}
            </dl>
            <p className="mt-auto pt-4 text-[11.5px] text-ink-3">Env: {i.env.join(", ")}</p>
          </div>
        ))}
      </div>
      <div className="panel mt-4 p-5 text-[13px]">
        <p className="font-medium">Endpoints</p>
        <ul className="mt-2 space-y-1 text-ink-2">
          <li><code className="text-ink">POST /slack/interactions</code>: button clicks, verified with the Slack signing secret</li>
          <li><code className="text-ink">POST /hooks/clay</code>: enriched rows from Clay's HTTP API column (header <code>x-clay-secret</code>); re-runs plays for that account</li>
          <li><code className="text-ink">POST /api/run</code>: run next best action (cron or a scheduled GitHub Action)</li>
        </ul>
      </div>
    </Section>
  );
}
