import type { ReactNode } from "react";

export function TeamTag({ team }: { team: string }) {
  return <span className={`t-${team} inline-flex items-center gap-1.5 text-[12px] text-ink-2`}><span className="tdot" />{team}</span>;
}

const STATUS: Record<string, [string, string]> = {
  sent: ["Delivered", "text-ink-2"], queued: ["Queued", "text-ink-3"], taken: ["Taken", "text-good"],
  snoozed: ["Snoozed", "text-warn"], dismissed: ["Not relevant", "text-bad"], held_out: ["Held out", "text-ink-3"], new: ["New", "text-ink-2"],
};
export function Status({ s }: { s: string }) {
  const [label, cls] = STATUS[s] ?? [s, "text-ink-3"];
  return <span className={`text-[12px] font-medium ${cls}`}>{label}</span>;
}

export function Initials({ name }: { name: string }) {
  const i = (name ?? "?").split(" ").map((x) => x[0]).join("").slice(0, 2);
  return <span className="grid size-6 shrink-0 place-items-center rounded-full bg-sunk text-[10.5px] font-medium text-ink-2">{i}</span>;
}

export function Prob({ p }: { p: number }) {
  return (
    <span className="flex items-center gap-2">
      <span className="track w-14"><span className="block h-full rounded-full bg-accent" style={{ width: `${Math.round(p * 100)}%` }} /></span>
      <span className="num w-8 text-right text-[12.5px]">{Math.round(p * 100)}%</span>
    </span>
  );
}

/** Feature contributions in log-odds: bars grow right (raises the chance) or left (lowers it) from a centre line. */
export function Drivers({ drivers }: { drivers: { label: string; impact: number }[] }) {
  const max = Math.max(0.15, ...drivers.map((d) => Math.abs(d.impact)));
  return (
    <ul className="space-y-2">
      {drivers.map((d) => (
        <li key={d.label} className="grid grid-cols-[1fr_160px] items-center gap-3 text-[12.5px]">
          <span className="truncate text-ink-2" title={d.label}>{d.label}</span>
          <span className="relative h-2.5" title={`${d.impact >= 0 ? "+" : ""}${d.impact.toFixed(2)} log-odds`}>
            <span className="absolute inset-y-0 left-1/2 w-px bg-[var(--hair-strong)]" />
            <span className={`absolute inset-y-0 rounded-full ${d.impact >= 0 ? "bg-good" : "bg-bad"}`}
              style={d.impact >= 0 ? { left: "50%", width: `${(d.impact / max) * 50}%` } : { right: "50%", width: `${(-d.impact / max) * 50}%` }} />
          </span>
        </li>
      ))}
    </ul>
  );
}

const esc = (t: string) => t.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const bold = (t: string) => esc(t).replace(/\*(.+?)\*/g, "<b>$1</b>");

/** A faithful-enough rendering of the Block Kit message the owner receives (text is escaped before *bold* is applied). */
export function SlackPreview({ blocks, name, onButton, disabled }: { blocks: any[]; name: string; onButton?: (id: string) => void; disabled?: boolean }) {
  const md = (t: string) => t.split("\n").map((line, i) => {
    const quote = line.startsWith(">");
    const html = bold(line.replace(/^>/, ""));
    return <p key={i} className={quote ? "border-l-[3px] border-[var(--hair-strong)] pl-2.5 text-ink-2" : ""} dangerouslySetInnerHTML={{ __html: html || "&nbsp;" }} />;
  });
  return (
    <div className="rounded-xl p-4 text-[13px]" style={{ background: "var(--sunk)" }}>
      <div className="flex gap-2.5">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-ink text-[13px] font-semibold text-page">N</span>
        <div className="min-w-0 flex-1 space-y-2">
          <p><b>Next Best Action</b> <span className="text-[11px] text-ink-3">APP</span> <span className="text-[11px] text-ink-3">to {name}</span></p>
          {blocks.map((b, i) => {
            if (b.type === "header") return <p key={i} className="text-[15px] font-semibold">{b.text.text}</p>;
            if (b.type === "section") return <div key={i} className="space-y-0.5 leading-snug">{md(b.text.text)}</div>;
            if (b.type === "context") return <p key={i} className="text-[12px] text-ink-3" dangerouslySetInnerHTML={{ __html: bold(b.elements[0].text) }} />;
            if (b.type === "actions") return (
              <div key={i} className="flex flex-wrap gap-2 pt-1">
                {b.elements.filter((e: any) => !e.url).map((e: any) => (
                  <button key={e.action_id} disabled={disabled} onClick={() => onButton?.(e.action_id)}
                    className={`rounded-md px-3 py-1 text-[12.5px] font-medium ${e.style === "primary" ? "bg-[#007a5a] text-white" : "bg-panel text-ink"}`}
                    style={e.style === "primary" ? {} : { boxShadow: "0 0 0 1px var(--hair-strong)" }}>{e.text.text}</button>
                ))}
              </div>
            );
            return null;
          })}
        </div>
      </div>
    </div>
  );
}

/** Treatment vs holdout with a 90% interval on the difference. Axis in percentage points. */
export function LiftBar({ lift, low, high, conclusive, span = 0.4 }: { lift: number; low: number; high: number; conclusive: boolean; span?: number }) {
  const x = (v: number) => `${50 + (Math.max(-span, Math.min(span, v)) / span) * 50}%`;
  return (
    <div className="relative h-6" aria-label={`Lift ${Math.round(lift * 1000) / 10} points, 90% interval ${Math.round(low * 1000) / 10} to ${Math.round(high * 1000) / 10}`}>
      <span className="absolute inset-y-0 left-1/2 w-px bg-[var(--hair-strong)]" />
      <span className="absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full" style={{ left: x(low), width: `calc(${x(high)} - ${x(low)})`, background: conclusive ? "var(--accent)" : "var(--hair-strong)" }} />
      <span className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-[var(--panel)]" style={{ left: x(lift), background: conclusive ? "var(--accent)" : "var(--ink-3)" }} />
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="px-4 py-10 text-center text-[13px] text-ink-3">{children}</p>;
}

export function Section({ title, sub, right, children }: { title: string; sub?: string; right?: ReactNode; children: ReactNode }) {
  return (
    <section className="fade">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div><h2 className="text-[1.15rem] font-medium tracking-[-0.02em]">{title}</h2>{sub && <p className="mt-0.5 max-w-[70ch] text-[13px] text-ink-3">{sub}</p>}</div>
        {right}
      </div>
      {children}
    </section>
  );
}
