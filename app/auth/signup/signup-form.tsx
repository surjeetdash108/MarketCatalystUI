"use client";

import Link from "next/link";
import { FormEvent, useEffect, useRef, useState } from "react";
import {
  createUserWithEmailAndPassword,
  getRedirectResult,
  signInWithPopup,
  signInWithRedirect,
  updateProfile,
} from "firebase/auth";
import { firebaseAuth, googleAuthProvider } from "../../firebase";
import { apiPatch, apiPost } from "../../iq/backend";
import { checkSignupReferral } from "../../iq/billing/api";
import { claimStoredReferral, forgetReferral, normaliseReferralCode, referralCodeFromSearch, rememberReferral, storedReferral } from "../../iq/billing/referral";
import {
  InvestorProfile,
  ProfileFields,
  emptyInvestorProfile,
  toProfilePatch,
} from "../../profile/profile-fields";
import {
  completeGoogleLogin,
  errorAfterEmailEdit,
  getAuthErrorMessage,
  shouldUseGoogleRedirect,
  showError,
} from "../auth-utils";
import { LegalModal } from "../legal/legal-modal";
import { routeAfterSignup, useCaptureIntent, withSearch } from "../../iq/billing/auth-routing";
import { parseSignupParams, saveIntent } from "../../iq/billing/plan-intent";
import { OnboardingStepper } from "../../iq/billing/onboarding-stepper";

// Switch: Set to true if you want "Join MarketCatalyst" heading and description visible again
export const SHOW_JOIN_HEADING = false;

const divider: React.CSSProperties = {
  display: "flex", alignItems: "center", gap: 12,
  margin: "18px 0",
  fontSize: ".66rem", fontWeight: 700,
  letterSpacing: ".08em", textTransform: "uppercase",
  color: "var(--text-dim-solid)",
};
const divLine: React.CSSProperties = { flex: 1, height: 1, background: "var(--border-soft)" };
const label: React.CSSProperties = {
  display: "block", fontSize: ".72rem", fontWeight: 600,
  letterSpacing: ".06em", textTransform: "uppercase",
  color: "var(--text-dim-solid)", marginBottom: 7,
};

export function SignupForm() {
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [profile, setProfile] = useState<InvestorProfile>(emptyInvestorProfile);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [legalModal, setLegalModal] = useState<"terms" | "privacy" | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [focused, setFocused] = useState("");
  const [hasPlanIntent, setHasPlanIntent] = useState(false);
  useCaptureIntent();
  // Optional referral code (filled from a referral link). Saved on this device
  // as it is typed; both sign-up paths (Google and email) claim it once the
  // account exists. Only the format is checked here — the server decides.
  const refInput = useRef<HTMLInputElement>(null);
  const [refBad, setRefBad] = useState(false);
  // A real code (checked on the server): "$25 off on first purchase" under the box.
  const [refCredit, setRefCredit] = useState<number | null>(null);
  const refCheck = useRef(0);
  function handleReferralChange(raw: string) {
    const code = normaliseReferralCode(raw);
    if (code) rememberReferral(code);
    else forgetReferral();
    setRefBad(raw.trim() !== "" && !code);
    setRefCredit(null);
    const n = ++refCheck.current;
    if (!code) return;
    window.setTimeout(() => {
      if (n !== refCheck.current) return; // typed again since
      void checkSignupReferral(code)
        .then((r) => n === refCheck.current && setRefCredit(r.valid ? r.friendCredit : null))
        .catch(() => undefined);
    }, 350);
  }

  useEffect(() => {
    if (typeof window === "undefined") return;
    // A referral link (/referral?code= → /auth/signup?ref=): keep the code for after signup.
    const refCode = referralCodeFromSearch(window.location.search);
    if (refCode) rememberReferral(refCode);
    // Show the code the link brought (or one typed before a page reload).
    const shown = refCode ?? storedReferral();
    if (shown && refInput.current) {
      refInput.current.value = shown;
      handleReferralChange(shown);
    }
    const intent = parseSignupParams(window.location.search, ["starter", "pro", "elite"]);
    if (intent) {
      saveIntent(intent);
      setHasPlanIntent(true);
    }
  }, []);

  // Pick up any pending redirect result (fallback for when popup was blocked
  // and signInWithRedirect was used instead).
  useEffect(() => {
    let isMounted = true;
    void (async () => {
      try {
        const cred = await getRedirectResult(firebaseAuth);
        if (!isMounted || !cred) return;
        setIsSubmitting(true);
        await completeGoogleLogin(cred);
      } catch (err) {
        if (!isMounted) return;
        const msg = getAuthErrorMessage(err);
        setError(msg); showError(msg);
      } finally {
        if (isMounted) setIsSubmitting(false);
      }
    })();
    return () => { isMounted = false; };
  }, []);

  function handleProfileChange(field: keyof InvestorProfile, value: string | string[]) {
    setProfile(cur => ({ ...cur, [field]: value }));
    if (field === "email") setError(errorAfterEmailEdit);
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(""); setIsSubmitting(true);
    try {
      if (!acceptedTerms) {
        setError("Please agree to our Terms and conditions and Privacy policy.");
        return;
      }
      if (password !== confirmPassword) {
        const msg = "Passwords do not match. Please re-enter your password.";
        setError(msg); showError(msg); return;
      }
      const cred = await createUserWithEmailAndPassword(firebaseAuth, profile.email, password);
      await updateProfile(cred.user, { displayName: profile.name });
      await apiPatch("/api/profile", toProfilePatch(profile));
      await claimStoredReferral(apiPost);
      if (typeof window !== "undefined") {
        window.localStorage.setItem("mc_show_welcome", "1");
      }
      window.location.href = await routeAfterSignup("password");
    } catch (err) {
      const msg = getAuthErrorMessage(err);
      setError(msg); showError(msg);
    } finally { setIsSubmitting(false); }
  }

  async function handleGoogle() {
    if (!acceptedTerms) {
      setError("Please agree to our Terms and conditions and Privacy policy.");
      return;
    }
    setError(""); setIsSubmitting(true);

    // Standalone PWA environment cannot open popup windows — use redirect flow there
    if (shouldUseGoogleRedirect()) {
      try {
        await signInWithRedirect(firebaseAuth, googleAuthProvider);
      } catch (err) {
        const msg = getAuthErrorMessage(err);
        setError(msg); showError(msg);
        setIsSubmitting(false);
      }
      return;
    }

    try {
      // Direct user gesture allows popup on modern desktop and mobile browsers (iOS Safari & Chrome Android)
      const result = await signInWithPopup(firebaseAuth, googleAuthProvider);
      await completeGoogleLogin(result);
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code === "auth/popup-blocked" || code === "auth/operation-not-supported-in-this-environment") {
        // Fall back to redirect if popup was explicitly blocked by browser
        try {
          await signInWithRedirect(firebaseAuth, googleAuthProvider);
        } catch (redirectErr) {
          const msg = getAuthErrorMessage(redirectErr);
          setError(msg); showError(msg);
          setIsSubmitting(false);
        }
      } else if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
        setIsSubmitting(false);
      } else {
        const msg = getAuthErrorMessage(err);
        setError(msg); showError(msg);
        setIsSubmitting(false);
      }
    }
  }

  const pwInputStyle = (key: string): React.CSSProperties => ({
    width: "100%", height: 42,
    background: "var(--surface-0)",
    border: `1px solid ${focused === key ? "var(--brand)" : "var(--border)"}`,
    boxShadow: focused === key ? "0 0 0 3px var(--brand-dim)" : "none",
    borderRadius: "var(--r)", padding: "0 14px",
    fontSize: ".88rem", color: "var(--text-hi)",
    fontFamily: "var(--f-body)", outline: "none", transition: "border-color .14s",
  });

  return (
    <div>
      {hasPlanIntent && <OnboardingStepper currentStep={1} />}
      {/* Header */}
      <div style={{
        fontSize: ".64rem", fontWeight: 600, letterSpacing: ".14em",
        textTransform: "uppercase", color: "var(--brand-2)",
        fontFamily: "var(--f-display)", marginBottom: SHOW_JOIN_HEADING ? 8 : 14,
      }}>Create account</div>
      {SHOW_JOIN_HEADING && (
        <>
          <h1 style={{
            fontFamily: "var(--f-display)", fontSize: "1.55rem",
            fontWeight: 700, color: "var(--text-hi)", letterSpacing: "-.02em", marginBottom: 6,
          }}>Join MarketCatalyst</h1>
          <p style={{ fontSize: ".84rem", color: "var(--text-dim-solid)", marginBottom: 22 }}>
            Set up your market intelligence workspace in seconds.
          </p>
        </>
      )}

      {/* Referral code: above both sign-up options so it applies to Google too.
          Label on the left, a half-width box on the right. */}
      <div style={{ marginBottom: 16 }}>
        <div data-testid="signup-referral-row" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <label style={{ ...label, marginBottom: 0 }} htmlFor="referral-code">Referral code <span style={{ textTransform: "none", letterSpacing: 0, fontWeight: 500 }}>(optional)</span></label>
        <input
          ref={refInput}
          id="referral-code" data-testid="signup-referral-input" type="text"
          placeholder="e.g. MC-ABCD2345" autoComplete="off" spellCheck={false}
          onChange={e => { e.target.value = e.target.value.toUpperCase(); handleReferralChange(e.target.value); }}
          onFocus={() => setFocused("ref")}
          onBlur={() => setFocused("")}
          aria-invalid={refBad}
          aria-describedby={refBad ? "referral-code-hint" : undefined}
          style={{ ...pwInputStyle("ref"), width: "50%", flex: "0 0 50%" }}
        />
        </div>
        {refCredit !== null && !refBad && (
          <div data-testid="signup-referral-ok" style={{ fontSize: ".74rem", color: "var(--brand)", marginTop: 6, textAlign: "right" }}>
            ${Math.round(refCredit / 100)} off on first purchase
          </div>
        )}
        {refBad && (
          <div id="referral-code-hint" style={{ fontSize: ".74rem", color: "var(--warn, #fbbf24)", marginTop: 6 }}>
            That doesn&apos;t look like a referral code (it starts with MC-). You can still sign up and add it later in Settings → Plan.
          </div>
        )}
      </div>

      {/* Google */}
      <button
        type="button" disabled={isSubmitting} onClick={handleGoogle}
        style={{
          width: "100%", height: 42, display: "flex", alignItems: "center",
          justifyContent: "center", gap: 10, borderRadius: "var(--r)",
          background: "var(--surface-2)", border: "1px solid var(--border-strong)",
          color: "var(--text-hi)", fontSize: ".84rem", fontWeight: 600,
          cursor: isSubmitting ? "not-allowed" : "pointer", opacity: isSubmitting ? .6 : 1,
          fontFamily: "var(--f-body)", transition: "border-color .13s",
        }}
        onMouseEnter={e => (e.currentTarget.style.borderColor = "var(--brand)")}
        onMouseLeave={e => (e.currentTarget.style.borderColor = "var(--border-strong)")}
      >
        <span style={{
          width: 22, height: 22, borderRadius: "50%",
          background: "var(--surface-3)", display: "grid", placeItems: "center",
          fontSize: ".78rem", fontWeight: 700, color: "var(--brand-2)",
        }}>G</span>
        Continue with Google
      </button>

      <div style={divider}><span style={divLine} />or use email<span style={divLine} /></div>

      <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <ProfileFields profile={profile} onChange={handleProfileChange} hideContactDetails />

        <div>
          <label style={label} htmlFor="password">Password</label>
          <input
            id="password" type="password" required minLength={6}
            placeholder="Create a password"
            autoComplete="new-password"
            value={password}
            onChange={e => setPassword(e.target.value)}
            onFocus={() => setFocused("pw")}
            onBlur={() => setFocused("")}
            style={pwInputStyle("pw")}
          />
        </div>

        <div>
          <label style={label} htmlFor="confirm-password">Confirm password</label>
          <input
            id="confirm-password" type="password" required minLength={6}
            placeholder="Re-enter your password"
            autoComplete="new-password"
            value={confirmPassword}
            onChange={e => setConfirmPassword(e.target.value)}
            onFocus={() => setFocused("pw2")}
            onBlur={() => setFocused("")}
            style={pwInputStyle("pw2")}
          />
        </div>

        {/* Terms & Privacy acceptance */}
        <div style={{ display: "flex", alignItems: "flex-start", gap: 10, margin: "2px 0 2px" }}>
          <input
            id="terms-checkbox"
            type="checkbox"
            checked={acceptedTerms}
            onChange={e => {
              setAcceptedTerms(e.target.checked);
              if (e.target.checked) {
                setError(prev => (prev.includes("Please agree") ? "" : prev));
              }
            }}
            style={{
              width: 16,
              height: 16,
              marginTop: 2,
              accentColor: "var(--brand)",
              cursor: "pointer",
              flexShrink: 0,
            }}
          />
          <label
            htmlFor="terms-checkbox"
            style={{
              fontSize: ".78rem",
              lineHeight: 1.45,
              color: "var(--text-dim-solid)",
              cursor: "pointer",
              userSelect: "none",
            }}
          >
            By signing up you agree to our{" "}
            <button
              type="button"
              onClick={e => {
                e.preventDefault();
                e.stopPropagation();
                setLegalModal("terms");
              }}
              style={{
                background: "none",
                border: "none",
                padding: 0,
                color: "var(--brand)",
                textDecoration: "underline",
                textUnderlineOffset: 2,
                fontSize: "inherit",
                fontWeight: 600,
                cursor: "pointer",
                fontFamily: "inherit",
              }}
              onMouseEnter={e => (e.currentTarget.style.color = "var(--brand-2)")}
              onMouseLeave={e => (e.currentTarget.style.color = "var(--brand)")}
            >
              Terms and conditions
            </button>{" "}
            and{" "}
            <button
              type="button"
              onClick={e => {
                e.preventDefault();
                e.stopPropagation();
                setLegalModal("privacy");
              }}
              style={{
                background: "none",
                border: "none",
                padding: 0,
                color: "var(--brand)",
                textDecoration: "underline",
                textUnderlineOffset: 2,
                fontSize: "inherit",
                fontWeight: 600,
                cursor: "pointer",
                fontFamily: "inherit",
              }}
              onMouseEnter={e => (e.currentTarget.style.color = "var(--brand-2)")}
              onMouseLeave={e => (e.currentTarget.style.color = "var(--brand)")}
            >
              Privacy policy
            </button>
            .
          </label>
        </div>

        {error && (
          <div style={{
            background: "var(--down-dim)", border: "1px solid var(--down)",
            borderRadius: "var(--r-sm)", padding: "9px 12px",
            fontSize: ".8rem", color: "var(--down)", fontWeight: 600,
          }}>{error}</div>
        )}

        <button
          type="submit" disabled={isSubmitting}
          style={{
            height: 42, width: "100%", borderRadius: "var(--r)",
            // Flat brand green with the palette's own on-brand ink, matching
            // the solid CTA the marketing site uses. The old gradient ran into
            // a hardcoded #2A5B3D and put white on green, which is the one
            // pairing this palette does not carry enough contrast for.
            background: isSubmitting ? "var(--surface-3)" : "var(--brand)",
            border: "none", color: "var(--on-brand)", fontSize: ".88rem", fontWeight: 600,
            cursor: isSubmitting ? "not-allowed" : "pointer",
            opacity: isSubmitting ? .7 : 1, fontFamily: "var(--f-body)",
          }}
          onMouseEnter={e => { if (!isSubmitting) e.currentTarget.style.filter = "brightness(1.1)"; }}
          onMouseLeave={e => { e.currentTarget.style.filter = "none"; }}
        >
          {isSubmitting ? "Creating account…" : "Create account"}
        </button>
      </form>

      <p style={{ marginTop: 20, textAlign: "center", fontSize: ".8rem", color: "var(--text-dim-solid)" }}>
        Already have access?{" "}
        <Link href={withSearch("/auth/login")} style={{ color: "var(--brand-2)", fontWeight: 600 }}>
          Sign in
        </Link>
      </p>

      {legalModal && (
        <LegalModal
          type={legalModal}
          onClose={() => setLegalModal(null)}
        />
      )}
    </div>
  );
}
