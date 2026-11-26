import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Activity, Blocks, FlaskConical, Inbox as InboxIcon, Moon, Plug, Sun, X } from "lucide-react";
import "./styles.css";
import { DEMO, get } from "./api.ts";
import { Inbox } from "./Inbox.tsx";
import { Plays } from "./Plays.tsx";
import { Experiments, Integrations, Models } from "./Insights.tsx";

const PAGES = [
  { id: "inbox", label: "Actions", icon: InboxIcon },
  { id: "plays", label: "Plays and studio", icon: Blocks },
  { id: "experiments", label: "Experiments", icon: FlaskConical },
  { id: "models", label: "Models", icon: Activity },
  { id: "integrations", label: "Integrations", icon: Plug },
] as const;

function storedTheme() { try { return localStorage.getItem("nba-theme"); } catch { return null; } }

function App() {
  const [page, setPage] = useState(() => (location.hash.slice(1) || "inbox"));
  const [overview, setOverview] = useState<any>(null);
  const [error, setError] = useState("");
  const [theme, setTheme] = useState(() => storedTheme() ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
  const refresh = () => get("/api/overview").then(setOverview).catch((e) => setError(e.message));
  useEffect(() => { refresh(); }, []);
  useEffect(() => { const f = () => setPage(location.hash.slice(1) || "inbox"); addEventListener("hashchange", f); return () => removeEventListener("hashchange", f); }, []);
  useEffect(() => { document.documentElement.dataset.theme = theme; try { localStorage.setItem("nba-theme", theme); } catch { /* private mode */ } }, [theme]);

  const counts = overview?.counts ?? {};
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[236px_minmax(0,1fr)]">
      <aside className="hair-b flex flex-col gap-1 px-4 py-4 lg:sticky lg:top-0 lg:h-dvh lg:py-6 lg:shadow-[inset_-1px_0_0_var(--hair)]">
        <div className="flex items-center gap-2.5 px-2">
          <span className="grid size-8 place-items-center rounded-xl bg-ink text-[14px] font-semibold text-page">N</span>
          <div className="leading-tight"><p className="text-[14px] font-medium tracking-[-0.01em]">Next Best Action</p><p className="text-[11.5px] text-ink-3">GTM Ops, internal</p></div>
          <button className="ml-auto grid size-8 place-items-center rounded-full text-ink-3 hover:bg-sunk lg:hidden" onClick={() => setTheme(theme === "dark" ? "light" : "dark")} aria-label="Toggle theme">
            {theme === "dark" ? <Sun size={16} strokeWidth={1.5} /> : <Moon size={16} strokeWidth={1.5} />}</button>
        </div>
        <nav className="mt-3 flex gap-1 overflow-x-auto lg:mt-6 lg:flex-col" aria-label="Pages">
          {PAGES.map(({ id, label, icon: Icon }) => (
            <a key={id} href={`#${id}`} aria-current={page === id ? "page" : undefined}
              className={`flex shrink-0 items-center gap-2.5 rounded-xl px-3 py-2 text-[13.5px] transition-colors ${page === id ? "bg-panel font-medium text-ink shadow-[0_0_0_1px_var(--hair)]" : "text-ink-2 hover:bg-[var(--shell)]"}`}>
              <Icon size={16} strokeWidth={1.5} className={page === id ? "text-accent" : "text-ink-3"} />{label}
              {id === "inbox" && counts.sent ? <span className="num ml-auto text-[12px] text-ink-3">{counts.sent}</span> : null}
            </a>
          ))}
        </nav>
        <div className="mt-auto hidden space-y-3 px-2 pt-6 lg:block">
          {overview && <div className="space-y-1.5 text-[12px]">
            <p className="text-ink-3">Connections</p>
            {Object.entries(overview.modes).map(([k, v]) => (
              <p key={k} className="flex items-center justify-between capitalize text-ink-2">{k}<span className={`flex items-center gap-1.5 normal-case ${v === "live" ? "text-good" : "text-ink-3"}`}>
                <span className={`size-1.5 rounded-full ${v === "live" ? "bg-good" : "bg-[var(--ink-3)]"}`} />{String(v)}</span></p>
            ))}
          </div>}
          <button className="btn btn-ghost w-full" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
            {theme === "dark" ? <Sun size={14} strokeWidth={1.5} /> : <Moon size={14} strokeWidth={1.5} />}{theme === "dark" ? "Light" : "Dark"} mode</button>
        </div>
      </aside>

      <main className="min-w-0 px-4 py-6 sm:px-8 lg:py-10">
        {DEMO && <p className="mb-6 rounded-xl bg-accent-soft px-4 py-2.5 text-[12.5px] text-ink-2">
          Recorded demo of a run on a simulated company (1,000 workspaces, 12 months of history). Buttons that change data are off here; clone the repo and run <code>npm run serve</code> to use them.</p>}
        <div className="mx-auto max-w-[1280px]">
          {page === "inbox" && <Inbox overview={overview} onChange={refresh} setError={setError} />}
          {page === "plays" && <Plays setError={setError} onChange={refresh} />}
          {page === "experiments" && <Experiments setError={setError} />}
          {page === "models" && <Models setError={setError} />}
          {page === "integrations" && <Integrations setError={setError} />}
        </div>
      </main>

      {error && <div role="alert" className="fixed bottom-5 left-1/2 z-50 flex max-w-[90vw] -translate-x-1/2 items-center gap-3 rounded-full bg-ink px-4 py-2 text-[13px] text-page shadow-lg">
        <span>{error}</span><button onClick={() => setError("")} aria-label="Dismiss"><X size={14} /></button></div>}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
