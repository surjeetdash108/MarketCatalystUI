import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

describe("admin console: Promos tab", () => {
  const html = read("../../public/admin/console.html");
  const parent = read("./admin-console.tsx");
  it("has a Promos nav item, a number box with Generate, and the codes table", () => {
    assert.match(html, /<div class="nav" data-view="promos">/);
    assert.match(html, /<input id="promoPct" class="inp" type="number" min="1" max="100"/);
    assert.match(html, /onclick="promoGenerate\(\)">Generate<\/button>/);
    assert.match(html, /<tbody id="promoBody">/);
    assert.match(html, /'feedback','promos'\]/);
    assert.match(html, /if \(name === 'promos'\) requestPromos\(\);/);
    assert.match(read("./[slug]/page.tsx"), /"feedback", "promos"\]/);
  });
  it("lists active codes by default, with Deactivate (active) and Delete (never used)", () => {
    assert.match(html, /const rows = all \? PROMOS : active;/);
    assert.match(html, /\(p\.active\?'<button class="btn" style="flex:none" onclick=\\'promoDeactivate\(/);
    assert.match(html, /\(\(p\.timesRedeemed\|\|0\)===0\?'<button class="btn" style="flex:none" onclick=\\'promoDelete\(/);
  });
  it("is not in the content editor's views", () => {
    assert.match(html, /const EDITOR_VIEWS = \['blogs','content'\];/);
  });
  it("the parent calls the admin promo routes (generate one percent, no auto-retire) and replies with the list", () => {
    assert.match(parent, /d\.type === "admin:promoList" \|\| d\.type === "admin:promoGenerate" \|\|/);
    assert.match(parent, /apiPost<\{ created: Array<\{ code: string \}> \}>\("\/api\/admin\/billing\/promos\/generate", \{\s*percents: \[Number\(d\.percent\)\],\s*retirePrevious: false,/);
    assert.match(parent, /apiPost\(`\/api\/admin\/billing\/promos\/\$\{encodeURIComponent\(String\(d\.id\)\)\}\/deactivate`\)/);
    assert.match(parent, /apiDelete\(`\/api\/admin\/billing\/promos\/\$\{encodeURIComponent\(String\(d\.id\)\)\}`\)/);
    assert.match(parent, /apiGet<\{ promos: unknown\[\] \}>\("\/api\/admin\/billing\/promos"\)/);
    assert.match(parent, /e\.source !== iframeRef\.current\?\.contentWindow \|\| e\.origin !== window\.location\.origin/);
  });
});
