// The plays the GTM team runs today. Each maps to Sales, CS or Marketing and has a 20% holdout.
import type { PlaySpec } from "./dsl.ts";

export const CATALOG: PlaySpec[] = [
  {
    id: "expand_credits", name: "Expand before they hit the credit limit", team: "Sales", owner: "ae",
    goal: "Upgrade the plan before the workspace runs out of credits",
    when: [{ feature: "paid", op: "==", value: 1 }, { feature: "burn_ratio", op: ">=", value: 0.8 },
           { feature: "credit_trend", op: ">=", value: 1.0 }],
    outcome: "expanded", value: "expansion",
    model_features: ["burn_ratio", "credit_trend", "seats_util", "active_users", "agent_runs_4w", "employees"],
    holdout: 0.2, cooldown_days: 45, channel: "slack_dm",
  },
  {
    id: "rescue_usage_drop", name: "Rescue a usage drop before renewal", team: "CS", owner: "csm",
    goal: "Keep the account at renewal",
    when: [{ feature: "paid", op: "==", value: 1 }, { feature: "active_users_change", op: "<=", value: -0.35 },
           { feature: "days_to_renewal", op: "<=", value: 120 }],
    outcome: "retained", value: "arr",
    model_features: ["active_users_change", "seats_util", "crm_sync", "integrations", "tenure_months", "burn_ratio"],
    holdout: 0.2, cooldown_days: 30, channel: "slack_dm",
  },
  {
    id: "convert_pql", name: "Product-qualified free workspace", team: "Sales", owner: "sdr",
    goal: "Turn an active free team at a real company into a paid plan",
    when: [{ feature: "paid", op: "==", value: 0 }, { feature: "active_users", op: ">=", value: 3 },
           { feature: "agent_runs_4w", op: ">=", value: 20 }, { feature: "employees", op: ">=", value: 50 }],
    outcome: "converted", value: "pql",
    model_features: ["active_users", "agent_runs_4w", "employees", "integrations", "gtm_roles_open", "tenure_months"],
    holdout: 0.2, cooldown_days: 30, channel: "slack_dm",
  },
  {
    id: "rethread_champion", name: "Champion left: re-thread the account", team: "CS", owner: "csm",
    goal: "Find and win a new champion before the renewal is at risk",
    when: [{ feature: "paid", op: "==", value: 1 }, { feature: "champion_left", op: "==", value: 1 }],
    outcome: "retained", value: "arr",
    model_features: ["active_users", "seats_util", "tenure_months", "crm_sync", "days_to_renewal"],
    holdout: 0.2, cooldown_days: 60, channel: "slack_dm",
  },
  {
    id: "crm_sync_adoption", name: "Heavy user without CRM sync", team: "CS", owner: "csm",
    goal: "Turn on CRM sync, the feature that most predicts renewal",
    when: [{ feature: "paid", op: "==", value: 1 }, { feature: "crm_sync", op: "==", value: 0 },
           { feature: "active_users", op: ">=", value: 5 }, { feature: "agent_runs_4w", op: ">=", value: 30 }],
    outcome: "adopted_crm_sync", value: "adoption",
    model_features: ["active_users", "integrations", "agent_runs_4w", "employees", "seats_util"],
    holdout: 0.2, cooldown_days: 30, channel: "slack_dm",
  },
  {
    id: "hiring_campaign", name: "Hiring a GTM team: targeted campaign", team: "Marketing", owner: "marketing",
    goal: "Book a meeting with companies building out sales and RevOps",
    when: [{ feature: "paid", op: "==", value: 0 }, { feature: "gtm_roles_open", op: ">=", value: 3 }],
    outcome: "engaged", value: "campaign",
    model_features: ["gtm_roles_open", "employees", "active_users", "funding_recent"],
    holdout: 0.2, cooldown_days: 30, channel: "campaign",
  },
];
