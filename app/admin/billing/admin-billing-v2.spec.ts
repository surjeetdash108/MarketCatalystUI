import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const src = fs.readFileSync(path.join(process.cwd(), "app/admin/billing/admin-billing.tsx"), "utf8");

describe("admin billing v2", () => {
  it("Staff tab edits the allowlist through the audited API only (never in app code)", () => {
    assert.match(src, /"subscribers", "staff", "promos", "audit"/);
    assert.match(src, /apiPost<\{ emails: string\[\] \}>\("\/api\/admin\/staff-access", \{ email \}\)/);
    assert.match(src, /apiDelete<\{ emails: string\[\] \}>\(`\/api\/admin\/staff-access\/\$\{encodeURIComponent\(e\)\}`\)/);
    assert.doesNotMatch(src, /@(gmail|conyxit)\.com/);
  });
  it("subscribers: Staff badge, staff filter, paying count excludes staff", () => {
    assert.match(src, /\{r\.staff && <span data-testid="staff-badge"/);
    assert.match(src, /sel\("staff", \["true", "false"\]\)/);
    assert.match(src, /paying \(staff and test excluded\)/);
  });
  it("detail: consent shown; no refund action (there are no refunds)", () => {
    assert.match(src, /data-testid="sub-consent"/);
    assert.doesNotMatch(src, /\/refund`|sub-refund/);
  });
  it("the subscriber detail renders outside the table card (a fixed drawer inside the card gets clipped)", () => {
    const sub = src.slice(src.indexOf("function Subscribers()"), src.indexOf("function SubscriberContact"));
    assert.match(sub, /<\/table>\s*<\/div>\s*<\/div>\s*\{detail && \(/);
  });
  it("legacy currentPlan=pro users show a 'Legacy Pro' badge", () => {
    assert.match(src, /\{r\.legacyPro && <span data-testid="legacy-pro-badge"[^>]*>Legacy Pro<\/span>\}/);
  });
  it("subscribers filter has no free plan option", () => {
    assert.match(src, /sel\("plan", \["starter", "pro", "elite"\]\)/);
    assert.doesNotMatch(src, /sel\("plan", \[.*"free".*\]\)/);
  });
  it("subscriber detail displays credit balance and invoice lines", () => {
    assert.match(src, /data-testid="sub-credit-balance"/);
    assert.match(src, /Array\.isArray\(i\.lines\)/);
  });
  it("promos: generate new MC codes for 10/25/50/75/90/100 through the admin API", () => {
    assert.match(src, /const GENERATED_PERCENTS = \["10", "25", "50", "75", "90", "100"\];/);
    assert.match(src, /apiPost<\{ created: Promo\[\]; retired: string\[\] \}>\("\/api\/admin\/billing\/promos\/generate", \{/);
    assert.match(src, /retirePrevious: gen\.retirePrevious/);
    assert.match(src, /testId="promo-generate-btn"/);
  });
});
