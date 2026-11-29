import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { switchCta, switchView } from "./plan-switch";

const money = (n: number) => "$" + (n / 100).toFixed(2);
const date = (iso: string) => iso.slice(0, 10);
const base = { interval: "monthly" as const, amountDueNow: 0, creditToBalance: 0, effectiveAt: "", startsAt: "2026-11-14T00:00:00Z", nextRenewalAmount: 19900, nextRenewalDate: "2026-12-21T00:00:00Z", trialEndsAt: null, fromPlanId: "pro", planId: "elite" };

test("upgrade Pro → Elite: unlocks Strategy Lab and Alpha Signals, prorated due today, then monthly", () => {
  const v = switchView({ ...base, kind: "upgrade", amountDueNow: 13999 }, { from: "Pro", to: "Elite" }, money, date);
  assert.equal(v.title, "Upgrade to Elite");
  assert.equal(v.gainLabel, "Unlocks immediately");
  assert.deepEqual(v.gained, ["Strategy Lab: backtest any strategy", "Alpha Signals: entry, stop and target levels"]);
  assert.deepEqual(v.lost, []);
  assert.equal(v.dueToday, 13999);
  assert.equal(v.dueNote, "Prorated for the rest of this cycle");
  assert.equal(v.thenLabel, "Then monthly");
  assert.equal(v.thenAmount, "$199.00/mo");
  assert.equal(v.thenNote, "Starting 2026-12-21");
  assert.equal(switchCta(v, "Elite", 13999, money, false), "Upgrade and pay $139.99");
  assert.equal(switchCta(v, "Elite", 0, money, false), "Upgrade to Elite");
});

test("scheduled (lower plan): nothing due today, starts at the period end, lists what leaves", () => {
  const v = switchView({ ...base, kind: "scheduled", effectiveAt: "2026-12-23T00:00:00Z", nextRenewalAmount: 5900, fromPlanId: "elite", planId: "pro" }, { from: "Elite", to: "Pro" }, money, date);
  assert.equal(v.title, "Switch to Pro");
  assert.equal(v.dueToday, 0);
  assert.equal(v.dueNote, "You keep Elite until 2026-12-23");
  assert.equal(v.lossLabel, "Leaves your plan on 2026-12-23");
  assert.deepEqual(v.lost, ["Strategy Lab: backtest any strategy", "Alpha Signals: entry, stop and target levels"]);
  assert.equal(v.thenAmount, "$59.00/mo");
  assert.equal(v.thenNote, "Starting 2026-12-23");
  assert.equal(switchCta(v, "Pro", 0, money, false), "Switch to Pro");
});

test("in the free trial: nothing due today, first charge at the trial end", () => {
  const v = switchView({ ...base, kind: "upgrade", amountDueNow: 13999, trialEndsAt: "2026-11-20T00:00:00Z" }, { from: "Pro", to: "Elite" }, money, date);
  assert.equal(v.dueToday, 0);
  assert.equal(v.dueNote, "You're in your free trial");
  assert.equal(v.gainLabel, "Stays on after your free trial");
  assert.equal(v.thenNote, "Starting 2026-11-20");
});

test("annual billing reads per year", () => {
  const v = switchView({ ...base, kind: "upgrade", interval: "annual", nextRenewalAmount: 56640, fromPlanId: "pro", planId: "pro" }, { from: "Pro", to: "Pro" }, money, date);
  assert.equal(v.thenLabel, "Then yearly");
  assert.equal(v.thenAmount, "$566.40/yr");
  assert.deepEqual(v.gained, []);
});

test("Manage Plan and the plans page switch in the pop-up, not on the checkout page", () => {
  const manage = readFileSync(new URL("../screens/manage-plan.tsx", import.meta.url), "utf8");
  const choose = readFileSync(new URL("./choose-plan-screen.tsx", import.meta.url), "utf8");
  const dialog = readFileSync(new URL("./plan-switch-dialog.tsx", import.meta.url), "utf8");
  assert.match(manage, /setSwitchTo\(plan\);/);
  assert.doesNotMatch(manage, /Subscribers change plan on the checkout page/);
  assert.match(choose, /if \(signedIn && userHasActivePlan && livePlan\) \{\s*e\.preventDefault\(\);\s*setSwitchTo\(livePlan\);/);
  // The renewal consent is a tick box; confirm stays disabled until it is ticked. Cancel closes the pop-up.
  assert.match(dialog, /consent: \{ accepted: agreed/);
  assert.match(dialog, /data-testid="plan-switch-consent-box"/);
  assert.match(dialog, /const disabled = !cp \|\| busy \|\| !agreed;/);
  assert.match(dialog, /data-testid="plan-switch-cancel"/);
  // Terms of Use / Privacy Policy open the legal modal, as on sign-up and checkout.
  assert.match(dialog, /<ConsentText text=\{cp\.consent\.text\} onOpen=\{setLegal\} \/>/);
  assert.match(dialog, /<LegalModal type=\{legal\}/);
});
