// Salesforce: read accounts and opportunities, write a Task on the account for every action taken.
// Mock mode writes to the local sfdc_tasks table. Live mode uses the REST API with an OAuth access token.
import type { DB } from "../lib/db.ts";
import type { Settings } from "../config.ts";

export interface TaskInput { accountId: string; owner: string; subject: string; description: string; dueInDays?: number }

// Custom fields the live sync expects on Account (create them once in Setup, or map your own here).
export const ACCOUNT_FIELDS = {
  plan: "Plan__c", arr: "ARR__c", seats: "Seats__c", credits_plan: "Credits_Per_Month__c",
  renewal_date: "Renewal_Date__c", signup_date: "Signup_Date__c", csm: "CSM__c",
};

export class Salesforce {
  readonly mode: "mock" | "live";
  constructor(private db: DB, private s: Settings["salesforce"]) {
    this.mode = s.token && s.instanceUrl ? "live" : "mock";
  }

  private async api(path: string, init: RequestInit = {}) {
    const r = await fetch(`${this.s.instanceUrl}/services/data/${this.s.apiVersion}${path}`, {
      ...init, headers: { Authorization: `Bearer ${this.s.token}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
    });
    if (!r.ok) throw new Error(`Salesforce ${r.status}: ${(await r.text()).slice(0, 300)}`);
    return r.status === 204 ? null : r.json();
  }

  async query<T = Record<string, unknown>>(soql: string): Promise<T[]> {
    const out: T[] = [];
    let res = (await this.api(`/query?q=${encodeURIComponent(soql)}`)) as { records: T[]; nextRecordsUrl?: string };
    out.push(...res.records);
    while (res.nextRecordsUrl) {
      const r = await fetch(`${this.s.instanceUrl}${res.nextRecordsUrl}`, { headers: { Authorization: `Bearer ${this.s.token}` } });
      res = await r.json();
      out.push(...res.records);
    }
    return out;
  }

  /** Live mode: refresh the local accounts and opportunities tables from Salesforce. */
  async sync(): Promise<{ accounts: number; opportunities: number }> {
    if (this.mode === "mock") return { accounts: this.db.get<{ n: number }>("SELECT COUNT(*) n FROM accounts")!.n,
      opportunities: this.db.get<{ n: number }>("SELECT COUNT(*) n FROM opportunities")!.n };
    const F = ACCOUNT_FIELDS;
    const accts = await this.query<Record<string, any>>(`SELECT Id, Name, Website, Industry, NumberOfEmployees, BillingCountry,
      OwnerId, ${Object.values(F).join(", ")} FROM Account WHERE ${F.plan} != null`);
    this.db.tx(() => {
      for (const a of accts) this.db.run(`INSERT INTO accounts (id, name, domain, industry, employees, region, segment, plan, arr, seats,
          credits_plan, signup_date, renewal_date, owner_ae, owner_csm) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
          ON CONFLICT(id) DO UPDATE SET name=excluded.name, plan=excluded.plan, arr=excluded.arr, seats=excluded.seats,
          renewal_date=excluded.renewal_date, owner_ae=excluded.owner_ae, owner_csm=excluded.owner_csm`,
        a.Id, a.Name, String(a.Website ?? "").replace(/^https?:\/\/(www\.)?/, ""), a.Industry, a.NumberOfEmployees,
        a.BillingCountry, (a.NumberOfEmployees ?? 0) >= 1000 ? "Enterprise" : (a.NumberOfEmployees ?? 0) >= 200 ? "Mid-market" : "SMB",
        a[F.plan], a[F.arr], a[F.seats], a[F.credits_plan], a[F.signup_date], a[F.renewal_date], a.OwnerId, a[F.csm]);
    });
    const opps = await this.query<Record<string, any>>(
      "SELECT Id, AccountId, Type, StageName, Amount, CloseDate, OwnerId FROM Opportunity WHERE IsClosed = false");
    this.db.tx(() => {
      this.db.exec("DELETE FROM opportunities");
      for (const o of opps) this.db.run("INSERT INTO opportunities VALUES (?,?,?,?,?,?,?)", o.Id, o.AccountId, o.Type, o.StageName, o.Amount, o.CloseDate, o.OwnerId);
    });
    return { accounts: accts.length, opportunities: opps.length };
  }

  async createTask(t: TaskInput): Promise<string> {
    const due = new Date(Date.now() + (t.dueInDays ?? 3) * 864e5).toISOString().slice(0, 10);
    if (this.mode === "mock") {
      const r = this.db.run("INSERT INTO sfdc_tasks (account_id, owner, subject, description, created_at, remote_id) VALUES (?,?,?,?,?,?)",
        t.accountId, t.owner, t.subject, t.description, new Date().toISOString(), null);
      return `mock-task-${r.lastInsertRowid}`;
    }
    const res = (await this.api("/sobjects/Task", { method: "POST", body: JSON.stringify({
      WhatId: t.accountId, Subject: t.subject.slice(0, 255), Description: t.description, ActivityDate: due,
      Priority: "High", Status: "Not Started" }) })) as { id: string };
    this.db.run("INSERT INTO sfdc_tasks (account_id, owner, subject, description, created_at, remote_id) VALUES (?,?,?,?,?,?)",
      t.accountId, t.owner, t.subject, t.description, new Date().toISOString(), res.id);
    return res.id;
  }
}
