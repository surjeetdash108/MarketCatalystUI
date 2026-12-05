import { fmtMarketDate } from "../calendar-range";
import type { MoveBar, MoveNews, MoveRow, MoveTone, SessionMove } from "./si-moves";

/**
 * The content of the Overview's "Why it moved" panel: a reason, then context, then at most one price fact.
 *
 *  1. The reason: the AI explanation for that day (GET /live/move-explanation, written only from articles
 *     that name the company), else the most relevant headline about the stock, else a plain "no company news".
 *     A headline is shown as "In the news", never as "the catalyst": only the AI card, which reads the
 *     articles, describes what happened.
 *  2. The context: the stock's move next to its sector ETF and the market on the same session, so a day the
 *     whole sector fell says so.
 *  3. One price fact, only when notable (a big gap at the open, or heavy volume).
 *
 * Pure functions: the page supplies bars, headlines and AI answers.
 */

export type WhyNews = MoveNews & { filler?: boolean | null; url?: string | null };
export type Source = { name: string; url?: string };
export type AiDriver = { type?: string; label?: string; text?: string; sources?: Source[] };
/** GET /live/move-explanation. Format 2 adds a bottom line and one to three key drivers, each with its sources. */
export type AiMove = { available?: boolean; heading?: string; summary?: string; bottomLine?: string; drivers?: AiDriver[]; sources?: Source[] };
/** A panel row, with the outlets behind it (shown as links). */
export type WhyRow = MoveRow & { sources?: Source[] };
export type SectorEtf = { t: string; label: string; name: string };
export type RefBars = ReadonlyArray<MoveBar> | null | undefined;
/** The references a move is measured against: the sector ETF and the two market indexes. */
export type MoveRefs = { sector: { etf: SectorEtf; bars: RefBars } | null; spy: RefBars; qqq: RefBars };

// ── Sector ETF for a company ──
const ETF = {
  SMH: { t: "SMH", label: "chip stocks", name: "VanEck Semiconductor ETF" },
  IGV: { t: "IGV", label: "software stocks", name: "iShares Software ETF" },
  XBI: { t: "XBI", label: "biotech stocks", name: "SPDR Biotech ETF" },
  KRE: { t: "KRE", label: "regional banks", name: "SPDR Regional Banking ETF" },
  XLK: { t: "XLK", label: "tech stocks", name: "Technology Select Sector SPDR" },
  XLF: { t: "XLF", label: "financial stocks", name: "Financial Select Sector SPDR" },
  XLV: { t: "XLV", label: "health-care stocks", name: "Health Care Select Sector SPDR" },
  XLI: { t: "XLI", label: "industrial stocks", name: "Industrial Select Sector SPDR" },
  IYT: { t: "IYT", label: "transport stocks", name: "iShares Transportation ETF" },
  XLP: { t: "XLP", label: "consumer-staples stocks", name: "Consumer Staples Select Sector SPDR" },
  XLY: { t: "XLY", label: "consumer-discretionary stocks", name: "Consumer Discretionary Select Sector SPDR" },
  XLU: { t: "XLU", label: "utility stocks", name: "Utilities Select Sector SPDR" },
  XLE: { t: "XLE", label: "energy stocks", name: "Energy Select Sector SPDR" },
  XLB: { t: "XLB", label: "materials stocks", name: "Materials Select Sector SPDR" },
  XLC: { t: "XLC", label: "communication stocks", name: "Communication Services Select Sector SPDR" },
  XLRE: { t: "XLRE", label: "real-estate stocks", name: "Real Estate Select Sector SPDR" },
} satisfies Record<string, SectorEtf>;

const INDUSTRY_ETF: Array<[RegExp, SectorEtf]> = [
  [/semiconductor/i, ETF.SMH],
  [/packaged software|internet software|software/i, ETF.IGV],
  [/biotech/i, ETF.XBI],
  [/regional banks|savings banks/i, ETF.KRE],
];
const SECTOR_ETF: Record<string, SectorEtf> = {
  // Stored profile sectors
  finance: ETF.XLF,
  "technology services": ETF.XLK,
  "electronic technology": ETF.XLK,
  "health technology": ETF.XLV,
  "health services": ETF.XLV,
  "producer manufacturing": ETF.XLI,
  "industrial services": ETF.XLI,
  "commercial services": ETF.XLI,
  "distribution services": ETF.XLI,
  transportation: ETF.IYT,
  "consumer non-durables": ETF.XLP,
  "retail trade": ETF.XLY,
  "consumer services": ETF.XLY,
  "consumer durables": ETF.XLY,
  utilities: ETF.XLU,
  "energy minerals": ETF.XLE,
  "non-energy minerals": ETF.XLB,
  "process industries": ETF.XLB,
  communications: ETF.XLC,
  // FMP-style sector names
  technology: ETF.XLK,
  "financial services": ETF.XLF,
  healthcare: ETF.XLV,
  industrials: ETF.XLI,
  "consumer defensive": ETF.XLP,
  "consumer cyclical": ETF.XLY,
  "basic materials": ETF.XLB,
  "real estate": ETF.XLRE,
  "communication services": ETF.XLC,
  energy: ETF.XLE,
};

/** The ETF that stands for the company's sector (the industry first: chips, software, biotech, regional banks). */
export function sectorEtfFor(sector: string | null | undefined, industry: string | null | undefined, ticker?: string): SectorEtf | null {
  const ind = (industry ?? "").trim();
  const hit = ind ? INDUSTRY_ETF.find(([re]) => re.test(ind))?.[1] : undefined;
  const etf = hit ?? SECTOR_ETF[(sector ?? "").trim().toLowerCase()] ?? null;
  return etf && etf.t !== (ticker ?? "").toUpperCase() ? etf : null;
}

// ── Session moves ──
const isoOf = (t: number) => new Date(t).toISOString().slice(0, 10);
const dayLabel = (t: number) => fmtMarketDate(t, { weekday: "short", month: "short", day: "numeric" });
const signed1 = (v: number) => (Math.abs(v) < 0.05 ? "0.0%" : `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(1)}%`);
const usd2 = (v: number) => `$${v.toFixed(2)}`;
const toneOf = (v: number): MoveTone => (v > 0.05 ? "up" : v < -0.05 ? "down" : "flat");

/** A reference's % move on one session (by trading day), or null when it has no bar for that day. */
export function pctOn(bars: RefBars, iso: string): number | null {
  if (!bars?.length) return null;
  const i = bars.findIndex((b) => isoOf(b.t) === iso);
  if (i < 1 || !(bars[i - 1].c > 0)) return null;
  return (bars[i].c / bars[i - 1].c - 1) * 100;
}

/** A reference's % move from one session's close to another's, or null when either is missing. */
export function pctBetween(bars: RefBars, fromIso: string, toIso: string): number | null {
  if (!bars?.length) return null;
  const a = bars.find((b) => isoOf(b.t) === fromIso);
  const b = bars.find((x) => isoOf(x.t) === toIso);
  return a && b && a.c > 0 ? (b.c / a.c - 1) * 100 : null;
}

// ── Which headlines are about the stock ──
const GENERIC_NAME_WORDS = new Set(["the", "first", "american", "general", "united", "national", "international", "global", "new", "us", "group", "holdings", "corp", "inc", "company", "bank", "capital", "energy", "health", "technologies", "technology", "systems", "financial", "realty", "trust"]);

/** Whether a headline names the stock: the ticker as a whole word, or the company. Vendors tag an article with every ticker it mentions. */
export function aboutStock(headline: string | null | undefined, ticker: string, name?: string | null): boolean {
  const h = headline ?? "";
  if (!h) return false;
  const sym = ticker.toUpperCase().replace(/[.-]/g, "[.-]?");
  if (new RegExp(`(^|[^A-Za-z0-9])\\$?${sym}([^A-Za-z0-9]|$)`).test(h)) return true;
  const core = String(name ?? "")
    .replace(/[,.]/g, " ")
    .replace(/\b(inc|incorporated|corp|corporation|co|company|ltd|limited|plc|holdings?|group|class [a-c]|n ?v|s ?a|ag|se)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!core) return false;
  if (h.toLowerCase().includes(core.toLowerCase())) return true;
  const first = core.split(" ")[0].replace(/'s$/i, "");
  return first.length >= 4 && !GENERIC_NAME_WORDS.has(first.toLowerCase()) && new RegExp(`\\b${first.replace(/[^A-Za-z0-9]/g, "")}`, "i").test(h);
}

/** Opinion, listicle, holdings and law-firm pieces: they mention the stock but report no event. */
const NOT_NEWS: RegExp[] = [
  /\?\s*["”’']?\s*$/, // a question: "Is Palantir Still a Millionaire-Maker Stock?"
  /^\s*\d+\s+[A-Za-z]/, // a count up front: "1 Stat That…", "3 Reasons…", "5 Stocks…"
  /\b(\d+|the)\s+(top|best|smartest|unstoppable|incredible|no[- ]brainer|magnificent)\b[^.]{0,50}\b(stock|etf|fund|compan)/i,
  /\b(stock|etf|share|fund)s?\s+to\s+buy\b|\btime\s+to\s+buy\b|\bis\s+it\s+(a\s+)?(buy|too\s+late)\b|\bshould\s+you\s+buy\b|\bbetter\s+buy\b|\bwhere\s+will\s+\w+\s+(stock\s+)?be\s+in\b|\bprediction:\s/i,
  /\bshares? (acquired|sold|bought|purchased|trimmed|boosted|lifted|raised|lowered|cut|reduced|increased) by\b|\b(stake|position|holdings?) (in|raised|lowered|trimmed|boosted|cut)\b|\bgrew its\b/i,
  /\b(investor|shareholder)s? (alert|deadline|reminder)\b|\blead plaintiff\b|\bencouraged to contact\b|\bsuffered losses\b|\blaw (firm|offices?)\b|\b(llp|pllc)\b/i,
  /\b(important facts to note|what you should know|things to know|key facts)\b/i, // auto-generated recaps
  /\bhere'?s why\b|\bhere'?s (what|how)\b.*\b(means|signal\w*|investors)\b|\bmillionaire[- ]maker\b|\bbillionaire\b.*\b(buy|sell|own)/i,
];
const DOWN_RE = /\b(fall|falls|fell|falling|drops?|dropped|plung\w*|sinks?|sank|tumbl\w*|slides?|slid|slump\w*|sell-?off|crash\w*|plummet\w*|declin\w*|downgrad\w*|clobber\w*|hammer\w*|lower)\b/i;
const UP_RE = /\b(rise|rises|rose|rising|jump\w*|soar\w*|surg(e|es|ed|ing)|rall(y|ies|ied)|gain(s|ed)?|climb\w*|spik(e|es|ed)|pops?|popped|rebound\w*|upgrad\w*|record|higher)\b/i;

/**
 * The headlines about the stock around one session, best first: published from the previous close to the
 * evening of the day, naming the stock, not opinion or filler, one per story; a headline that says the stock
 * moved the way it did ranks first.
 */
export function relevantNews(
  news: ReadonlyArray<WhyNews> | null | undefined,
  opts: { ticker: string; name?: string | null; iso: string; prevIso?: string | null; pct: number; mustNameMove?: boolean },
): WhyNews[] {
  const day = Date.parse(`${opts.iso}T00:00:00Z`);
  if (!Number.isFinite(day)) return [];
  const prev = opts.prevIso ? Date.parse(`${opts.prevIso}T00:00:00Z`) : NaN;
  const from = (Number.isFinite(prev) && prev < day ? prev : day - 864e5) + 20 * 36e5;
  const to = day + 28 * 36e5;
  const seen = new Set<string>();
  const kept: Array<{ n: WhyNews; score: number; at: number }> = [];
  for (const n of Array.isArray(news) ? news : []) {
    const h = (n.headline ?? "").replace(/\s+/g, " ").trim();
    const at = n.publishedAt ? Date.parse(n.publishedAt) : NaN;
    if (!h || !Number.isFinite(at) || at < from || at >= to || n.filler === true) continue;
    if (/youtube\.com|youtu\.be/i.test(n.source ?? "")) continue; // video recaps
    if (!aboutStock(h, opts.ticker, opts.name) || NOT_NEWS.some((re) => re.test(h))) continue;
    if (opts.mustNameMove && !DOWN_RE.test(h) && !UP_RE.test(h)) continue;
    const key = h.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 70);
    if (seen.has(key)) continue;
    seen.add(key);
    const sameWay = opts.pct !== 0 && (opts.pct < 0 ? DOWN_RE : UP_RE).test(h);
    const agrees = n.sentiment === (opts.pct >= 0 ? "positive" : "negative");
    kept.push({ n, at, score: (sameWay ? 10 : 0) + (agrees ? 3 : 0) });
  }
  return kept.sort((a, b) => b.score - a.score || Math.abs(a.at - (day + 20 * 36e5)) - Math.abs(b.at - (day + 20 * 36e5))).map((k) => k.n);
}

/** The driver's type as a short tag. */
const DRIVER_TAG: Record<string, string> = {
  earnings: "Earnings",
  analyst: "Analyst",
  company: "Company",
  legal: "Legal",
  readthrough: "Industry",
  macro: "Macro",
  background: "Background",
};

const OUTLETS: Record<string, string> = {
  "benzinga.com": "Benzinga",
  "reuters.com": "Reuters",
  "cnbc.com": "CNBC",
  "bloomberg.com": "Bloomberg",
  "wsj.com": "WSJ",
  "marketwatch.com": "MarketWatch",
  "barrons.com": "Barron's",
  "ft.com": "Financial Times",
  "fool.com": "The Motley Fool",
  "finance.yahoo.com": "Yahoo Finance",
  "yahoo.com": "Yahoo Finance",
  "investors.com": "Investor's Business Daily",
  "seekingalpha.com": "Seeking Alpha",
  "zacks.com": "Zacks",
  "thestreet.com": "TheStreet",
  "forbes.com": "Forbes",
  "businessinsider.com": "Business Insider",
  "proactiveinvestors.com": "Proactive Investors",
  "invezz.com": "Invezz",
  "247wallst.com": "24/7 Wall St.",
  "fxempire.com": "FXEmpire",
  "nasdaq.com": "Nasdaq",
  "investing.com": "Investing.com",
  "globenewswire.com": "GlobeNewswire",
  "prnewswire.com": "PR Newswire",
  "businesswire.com": "Business Wire",
  "techcrunch.com": "TechCrunch",
  "theverge.com": "The Verge",
  "electrek.co": "Electrek",
  "investorplace.com": "InvestorPlace",
  "gurufocus.com": "GuruFocus",
  "tipranks.com": "TipRanks",
};

/** An outlet's name from what the article stores: "benzinga.com" → "Benzinga"; a name stays as it is. */
export function outletName(source: string | null | undefined): string {
  const s = (source ?? "").trim();
  const host = s.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0];
  if (OUTLETS[host]) return OUTLETS[host];
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) return s || "News";
  const base = host.split(".").slice(-2, -1)[0] ?? host;
  return base.charAt(0).toUpperCase() + base.slice(1);
}

/** Sources as clickable outlets: http(s) links only, one per outlet, at most three. */
export function cleanSources(sources: ReadonlyArray<Source> | null | undefined): Source[] {
  const out: Source[] = [];
  const seen = new Set<string>();
  for (const s of sources ?? []) {
    const name = outletName(s?.name);
    const url = typeof s?.url === "string" && /^https?:\/\//i.test(s.url) ? s.url : undefined;
    if (seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    out.push({ name, url });
    if (out.length >= 3) break;
  }
  return out;
}

/** The answer's key drivers worth showing (format 2), or none. */
export function usableDrivers(ai: AiMove | null | undefined): Array<Required<Pick<AiDriver, "label" | "text">> & AiDriver> {
  if (!ai || ai.available !== true || typeof ai.bottomLine !== "string" || ai.bottomLine.length < 20 || !Array.isArray(ai.drivers)) return [];
  return ai.drivers.filter((d): d is Required<Pick<AiDriver, "label" | "text">> & AiDriver => typeof d?.label === "string" && d.label.length >= 3 && typeof d.text === "string" && d.text.length >= 20).slice(0, 3);
}

/** An AI answer worth showing: available, with a heading and a summary of sensible size. */
export function usableAi(ai: AiMove | null | undefined): ai is AiMove & { heading: string; summary: string } {
  return !!ai && ai.available === true && typeof ai.heading === "string" && ai.heading.length >= 15 && typeof ai.summary === "string" && ai.summary.length >= 40;
}

// ── Which sessions get an AI explanation ──
export type AiTarget = { iso: string; prevIso: string | null; pct: number };
/** A day moves enough to explain: 1.5% or more. */
export const NOTABLE_DAY_PCT = 1.5;
/** A day in the last five sessions big enough for its own line: 3% or more. */
export const BIG_DAY_PCT = 3;

/** The last five sessions' daily moves (bars come without the forming one). */
function weekDays(bars: ReadonlyArray<MoveBar>): Array<{ t: number; iso: string; prevIso: string; pct: number }> {
  const n = bars.length;
  if (n < 6) return [];
  return bars.slice(n - 5).map((b, i) => {
    const prev = bars[n - 6 + i];
    return { t: b.t, iso: isoOf(b.t), prevIso: isoOf(prev.t), pct: (b.c / prev.c - 1) * 100 };
  });
}

/** The week's big days, the biggest first (at most two). */
export function bigDays(bars: ReadonlyArray<MoveBar>, max = 2) {
  return weekDays(bars)
    .filter((d) => Math.abs(d.pct) >= BIG_DAY_PCT)
    .sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct))
    .slice(0, max);
}

/** The sessions to ask the AI about: yesterday when it moved 1.5%+, then the week's big days. At most three. */
export function aiTargets(bars: ReadonlyArray<MoveBar> | null | undefined): AiTarget[] {
  if (!bars || bars.length < 2) return [];
  const out: AiTarget[] = [];
  const last = bars[bars.length - 1];
  const prev = bars[bars.length - 2];
  const yPct = prev.c > 0 ? (last.c / prev.c - 1) * 100 : 0;
  if (Math.abs(yPct) >= NOTABLE_DAY_PCT) out.push({ iso: isoOf(last.t), prevIso: isoOf(prev.t), pct: yPct });
  for (const d of bigDays(bars)) if (!out.some((o) => o.iso === d.iso)) out.push({ iso: d.iso, prevIso: d.prevIso, pct: d.pct });
  return out.slice(0, 3);
}

/** The request path for one session's AI explanation. */
export function aiPath(ticker: string, name: string | null | undefined, t: AiTarget): string {
  const q = new URLSearchParams({ ticker: ticker.toUpperCase(), date: t.iso, move: t.pct.toFixed(2) });
  if (t.prevIso) q.set("prevDate", t.prevIso);
  if (name) q.set("name", name);
  return `/live/move-explanation?${q.toString()}`;
}

// ── Context: the move next to its sector and the market ──
export type Verdict = "quiet" | "held" | "sector" | "market" | "against" | "own";

/** How a move compares: in line with its sector, with the market, against them, or on its own. */
export function verdictOf(stock: number, sector: number | null, market: number | null): Verdict | null {
  if (sector == null && market == null) return null;
  if (Math.abs(stock) < 1) return Math.abs(sector ?? market ?? 0) >= 1.5 ? "held" : "quiet";
  const close = (ref: number) => Math.abs(stock - ref) <= Math.max(1.5, 0.4 * Math.abs(stock));
  if (sector != null && Math.sign(sector) === Math.sign(stock) && Math.abs(sector) >= 1 && close(sector)) return "sector";
  if (market != null && Math.sign(market) === Math.sign(stock) && Math.abs(market) >= 0.8 && close(market)) return "market";
  const ref = sector ?? market!;
  if (Math.sign(ref) !== Math.sign(stock) && Math.abs(ref) >= 0.5) return "against";
  return "own";
}

function refsLine(ticker: string, stock: number, sector: { etf: SectorEtf; pct: number | null } | null, spy: number | null, qqq: number | null): string {
  const parts = [`${ticker} ${signed1(stock)}`];
  if (sector?.pct != null) parts.push(`${sector.etf.label} (${sector.etf.t}) ${signed1(sector.pct)}`);
  if (spy != null) parts.push(`S&P 500 ${signed1(spy)}`);
  if (qqq != null) parts.push(`Nasdaq 100 ${signed1(qqq)}`);
  return parts.join(" · ");
}

/** The context row for one session's (or one stretch's) move. Null when no reference has data. */
export function contextRow(ticker: string, stock: number, refs: { sector: { etf: SectorEtf; pct: number | null } | null; spy: number | null; qqq: number | null }, span: "day" | "week"): MoveRow | null {
  const sectorPct = refs.sector?.pct ?? null;
  const verdict = verdictOf(stock, sectorPct, refs.spy);
  if (!verdict) return null;
  const label = refs.sector && sectorPct != null ? refs.sector.etf.label : "the market";
  const dir = stock >= 0 ? "Rose" : "Fell";
  const title =
    verdict === "quiet"
      ? span === "day" ? "A quiet day" : "Little changed"
      : verdict === "held"
        ? `Held steady while ${label} ${(sectorPct ?? refs.spy ?? 0) < 0 ? "fell" : "rose"}`
      : verdict === "sector"
        ? `Moved with ${label}`
        : verdict === "market"
          ? "Moved with the market"
          : verdict === "against"
            ? `${dir} while ${label} ${stock >= 0 ? "fell" : "rose"}`
            : `${dir} more than ${label}`;
  const note =
    verdict === "sector"
      ? ` Most of the move matched ${label}.`
      : verdict === "market"
        ? " Most of the move matched the broad market."
        : verdict === "held"
          ? ` It held up better than ${label}.`
          : verdict === "own" || verdict === "against"
          ? span === "day" ? " The move was specific to this stock." : " The stock moved on its own this week."
          : "";
  const tagRef = refs.sector && sectorPct != null ? `${refs.sector.etf.t} ${signed1(sectorPct)}` : refs.spy != null ? `S&P ${signed1(refs.spy)}` : "";
  return { title, detail: `${refsLine(ticker, stock, refs.sector, refs.spy, refs.qqq)}.${note}`, tag: tagRef || undefined, tone: verdict === "quiet" ? "flat" : toneOf(stock) };
}

/** The company name without its legal suffix ("Palantir Technologies Inc." → "Palantir Technologies"). */
const shortName = (name: string | null | undefined, ticker: string) =>
  (name ?? "").replace(/,?\s+\b(inc|incorporated|corp|corporation|co|company|ltd|limited|plc|holdings?|group|n ?v|s ?a|ag|se)\b\.?/gi, "").trim() || ticker;

const quote = (n: WhyNews) => `“${(n.headline ?? "").trim()}”${n.source && !n.url ? ` (${outletName(n.source)})` : ""}`;

/** Why yesterday moved: the reason, the context, and one notable price fact. */
export function whyYesterday(o: {
  y: SessionMove;
  prevIso: string | null;
  ticker: string;
  name?: string | null;
  news: ReadonlyArray<WhyNews> | null | undefined;
  ai: AiMove | null | undefined;
  /** The AI answer is still loading: no "no news" line yet. */
  aiPending?: boolean;
  refs: MoveRefs;
}): WhyRow[] {
  const iso = isoOf(o.y.t);
  const rows: WhyRow[] = [];
  const quiet = Math.abs(o.y.pct) < 1;
  const context = contextRow(o.ticker, o.y.pct, { sector: o.refs.sector ? { etf: o.refs.sector.etf, pct: pctOn(o.refs.sector.bars, iso) } : null, spy: pctOn(o.refs.spy, iso), qqq: pctOn(o.refs.qqq, iso) }, "day");

  // 1. The reason: the bottom line and the key drivers (format 2), else the older AI card, else a headline.
  const top = relevantNews(o.news, { ticker: o.ticker, name: o.name, iso, prevIso: o.prevIso, pct: o.y.pct, mustNameMove: quiet })[0];
  const drivers = usableDrivers(o.ai);
  if (drivers.length) {
    rows.push({ title: o.ai!.bottomLine!, detail: "", tag: "Why", tone: toneOf(o.y.pct) });
    for (const d of drivers) rows.push({ title: d.label, detail: d.text, tag: DRIVER_TAG[d.type ?? ""] ?? "News", tone: "flat", sources: cleanSources(d.sources) });
  } else if (usableAi(o.ai)) {
    rows.push({ title: o.ai.heading, detail: o.ai.summary, tag: "News", tone: toneOf(o.y.pct), sources: cleanSources(o.ai.sources) });
  } else if (top) {
    rows.push({ title: "In the news", detail: quote(top), tag: "Headline", tone: "flat", sources: top.url ? cleanSources([{ name: top.source ?? "", url: top.url }]) : undefined });
  } else if (!quiet && !o.aiPending) {
    rows.push({ title: "No company news", detail: `We found no headline about ${shortName(o.name, o.ticker)} around this session.`, tag: "No news", tone: "flat" });
  }

  // 2. The context.
  if (context) rows.push(context);

  // 3. One notable price fact.
  if (!quiet) {
    if (Math.abs(o.y.gapPct) >= 2) {
      const mostAtOpen = Math.abs(o.y.gapPct) >= 0.6 * Math.abs(o.y.pct) && Math.sign(o.y.gapPct) === Math.sign(o.y.pct);
      rows.push({
        title: `Opened ${o.y.gapPct >= 0 ? "higher" : "lower"}`,
        detail: `At ${usd2(o.y.open)}, from a ${usd2(o.y.prevClose)} close.${mostAtOpen ? " Most of the move came at the open." : ""}`,
        tag: signed1(o.y.gapPct),
        tone: toneOf(o.y.gapPct),
      });
    } else if (o.y.volRatio != null && o.y.volRatio >= 1.5) {
      rows.push({ title: "Heavy trading", detail: `Volume was ${o.y.volRatio.toFixed(1)}× its 20-day average.`, tag: `${o.y.volRatio.toFixed(1)}×`, tone: "flat" });
    }
  }
  return rows.slice(0, 6);
}

/** Why the last five sessions moved: the week next to its sector and the market, then the reason behind each big day. */
export function whyWeek(o: {
  bars: ReadonlyArray<MoveBar> | null | undefined;
  ticker: string;
  name?: string | null;
  news: ReadonlyArray<WhyNews> | null | undefined;
  aiByIso: Readonly<Record<string, AiMove | null | undefined>>;
  refs: MoveRefs;
}): WhyRow[] {
  const bars = o.bars ?? [];
  const days = weekDays(bars);
  if (!days.length) return [];
  const n = bars.length;
  const base = bars[n - 6];
  const last = bars[n - 1];
  if (!(base.c > 0)) return [];
  const total = (last.c / base.c - 1) * 100;
  const fromIso = isoOf(base.t);
  const toIso = isoOf(last.t);
  const up = days.filter((d) => d.pct > 0).length;
  const big = bigDays(bars);
  const rows: WhyRow[] = [];

  // 1. The week, next to its sector and the market.
  const sectorWeek = o.refs.sector ? pctBetween(o.refs.sector.bars, fromIso, toIso) : null;
  const ctx = contextRow(o.ticker, total, { sector: o.refs.sector ? { etf: o.refs.sector.etf, pct: sectorWeek } : null, spy: pctBetween(o.refs.spy, fromIso, toIso), qqq: pctBetween(o.refs.qqq, fromIso, toIso) }, "week");
  const biggest = big[0];
  const shape =
    big.length >= 2 && big.some((d) => d.pct > 0) && big.some((d) => d.pct < 0)
      ? "A roller-coaster week"
      : biggest && Math.abs(total) >= 1.5 && Math.sign(biggest.pct) === Math.sign(total) && Math.abs(biggest.pct) >= Math.abs(total) * 0.6
        ? "One day did most of the work"
        : Math.abs(total) < 1.5
          ? "A quiet stretch"
          : total > 0
            ? "A steady climb"
            : "A steady slide";
  const sessions = up === 5 ? "Up on all 5 sessions" : up === 0 ? "Down on all 5 sessions" : `Up on ${up} of 5 sessions`;
  rows.push({
    title: ctx && ctx.title !== "Little changed" ? `${shape}: ${ctx.title.charAt(0).toLowerCase()}${ctx.title.slice(1)}` : shape,
    detail: `${sessions}, ${signed1(total)} overall (${usd2(base.c)} to ${usd2(last.c)}).${ctx ? ` Same five sessions: ${ctx.detail.slice(ctx.detail.indexOf("·") + 2)}` : ""}`,
    tag: signed1(total),
    tone: toneOf(total),
  });

  // 2. The reason behind each big day, in date order.
  for (const d of [...big].sort((a, b) => a.t - b.t)) {
    const ai = o.aiByIso[d.iso];
    const top = relevantNews(o.news, { ticker: o.ticker, name: o.name, iso: d.iso, prevIso: d.prevIso, pct: d.pct })[0];
    const sectorDay = o.refs.sector ? pctOn(o.refs.sector.bars, d.iso) : null;
    const v = verdictOf(d.pct, sectorDay, pctOn(o.refs.spy, d.iso));
    const withNote = v === "sector" && o.refs.sector && sectorDay != null ? ` ${o.refs.sector.etf.label[0].toUpperCase()}${o.refs.sector.etf.label.slice(1)} (${o.refs.sector.etf.t}) ${signed1(sectorDay)} that day.` : "";
    const drivers = usableDrivers(ai);
    const aiLine = drivers.length ? ai!.bottomLine!.replace(/\.?$/, ".") : usableAi(ai) ? `${ai.heading}.` : null;
    const detail = aiLine ? `${aiLine}${withNote}` : top ? `${quote(top)}${withNote}` : withNote ? `No company headline.${withNote}` : "No company headline that day.";
    const sources = drivers.length
      ? cleanSources(drivers.flatMap((x) => x.sources ?? []))
      : usableAi(ai)
        ? cleanSources(ai.sources)
        : top?.url
          ? cleanSources([{ name: top.source ?? "", url: top.url }])
          : undefined;
    rows.push({ title: dayLabel(d.t), detail, tag: signed1(d.pct), tone: toneOf(d.pct), sources });
  }

  // 3. No big day: the week's most relevant headline, when there is one.
  if (!big.length) {
    const week = days
      .flatMap((d) => relevantNews(o.news, { ticker: o.ticker, name: o.name, iso: d.iso, prevIso: d.prevIso, pct: total }).slice(0, 1).map((n) => ({ n, t: d.t })))
      .slice(-1)[0];
    if (week) rows.push({ title: "In the news", detail: `${quote(week.n)}, ${dayLabel(week.t)}.`, tag: "Headline", tone: "flat", sources: week.n.url ? cleanSources([{ name: week.n.source ?? "", url: week.n.url }]) : undefined });
  }
  return rows.slice(0, 3);
}
