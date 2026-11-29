import type { ChangePreview } from "./api";
import { PLAN_GROUPS } from "../feature-map.generated";

/** One short line per module, for the pop-up's "Unlocks" / "Leaves your plan" lists. */
const MODULE_LINE: Record<string, string> = {
  marketDesk: "Market Catalyst: every workspace",
  stockIntelligence: "Stock Intelligence: every stock's page",
  moneyFlow: "Money Flow: where institutional money is moving",
  strategyLab: "Strategy Lab: backtest any strategy",
  alphaSignals: "Alpha Signals: entry, stop and target levels",
};

const groupsOf = (planId: string | null | undefined): readonly string[] =>
  (PLAN_GROUPS as Record<string, readonly string[]>)[planId ?? ""] ?? [];

/** What the switch pop-up shows (pure, so it's tested without React). */
export interface SwitchView {
  title: string;
  /** Modules the new plan adds, under `gainLabel`. */
  gainLabel: string;
  gained: string[];
  /** Modules the new plan doesn't include, under `lossLabel`. */
  lossLabel: string;
  lost: string[];
  dueToday: number;
  dueNote: string;
  thenLabel: string;
  thenAmount: string;
  thenNote: string;
  /** Extra lines (credits left over by the switch). */
  notes: string[];
  /** An upgrade: "Upgrade to X" and "Upgrade and pay $N"; otherwise "Switch to X". */
  isUpgrade: boolean;
}

export function switchView(
  cp: Pick<
    ChangePreview,
    "kind" | "interval" | "amountDueNow" | "creditToBalance" | "effectiveAt" | "startsAt" | "nextRenewalAmount" | "nextRenewalDate" | "trialEndsAt" | "fromPlanId" | "planId"
  >,
  names: { from: string | null; to: string },
  money: (n: number) => string,
  date: (iso: string) => string,
): SwitchView {
  const from = names.from ?? "your current plan";
  const annual = cp.interval === "annual";
  const isUpgrade = cp.kind === "upgrade";
  const fromGroups = groupsOf(cp.fromPlanId);
  const toGroups = groupsOf(cp.planId);
  const line = (g: string) => MODULE_LINE[g] ?? g;
  const gained = toGroups.filter((g) => !fromGroups.includes(g)).map(line);
  const lost = fromGroups.filter((g) => !toGroups.includes(g)).map(line);
  const startsAt = cp.kind === "scheduled" ? cp.effectiveAt || cp.startsAt : null;

  const gainLabel = cp.trialEndsAt ? "Stays on after your free trial" : startsAt ? `Unlocks on ${date(startsAt)}` : "Unlocks immediately";
  const lossLabel = startsAt
    ? `Leaves your plan on ${date(startsAt)}`
    : cp.trialEndsAt
      ? "Leaves your plan when your free trial ends"
      : "Leaves your plan now";

  const dueToday = cp.kind === "upgrade" && !cp.trialEndsAt ? cp.amountDueNow : 0;
  const dueNote = cp.trialEndsAt
    ? "You're in your free trial"
    : cp.kind === "scheduled"
      ? `You keep ${from} until ${date(startsAt ?? "")}`
      : cp.kind === "downgrade"
        ? cp.creditToBalance > 0
          ? `${money(cp.creditToBalance)} credited for the unused part of ${from}`
          : "Your plan changes now"
        : dueToday > 0
          ? "Prorated for the rest of this cycle"
          : "Covered for the rest of this cycle";

  const thenFrom = cp.trialEndsAt ?? startsAt ?? cp.nextRenewalDate;
  const notes =
    cp.kind === "upgrade" && cp.creditToBalance > 0
      ? [`The unused value of ${from}, ${money(cp.creditToBalance)}, is added to your Market Catalyst credits.`]
      : [];

  return {
    title: isUpgrade ? `Upgrade to ${names.to}` : `Switch to ${names.to}`,
    gainLabel,
    gained,
    lossLabel,
    lost,
    dueToday,
    dueNote,
    thenLabel: annual ? "Then yearly" : "Then monthly",
    thenAmount: `${money(cp.nextRenewalAmount)}${annual ? "/yr" : "/mo"}`,
    thenNote: `Starting ${date(thenFrom)}`,
    notes,
    isUpgrade,
  };
}

/** The confirm button: "Upgrade and pay $139.99", "Upgrade to Elite" (nothing due), "Switch to Pro". */
export function switchCta(v: Pick<SwitchView, "isUpgrade">, to: string, dueAfterCredits: number, money: (n: number) => string, busy: boolean): string {
  if (busy) return v.isUpgrade ? "Upgrading…" : "Switching…";
  if (!v.isUpgrade) return `Switch to ${to}`;
  return dueAfterCredits > 0 ? `Upgrade and pay ${money(dueAfterCredits)}` : `Upgrade to ${to}`;
}
