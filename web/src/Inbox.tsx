import { useEffect, useState } from "react";
import { Check, CloudCog, Sparkles } from "lucide-react";
import { DEMO, get, money, post } from "./api.ts";
import { Drivers, Empty, Initials, Prob, SlackPreview, Status, TeamTag } from "./ui.tsx";

type Row = { id: number; account: string; plan: string; arr: number; segment: string; play: string; play_id: string; team: string;
  owner_name: string; probability: number; value: number; priority: number; status: string; mode: string; why: string };

export function Inbox({ overview, onChange, setError }: { overview: any; onChange: () => void; setError: (e: string) => void }) {
  const [team, setTeam] = useState("all");
  const [status, setStatus] = useState("sent");
  const [rows, setRows] = useState<Row[]>([]);
  const [sel, setSel] = useState<number | null>(null);
  const [detail, setDetail] = useState<any>(null);
  const [running, setRunning] = useState(false);

  const load = () => get<Row[]>(`/api/actions?team=${team}&status=${status}`).then((r) => {
    setRows(r);
    if (!r.find((x) => x.id === sel)) setSel(r[0]?.id ?? null);
  }).catch((e) => setError(e.message));
  useEffect(() => { load(); }, [team, status]);
  useEffect(() => { if (sel) get(`/api/actions/${sel}`).then(setDetail).catch((e) => setError(e.message)); else setDetail(null); }, [sel]);

  const feedback = async (kind: string) => {
    try { await post(`/api/actions/${sel}/feedback`, { kind, user: "web" }); await load(); setDetail(await get(`/api/actions/${sel}`)); onChange(); }
    catch (e: any) { setError(e.message); }
  };
  const run = async () => {
    setRunning(true);
    try { await post("/api/run", {}); await load(); onChange(); } catch (e: any) { setError(e.message); }
    setRunning(false);
  };

  const c = overview?.counts ?? {};
  const stats = [
    { label: "Delivered to Slack", v: (c.sent ?? 0) + (c.taken ?? 0) + (c.snoozed ?? 0) + (c.dismissed ?? 0) },
    { label: "Queued by the per-owner cap", v: c.queued ?? 0 },
    { label: "Held out to measure lift", v: c.held_out ?? 0 },
    { label: "Expected value of delivered actions", v: money(overview?.expected_value ?? 0) },
  ];

  return (
    <div className="fade">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[1.75rem] font-medium leading-tight tracking-[-0.035em]">Today's next best actions</h1>
          <p className="mt-1 max-w-[68ch] text-[13.5px] text-ink-3">
            Every account, every live play, ranked by probability of success × what it is worth. Each owner gets their top six in
            Slack with the reason and a message; a Salesforce task is logged for each.
          </p>
        </div>
        <button className="btn btn-primary" onClick={run} disabled={running || DEMO}><CloudCog size={15} strokeWidth={1.5} />{running ? "Running…" : "Run now"}</button>
      </div>

      <div className="mt-6 grid grid-cols-2 gap-px overflow-hidden rounded-2xl lg:grid-cols-4" style={{ background: "var(--hair)", boxShadow: "0 0 0 1px var(--hair)" }}>
        {stats.map((s) => (
          <div key={s.label} className="bg-panel px-4 py-3.5"><p className="label">{s.label}</p><p className="num mt-0.5 text-[1.45rem] font-medium tracking-[-0.03em]">{s.v}</p></div>
        ))}
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <div className="seg" role="group" aria-label="Team">
          {["all", "Sales", "CS", "Marketing"].map((t) => <button key={t} aria-pressed={team === t} onClick={() => setTeam(t)}>{t === "all" ? "All teams" : t}</button>)}
        </div>
        <div className="seg" role="group" aria-label="Status">
          {[["sent", "Delivered"], ["queued", "Queued"], ["taken", "Taken"], ["dismissed", "Not relevant"], ["all", "All"]].map(([k, l]) =>
            <button key={k} aria-pressed={status === k} onClick={() => setStatus(k)}>{l}</button>)}
        </div>
        <span className="text-[12.5px] text-ink-3 num">{rows.length} actions</span>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,500px)]">
        <div className="panel overflow-hidden">
          {!rows.length && <Empty>Nothing here. Try another filter, or run next best action.</Empty>}
          <ul>
            {rows.map((r) => (
              <li key={r.id}>
                <button onClick={() => setSel(r.id)} aria-current={sel === r.id}
                  className={`hair-b grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-3 text-left transition-colors sm:grid-cols-[minmax(0,1fr)_110px_90px_70px] ${sel === r.id ? "bg-accent-soft" : "hover:bg-[var(--shell)]"}`}>
                  <span className="min-w-0">
                    <span className="flex items-center gap-2"><span className="truncate text-[14px] font-medium">{r.account}</span>
                      {r.mode === "claude" && <Sparkles size={12} className="shrink-0 text-accent" aria-label="Written by Claude" />}</span>
                    <span className="mt-0.5 flex min-w-0 items-center gap-2 text-[12.5px] text-ink-3">
                      <span className={`t-${r.team} tdot`} /><span className="truncate">{r.play}</span></span>
                  </span>
                  <span className="hidden sm:block"><Prob p={r.probability} /></span>
                  <span className="hidden text-right sm:block"><span className="num text-[13px] font-medium">{money(r.value)}</span><span className="block text-[11px] text-ink-3">if it works</span></span>
                  <span className="text-right"><Status s={r.status} /></span>
                </button>
              </li>
            ))}
          </ul>
        </div>

        <aside className="xl:sticky xl:top-6 xl:self-start">
          {detail ? <Detail d={detail} onFeedback={feedback} /> : <div className="panel"><Empty>Select an action.</Empty></div>}
        </aside>
      </div>
    </div>
  );
}

function Detail({ d, onFeedback }: { d: any; onFeedback: (k: string) => void }) {
  const done = ["taken", "snoozed", "dismissed"].includes(d.status);
  return (
    <div className="panel p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <TeamTag team={d.team} />
          <h2 className="mt-1 text-[1.25rem] font-medium leading-tight tracking-[-0.02em]">{d.account.name}</h2>
          <p className="mt-0.5 text-[12.5px] text-ink-3">{d.account.segment}, {d.account.employees.toLocaleString()} employees, {d.account.plan} plan
            {d.account.arr ? `, ${money(d.account.arr)} ARR` : ""}{d.account.renewal_date ? `, renews ${d.account.renewal_date}` : ""}</p>
        </div>
        <Status s={d.status} />
      </div>

      <div className="mt-4 grid grid-cols-3 gap-2 text-center">
        <div className="rounded-xl bg-sunk px-2 py-2.5"><p className="num text-[1.15rem] font-medium">{Math.round(d.probability * 100)}%</p><p className="label">likely to work</p></div>
        <div className="rounded-xl bg-sunk px-2 py-2.5"><p className="num text-[1.15rem] font-medium">{money(d.value)}</p><p className="label">worth if it does</p></div>
        <div className="rounded-xl bg-sunk px-2 py-2.5"><p className="flex items-center justify-center gap-1.5 text-[13px] font-medium"><Initials name={d.owner_name} />{d.owner_name?.split(" ")[0]}</p><p className="label mt-0.5">owner</p></div>
      </div>

      <h3 className="mt-5 text-[13px] font-medium">{d.play}</h3>
      <p className="mt-1 text-[13.5px] leading-relaxed text-ink-2">{d.why}</p>

      <h3 className="mt-5 text-[13px] font-medium">Why the model thinks so</h3>
      <p className="label mb-2.5">Green raises the chance, red lowers it, compared with a typical account for this play.</p>
      <Drivers drivers={d.drivers} />

      <h3 className="mt-5 text-[13px] font-medium">What {d.owner_name?.split(" ")[0]} sees in Slack</h3>
      <div className="mt-2">
        {d.slack ? <SlackPreview blocks={d.slack.blocks} name={d.owner_name} onButton={onFeedback} disabled={done || DEMO} />
          : <p className="text-[13px] text-ink-3">Not delivered: {d.status === "queued" ? "over the owner's cap for this run." : "held out."}</p>}
      </div>
      {d.checks?.length > 0 && <p className="mt-2 text-[12px] text-warn">{d.checks.join("; ")}</p>}

      <div className="mt-5 flex flex-wrap gap-x-5 gap-y-1 text-[12px] text-ink-3">
        <span className="flex items-center gap-1">{d.mode === "claude" ? <><Sparkles size={12} className="text-accent" />Note by Claude, checked against the facts</> : <><Check size={12} />Note from the play's template</>}</span>
        {d.sfdc_task && <span>Salesforce task {d.sfdc_task}</span>}
        {d.feedback && <span>Feedback: {d.feedback.replace("_", " ")} by {d.feedback_by}</span>}
      </div>
    </div>
  );
}
