import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { REF_KEY, REF_RESULT_KEY, claimStoredReferral, forgetReferral, referralCodeFromSearch, referralLinkFor, referralResultMessage, rememberReferral, storedReferral, takeReferralResult } from "./referral";
import { REFERRAL_STEPS } from "../../refer-a-friend/referral-steps";

function memStore() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
}

test("the shared link goes to /referral (then sign up), not checkout", () => {
  assert.equal(referralLinkFor("https://app.marketcatalyst.ai/", "MC-ABCD2345"), "https://app.marketcatalyst.ai/referral?code=MC-ABCD2345");
  const page = readFileSync(new URL("../../referral/page.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(page, /\/checkout\?/);
  assert.match(page, /\/auth\/signup\?ref=/);
});

test("codes are read from ?code=, ?ref= or the old ?promo=; junk is ignored", () => {
  assert.equal(referralCodeFromSearch("?code=mc-abcd2345"), "MC-ABCD2345");
  assert.equal(referralCodeFromSearch("?ref=MC-ABCD2345"), "MC-ABCD2345");
  assert.equal(referralCodeFromSearch("?promo=MC-ABCD2345"), "MC-ABCD2345");
  assert.equal(referralCodeFromSearch("?code=<script>"), null);
});

test("after signup the stored code is claimed once, then cleared", async () => {
  const s = memStore();
  rememberReferral("MC-ABCD2345", s);
  assert.equal(storedReferral(s), "MC-ABCD2345");
  const calls: unknown[] = [];
  const r = await claimStoredReferral(async (path, body) => (calls.push([path, body]), { ok: true }), s);
  assert.equal(r, "claimed");
  assert.deepEqual(calls, [["/api/billing/referral/claim", { code: "MC-ABCD2345" }]]);
  assert.equal(s.m.has(REF_KEY), false);
  assert.equal(await claimStoredReferral(async () => ({ ok: true }), s), "none");
});

test("a network failure keeps the code for another try", async () => {
  const s = memStore();
  rememberReferral("MC-ABCD2345", s);
  assert.equal(await claimStoredReferral(async () => { throw new Error("offline"); }, s), "error");
  assert.equal(storedReferral(s), "MC-ABCD2345");
});

test("both signup paths (email and Google) claim the code", () => {
  const form = readFileSync(new URL("../../auth/signup/signup-form.tsx", import.meta.url), "utf8");
  const utils = readFileSync(new URL("../../auth/auth-utils.ts", import.meta.url), "utf8");
  assert.match(form, /await claimStoredReferral\(apiPost\)/);
  assert.match(utils, /await claimStoredReferral\(apiPost\)/);
});

test("Refer a Friend cards: share link / they get $25 off / you get $25 credit", () => {
  assert.deepEqual(REFERRAL_STEPS.map((s) => s.title + (s.highlight ?? "")), ["Share your link", "They get $25 off", "You get $25 credit"]);
  assert.equal(REFERRAL_STEPS[1].body, "$25 comes off their first purchase of Starter, Pro or Elite.");
  assert.equal(REFERRAL_STEPS[1].footnote, "New customers only.");
  assert.equal(REFERRAL_STEPS[2].body, "Once their first paid charge goes through (after any free trial), $25 comes off your next bill.");
});

test("the claim result is kept for the welcome screen, shown once", async () => {
  const s = memStore();
  rememberReferral("MC-ABCD2345", s);
  await claimStoredReferral(async () => ({ ok: false, outcome: "not_first_time" }), s);
  assert.deepEqual(takeReferralResult(s), { code: "MC-ABCD2345", outcome: "not_first_time" });
  assert.equal(s.m.has(REF_RESULT_KEY), false);
  assert.equal(takeReferralResult(s), null);
});

test("each claim outcome reads plainly", () => {
  assert.equal(referralResultMessage("MC-ABCD2345", "claimed").ok, true);
  assert.equal(referralResultMessage("MC-ABCD2345", "already_claimed").ok, true);
  assert.match(referralResultMessage("MC-ABCD2345", "claimed").text, /\$25 off your first purchase/);
  assert.match(referralResultMessage("MC-ABCD2345", "invalid").text, /wasn't found.*Settings → Plan/);
  assert.match(referralResultMessage("MC-ABCD2345", "self_referral").text, /your own referral code/);
  assert.match(referralResultMessage("MC-ABCD2345", "not_first_time").text, /new customers only/);
  for (const o of ["invalid", "self_referral", "not_first_time"]) assert.equal(referralResultMessage("MC-X", o).ok, false);
});

test("clearing the signup box forgets the code", () => {
  const s = memStore();
  rememberReferral("MC-ABCD2345", s);
  forgetReferral(s);
  assert.equal(storedReferral(s), null);
});

test("signup has an optional referral box above Google and email; Settings > Plan has the fallback", () => {
  const form = readFileSync(new URL("../../auth/signup/signup-form.tsx", import.meta.url), "utf8");
  const box = form.indexOf('data-testid="signup-referral-input"');
  assert.ok(box > 0);
  assert.ok(box < form.indexOf("Continue with Google"), "the box sits above the Google button");
  assert.doesNotMatch(form.slice(box - 200, box + 200), /required/);
  // Label left, half-width box right; a real code shows the $25 under it.
  assert.match(form, /data-testid="signup-referral-row"/);
  assert.match(form, /width: "50%"/);
  assert.match(form, /checkSignupReferral\(code\)/);
  assert.match(form, /off on first purchase/);
  const settings = readFileSync(new URL("../screens/settings.tsx", import.meta.url), "utf8");
  assert.match(settings, /\/api\/billing\/referral\/status/);
  assert.match(settings, /Have a referral code\?/);
});
