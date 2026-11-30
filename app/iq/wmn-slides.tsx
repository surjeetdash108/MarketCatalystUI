/**
 * "What Matters Now": assembles the carousel's slides from the backend response
 * and the live tape. One function, no hooks and no fetching, so the dashboard
 * stays a thin caller and the "which slide shows when" rules live in one place.
 *
 * Slide order follows the owner's spec:
 *   1 Market direction · 2 Catalysts & macro · 3 Earnings in focus (only when
 *   someone reports; no size floor) · 4 Breaking news · 5 What analysts are watching
 *   · 6 Stock in Focus (only once the desk has posted one).
 */
import type { ReactNode } from "react";
import { getMarketStatus, type MarketPhase } from "./market-status";
import type { WmnSlide } from "./wmn-carousel";
import {
  analystLead,
  breadthForSession,
  catalystSummary,
  contributorsFromQuotes,
  earningsSummary,
  extendedMove,
  focusDayLabel,
  focusPrice,
  marketHeadline,
  moveTone,
  sessionMove,
  STOCK_IN_FOCUS_NOTE,
  type WmnQuote,
} from "./wmn-model";
import { AnalystRows, CatalystList, ContributorBars, EarningsCards, FocusTicker } from "./wmn-visuals";
import type { WmnResponse } from "./types/wmn";

/** A live index row from the tape, reduced to what these slides read. */
export interface WmnIndexRow {
  value: number;
  /** % move. */
  pct: number;
  prevClose: number | null;
  /** True when the row is an ETF stand-in, whose price is not the index level. */
  isProxy: boolean;
}

export interface WmnBuildInput {
  wmn: WmnResponse | null | undefined;
  /** Live tape rows by id: SPX, NDX, DJI, RUT, VIX, US10Y, DXY. */
  indices: ReadonlyMap<string, WmnIndexRow>;
  fearGreed: { value: number; label: string | null } | null;
  phase: MarketPhase;
  now: Date;
  /** Live quotes: each heavy S&P name's move (Slide 1) and an after-hours reaction (Slide 3). */
  quotes: ReadonlyMap<string, WmnQuote>;
  onTicker?: (ticker: string) => void;
  /** Opens the Stock in Focus archive (rendered by the caller, outside the carousel). */
  onOpenArchive?: () => void;
}

/** "Thu, Nov 26, 2026 · 11:00 PM ET" */
export function wmnStamp(iso: string | undefined): string | undefined {
  if (!iso) return undefined;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return undefined;
  return (
    d
      .toLocaleString("en-US", {
        timeZone: "America/New_York",
        weekday: "short",
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
      })
      .replace(/, (\d{1,2}:\d{2})/, " · $1") + " ET"
  );
}

function directionSlide(i: WmnBuildInput): WmnSlide | null {
  const spx = i.indices.get("SPX");
  if (!spx) return null; // a market headline needs the market's own number
  const ndx = i.indices.get("NDX");
  const vix = i.indices.get("VIX");
  const breadth = breadthForSession(i.wmn?.slides?.breadth, i.now);
  const weights = i.wmn?.slides?.weights ?? null;
  const contributors = weights ? contributorsFromQuotes(weights, i.quotes) : null;
  // A proxy row's value is a fund or ETN price, not the VIX; only its move is real.
  const vixLevel = vix && !vix.isProxy ? vix.value : null;

  const lead =
    marketHeadline({
      phase: i.phase,
      spx: spx.pct,
      ndx: ndx?.pct ?? null,
      vix: vixLevel,
      breadth: breadth
        ? { advancers: breadth.advancers, decliners: breadth.decliners, total: breadth.advancers + breadth.decliners + breadth.unchanged }
        : null,
    }) ?? "";

  const spxTone = moveTone(spx.pct);
  // No index chips: the headline names the S&P 500, the Nasdaq and the VIX, and
  // the full index board is on the dashboard and in the recap.

  const visual: ReactNode =
    contributors && contributors.length > 0 ? <ContributorBars rows={contributors} onTicker={i.onTicker} /> : undefined;

  return {
    key: "direction",
    tag: "MARKET DIRECTION",
    tone: spxTone === "flat" ? "warn" : spxTone,
    name: "Indices, sentiment & VIX",
    when: getMarketStatus(i.now).label,
    lead,
    visual,
    split: true,
    cta: { label: "Read the full recap", href: "/menu/recap" },
  };
}

export function buildWmnSlides(i: WmnBuildInput): WmnSlide[] {
  const out: WmnSlide[] = [];
  const data = i.wmn?.slides ?? null;

  const direction = directionSlide(i);
  if (direction) out.push(direction);

  // 2 · Catalysts & macro. Shown whenever the data-backed payload exists: an
  // empty next 24 hours is itself the answer ("nothing scheduled"), not a reason
  // to drop the slide. When the payload failed to build there is nothing to say.
  if (data) {
    out.push({
      key: "catalysts",
      tag: "CATALYSTS & MACRO",
      tone: "warn",
      name: "Next 24 hours",
      lead: catalystSummary(data.catalysts),
      visual: data.catalysts.length > 0 ? <CatalystList items={data.catalysts} /> : undefined,
      cta: { label: "Open the Calendar", href: "/menu/macro" },
    });
  }

  // 3 · Earnings in focus: dropped entirely when nobody reports. No size floor.
  if (data?.earnings && data.earnings.items.length > 0) {
    const cards = data.earnings.items.map((item) => ({
      item,
      extended: extendedMove(i.quotes.get(item.ticker)),
    }));
    out.push({
      key: "earnings",
      tag: "EARNINGS IN FOCUS",
      tone: "info",
      name: "Biggest reports today",
      lead: earningsSummary(data.earnings.total, data.earnings.items.length),
      visual: <EarningsCards cards={cards} onTicker={i.onTicker} />,
      cta: { label: "Open the Earnings Hub", href: "/menu/earnings" },
    });
  }

  // 4 · Breaking news: the hourly digest (news, our analyses, Pulse, Live Feed).
  if (i.wmn?.summary) {
    out.push({
      key: "breaking",
      tag: "BREAKING NEWS",
      tone: "brand",
      name: "MarketCatalyst AI",
      when: wmnStamp(i.wmn.generatedAt),
      lead: i.wmn.summary,
      body: i.wmn.overallAssessment,
      points: (i.wmn.keyDevelopments ?? []).slice(0, 3),
      cta: { label: "See the Live Feed", href: "/menu/commentary" },
    });
  }

  // 5 · What analysts are watching. A quiet window is stated, not hidden.
  if (data) {
    const a = data.analysts;
    out.push({
      key: "analysts",
      tag: "ANALYSTS",
      tone: "info",
      name: "What analysts are watching",
      lead: a ? analystLead(a) : "No analyst rating changes or target moves since the last session.",
      visual: a && a.rows.length > 0 ? <AnalystRows rows={a.rows} /> : undefined,
      cta: { label: "Get more details", href: "/menu/analyst" },
    });
  }

  // 6 · Stock in Focus: the desk's newest note, with the company's live price.
  // Hidden until the desk has posted one. Editorial, not a pick, and says so.
  const focus = data?.stockInFocus ?? null;
  if (focus) {
    const q = i.quotes.get(focus.ticker);
    out.push({
      key: "focus",
      tag: "STOCK IN FOCUS",
      tone: "brand",
      name: "From the desk",
      when: focusDayLabel(focus.day, i.now),
      lead: focus.headline,
      visual: (
        <FocusTicker
          ticker={focus.ticker}
          name={q?.name ?? null}
          price={focusPrice(q)}
          pct={q ? sessionMove(q) : null}
          onTicker={i.onTicker}
        />
      ),
      body: focus.note || undefined,
      foot: STOCK_IN_FOCUS_NOTE,
      cta: i.onOpenArchive ? { label: "Browse the archive", onClick: i.onOpenArchive } : undefined,
    });
  }

  return out;
}
