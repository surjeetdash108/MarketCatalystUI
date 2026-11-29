"use client";

import { useEffect, useState, type CSSProperties } from "react";
import dynamic from "next/dynamic";
import { refreshEntitlements } from "../hooks/useEntitlements";
import { applyChange, errorBody, previewChange, type ChangePreview } from "./api";
import { formatMoney, longDate, type BillingInterval } from "./catalog";
import { handleStripeAction } from "./checkout/stripe-payment-form";
import { rememberPlanChange } from "./plan-change-summary";
import { switchCta, switchView } from "./plan-switch";
import { ConsentText } from "./checkout/summary-card";
import { Notice } from "./ui";
import { LeftoverCreditsWarning, UseCreditsChoice, creditsToUse } from "./credits-ui";

// Loaded on first open of Terms / Privacy (its CSS and long legal text stay
// out of the pop-up's bundle until then).
const LegalModal = dynamic(() => import("../../auth/legal/legal-modal").then((m) => m.LegalModal), { ssr: false });

/**
 * Switching plans (upgrade, downgrade, or a change at renewal): a pop-up with
 * what the new plan unlocks or removes, what's due today and what's next, the
 * renewal consent tick box (Terms / Privacy open in the legal modal), then
 * Cancel or confirm; the change is applied only on confirm (card on file).
 */
export function PlanSwitchDialog(props: {
  planId: string;
  planName: string;
  fromPlanName: string | null;
  interval: BillingInterval;
  currency: string;
  onClose: () => void;
}) {
  const { planId, planName, interval, currency, onClose } = props;
  const [cp, setCp] = useState<ChangePreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [useCredits, setUseCredits] = useState(false);
  const [warnLeftover, setWarnLeftover] = useState(false);
  // The renewal consent is a tick box the member checks before switching.
  const [agreed, setAgreed] = useState(false);
  // Terms of Use / Privacy Policy open in the same modal as sign-up and checkout.
  const [legal, setLegal] = useState<"terms" | "privacy" | null>(null);
  const money = (n: number) => formatMoney(n, currency);
  // Credits come off a real charge: today's (switch now, outside the trial) or
  // the new plan's first charge (switch at renewal).
  const creditCharge = !cp
    ? 0
    : cp.kind === "scheduled"
      ? cp.nextRenewalAmount
      : cp.kind === "upgrade" && !cp.trialEndsAt
        ? cp.amountDueNow
        : 0;
  const creditsUsed = useCredits ? creditsToUse(cp?.creditsAvailable ?? 0, creditCharge) : 0;
  const leftover = cp?.leftoverToCredits ?? 0;

  useEffect(() => {
    let live = true;
    previewChange({ planId, interval })
      .then((p) => live && setCp(p))
      .catch((e) => live && setError(errorBody(e).message ?? "Couldn't load the details of this change."));
    return () => {
      live = false;
    };
  }, [planId, interval]);

  async function confirm() {
    if (!cp) return;
    setBusy(true);
    setError(null);
    try {
      const res = await applyChange({
        planId,
        interval,
        prorationDate: cp.prorationDate,
        ...(cp.kind === "upgrade" ? { expectedAmountDue: cp.amountDueNow } : {}),
        ...(cp.kind === "downgrade" ? { expectedCredit: cp.creditToBalance } : {}),
        consent: { accepted: agreed, version: cp.consent?.version ?? "" },
        ...(creditsUsed > 0 ? { useCredits: true } : {}),
      });
      if (res.status === "requires_action" && res.clientSecret) {
        const action = await handleStripeAction(res.clientSecret);
        if (!action.ok) {
          setError(action.message);
          return;
        }
      }
      await refreshEntitlements();
      rememberPlanChange({
        kind: cp.kind,
        planId,
        fromPlanName: cp.breakdown?.fromPlanName ?? props.fromPlanName,
        toPlanName: planName,
        interval,
        chargedNow: res.status === "applied" ? res.amountCharged : cp.amountDueNow,
        credit: cp.kind === "downgrade" ? cp.creditToBalance : 0,
        effectiveAt: cp.kind === "scheduled" ? cp.effectiveAt : null,
        nextRenewalAmount: cp.nextRenewalAmount,
        nextRenewalDate: cp.nextRenewalDate,
        currency,
      });
      window.location.replace(`/billing/success?session=upgraded&plan=${encodeURIComponent(planId)}`);
    } catch (e) {
      const b = errorBody(e);
      if (b.code === "preview_stale") {
        try {
          setCp(await previewChange({ planId, interval }));
        } catch {
          /* keep the old preview */
        }
        setError("The amount changed since this opened. Review the new amount and confirm again.");
        return;
      }
      setError(b.message ?? "Unable to change your plan. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const fromName = cp?.breakdown?.fromPlanName ?? props.fromPlanName;
  const view = cp ? switchView(cp, { from: fromName, to: planName }, money, longDate) : null;
  const dueAfterCredits = view ? Math.max(0, view.dueToday - (cp?.kind === "upgrade" ? creditsUsed : 0)) : 0;
  const disabled = !cp || busy || !agreed;
  const title = view?.title ?? `Switch to ${planName}`;

  return (
    <>
      <div className="scrim" onClick={busy ? undefined : onClose} />
      <div
        className="drawer"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-testid="plan-switch-dialog"
        style={{ height: "fit-content", maxHeight: "min(720px,92vh)", maxWidth: 520, borderRadius: 22, overflowY: "auto" }}
      >
        <div style={{ padding: "26px 26px 24px", display: "flex", flexDirection: "column", gap: 18 }}>
          <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
            <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 12 }}>
              <h2 data-testid="plan-switch-title" style={{ margin: 0, fontSize: "1.55rem", fontWeight: 800, letterSpacing: "-0.02em", color: "var(--text-hi)" }}>{title}</h2>
              {fromName && fromName !== planName && (
                <div data-testid="plan-switch-chips" style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <span style={chip(false)}>{fromName}</span>
                  <span aria-hidden="true" style={{ color: "var(--text-dim-solid)" }}>→</span>
                  <span style={chip(true)}>{planName}</span>
                </div>
              )}
            </div>
            {!busy && (
              <button type="button" className="closebtn" onClick={onClose} aria-label="Close" style={{ fontSize: "1.1rem" }}>
                ✕
              </button>
            )}
          </div>

          {!cp && !error && <div style={{ color: "var(--text-dim-solid)" }}>Loading the details…</div>}

          {view && cp && (
            <>
              {view.gained.length > 0 && <ModuleList testId="plan-switch-gained" label={view.gainLabel} items={view.gained} gain />}
              {view.lost.length > 0 && <ModuleList testId="plan-switch-lost" label={view.lossLabel} items={view.lost} gain={false} />}

              <div data-testid="plan-switch-lines" style={{ border: "1px solid var(--border)", borderRadius: 16, overflow: "hidden" }}>
                <PriceRow label="Due today" note={view.dueNote} value={money(dueAfterCredits)} big />
                <PriceRow label={view.thenLabel} note={view.thenNote} value={view.thenAmount} />
                <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "14px 18px", color: "var(--text-dim-solid)", fontSize: ".9rem" }}>
                  <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="2.5" y="5" width="19" height="14" rx="2" /><path d="M2.5 10h19" /></svg>
                  Charged to your card on file
                </div>
              </div>

              {view.notes.map((n) => (
                <p key={n} style={{ margin: 0, fontSize: ".85rem", color: "var(--text-dim-solid)", lineHeight: 1.5 }}>{n}</p>
              ))}

              <UseCreditsChoice
                available={cp.creditsAvailable ?? 0}
                charge={creditCharge}
                checked={useCredits}
                onChange={setUseCredits}
                money={money}
                appliesTo={cp.kind === "scheduled" ? `your first ${planName} payment` : "today's charge"}
              />
              {creditsUsed > 0 && cp.kind === "scheduled" && (
                <div data-testid="plan-switch-after-credits" style={{ fontSize: ".9rem" }}>
                  Your first {planName} payment after credits: <b>{money(Math.max(0, cp.nextRenewalAmount - creditsUsed))}</b>
                </div>
              )}

              {cp.consent?.text && (
                <label data-testid="plan-switch-consent" style={{ display: "flex", gap: 12, alignItems: "flex-start", fontSize: ".9rem", lineHeight: 1.55, color: "var(--text)", cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    data-testid="plan-switch-consent-box"
                    checked={agreed}
                    onChange={(e) => setAgreed(e.target.checked)}
                    style={{ marginTop: 3, width: 18, height: 18, flex: "none", accentColor: "#4ade80" }}
                  />
                  <span className="plan-switch-consent-text">
                    <ConsentText text={cp.consent.text} onOpen={setLegal} />
                  </span>
                </label>
              )}
            </>
          )}

          {error && <Notice tone="error" testId="plan-switch-error">{error}</Notice>}

          {warnLeftover ? (
            <LeftoverCreditsWarning amount={leftover} money={money} busy={busy} onContinue={() => void confirm()} onBack={() => setWarnLeftover(false)} />
          ) : (
            <div style={{ display: "flex", gap: 12 }}>
              <button
                type="button"
                data-testid="plan-switch-cancel"
                onClick={onClose}
                disabled={busy}
                style={{ flex: "0 0 36%", padding: "14px 18px", borderRadius: 14, border: "1px solid var(--border)", background: "transparent", color: "var(--text-hi)", fontWeight: 700, fontSize: "1rem", cursor: busy ? "not-allowed" : "pointer" }}
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="plan-switch-yes"
                disabled={disabled}
                onClick={() => (leftover > 0 ? setWarnLeftover(true) : void confirm())}
                style={{
                  flex: 1,
                  padding: "14px 18px",
                  borderRadius: 14,
                  border: 0,
                  // Market Catalyst green, the same as the module switcher and the main CTAs.
                  background: "#4ade80",
                  color: "#05210f",
                  fontWeight: 800,
                  fontSize: "1rem",
                  cursor: disabled ? "not-allowed" : "pointer",
                  opacity: disabled ? 0.55 : 1,
                }}
              >
                {view ? switchCta(view, planName, dueAfterCredits, money, busy) : `Switch to ${planName}`}
              </button>
            </div>
          )}
        </div>
      </div>
      {legal && <LegalModal type={legal} onClose={() => setLegal(null)} />}
    </>
  );
}

const chip = (to: boolean): CSSProperties => ({
  padding: "6px 16px",
  borderRadius: 99,
  fontSize: ".95rem",
  fontWeight: to ? 700 : 500,
  color: to ? "#4ade80" : "var(--text-dim-solid)",
  background: to ? "rgba(74,222,128,0.14)" : "transparent",
  border: to ? "1px solid rgba(74,222,128,0.25)" : "1px solid var(--border)",
});

function ModuleList({ label, items, gain, testId }: { label: string; items: string[]; gain: boolean; testId: string }) {
  return (
    <div data-testid={testId} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ fontSize: ".78rem", fontWeight: 700, letterSpacing: ".08em", textTransform: "uppercase", color: "var(--text-dim-solid)" }}>{label}</div>
      {items.map((it) => {
        const cut = it.indexOf(":");
        const name = cut > 0 ? it.slice(0, cut) : it;
        const rest = cut > 0 ? it.slice(cut + 1) : "";
        return (
          <div key={it} style={{ display: "flex", alignItems: "center", gap: 12, fontSize: "1rem", color: "var(--text-hi)" }}>
            <span aria-hidden="true" style={{ color: gain ? "#4ade80" : "var(--text-dim-solid)", fontWeight: 800, width: 18, textAlign: "center" }}>{gain ? "✓" : "–"}</span>
            <span>
              {rest ? (
                <>
                  <b>{name}:</b>
                  {rest}
                </>
              ) : (
                it
              )}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function PriceRow({ label, note, value, big = false }: { label: string; note: string; value: string; big?: boolean }) {
  return (
    <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, padding: "16px 18px", borderBottom: "1px solid var(--border)" }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <span style={{ fontWeight: 700, fontSize: "1.02rem", color: "var(--text-hi)" }}>{label}</span>
        <span style={{ fontSize: ".86rem", color: "var(--text-dim-solid)" }}>{note}</span>
      </div>
      <span style={{ fontWeight: 800, fontSize: big ? "1.6rem" : "1.1rem", color: "var(--text-hi)", whiteSpace: "nowrap" }}>{value}</span>
    </div>
  );
}
