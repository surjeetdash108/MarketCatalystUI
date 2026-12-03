/**
 * Referral links: /referral?code=MC-XXXX keeps the code on this device and
 * sends the friend to sign up (not checkout). Once the account exists, the
 * code is claimed on the server (POST /api/billing/referral/claim), which
 * links the friend to the referrer and gives the friend $25 of credits for
 * their first purchase; the referrer gets $25 after the friend's first payment. Pure helpers + storage; the claim call is passed in.
 */
export const REF_KEY = "mc_ref_code";
const CODE_RE = /^MC-[A-Z0-9]{4,16}$/;

export function normaliseReferralCode(raw: string | null | undefined): string | null {
  const c = String(raw ?? "").trim().toUpperCase();
  return CODE_RE.test(c) ? c : null;
}

export function referralLinkFor(origin: string, code: string): string {
  return `${origin.replace(/\/$/, "")}/referral?code=${encodeURIComponent(code)}`;
}

/** The code from a /referral or /auth/signup URL (?code=, ?ref= or the old ?promo=). */
export function referralCodeFromSearch(search: string): string | null {
  const p = new URLSearchParams(search);
  return normaliseReferralCode(p.get("code") ?? p.get("ref") ?? p.get("promo"));
}

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const local = (): Store | null => {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
};

export function rememberReferral(code: string, store: Store | null = local()): void {
  try {
    store?.setItem(REF_KEY, code);
  } catch {
    /* storage unavailable */
  }
}

export function storedReferral(store: Store | null = local()): string | null {
  try {
    return normaliseReferralCode(store?.getItem(REF_KEY));
  } catch {
    return null;
  }
}

/**
 * After signup: claim the stored code once. Cleared after any answer from the
 * server (claimed or refused); kept only if the request itself failed.
 */
export async function claimStoredReferral(
  post: (path: string, body: unknown) => Promise<unknown>,
  store: Store | null = local(),
): Promise<"claimed" | "refused" | "none" | "error"> {
  const code = storedReferral(store);
  if (!code) return "none";
  try {
    const r = (await post("/api/billing/referral/claim", { code })) as { ok?: boolean; outcome?: string } | null;
    store?.removeItem(REF_KEY);
    // Kept for the welcome screen to say whether the code was applied.
    try {
      store?.setItem(REF_RESULT_KEY, JSON.stringify({ code, outcome: r?.outcome ?? (r?.ok ? "claimed" : "invalid") }));
    } catch {
      /* storage unavailable */
    }
    return r?.ok ? "claimed" : "refused";
  } catch {
    return "error";
  }
}

/** The signup screen's referral box was cleared or holds no valid code. */
export function forgetReferral(store: Store | null = local()): void {
  try {
    store?.removeItem(REF_KEY);
  } catch {
    /* storage unavailable */
  }
}

/** Where claimStoredReferral leaves the server's answer for the welcome screen. */
export const REF_RESULT_KEY = "mc_ref_result";

/** The claim result left by signup, removed once read (shown once). */
export function takeReferralResult(store: Store | null = local()): { code: string; outcome: string } | null {
  try {
    const raw = store?.getItem(REF_RESULT_KEY);
    if (!raw) return null;
    store?.removeItem(REF_RESULT_KEY);
    const v = JSON.parse(raw) as { code?: unknown; outcome?: unknown };
    return typeof v.code === "string" && typeof v.outcome === "string" ? { code: v.code, outcome: v.outcome } : null;
  } catch {
    return null;
  }
}

/** What a claim outcome means to the user. */
export function referralResultMessage(code: string, outcome: string): { ok: boolean; text: string } {
  switch (outcome) {
    case "claimed":
    case "already_claimed":
      return { ok: true, text: `Referral code ${code} applied. You get $25 off your first purchase.` };
    case "self_referral":
      return { ok: false, text: `${code} is your own referral code, so it can't be applied.` };
    case "not_first_time":
      return { ok: false, text: `Referral codes are for new customers only, so ${code} couldn't be applied.` };
    default:
      return { ok: false, text: `Referral code ${code} wasn't found. Check it with your friend, then add it in Settings → Plan.` };
  }
}
