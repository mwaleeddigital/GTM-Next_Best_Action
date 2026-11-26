import { useEffect, useState } from "react";
import { FlaskConical, Sparkles, Wand2 } from "lucide-react";
import { DEMO, get, money, pct, post, pts } from "./api.ts";
import { Section, TeamTag } from "./ui.tsx";

const VERDICT: Record<string, string> = { keep: "text-good", "keep running": "text-ink-3", "rework or retire": "text-bad" };
const OP: Record<string, string> = { ">=": "≥", "<=": "≤", "==": "=", "!=": "≠", ">": ">", "<": "<" };

export function Plays({ setError, onChange }: { setError: (e: string) => void; onChange: () => void }) {
  const [plays, setPlays] = useState<any[]>([]);
  const load = () => get<any[]>("/api/plays").then(setPlays).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);
  return (
    <div className="space-y-10">
      <Section title="Plays" sub="Each play is a rule over account features, an owner, and a 20% holdout. The verdict comes from a year of holdouts.">
        <div className="panel overflow-x-auto">
          <table className="w-full min-w-[860px] text-[13px]">
            <thead><tr className="hair-b text-left text-[12px] text-ink-3">
              <th className="px-4 py-2.5 font-normal">Play</th><th className="px-3 font-normal">Fires when</th><th className="px-3 text-right font-normal">Eligible now</th>
              <th className="px-3 text-right font-normal">Lift</th><th className="px-3 text-right font-normal">Reps found it useful</th><th className="px-4 font-normal">Verdict</th></tr></thead>
            <tbody>
              {plays.map((p) => (
                <tr key={p.id} className="hair-b align-top last:shadow-none">
                  <td className="px-4 py-3"><p className="font-medium">{p.name}</p><div className="mt-1 flex items-center gap-3"><TeamTag team={p.team} />
                    {p.status === "draft" && <span className="pill">draft</span>}</div></td>
                  <td className="max-w-[300px] px-3 py-3 text-[12.5px] text-ink-2">{p.when.map((c: any) => `${c.feature} ${OP[c.op]} ${c.value}`).join(", ")}</td>
                  <td className="num px-3 py-3 text-right">{p.eligible_now}</td>
                  <td className="num px-3 py-3 text-right">{p.experiment ? pts(p.experiment.lift) : "–"}<span className="block text-[11px] text-ink-3">{p.experiment ? `p = ${p.experiment.p.toFixed(3)}` : "no data yet"}</span></td>
                  <td className="num px-3 py-3 text-right">{p.experiment?.precision != null ? pct(p.experiment.precision) : "–"}</td>
                  <td className={`px-4 py-3 text-[12.5px] font-medium ${VERDICT[p.experiment?.verdict] ?? "text-ink-3"}`}>{p.experiment?.verdict ?? "new"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
      <Studio setError={setError} onSaved={() => { load(); onChange(); }} />
    </div>
  );
}

const EXAMPLE = "Paid accounts with at least 3 integrations whose seats are over 90% used and renewal is more than 6 months away: AE offers a seat expansion";

function Studio({ setError, onSaved }: { setError: (e: string) => void; onSaved: () => void }) {
  const [text, setText] = useState(EXAMPLE);
  const [json, setJson] = useState("");
  const [mode, setMode] = useState<string>("");
  const [notes, setNotes] = useState<string[]>([]);
  const [bt, setBt] = useState<any>(null);
  const [busy, setBusy] = useState("");
  const [saved, setSaved] = useState("");

  const draft = async () => {
    setBusy("draft"); setBt(null); setSaved("");
    try { const r = await post<any>("/api/plays/draft", { text }); setJson(JSON.stringify(r.spec, null, 2)); setMode(r.mode); setNotes(r.notes); }
    catch (e: any) { setError(e.message); }
    setBusy("");
  };
  const backtest = async () => {
    setBusy("bt");
    try { setBt((await post<any>("/api/plays/backtest", { spec: JSON.parse(json) })).result); } catch (e: any) { setError(e.message); }
    setBusy("");
  };
  const save = async (status: "draft" | "live") => {
    setBusy("save");
    try { const r = await post<any>("/api/plays", { spec: JSON.parse(json), status }); setSaved(`Saved ${r.play.id} as ${status === "live" ? "a live experiment" : "a draft"}, model AUC ${r.model.auc.toFixed(2)}.`); onSaved(); }
    catch (e: any) { setError(e.message); }
    setBusy("");
  };
  const maxMonth = Math.max(1, ...(bt?.per_month ?? []).map((m: any) => m.fired));

  return (
    <Section title="Play Studio" sub="Describe a play in plain words. Claude turns it into a rule, you check it, backtest it over 12 months of history, then ship it with a holdout.">
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="panel p-5">
          <label htmlFor="play-text" className="text-[13px] font-medium">1. Describe the play</label>
          <textarea id="play-text" className="field mt-2 h-24 resize-y" value={text} onChange={(e) => setText(e.target.value)} />
          <button className="btn btn-accent mt-3" onClick={draft} disabled={!!busy || !text.trim()}><Wand2 size={14} strokeWidth={1.6} />{busy === "draft" ? "Drafting…" : "Draft the rule"}</button>
          {json && <>
            <div className="mt-5 flex items-center justify-between"><label htmlFor="play-json" className="text-[13px] font-medium">2. Check the rule</label>
              <span className="flex items-center gap-1 text-[12px] text-ink-3">{mode === "claude" ? <><Sparkles size={12} className="text-accent" />drafted by Claude</> : "keyword draft"}</span></div>
            {notes.map((n) => <p key={n} className="mt-1 text-[12px] text-warn">{n}</p>)}
            <textarea id="play-json" className="code field mt-2 h-72 resize-y" spellCheck={false} value={json} onChange={(e) => setJson(e.target.value)} />
            <div className="mt-3 flex flex-wrap gap-2">
              <button className="btn btn-primary" onClick={backtest} disabled={!!busy}><FlaskConical size={14} strokeWidth={1.6} />{busy === "bt" ? "Backtesting…" : "3. Backtest"}</button>
              <button className="btn btn-ghost" onClick={() => save("draft")} disabled={!!busy || !bt || DEMO}>Save draft</button>
              <button className="btn btn-ghost" onClick={() => save("live")} disabled={!!busy || !bt || DEMO}>Ship with 20% holdout</button>
            </div>
            {saved && <p className="mt-2 text-[12.5px] text-good">{saved}</p>}
          </>}
        </div>

        <div className="panel p-5">
          <p className="text-[13px] font-medium">Backtest</p>
          {!bt ? <p className="mt-2 text-[13px] text-ink-3">Draft a rule and backtest it to see how often it would have fired, for whom, and how those accounts turned out.</p> : <>
            <div className="mt-3 grid grid-cols-3 gap-2">
              {[["Times it would have fired", bt.fired.toLocaleString()], ["Distinct accounts", bt.accounts], ["Avg value if it works", money(bt.avg_value)]].map(([l, v]) =>
                <div key={l} className="rounded-xl bg-sunk px-3 py-2.5"><p className="num text-[1.15rem] font-medium">{v}</p><p className="label">{l}</p></div>)}
            </div>
            <p className="mt-5 text-[12.5px] text-ink-3">Fired per month</p>
            <div className="mt-2 flex h-24 items-end gap-1.5" role="img" aria-label="Times fired per month">
              {bt.per_month.map((m: any) => <div key={m.snapshot} className="flex-1 rounded-t-md bg-accent" style={{ height: `${Math.max(3, (m.fired / maxMonth) * 100)}%` }} title={`${m.snapshot}: ${m.fired}`} />)}
            </div>
            <p className="mt-5 text-[12.5px] text-ink-3">Outcome rate</p>
            <div className="mt-2 space-y-2 text-[13px]">
              {[["Accounts the rule picks", bt.outcome_rate_fired, "var(--accent)"], ["Everyone it could apply to", bt.outcome_rate_population, "var(--ink-3)"]].map(([l, v, col]: any) =>
                <div key={l} className="grid grid-cols-[180px_1fr_48px] items-center gap-3"><span className="text-ink-2">{l}</span>
                  <span className="track"><span className="block h-full rounded-full" style={{ width: pct(v), background: col }} /></span><span className="num text-right">{pct(v)}</span></div>)}
            </div>
            {bt.overlap.length > 0 && <p className="mt-4 text-[12.5px] text-ink-2">Overlaps with {bt.overlap.slice(0, 3).map((o: any) => `${o.play_id} (${o.shared})`).join(", ")}.</p>}
            <p className="mt-4 text-[12px] leading-relaxed text-ink-3">{bt.note}</p>
          </>}
        </div>
      </div>
    </Section>
  );
}
