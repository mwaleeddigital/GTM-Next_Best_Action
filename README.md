# Next Best Action

An internal GTM tool that predicts the next best action for every account and helps the team take it.
It reads product usage from Snowflake, accounts and renewals from Salesforce, and enrichment from Clay. It
decides which play fits each account and how likely it is to work, then sends the owner a Slack message with the
reason and a draft. Every play keeps a holdout group, so the team can see which plays actually move revenue.

Built in TypeScript for the **Software Engineer, GTM Ops** role at Clay, as a portfolio project.
Not affiliated with Clay.

![Actions inbox](docs/inbox.png)

**Recorded demo:** open [`docs/demo.html`](docs/demo.html), or publish `docs/` with GitHub Pages. It is the real UI with one run's
data built in, read-only.

## What one run does

The demo builds a simulated product-led company: 1,000 customer workspaces, 12 months of history, and 12 weeks
of usage. It then runs the whole loop.

| | |
|---|---|
| Accounts that matched a live play | **309** |
| Held out at random (stable hash, 20%) to measure lift | 56 |
| Actions for the team | 253: **54 delivered** to Slack with a Salesforce task, 199 queued by the per-owner cap of 6 |
| Per-play models (AUC on the two held-back months) | 0.56 to 0.82 |

**Which plays worked, over 12 months of holdouts:**

| Play | Acted on | Held out | Lift | p | Verdict |
|---|---|---|---|---|---|
| Champion left: re-thread the account (CS) | 67.9% | 45.6% | +22.3 pts | 0.004 | keep |
| Expand before they hit the credit limit (Sales) | 59.7% | 41.3% | +18.3 pts | <0.001 | keep |
| Heavy user without CRM sync (CS) | 70.2% | 52.4% | +17.8 pts | <0.001 | keep |
| Product-qualified free workspace (Sales) | 40.8% | 30.7% | +10.1 pts | 0.089 | keep running |
| Rescue a usage drop before renewal (CS) | 66.0% | 61.3% | +4.7 pts | 0.62 | keep running |
| Hiring a GTM team: targeted campaign (Marketing) | 15.4% | 16.2% | −0.8 pts | 0.85 | rework or retire |

The data is simulated, so these numbers show the method, not real results. The simulation lives in one file
(`src/sim/world.ts`). It is the only code that knows how features drive outcomes; the models and the experiments
have to recover that from the data.

## Quick start

```bash
npm install
npm run demo        # build the simulated company, train, run, report
npm run build       # build the UI
npm run serve       # http://localhost:8787
npm test            # 15 tests
```

Node 22.13 or newer (it uses the built-in `node:sqlite`).

## How it works

```
Snowflake usage ─┐
Salesforce CRM ──┼─▶ feature store (SQL) ─▶ plays (rules) ─▶ holdout? ─▶ model: P(success) × value ─▶ priority
Clay enrichment ─┘                                               │                                     │
                                                                 ▼                                     ▼
                                                          held out (measured)        per-owner cap ─▶ Claude note (checked)
                                                                                                       │
                                               Slack DM with buttons ◀─────────────────────────────────┤
                                               Salesforce task ◀───────────────────────────────────────┘
                     Slack clicks ─▶ feedback per play          Clay callback ─▶ re-run plays for that account
```

- **Features.** One SQL query turns weekly usage, CRM fields and enrichment into 16 features per account,
  such as credit burn against plan, change in active users, seat use, research-agent runs, CRM sync, days to
  renewal and whether the champion has left. The same query is written for Snowflake (`FEATURE_SQL_SNOWFLAKE`).
- **Plays are data.** Each play has a rule, an owner role, an outcome, a value formula, model features, a
  holdout share and a cooldown, validated with zod. Plays live in the database, so the team can ship one
  without a deploy.
- **Models.** Each play has its own logistic regression, trained on the accounts the team acted on and tested
  on the two most recent months. Every prediction shows each feature's contribution, and that explanation
  appears in Slack and in the UI.
- **Priority** is probability × value: an expansion is worth 35% of ARR, a rescue the ARR at risk, a
  product-qualified lead its expected first-year contract. Each owner gets at most six new actions per run;
  the rest wait as queued.
- **Notes.** Claude writes the reason and the draft message for the highest-priority actions, using only the
  facts given. A checker then rejects any note that contains a number not found in those facts, and a
  rejected note falls back to the play's template.
- **Experiments.** Accounts are split into treatment and holdout by a stable hash of account, play and month.
  The tool computes lift with a 90% interval and a two-sided p-value. The verdicts are *keep*,
  *keep running* (not enough data) and *rework or retire* (a year of data and no effect). Reps' Slack clicks
  give each play a usefulness score.
- **Play Studio.** Describe a play in plain English. Claude turns it into a rule; without a key, a keyword
  reader drafts a starting point instead. You can then backtest the rule over 12 months of snapshots and
  ship it with a 20% holdout.
- **Event-driven.** When Clay posts an enriched row to `/hooks/clay` (for example, a champion has left), the
  features refresh and the plays re-run for that account only. The new action reaches Slack in seconds.

## Integrations

Every connector runs in mock mode until its keys are set. Once they are, the same code path calls the real
API.

| System | Mode switch | What it does |
|---|---|---|
| Snowflake | `SNOWFLAKE_ACCOUNT`, `SNOWFLAKE_TOKEN` | SQL API v2 with a programmatic access token; runs the feature query |
| Salesforce | `SF_INSTANCE_URL`, `SF_ACCESS_TOKEN` | REST API: syncs accounts and opportunities (SOQL), creates a Task per action |
| Slack | `SLACK_BOT_TOKEN`, `SLACK_SIGNING_SECRET` | `chat.postMessage` with Block Kit; `/slack/interactions` verifies the signature and rejects replays |
| Clay | `CLAY_WEBHOOK_URL`, `CLAY_CALLBACK_SECRET` | sends accounts to a Clay table's webhook source; receives rows at `/hooks/clay` |
| Claude | `ANTHROPIC_API_KEY` | notes and play drafts through a forced tool call (structured output) |

The live adapters are written against each API's documentation but have **not been run against real
accounts**. The Salesforce sync expects a few custom Account fields, which are listed in `ACCOUNT_FIELDS`.

## Commands

```bash
npm run cli -- demo | run | train | experiments | features | sync | clay | status
npm run cli -- backtest expand_credits
npm run cli -- draft "Free workspaces at companies over 200 people with 5+ active users: SDR reaches out"
npm run export      # docs/demo.html
```

`.github/workflows/nightly.yml` runs sync, features and next best action every weekday morning;
`ci.yml` typechecks, tests and builds.

## Stack

TypeScript throughout: Node 22 with `node:sqlite`, Hono for the API, zod for play specs, the Anthropic SDK,
React 19 with Vite and Tailwind CSS v4 for the UI, Vitest for tests. No ML library: the logistic regression,
AUC, calibration and significance tests are written out in `src/model` and `src/experiments`.

## Layout

```
src/
  sim/world.ts           the simulated company (the only file that knows the truth)
  warehouse/features.ts  feature SQL (SQLite) and the feature store
  plays/                 dsl.ts, catalog.ts, store.ts, engine.ts (the run), backtest.ts
  model/                 logistic.ts, train.ts
  experiments/analyze.ts holdout lift, intervals, p-values, verdicts
  integrations/          snowflake.ts, salesforce.ts, slack.ts, clay.ts
  llm/                   claude.ts, notes.ts (with the fact check), draftPlay.ts
  server/                Hono app and read models
  cli.ts, export.ts
web/src/                 React UI: Inbox, Plays and Studio, Experiments, Models, Integrations
tests/                   15 tests: model, plays, end to end, Claude paths, Slack signatures, Clay callback
```
