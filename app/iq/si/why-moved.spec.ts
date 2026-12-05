import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { aboutStock, aiPath, aiTargets, cleanSources, contextRow, outletName, relevantNews, sectorEtfFor, verdictOf, whyWeek, whyYesterday, type MoveRefs } from "./why-moved";
import type { MoveBar, SessionMove } from "./si-moves";

// Daily bars at 05:00 UTC (midnight New York), one per weekday.
const DAYS = ["2026-11-25", "2026-11-26", "2026-11-27", "2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"];
const barsFrom = (closes: number[]): MoveBar[] => closes.map((c, i) => ({ t: Date.parse(`${DAYS[i]}T05:00:00Z`), o: c, h: c * 1.01, l: c * 0.99, c, v: 1000 }));
const at = (iso: string, h = 15) => `${iso}T${String(h).padStart(2, "0")}:00:00Z`;

// NVDA: flat, then −7.8% on Dec 4; chip ETF −6%, S&P −1.5%.
const nvda = barsFrom([150, 150, 150, 150, 150, 150, 150.57, 138.81]);
const refs: MoveRefs = {
  sector: { etf: sectorEtfFor("Electronic Technology", "Semiconductors")!, bars: barsFrom([100, 100, 100, 100, 100, 100, 100, 94]) },
  spy: barsFrom([600, 600, 600, 600, 600, 600, 600, 591]),
  qqq: barsFrom([500, 500, 500, 500, 500, 500, 500, 487]),
};
const y: SessionMove = { t: nvda[7].t, pct: -7.81, open: 140.05, high: 141, low: 138, close: 138.81, prevClose: 150.57, gapPct: -6.99, volRatio: 2.1, closePos: 0.3 };

describe("sector ETF", () => {
  test("industry first, then sector; never the stock itself", () => {
    assert.equal(sectorEtfFor("Electronic Technology", "Semiconductors")?.t, "SMH");
    assert.equal(sectorEtfFor("Technology Services", "Packaged Software")?.t, "IGV");
    assert.equal(sectorEtfFor("Consumer Durables", "Motor Vehicles")?.t, "XLY");
    assert.equal(sectorEtfFor("Financial Services", null)?.t, "XLF");
    assert.equal(sectorEtfFor(null, null), null);
    assert.equal(sectorEtfFor("Electronic Technology", "Semiconductors", "SMH"), null);
  });
});

describe("which headlines count", () => {
  test("must name the stock: ticker as a word or the company", () => {
    assert.equal(aboutStock("Nvidia Stock Sinks 8% as Chip Sell-Off Deepens", "NVDA", "NVIDIA Corporation"), true);
    assert.equal(aboutStock("Why AMD Stock Is Up Today", "AMD", "Advanced Micro Devices, Inc."), true);
    assert.equal(aboutStock("The Federal Reserve Looks Certain to Hike Interest Rates Next Week", "NVDA", "NVIDIA Corporation"), false);
  });

  test("drops opinion, listicles, auto recaps, holdings notes, filler, video, duplicates; ranks a same-way headline first", () => {
    const iso = "2026-12-04";
    const news = [
      { headline: "Is Palantir Still a Millionaire-Maker Stock?", publishedAt: at(iso) },
      { headline: "1 Stat That Makes Nvidia Hard to Ignore This December", publishedAt: at(iso) },
      { headline: "Nvidia (NVDA) Registers a Bigger Fall Than the Market: Important Facts to Note", publishedAt: at(iso) },
      { headline: "NVIDIA shares acquired by Balefire LLC", publishedAt: at(iso) },
      { headline: "Nvidia unveils new chip roadmap", publishedAt: at(iso), filler: true },
      { headline: "Looking back at Nvidia's year", publishedAt: at(iso), source: "youtube.com" },
      { headline: "Nvidia names new CFO", publishedAt: at(iso, 14), sentiment: "neutral" },
      { headline: "Nvidia Stock Sinks 8% as Chip Sell-Off Deepens", publishedAt: at(iso, 18), source: "The Motley Fool" },
      { headline: "Nvidia stock sinks 8% as chip sell-off deepens", publishedAt: at(iso, 19) },
      { headline: "Nvidia falls on old news", publishedAt: at("2026-11-20") },
    ];
    const got = relevantNews(news, { ticker: "NVDA", name: "NVIDIA Corporation", iso, prevIso: "2026-12-03", pct: -7.8 }).map((n) => n.headline);
    assert.deepEqual(got, ["Nvidia Stock Sinks 8% as Chip Sell-Off Deepens", "Nvidia names new CFO"]);
  });
});

describe("context: the move next to its sector and the market", () => {
  test("verdicts", () => {
    assert.equal(verdictOf(-7.8, -6.0, -1.5), "sector");
    assert.equal(verdictOf(-2.0, null, -1.8), "market");
    assert.equal(verdictOf(-3.3, -0.7, -1.5), "own");
    assert.equal(verdictOf(3.0, -2.0, -1.0), "against");
    assert.equal(verdictOf(-0.3, -3.8, -1.5), "held");
    assert.equal(verdictOf(-0.3, -0.2, -0.1), "quiet");
    assert.equal(verdictOf(-5, null, null), null);
  });

  test("the row names the sector ETF and both indexes", () => {
    const r = contextRow("NVDA", -7.8, { sector: { etf: refs.sector!.etf, pct: -6 }, spy: -1.5, qqq: -2.6 }, "day")!;
    assert.equal(r.title, "Moved with chip stocks");
    assert.match(r.detail, /^NVDA −7\.8% · chip stocks \(SMH\) −6\.0% · S&P 500 −1\.5% · Nasdaq 100 −2\.6%\. Most of the move matched chip stocks\.$/);
    assert.equal(r.tag, "SMH −6.0%");
  });
});

describe("Yesterday", () => {
  const news = [{ headline: "Nvidia Stock Sinks 8% as Chip Sell-Off Deepens", publishedAt: at("2026-12-04", 18), source: "The Motley Fool" }];

  test("format 2: the bottom line, then each key driver with its sources, then the context and one price fact", () => {
    const ai = {
      available: true,
      heading: "AI chip stocks slide after reports of an OpenAI revenue miss",
      bottomLine: "Nvidia fell with a broad AI-chip selloff after reports that OpenAI missed its revenue targets.",
      drivers: [
        { type: "readthrough", label: "OpenAI revenue miss", text: "Reports said OpenAI missed internal revenue targets, with revenue about 20% below expectations.", sources: [{ name: "benzinga.com", url: "https://www.benzinga.com/a" }, { name: "Reuters", url: "javascript:alert(1)" }] },
        { type: "background", label: "Earnings still in play", text: "The Nov 19 report showed data-center revenue up sharply, the company said.", sources: [{ name: "fool.com", url: "https://fool.com/b" }] },
      ],
    };
    const rows = whyYesterday({ y, prevIso: "2026-12-03", ticker: "NVDA", name: "NVIDIA Corporation", news, ai, refs });
    assert.deepEqual(rows.map((r) => r.title), [ai.bottomLine, "OpenAI revenue miss", "Earnings still in play", "Moved with chip stocks", "Opened lower"]);
    assert.deepEqual(rows.map((r) => r.tag), ["Why", "Industry", "Background", "SMH −6.0%", "−7.0%"]);
    assert.deepEqual(rows[1].sources, [{ name: "Benzinga", url: "https://www.benzinga.com/a" }, { name: "Reuters", url: undefined }]);
    assert.match(rows[4].detail, /Most of the move came at the open\./);
  });

  test("an older AI card (heading + summary): shown as before, with its sources as links", () => {
    const ai = { available: true, heading: "Chip stocks slide as SEC filing fears spread", summary: "Nvidia and other chipmakers fell after a filing raised questions about export licences, reports said.", sources: [{ name: "Reuters", url: "https://reuters.com/x" }, { name: "CNBC", url: "https://cnbc.com/y" }] };
    const rows = whyYesterday({ y, prevIso: "2026-12-03", ticker: "NVDA", name: "NVIDIA Corporation", news, ai, refs });
    assert.deepEqual(rows.map((r) => r.title), ["Chip stocks slide as SEC filing fears spread", "Moved with chip stocks", "Opened lower"]);
    assert.deepEqual(rows[0].sources?.map((x) => x.name), ["Reuters", "CNBC"]);
  });

  test("no AI: the best headline, shown as 'In the news', never 'the catalyst'", () => {
    const rows = whyYesterday({ y, prevIso: "2026-12-03", ticker: "NVDA", name: "NVIDIA Corporation", news, ai: { available: false }, refs });
    assert.equal(rows[0].title, "In the news");
    assert.match(rows[0].detail, /Sinks 8%/);
    assert.ok(!rows.some((r) => /catalyst|scare/i.test(r.title)));
  });

  test("no AI and no headline: says so plainly; nothing while the AI is still loading", () => {
    const none = whyYesterday({ y, prevIso: "2026-12-03", ticker: "PLTR", name: "Palantir Technologies Inc.", news: [], ai: null, refs });
    assert.equal(none[0].title, "No company news");
    assert.match(none[0].detail, /no headline about Palantir Technologies around this session/);
    const pending = whyYesterday({ y, prevIso: "2026-12-03", ticker: "PLTR", name: "Palantir Technologies Inc.", news: [], ai: null, aiPending: true, refs });
    assert.equal(pending[0].title, "Moved with chip stocks");
  });

  test("a quiet day: no 'no news' line and no price fact", () => {
    const quiet: SessionMove = { ...y, pct: -0.3, gapPct: -0.2, volRatio: 2 };
    const rows = whyYesterday({ y: quiet, prevIso: "2026-12-03", ticker: "NVDA", name: "NVIDIA Corporation", news: [], ai: null, refs });
    assert.deepEqual(rows.map((r) => r.title), ["Held steady while chip stocks fell"]);
  });
});

describe("Last 5 sessions", () => {
  test("the week next to its sector, then each big day's reason", () => {
    const rows = whyWeek({ bars: nvda, ticker: "NVDA", name: "NVIDIA Corporation", news: [], aiByIso: { "2026-12-04": { available: true, heading: "Chip stocks slide as SEC filing fears spread", summary: "x".repeat(60) } }, refs });
    assert.match(rows[0].title, /^One day did most of the work: /);
    assert.match(rows[0].detail, /Same five sessions: chip stocks \(SMH\) −6\.0%/);
    assert.equal(rows[1].tag, "−7.8%");
    assert.match(rows[1].detail, /^Chip stocks slide as SEC filing fears spread\. Chip stocks \(SMH\) −6\.0% that day\.$/);
  });
});

describe("sources", () => {
  test("outlet names from domains; http(s) links only; one per outlet, at most three", () => {
    assert.equal(outletName("benzinga.com"), "Benzinga");
    assert.equal(outletName("www.reuters.com"), "Reuters");
    assert.equal(outletName("The Motley Fool"), "The Motley Fool");
    assert.equal(outletName("somenewsite.com"), "Somenewsite");
    const got = cleanSources([
      { name: "fool.com", url: "https://fool.com/1" },
      { name: "The Motley Fool", url: "https://fool.com/2" },
      { name: "cnbc.com", url: "ftp://x" },
      { name: "wsj.com", url: "https://wsj.com/3" },
      { name: "ft.com", url: "https://ft.com/4" },
    ]);
    assert.deepEqual(got, [{ name: "The Motley Fool", url: "https://fool.com/1" }, { name: "CNBC", url: undefined }, { name: "WSJ", url: "https://wsj.com/3" }]);
  });

  test("a big day in the week shows the AI bottom line and its sources", () => {
    const ai = { available: true, bottomLine: "Nvidia fell with a broad AI-chip selloff after reports that OpenAI missed its revenue targets", drivers: [{ label: "OpenAI revenue miss", text: "Reports said OpenAI missed internal revenue targets this quarter.", sources: [{ name: "invezz.com", url: "https://invezz.com/z" }] }] };
    const rows = whyWeek({ bars: nvda, ticker: "NVDA", name: "NVIDIA Corporation", news: [], aiByIso: { "2026-12-04": ai }, refs });
    assert.match(rows[1].detail, /^Nvidia fell with a broad AI-chip selloff after reports that OpenAI missed its revenue targets\. Chip stocks \(SMH\)/);
    assert.deepEqual(rows[1].sources, [{ name: "Invezz", url: "https://invezz.com/z" }]);
  });
});

describe("AI requests", () => {
  test("yesterday when it moved 1.5%+, plus the week's 3%+ days; at most three", () => {
    const t = aiTargets(nvda);
    assert.deepEqual(t.map((x) => x.iso), ["2026-12-04"]);
    assert.equal(aiTargets(barsFrom([100, 100, 100, 100, 100, 100, 100, 100.5])).length, 0);
    const path = aiPath("nvda", "NVIDIA Corporation", t[0]);
    const q = new URLSearchParams(path.split("?")[1]);
    assert.equal(path.split("?")[0], "/live/move-explanation");
    assert.equal(q.get("ticker"), "NVDA");
    assert.equal(q.get("prevDate"), "2026-12-03");
    assert.equal(q.get("move"), "-7.81");
  });
});
