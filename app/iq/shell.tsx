"use client";

// iq.css is imported globally via app/layout.tsx
import { ReactNode, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import Link from "next/link";

// Dynamic import breaks the circular dep: stock.tsx → shell.tsx → stock.tsx
export const StockScreenEmbed = dynamic<{
  initialSym?: string;
  hideHeader?: boolean;
  hideChart?: boolean;
  headerActions?: ReactNode;
  visibleTabs?: ("overview" | "analysis" | "analyst" | "peers" | "earnings" | "financials" | "holdings" | "13f" | "news")[];
  /** The tab now showing (on mount and on every change). */
  onTabChange?: (tab: string) => void;
}>(
  () => import("./screens/stock").then(m => ({ default: m.StockScreen })),
  { ssr: false, loading: () => <div style={{ padding: 40, textAlign: "center", color: "var(--text-dim-solid)" }}>Loading…</div> }
);
import { apiGet, apiPatch, apiPost } from "./backend";
import { useAppSelector } from "../store/hooks";
import { AuthGuard } from "../dashboard/auth-guard";
import { menuItems } from "../dashboard/menu-items";

/**
 * Sidebar sections, in display order. 'Hidden' is deliberately absent — those
 * routes exist for the static export but never appear in the nav.
 */
const NAV_GROUPS = ["Home", "Markets", "Research", "Market Recaps", "My Workspace"] as const;
type NavGroup = (typeof NAV_GROUPS)[number];

/**
 * Items bucketed by section and sorted A→Z within each one. Built once at module
 * scope: menuItems is a frozen literal, so re-deriving this per render would be
 * pure waste. localeCompare (not <) so labels like 'Macro & VIX' sort predictably.
 */
const navItemsByGroup = Object.fromEntries(
  NAV_GROUPS.map(g => [
    g,
    menuItems
      .filter(m => m.group === g)
      .slice()
      .sort((a, b) => a.label.localeCompare(b.label, "en")),
  ]),
) as Record<NavGroup, { label: string; slug: string; group: string; icon: string; badge: string | null }[]>;

import { type PulseItem, isLeveragedProduct } from "./data";
import { fmt, sign, cls, arr, SemiGauge, DataState, NotAvailable, VendorTag, titleCaseLabel, StockLogo, CandleChart, ChartSelect, TF_OPTIONS, CHART_TYPE_OPTIONS } from "./utils";
import { useBackendBars } from "./hooks/useBackendBars";
import { NotificationBell } from "./notification-bell";
import { useTickerSearch } from "./hooks/useTickerSearch";
import { searchMatchesFor } from "./search-matches";
import { useTapeStream } from "./hooks/useTapeStream";
import { useBackendMarketStatus } from "./hooks/useBackendMarketStatus";
import { useApiList } from "./hooks/useApiList";
import { useApiResource } from "./hooks/useApiResource";
import { useWatchlists, WatchlistsContext } from "./hooks/useWatchlists";
import { WatchlistPicker } from "./watchlist-picker";
import { pulseFromLive, tapeItemsToIndexDocs } from "./live-market-indices";
import type { CompanyDoc, SectorApiDoc, LiveEarningsDoc, LiveMoverDoc } from "./types";
import { surprisePct } from "./types";
import { LiveQuotesProvider } from "./live-quotes-context";
import { SIProvider, useSI } from "./si/si-context";
import { SISweepOverlay } from "./si/si-switcher";
import { ModuleSwitcher } from "./module-switcher";
import { ProfileMenu } from "./profile-menu";
import { useEntitlements } from "./hooks/useEntitlements";
import { ChoosePlanScreen } from "./billing/choose-plan-screen";
import { WelcomeFeedbackModals } from "./welcome-feedback-modals";
import { bannerKind } from "./contextual-banner";
import { trialCountdown } from "./trial-countdown";
import { everyMinute } from "./minute-clock";

// ---- Route helpers ----
function slugToHref(slug: string): string {
  return slug === "dashboard" ? "/dashboard" : `/menu/${slug}`;
}

// Fire-and-forget: records a resolved ticker search/selection for the
// "Most searched tickers" dashboard widget. Never blocks or throws on the
// caller — a failed log write shouldn't stop navigation to the stock page.
function logSearchedTicker(sym: string) {
  void apiPost("/live/searched-ticker", { ticker: sym }).catch(() => {});
}

// ---- Font type ----
/** "inter-source" is a PAIRING, not a single face: it sets the heading font as
 *  well as the body font. Every other key changes --f-body only. */
export type FontKey =
  | "geist" | "inter" | "dm-sans" | "space-grotesk" | "plus-jakarta-sans"
  | "ibm-plex-sans" | "outfit" | "manrope" | "inter-source"
  | "figtree" | "public-sans" | "sora" | "lexend" | "urbanist"
  | "work-sans" | "archivo" | "rubik" | "nunito-sans";

import {
  resolveStockDrawerData,
  type StockDrawerContext,
} from "./stock-drawer-data";
import { useLiveQuotes } from "./live-quotes-context";

// ---- IQ Actions context ----
interface IQActions {
  openStock: (sym: string, context?: StockDrawerContext) => void;
  openStockFull: (sym: string) => void;
  openStockDetail: (sym: string, list?: string[]) => void;
  openMoverModal: (sym: string) => void;
  /** `list` = the tickers to page through with the drawer's ◀ ▶ arrows. */
  openEarnings: (sym: string, list?: string[]) => void;
  openSector: (name: string) => void;
  openIndex: (i: number | string) => void;
  openFearGreed: () => void;
  setCopilot: (open: boolean) => void;
  openChart: (title: string, node: ReactNode) => void;
  theme: "dark" | "light";
  setTheme: (t: "dark" | "light") => void;
  font: FontKey;
  setFont: (f: FontKey) => void;
}
export const IQActionsContext = createContext<IQActions>({
  openStock: () => {},
  openStockFull: () => {},
  openStockDetail: () => {},
  openMoverModal: () => {},
  openEarnings: () => {},
  openSector: () => {},
  openIndex: () => {},
  openFearGreed: () => {},
  setCopilot: () => {},
  openChart: () => {},
  theme: "dark",
  setTheme: () => {},
  font: "dm-sans",
  setFont: () => {},
});
export function useIQActions() { return useContext(IQActionsContext); }

export function ExpandBtn({ title, node }: { title: string; node: ReactNode }) {
  const { openChart } = useIQActions();
  return (
    <button
      className="chart-expand-btn"
      title="Expand chart"
      onClick={(e) => { e.stopPropagation(); openChart(title, node); }}
    >
      <svg viewBox="0 0 24 24" width={13} height={13} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
      </svg>
    </button>
  );
}

// ---- Nav icon SVG ----
/**
 * MarketCatalyst brand mark — inline SVG (three gradient bars whose tops
 * trace an "M" — peak, valley, peak — continuing into a solid arrowhead)
 * and the wordmark "Market" (light) + "Catalyst" (brand green). Crisp at
 * any size, theme-aware (the gradient's bright stop tracks var(--brand)
 * per theme).
 */
export function BrandLogo({ height = 28 }: { height?: number }) {
  const width = Math.round(height * (66 / 60));
  return (
    <span className="brand-logo" style={{ gap: Math.round(height * 0.3), lineHeight: 1, display: "inline-flex", alignItems: "center" }}>
      <img
        src="/logo-mark.webp"
        alt="MarketCatalyst"
        width={width}
        height={height}
        style={{ height, width: "auto", display: "block", flexShrink: 0 }}
      />
      <span style={{
        fontFamily: "var(--f-display), system-ui, sans-serif",
        fontWeight: 800, fontSize: Math.round(height * 0.68), letterSpacing: "-0.02em", whiteSpace: "nowrap",
      }}>
        <span style={{ color: "var(--text-hi)" }}>Market</span>
        <span className="brand-word-grad">Catalyst</span>
      </span>
    </span>
  );
}

function NavIcon({ slug }: { slug: string }) {
  const paths: Record<string, string> = {
    dashboard:   "M3 3h7v7H3V3Zm11 0h7v7h-7V3ZM3 14h7v7H3v-7Zm11 0h7v7h-7v-7Z",
    earnings:    "M4 5h16v14H4V5Zm0 4h16M8 3v4m8-4v4",
    movers:      "M3 17l5-5 4 3 7-9M16 6h6v6",
    heatmap:     "M3 3h8v8H3V3Zm13 0h8v5h-8V3ZM13 10h8v11h-8V10ZM3 13h8v8H3v-8Z",
    analyst:     "M12 2l2.5 6.5L21 9l-5 4.5L17.5 21 12 17l-5.5 4L8 13.5 3 9l6.5-.5z",
    screener:    "M3 4h18l-7 8v6l-4 2V12z",
    themes:      "M12 2L2 7l10 5 10-5L12 2zM2 12l10 5 10-5M2 17l10 5 10-5",
    ipos:        "M3 17l6-6 4 4 8-8M14 7h7v7",
    portfolio:   "M3 13a9 9 0 1 0 18 0 9 9 0 0 0-18 0ZM12 7v6l4 2",
    watchlist:   "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7ZM12 12m-3 0a3 3 0 1 0 6 0 3 3 0 0 0-6 0",
    notes:       "M5 3h10l4 4v14H5V3Zm10 0v4h4M8 11h8M8 15h8M8 19h5",
    stock:       "M4 19V5M4 19h16M8 15l3-4 3 2 4-7",
    insider:     "M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-1a6 6 0 0 1 12 0v1M18 11l2 2 3-3",
    commentary:  "M4 5h16v11H8l-4 4V5z",
    recap:       "M4 3h16a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H4V3Zm0 0v18M8 8h8M8 12h8M8 16h5",
    macro:       "M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18ZM3 12h18M12 3a14 14 0 0 1 0 18 14 14 0 0 1 0-18",
    options:     "M12 3l8 4.5-8 4.5-8-4.5L12 3zM4 12l8 4.5 8-4.5M4 16.5L12 21l8-4.5",
    "etf-corner":        "M8 10a4 4 0 0 1 8 0M3 10h18l-2 9H5L3 10ZM9 14v3M15 14v3",
    "ai-infrastructure": "M7 7h10v10H7ZM10 10h4v4h-4ZM9 3v4M15 3v4M9 17v4M15 17v4M3 9h4M3 15h4M17 9h4M17 15h4",
  };
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[slug] ?? "M5 12h14"} />
    </svg>
  );
}

// ---- Drawers ----
function StockDrawer({ sym, context, companies, sectorsLive, loading, onClose }: {
  sym: string; context?: StockDrawerContext; companies: CompanyDoc[]; sectorsLive: SectorApiDoc[]; loading: boolean; onClose: () => void;
}) {
  const { openSector } = useIQActions();
  const quotes = useLiveQuotes([sym]);
  const c = companies.find(x => x.ticker === sym);
  const live = quotes.get(sym);
  const res = resolveStockDrawerData(sym, context, live, c, sectorsLive);

  const name   = res.name;
  const sector = res.sector;
  const p      = res.price;
  const chg    = res.pctChange;
  const rvol   = res.rvol;
  const rs     = res.rsRating;
  const mcTxt  = res.marketCapText;
  const secSentence = res.sectorSentence;

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div className="drawer open">
        <div className="drawer-h">
          {/* The company logo, as every ticker row draws it. */}
          <StockLogo sym={sym} size={31} />
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: "1.2rem", fontWeight: 700, color: "var(--text-hi)", fontFamily: "var(--f-display)" }}>
              {sym}
            </div>
            <div style={{ fontSize: ".78rem", color: "var(--text-dim-solid)" }}>
              {name} · {sector ?? "—"}
            </div>
          </div>
          <button className="closebtn" onClick={onClose}>✕</button>
        </div>

        <div className="drawer-b">
          {!res.hasData ? (
            <DataState loading={loading} label={`No live data synced for ${sym} yet.`} />
          ) : (
            <>
              {/* Pills */}
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
                {chg != null && <span className={`pill ${chg >= 0 ? "up" : "dn"}`}>{arr(chg)} {sign(chg)} today</span>}
                {rvol != null && rvol >= 2 && <span className="pill amc">{rvol.toFixed(1)}× volume</span>}
              </div>

              {secSentence && (
                <div className="ai-block" style={{ marginBottom: 14 }}>
                  <div className="card-h">
                    <h3 className="ai-c">◆ Sector context</h3>
                  </div>
                  <div className="card-b">
                    <p style={{ fontSize: ".85rem", lineHeight: 1.6, color: "var(--text)", margin: 0 }}>
                      Its group, <b>{titleCaseLabel(secSentence.sectorName)}</b>, is {secSentence.direction}{" "}
                      <b className={cls(res.sectorPctChange ?? 0)}>{secSentence.pctText}</b> today —{" "}
                      {secSentence.relation}
                    </p>
                  </div>
                </div>
              )}

              {/* Grid 1: Today · Rel. volume · RS rank */}
              <div className="metric-grid" style={{ marginBottom: 12 }}>
                <div className="m"><div className="k">Today</div><div className={chg != null ? `v ${cls(chg)}` : "v"}>{chg != null ? sign(chg) : <NotAvailable />}</div></div>
                <div className="m"><div className="k">Rel. volume</div><div className="v">{rvol != null ? `${rvol.toFixed(1)}×` : <NotAvailable />}</div></div>
                <div className="m"><div className="k">RS rank</div><div className="v">{rs != null ? `${rs}/99` : <NotAvailable />}</div></div>
              </div>

              {/* Grid 2: Last price · Market cap */}
              <div className="metric-grid" style={{ marginBottom: 14 }}>
                <div className="m"><div className="k">Last price</div><div className="v">{p != null ? `$${fmt(p)}` : <NotAvailable />}</div></div>
                <div className="m"><div className="k">Market cap</div><div className="v" style={{ fontSize: ".92rem" }}>{mcTxt ?? <NotAvailable />}</div></div>
              </div>
            </>
          )}

          {/* CTA buttons */}
          <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 14 }}>
            {sector && (
              <button className="btn cta outline" style={{ width: "100%" }}
                onClick={() => { onClose(); openSector(sector); }}>
                View {titleCaseLabel(sector)} in heatmap →
              </button>
            )}
            <a
              href={`/menu/stock?sym=${encodeURIComponent(sym)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="btn cta"
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                width: "100%",
                background: "#4ade80",
                color: "#05210f",
                fontWeight: 700,
                fontSize: ".88rem",
                textDecoration: "none",
                boxSizing: "border-box",
              }}
              onClick={() => {
                localStorage.setItem("iq-stock", sym);
                localStorage.setItem("iq-nav-collapsed", "0");
                window.dispatchEvent(new CustomEvent("iq-stock-change", { detail: sym }));
                onClose();
              }}
            >
              Open {sym} in Market Catalyst ↗
            </a>
            <a
              href={`/si?sym=${encodeURIComponent(sym)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="btn cta"
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                width: "100%",
                background: "#16202c",
                border: "1px solid #2a3a4a",
                color: "#7fa8d0",
                fontWeight: 700,
                fontSize: ".88rem",
                textDecoration: "none",
                boxSizing: "border-box",
              }}
              onClick={() => onClose()}
            >
              Open {sym} in Stock Intelligence ↗
            </a>
          </div>
        </div>
      </div>
    </>
  );
}

function EarningsDrawer({ sym, list, liveEarnings, loading, onNavigate, onClose }: {
  sym: string;
  /** Tickers to page through with the arrows — the list the drawer was opened from. */
  list?: string[];
  liveEarnings: LiveEarningsDoc[]; loading: boolean;
  onNavigate: (sym: string) => void;
  onClose: () => void;
}) {
  const { exitToMC, enterSI } = useSI();
  // The EPS line and the two Open buttons belong to Overview only: the embedded stock
  // screen reports its tab, and every other tab gets the screen alone.
  const [stockTab, setStockTab] = useState("overview");
  // Disabled (not wrapped) at either end, same as the stock-detail popover.
  const idx  = list?.indexOf(sym) ?? -1;
  const prev = idx > 0 ? list![idx - 1] : null;
  const next = idx >= 0 && idx < (list?.length ?? 0) - 1 ? list![idx + 1] : null;
  const events = liveEarnings.filter(x => x.ticker === sym).sort((a, b) => b.date.localeCompare(a.date));
  const e = events[0] ?? null;
  const epsBeat = e ? surprisePct(e.epsActual, e.epsEstimate) : null;

  return (
    <>
      <div className="scrim" onClick={onClose} />
      {/* The wide popover Movers opens: the full stock screen, then the earnings line and the Open buttons. */}
      <div className="drawer open wide">
        {/* Slim bar — the stock screen below already names the company. Arrows + close only. */}
        <div className="drawer-h" style={{ paddingTop: 14, paddingBottom: 14, display: "flex", alignItems: "center" }}>
          <div style={{ flex: 1 }} />
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            {list && list.length > 1 && (
              <>
                <button className="closebtn" style={{ marginLeft: 0 }} disabled={!prev}
                  title={prev ? `Previous · ${prev}` : "Start of list"}
                  aria-label={prev ? `Show previous ticker, ${prev}` : "Start of list"}
                  onClick={() => prev && onNavigate(prev)}>◀</button>
                <button className="closebtn" style={{ marginLeft: 0 }} disabled={!next}
                  title={next ? `Next · ${next}` : "End of list"}
                  aria-label={next ? `Show next ticker, ${next}` : "End of list"}
                  onClick={() => next && onNavigate(next)}>▶</button>
              </>
            )}
            <button className="closebtn" style={{ marginLeft: 0 }} aria-label="Close" onClick={onClose}>✕</button>
          </div>
        </div>

        <div className="drawer-b">
          <StockScreenEmbed initialSym={sym} onTabChange={setStockTab} />
          {stockTab === "overview" && (<div style={{ padding: "14px 20px 22px", borderTop: "1px solid var(--border)" }}>
          {!e ? (
            <DataState loading={loading} label={`No earnings data synced for ${sym} yet.`} />
          ) : (
            <div className="metric-grid">
              <div className="m">
                <div className="k">EPS · actual vs est</div>
                <div className="v">{e.epsActual != null ? `$${e.epsActual}` : <NotAvailable />}</div>
                <div className={epsBeat != null ? `s ${epsBeat >= 0 ? "up" : "dn"}` : "s"}>
                  est {e.epsEstimate != null ? `$${e.epsEstimate}` : "—"} · {epsBeat != null ? `${epsBeat > 0 ? "+" : ""}${epsBeat.toFixed(1)}%` : ""}
                </div>
              </div>
            </div>
          )}

          <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 14 }}>
            <button
              className="btn cta"
              style={{
                width: "100%",
                background: "#4ade80",
                color: "#05210f",
                fontWeight: 700,
                fontSize: ".88rem",
              }}
              onClick={() => {
                onClose();
                exitToMC(sym);
              }}
            >
              Open {sym} in Market Catalyst →
            </button>
            <button
              className="btn cta"
              style={{
                width: "100%",
                background: "#16202c",
                border: "1px solid #2a3a4a",
                color: "#7fa8d0",
                fontWeight: 700,
                fontSize: ".88rem",
              }}
              onClick={() => {
                onClose();
                enterSI(sym);
              }}
            >
              Open {sym} in Stock Intelligence →
            </button>
          </div>
          </div>)}
        </div>
      </div>
    </>
  );
}

function SectorDrawer({ name, companies, sectorsLive, loading, onClose }: {
  name: string; companies: CompanyDoc[]; sectorsLive: SectorApiDoc[]; loading: boolean; onClose: () => void;
}) {
  const { openStock } = useIQActions();
  const sector = sectorsLive.find(s => s.sector === name) ?? null;
  const sorted = companies
    .filter(c => c.sector === name && c.marketCap != null && c.pctChange != null)
    .sort((a, b) => (b.marketCap as number) - (a.marketCap as number));

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div className="drawer open">
        <div className="drawer-h">
          <div className="sd-logo" style={{ background: "linear-gradient(135deg,#14181B,#0E1013)", color: "var(--brand)" }}>
            {name[0]}
          </div>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: "1.2rem", fontWeight: 700, color: "var(--text-hi)", fontFamily: "var(--f-display)" }}>{name}</div>
            <div style={{ fontSize: ".78rem", color: "var(--text-dim-solid)" }}>
              {sector != null ? <span className={cls(sector.pctChange)}>{sign(sector.pctChange)} today</span> : <NotAvailable />}
            </div>
          </div>
          <button className="closebtn" onClick={onClose}>✕</button>
        </div>

        <div className="drawer-b">
          <div className="ai-sec"><div className="h">Constituents · by market cap</div></div>
          {sorted.length === 0 ? (
            <DataState loading={loading} label={`No live constituents synced for ${name} yet.`} />
          ) : sorted.map(c => (
            <div key={c.ticker} className="minirow" style={{ cursor: "pointer" }} onClick={() => { onClose(); openStock(c.ticker); }}>
              <span className="mono" style={{ fontWeight: 700, color: "var(--text-hi)", minWidth: 52 }}>{c.ticker}</span>
              <span style={{ fontSize: ".75rem", color: "var(--text-dim-solid)", flex: 1, marginLeft: 8 }}>${((c.marketCap as number) / 1e9).toFixed(1)}B</span>
              <span className={`mono ${cls(c.pctChange as number)}`} style={{ fontSize: ".82rem" }}>{sign(c.pctChange as number)}</span>
            </div>
          ))}

          <button className="btn primary" style={{ width: "100%", marginTop: 16 }} onClick={onClose}>Back to heatmap</button>
        </div>
      </div>
    </>
  );
}

/**
 * Says, once and app-wide, what every percentage on screen currently means.
 *
 * Outside regular hours the vendor rebases each quote on the LAST close, so the
 * "change" on every tile, row and table is the extended-hours move — not the
 * session move. MDB read +3.73% while its last regular session actually closed
 * DOWN 4.09%, and the tiny ±0.0x% figures across the dashboard were after-hours
 * drift rather than real day moves.
 *
 * One banner rather than a badge per row: the condition is a property of the
 * market clock, not of any ticker, so it is identical for every number on the
 * page. The stock header still carries its own precise tag, where the exact
 * regular close is worth naming.
 *
 * NOT shown on Movers. That board is a leaderboard for a COMPLETED session, so
 * outside regular hours it deliberately keeps that session's close and move
 * rather than the extended-hours print (see shownValues in screens/movers.tsx)
 * and marks the affected rows PM/AH itself. This banner would state the exact
 * opposite of what those rows are showing — and it was already untrue there for
 * the two weekly tabs, whose column is a 5-day move and not a move against the
 * last close.
 */
const NO_SESSION_NOTICE = ["/menu/movers"];

/*
function SessionNotice({ phase, pathname }: { phase: "open" | "pre" | "after" | "closed" | "unknown"; pathname: string }) {
  if (phase === "open" || phase === "unknown") return null;
  if (NO_SESSION_NOTICE.includes(pathname)) return null;
  const label =
    phase === "pre" ? "Pre-market" : phase === "after" ? "After hours" : "Market closed";
  return (
    <div
      role="note"
      style={{
        display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap",
        margin: "0 0 12px", padding: "7px 12px",
        background: "var(--surface-2)", border: "1px solid var(--border-soft)",
        borderRadius: "var(--r-sm)", fontSize: ".72rem", color: "var(--text-dim-solid)",
        lineHeight: 1.5,
      }}
    >
      <span className="pill" style={{ background: "var(--surface-3)", color: "var(--warn)", fontSize: ".62rem" }}>
        {label}
      </span>
      <span>
        Percentage changes shown are moves against the last close, so they
        reflect {phase === "pre" ? "pre-market" : phase === "after" ? "after-hours" : "extended-hours"} trading
        rather than the last full session.
      </span>
    </div>
  );
}
*/

const INDEX_BENCHMARKS: Record<string, { ticker: string; title: string; subtitle: string }> = {
  "S&P 500": { ticker: "SPY", title: "S&P 500 (SPY)", subtitle: "SPDR S&P 500 ETF Trust" },
  "SPX": { ticker: "SPY", title: "S&P 500 (SPY)", subtitle: "SPDR S&P 500 ETF Trust" },
  "Nasdaq": { ticker: "QQQ", title: "Nasdaq 100 (QQQ)", subtitle: "Invesco QQQ Trust" },
  "Nasdaq 100": { ticker: "QQQ", title: "Nasdaq 100 (QQQ)", subtitle: "Invesco QQQ Trust" },
  "NDX": { ticker: "QQQ", title: "Nasdaq 100 (QQQ)", subtitle: "Invesco QQQ Trust" },
  "Dow": { ticker: "DIA", title: "Dow Jones (DIA)", subtitle: "SPDR Dow Jones Industrial Average" },
  "Dow Jones": { ticker: "DIA", title: "Dow Jones (DIA)", subtitle: "SPDR Dow Jones Industrial Average" },
  "DJI": { ticker: "DIA", title: "Dow Jones (DIA)", subtitle: "SPDR Dow Jones Industrial Average" },
  "Russell 2000": { ticker: "IWM", title: "Russell 2000 (IWM)", subtitle: "iShares Russell 2000 ETF" },
  "RUT": { ticker: "IWM", title: "Russell 2000 (IWM)", subtitle: "iShares Russell 2000 ETF" },
  "VIX": { ticker: "VIXY", title: "VIX Volatility (VIXY)", subtitle: "ProShares VIX Short-Term Futures ETF" },
  "Gold": { ticker: "GLD", title: "Gold (GLD)", subtitle: "SPDR Gold Shares" },
  "GOLD": { ticker: "GLD", title: "Gold (GLD)", subtitle: "SPDR Gold Shares" },
  "WTI Crude": { ticker: "USO", title: "WTI Crude Oil (USO)", subtitle: "United States Oil Fund" },
  "Crude Oil": { ticker: "USO", title: "WTI Crude Oil (USO)", subtitle: "United States Oil Fund" },
  "WTI": { ticker: "USO", title: "WTI Crude Oil (USO)", subtitle: "United States Oil Fund" },
  "10Y Yield": { ticker: "TLT", title: "10Y Treasury (TLT)", subtitle: "iShares 20+ Year Treasury Bond ETF" },
  "US10Y": { ticker: "TLT", title: "10Y Treasury (TLT)", subtitle: "iShares 20+ Year Treasury Bond ETF" },
  "Bitcoin": { ticker: "IBIT", title: "Bitcoin (IBIT)", subtitle: "iShares Bitcoin Trust" },
  "BTC": { ticker: "IBIT", title: "Bitcoin (IBIT)", subtitle: "iShares Bitcoin Trust" },
  "Ethereum": { ticker: "ETHA", title: "Ethereum (ETHA)", subtitle: "iShares Ethereum Trust" },
  "ETH": { ticker: "ETHA", title: "Ethereum (ETHA)", subtitle: "iShares Ethereum Trust" },
  "Dollar (DXY)": { ticker: "UUP", title: "US Dollar Index (UUP)", subtitle: "Invesco DB US Dollar Index" },
  "DXY": { ticker: "UUP", title: "US Dollar Index (UUP)", subtitle: "Invesco DB US Dollar Index" },
};

// The mark in the index drawer header. These tiles have no company logo to fetch
// (the chart below tracks an ETF), so each gets a mark drawn here: the coin for
// crypto, a coin / drop for gold and oil, and a short colour badge for the
// indices (our own badges, not the index providers' logos).
type AssetKind =
  | "bitcoin" | "ethereum" | "gold" | "oil"
  | "sp500" | "nasdaq" | "dow" | "russell" | "vix" | "yield" | "dollar";

function assetKind(label: string): AssetKind | null {
  const l = label.toLowerCase();
  if (l.includes("bitcoin") || l === "btc") return "bitcoin";
  if (l.includes("ethereum") || l === "eth") return "ethereum";
  if (l.includes("s&p") || l === "spx") return "sp500";
  if (l.includes("nasdaq") || l === "ndx") return "nasdaq";
  if (l.includes("dow") || l === "dji") return "dow";
  if (l.includes("russell") || l === "rut") return "russell";
  if (l.includes("vix")) return "vix";
  if (l.includes("yield") || l === "us10y") return "yield";
  if (l.includes("crude") || l.includes("wti") || l.includes("oil")) return "oil";
  if (l.includes("gold")) return "gold";
  if (l.includes("dollar") || l.includes("dxy")) return "dollar";
  return null;
}

const INDEX_BADGES: Partial<Record<AssetKind, { bg: string; text: [string] | [string, string] }>> = {
  sp500: { bg: "#1D4ED8", text: ["S&P", "500"] },
  nasdaq: { bg: "#0284C7", text: ["NDX"] },
  dow: { bg: "#475569", text: ["DOW"] },
  russell: { bg: "#7C3AED", text: ["RUT"] },
  vix: { bg: "#DC2626", text: ["VIX"] },
  yield: { bg: "#0891B2", text: ["10Y"] },
  dollar: { bg: "#15803D", text: ["$"] },
};

function AssetMark({ kind, label }: { kind: AssetKind; label: string }) {
  const badge = INDEX_BADGES[kind];
  const font = { fontFamily: "var(--f-display), system-ui, sans-serif", fontWeight: 800 } as const;
  return (
    <svg className="sd-logo" viewBox="0 0 32 32" role="img" aria-label={label} style={{ background: "none" }}>
      {badge ? (
        <>
          <rect width="32" height="32" rx="8" fill={badge.bg} />
          {badge.text.length === 2 ? (
            <>
              <text x="16" y="14.5" textAnchor="middle" fontSize="10.5" fill="#fff" style={font}>{badge.text[0]}</text>
              <text x="16" y="25" textAnchor="middle" fontSize="9.5" fill="#fff" fillOpacity=".85" style={font}>{badge.text[1]}</text>
            </>
          ) : (
            <text x="16" y={badge.text[0] === "$" ? 22.5 : 20.5} textAnchor="middle" fontSize={badge.text[0] === "$" ? 18 : badge.text[0].length >= 3 ? 9.5 : 10.5} fill="#fff" style={font}>
              {badge.text[0]}
            </text>
          )}
        </>
      ) : kind === "gold" ? (
        <>
          <circle cx="16" cy="16" r="16" fill="#D4AF37" />
          <circle cx="16" cy="16" r="12.5" fill="none" stroke="#9A7B16" strokeWidth="1.2" />
          <text x="16" y="20.5" textAnchor="middle" fontSize="12" fill="#5C4300" style={font}>Au</text>
        </>
      ) : kind === "oil" ? (
        <>
          <rect width="32" height="32" rx="8" fill="#111827" />
          <path fill="#F59E0B" d="M16 5C16 5 8.5 13.5 8.5 19a7.5 7.5 0 0 0 15 0C23.5 13.5 16 5 16 5z" />
          <path fill="none" stroke="#fff" strokeOpacity=".6" strokeWidth="1.4" strokeLinecap="round" d="M12.4 19.4a3.8 3.8 0 0 0 2.8 3.6" />
        </>
      ) : kind === "bitcoin" ? (
        <>
          <circle cx="16" cy="16" r="16" fill="#F7931A" />
          <path
            fill="#fff"
            d="M23.189 14.02c.314-2.096-1.283-3.223-3.465-3.975l.708-2.84-1.728-.43-.69 2.765c-.454-.114-.92-.22-1.385-.326l.695-2.783L15.596 6l-.708 2.839c-.376-.086-.745-.17-1.104-.26l.002-.009-2.384-.595-.46 1.846s1.283.294 1.256.312c.7.175.826.638.805 1.006l-.806 3.235c.048.012.11.03.18.057l-.183-.045-1.13 4.532c-.086.212-.303.531-.793.41.018.025-1.256-.313-1.256-.313l-.858 1.978 2.25.561c.418.105.828.215 1.231.318l-.715 2.872 1.727.43.708-2.84c.472.127.93.245 1.378.357l-.706 2.828 1.728.43.715-2.866c2.948.558 5.164.333 6.097-2.333.752-2.146-.037-3.385-1.588-4.192 1.13-.26 1.98-1.003 2.207-2.538zm-3.95 5.538c-.533 2.147-4.148.986-5.32.695l.95-3.805c1.172.293 4.929.872 4.37 3.11zm.535-5.569c-.487 1.953-3.495.96-4.47.717l.86-3.45c.975.243 4.118.696 3.61 2.733z"
          />
        </>
      ) : (
        <>
          <circle cx="16" cy="16" r="16" fill="#627EEA" />
          <path fill="#fff" fillOpacity=".6" d="M16 5v8.9l7.5 3.3z" />
          <path fill="#fff" d="M16 5l-7.5 12.2 7.5-3.3z" />
          <path fill="#fff" fillOpacity=".6" d="M16 21.9V27l7.5-10.4z" />
          <path fill="#fff" d="M16 27v-5.1l-7.5-4.3z" />
          <path fill="#fff" fillOpacity=".2" d="M16 20.6l7.5-4.4-7.5-3.3z" />
          <path fill="#fff" fillOpacity=".6" d="M8.5 16.2l7.5 4.4v-7.7z" />
        </>
      )}
    </svg>
  );
}

// ---- Index drawer (openIndex) ----
function IndexDrawer({ idx, pulse: livePulse, sectorsLive, loading, phase, onClose, onOpenStock }: {
  idx: number | string; pulse: PulseItem[]; sectorsLive: SectorApiDoc[]; loading: boolean;
  phase: "open" | "pre" | "after" | "closed" | "unknown"; onClose: () => void;
  onOpenStock: (sym: string) => void;
}) {
  const x = typeof idx === "number"
    ? (livePulse[idx] ?? livePulse.find(p => p.label.toLowerCase() === String(idx).toLowerCase()))
    : livePulse.find(p => p.label.toLowerCase() === idx.toLowerCase() || p.id?.toLowerCase() === idx.toLowerCase());

  if (!x) return null;

  return (
    <IndexDrawerInner
      x={x}
      sectorsLive={sectorsLive}
      loading={loading}
      phase={phase}
      onClose={onClose}
      onOpenStock={onOpenStock}
    />
  );
}

function IndexDrawerInner({ x, sectorsLive, loading, phase, onClose, onOpenStock }: {
  x: PulseItem; sectorsLive: SectorApiDoc[]; loading: boolean;
  phase: "open" | "pre" | "after" | "closed" | "unknown"; onClose: () => void;
  onOpenStock: (sym: string) => void;
}) {
  const router = useRouter();
  const [tf, setTf] = useState<string>("3M");
  const [chartType, setChartType] = useState<"Candles" | "Hollow" | "Bars" | "Line" | "Area">("Candles");

  const dec = 2;
  const dollar = x.value - x.prevClose;

  const outsideRange =
    x.dayHigh != null && x.dayLow != null &&
    (x.value > x.dayHigh || x.value < x.dayLow);
  const priorSession = phase !== "open" && phase !== "unknown" ? true : outsideRange;
  const c = x.change >= 0 ? "up" : "down";
  const eq = ["S&P 500", "Nasdaq", "Dow", "Russell 2000"].includes(x.label);
  const sortedSectors = [...sectorsLive].sort((a, b) => b.pctChange - a.pctChange);
  const lead = sortedSectors.slice(0, 3);
  const lag = sortedSectors.slice(-3).reverse();
  const crypto = ["Bitcoin", "Ethereum"].includes(x.label);
  const sub = eq
    ? "Equity index"
    : x.label === "VIX"
      ? "Volatility index"
      : x.label.includes("Yield")
        ? "Treasury yield"
        : crypto
          ? "Cryptocurrency"
          : "Market benchmark";

  const benchmark = INDEX_BENCHMARKS[x.label] ?? (x.id ? INDEX_BENCHMARKS[x.id] : undefined);
  const chartTicker = x.proxyTicker || benchmark?.ticker || x.label;
  const chartTitle = benchmark?.title || `${x.label} (${chartTicker})`;
  const chartSubtitle = benchmark?.subtitle || `${chartTicker} Tracking Asset`;

  const { bars: realBars, loading: barsLoading } = useBackendBars(chartTicker, tf);

  const latestBarPx = realBars && realBars.length > 0 ? realBars[realBars.length - 1].c : undefined;
  const chartPx = latestBarPx ?? x.value;
  const firstBarPx = realBars && realBars.length > 0 ? realBars[0].o : undefined;
  const periodReturn = (latestBarPx != null && firstBarPx != null && firstBarPx > 0)
    ? ((latestBarPx - firstBarPx) / firstBarPx) * 100
    : null;

  return (
    <>
      <div className="scrim open" onClick={onClose} />
      <div className="side-drawer index-side-drawer">
        <div className="drawer-h" style={{ flexWrap: "wrap" }}>
          {assetKind(x.label) ? (
            <AssetMark kind={assetKind(x.label)!} label={x.label} />
          ) : (
            <div className="sd-logo" style={{ background: "linear-gradient(135deg,#14181B,#0E1013)", color: "var(--brand)" }}>
              {x.label[0]}
            </div>
          )}
          <div>
            <div style={{ fontSize: "1.2rem", fontWeight: 700, color: "var(--text-hi)", fontFamily: "var(--f-display)" }}>
              {x.label}
            </div>
            <div style={{ fontSize: ".78rem", color: "var(--text-dim-solid)" }}>
              {sub}
            </div>
          </div>
          {/* The price beside the name (it had a line of its own under the header). */}
          <div className="idx-head-px">
            <div className="mono" style={{ fontSize: "1.2rem", fontWeight: 700, color: "var(--text-hi)", lineHeight: 1.25 }}>
              {fmt(x.value, dec)}
            </div>
            <div className={c} style={{ fontSize: ".78rem", fontWeight: 600 }}>
              {arr(x.change)} {x.change >= 0 ? "+" : ""}{fmt(Math.abs(dollar), dec)} ({sign(x.change)})
            </div>
          </div>
          <button className="closebtn" onClick={onClose}>✕</button>
        </div>
        <div className="drawer-b">

          <div className="metric-grid">
            <div className="m"><div className="k">{priorSession ? "Session open" : "Open"}</div><div className="v">{fmt(x.open, dec)}</div></div>
            <div className="m"><div className="k">Prev close</div><div className="v">{fmt(x.prevClose, dec)}</div></div>
            <div className="m"><div className="k">{priorSession ? "Session high" : "Day high"}</div><div className="v">{x.dayHigh != null ? fmt(x.dayHigh, dec) : <NotAvailable />}</div></div>
            <div className="m"><div className="k">{priorSession ? "Session low" : "Day low"}</div><div className="v">{x.dayLow != null ? fmt(x.dayLow, dec) : <NotAvailable />}</div></div>
          </div>
          {priorSession && (
            <div style={{ marginTop: 8, fontSize: ".68rem", color: "var(--text-dim-solid)", lineHeight: 1.5 }}>
              Open, high and low are the last completed regular session. The
              price above is the latest {phase === "pre" ? "pre-market" : phase === "after" ? "after-hours" : "extended-hours"} print,
              so it can sit outside that range.
            </div>
          )}
          {eq && (
            <>
              {sortedSectors.length === 0 ? (
                <div style={{ marginTop: 16 }}><DataState loading={loading} label="No live sector performance data yet." /></div>
              ) : (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 16, marginTop: 16 }}>
                  <div>
                    <div className="ai-sec"><div className="h">Leading sectors today</div></div>
                    {lead.map(g => (
                      <div key={g.sector} className="minirow" style={{ cursor: "pointer" }} onClick={() => { onClose(); }}>
                        <span className="tkr" style={{ fontFamily: "var(--f-body)", fontWeight: 600, width: "auto" }}>{titleCaseLabel(g.sector)}</span>
                        <span className="mid" />
                        <span className="r up">{sign(g.pctChange)}</span>
                      </div>
                    ))}
                  </div>
                  <div>
                    <div className="ai-sec"><div className="h">Lagging sectors today</div></div>
                    {lag.map(g => (
                      <div key={g.sector} className="minirow" style={{ cursor: "pointer" }} onClick={() => { onClose(); }}>
                        <span className="tkr" style={{ fontFamily: "var(--f-body)", fontWeight: 600, width: "auto" }}>{titleCaseLabel(g.sector)}</span>
                        <span className="mid" />
                        <span className="r down">{sign(g.pctChange)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          {eq && (
            <button
              className="btn cta"
              style={{ width: "100%", marginTop: 14 }}
              onClick={() => {
                onClose();
                router.push(`/menu/heatmap?index=${encodeURIComponent(x.label)}`);
              }}
            >
              View market heatmap →
            </button>
          )}

          {/* Under redirection to heatmap: stock chart for each individual index/asset */}
          <div style={{ marginTop: 22, paddingTop: 18, borderTop: "1px solid var(--border)", paddingBottom: 16 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12, flexWrap: "wrap", gap: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <StockLogo sym={chartTicker} size={30} />
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <span style={{ fontSize: "1rem", fontWeight: 700, color: "var(--text-hi)", fontFamily: "var(--f-display)" }}>
                      {chartTitle}
                    </span>
                    <VendorTag v={["fmp", "polygon"]} />
                  </div>
                  <div style={{ fontSize: ".72rem", color: "var(--text-dim-solid)", marginTop: 1 }}>
                    {chartSubtitle} · Price Chart
                  </div>
                </div>
              </div>

              {/* Timeframe & Chart Type Selectors */}
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <ChartSelect value={tf} options={TF_OPTIONS} onChange={v => setTf(v)} title="Timeframe" />
                <ChartSelect value={chartType} options={CHART_TYPE_OPTIONS} onChange={v => setChartType(v as typeof chartType)} title="Chart type" />
              </div>
            </div>

            {/* Price & Period Performance Badge */}
            {latestBarPx != null && (
              <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginBottom: 10 }}>
                <span className="mono" style={{ fontSize: "1.25rem", fontWeight: 700, color: "var(--text-hi)" }}>
                  ${fmt(latestBarPx, 2)}
                </span>
                {periodReturn != null && (
                  <span className={`mono ${cls(periodReturn)}`} style={{ fontSize: ".8rem", fontWeight: 600 }}>
                    {arr(periodReturn)} {sign(periodReturn)} ({tf})
                  </span>
                )}
              </div>
            )}

            {/* Interactive CandleChart */}
            <div style={{ minHeight: 260 }}>
              {barsLoading && (!realBars || realBars.length < 2) ? (
                <DataState loading label={`Loading ${chartTicker} chart…`} height={240} />
              ) : (
                <CandleChart
                  sym={chartTicker}
                  tf={tf}
                  px={chartPx}
                  height={280}
                  chartType={chartType.toLowerCase()}
                  realBars={realBars}
                />
              )}
            </div>

            {/* Deep-link to the full stock page for the ticker this chart draws (IBIT for Bitcoin,
                SPY for the S&P 500, ...). It goes through the shell's goToStock, which saves the
                ticker and tells the Stock page to switch to it, the same path the search box
                uses. The old button navigated with a "ticker" query parameter that the Stock page never
                reads, so it opened on whichever stock was viewed last. */}
            <button
              className="btn"
              style={{
                width: "100%",
                marginTop: 14,
                fontSize: ".78rem",
                color: "var(--text-dim-solid)",
                background: "var(--surface-1)",
                border: "1px solid var(--border)",
              }}
              onClick={() => {
                onClose();
                onOpenStock(chartTicker);
              }}
            >
              Open {chartTicker} full analysis & technicals →
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

// ---- Mover Drawer — full stock page in a right-side sliding drawer ----
// function MoverModal({ sym, onClose }: { sym: string; onClose: () => void }) {
//   return (
//     <>
//       <div className="scrim" onClick={onClose} />
//       <div className="stock-side-drawer">
//         <div className="drawer-h" style={{ paddingTop: 14, paddingBottom: 14 }}>
//           {/* The company logo, as every ticker row draws it. */}
//           <StockLogo sym={sym} size={31} />
//           <div style={{ flex: 1 }}>
//             <div style={{ fontFamily: "var(--f-display)", fontWeight: 700, fontSize: "1rem", color: "var(--text-hi)" }}>
//               {sym} · Stock Details
//             </div>
//             <div style={{ fontSize: ".72rem", color: "var(--text-dim-solid)" }}>Full analysis · chart · technicals · peers</div>
//           </div>
//           <button className="closebtn" onClick={onClose}>✕</button>
//         </div>
//         <div className="drawer-b">
//           <StockScreenEmbed initialSym={sym} />
//         </div>
//       </div>
//     </>
//   );
// }

/**
 * The whole stock detail screen rendered INSIDE the centred popover, instead of
 * a summary plus an "Open full stock page" button that navigated away.
 *
 * Deliberately a separate drawer type from StockDrawer: this is wired only to
 * the dashboard's Most Searched cards (openStockDetail). Every other caller of
 * openStock still gets the compact StockDrawer summary, so click behaviour
 * elsewhere in the app is unchanged.
 *
 * `.drawer.wide` is the same centred popover shell as StockDrawer, just wider
 * and taller so the embedded screen's columns are not crushed. StockScreenEmbed
 * brings its own padding, hence `.drawer.wide .drawer-b{padding:0}` in iq.css.
 */
function StockDetailPopover({ sym, list, onNavigate, onClose }: {
  sym: string;
  /** Tickers to page through with the arrows — the list the popover was opened from. */
  list?: string[];
  onNavigate: (sym: string) => void;
  onClose: () => void;
}) {
  // Arrows step through the originating list. Disabled (not wrapped) at either
  // end, so the ends of a ranked list stay legible rather than silently looping.
  const idx  = list?.indexOf(sym) ?? -1;
  const prev = idx > 0 ? list![idx - 1] : null;
  const next = idx >= 0 && idx < (list?.length ?? 0) - 1 ? list![idx + 1] : null;

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div className="drawer open wide">
        {/* The company logo, as every ticker row draws it. */}
          {/* <StockLogo sym={sym} size={31} />
          <div style={{ flex: 1 }}>
            <div style={{ fontFamily: "var(--f-display)", fontWeight: 700, fontSize: "1rem", color: "var(--text-hi)" }}>
              {sym} · Stock Details
            </div>
            <div style={{ fontSize: ".72rem", color: "var(--text-dim-solid)" }}>Full analysis · chart · technicals · peers</div>
          </div> */}
          {/* .closebtn carries margin-left:auto; the group takes that over. */}
        <div
          className="drawer-h"
          style={{
            paddingTop: 14,
            paddingBottom: 14,
            display: "flex",
            alignItems: "center",
          }}
        >
          {/* Empty space on the left */}
          <div style={{ flex: 1 }} />

          {/* Navigation + close buttons on the right */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            {list && list.length > 1 && (
              <>
                <button
                  className="closebtn"
                  style={{ marginLeft: 0 }}
                  disabled={!prev}
                  title={prev ? `Previous · ${prev}` : "Start of list"}
                  aria-label={
                    prev ? `Show previous ticker, ${prev}` : "Start of list"
                  }
                  onClick={() => prev && onNavigate(prev)}
                >
                  ◀
                </button>

                <button
                  className="closebtn"
                  style={{ marginLeft: 0 }}
                  disabled={!next}
                  title={next ? `Next · ${next}` : "End of list"}
                  aria-label={
                    next ? `Show next ticker, ${next}` : "End of list"
                  }
                  onClick={() => next && onNavigate(next)}
                >
                  ▶
                </button>
              </>
            )}

            <button
              className="closebtn"
              style={{ marginLeft: 0 }}
              aria-label="Close"
              onClick={onClose}
            >
              ✕
            </button>
          </div>
        </div>
        <div className="drawer-b">
          <StockScreenEmbed initialSym={sym} />
        </div>
      </div>
    </>
  );
}

// ---- Fear & Greed drawer ----
function FearGreedDrawer({ onClose }: { onClose: () => void }) {
  const comps = [
    ["Market momentum", "Greed", 72], ["Stock price strength", "Greed", 66],
    ["Stock price breadth", "Neutral", 54], ["Put / call ratio", "Greed", 68],
    ["Market volatility (VIX)", "Calm", 60], ["Safe-haven demand", "Greed", 64],
    ["Junk-bond demand", "Greed", 58],
  ] as [string, string, number][];
  return (
    <>
      <div className="scrim open" onClick={onClose} />
      <div className="side-drawer">
        <div className="drawer-h">
          <div className="sd-logo" style={{ background: "linear-gradient(135deg,#1F7A46,#2A5B3D)", color: "#A7F3C0" }}>62</div>
          <div>
            <div style={{ fontSize: "1.2rem", fontWeight: 700, color: "var(--text-hi)", fontFamily: "var(--f-display)" }}>Fear &amp; Greed Index</div>
            <div style={{ fontSize: ".78rem", color: "var(--text-dim-solid)" }}>Composite sentiment · 7 inputs · updates continuously</div>
          </div>
          <button className="closebtn" onClick={onClose}>✕</button>
        </div>
        <div className="drawer-b">
          <div className="gauge-wrap" style={{ padding: "4px 0 10px" }}>
            <SemiGauge val={62} label="Greed" id="fg-drawer" />
          </div>
          <div className="ai-sec"><div className="h">History</div></div>
          <div className="metric-grid">
            <div className="m"><div className="k">Previous close</div><div className="v up">58 · Greed</div></div>
            <div className="m"><div className="k">1 week ago</div><div className="v">49 · Neutral</div></div>
            <div className="m"><div className="k">1 month ago</div><div className="v up">71 · Greed</div></div>
            <div className="m"><div className="k">1 year ago</div><div className="v down">39 · Fear</div></div>
          </div>
          <div className="ai-sec" style={{ marginTop: 16 }}><div className="h">Seven components</div></div>
          {comps.map(([label, rating, val]) => (
            <div key={label} style={{ margin: "9px 0" }}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: ".78rem", color: "var(--text)" }}>
                <span>{label}</span>
                <span style={{ color: val >= 60 ? "var(--up)" : val < 45 ? "var(--down)" : "var(--text-dim-solid)", fontWeight: 600 }}>{rating} · {val}</span>
              </div>
              <div style={{ height: 6, background: "var(--surface-3)", borderRadius: 4, marginTop: 4 }}>
                <i style={{ display: "block", height: "100%", width: val + "%", borderRadius: 4, background: val >= 60 ? "var(--up)" : val < 45 ? "var(--down)" : "var(--warn)" }} />
              </div>
            </div>
          ))}
          <div className="note" style={{ marginTop: 16 }}>
            <b style={{ color: "var(--text-hi)" }}>AI read:</b> Sentiment is in <b>Greed (62)</b> and rising vs last week (49). Risk appetite is healthy but not euphoric — a push above 75 (extreme greed) would be a contrarian caution flag.
          </div>
          <button className="btn primary" style={{ width: "100%", marginTop: 14 }} onClick={onClose}>Stay on Macro &amp; VIX</button>
        </div>
      </div>
    </>
  );
}

// Hidden for now: the panel was a placeholder with no assistant behind it (see git history to restore).
// // ---- Copilot panel ----
// // No LLM backend is wired up yet (no /api/copilot-style endpoint exists) —
// // this used to cycle 4 hardcoded replies regardless of what was typed while
// // claiming "Connected to your portfolio · live data". That's exactly the kind
// // of fabricated response this pass removes: it never leaves silent, but it
// // must say plainly that there's no real assistant behind it yet.
// type CopilotMsg = { role: "user" | "ai"; text: string };
// const NOT_AVAILABLE_REPLY = "AI Copilot isn't connected to a live assistant yet — there's no model wired up behind this panel. Use the screens directly for live data (Stock Detail, Screener, Dashboard, etc.).";

// function CopilotPanel({ onClose }: { onClose: () => void }) {
//   const [messages, setMessages] = useState<CopilotMsg[]>([
//     { role: "ai", text: "AI Copilot is a planned feature — no live assistant is connected yet. Your message won't be answered, but the rest of the app's data is real." },
//   ]);
//   const [input, setInput] = useState("");
//   const bodyRef = useRef<HTMLDivElement>(null);

//   function send(overrideText?: string) {
//     const txt = (overrideText ?? input).trim();
//     if (!txt) return;
//     setMessages(prev => [...prev, { role: "user", text: txt }, { role: "ai", text: NOT_AVAILABLE_REPLY }]);
//     setInput("");
//     setTimeout(() => { bodyRef.current?.scrollTo({ top: 9999, behavior: "smooth" }); }, 50);
//   }

//   const SUGGESTS = [
//     "Explain today's biggest mover",
//     "How's my portfolio positioned?",
//     "What's driving rates today?",
//   ];

//   return (
//     <div className="copilot">
//       <div className="copilot-head">
//         <div className="copilot-icon">✦</div>
//         <div>
//           <div className="copilot-title">Market Copilot</div>
//           <div className="copilot-sub">
//             <span className="dot" style={{ background: "var(--text-dim-solid)", width: 6, height: 6, borderRadius: "50%", display: "inline-block" }} />
//             Not connected — no live assistant yet
//           </div>
//         </div>
//         <button className="copilot-close" onClick={onClose}>✕</button>
//       </div>
//       <div className="copilot-body" ref={bodyRef}>
//         {/* Keyed by role+position+content rather than the bare index: the list
//             grows from the top as replies stream in, and an index key made React
//             reuse the previous message's DOM node for the new one. */}
//         {messages.map((m, i) => (
//           <div key={`${m.role}-${i}-${m.text.slice(0, 24)}`} className={`copilot-msg ${m.role}`}>
//             <div className="cm-text">{m.text}</div>
//           </div>
//         ))}
//       </div>
//       {messages.length === 1 && (
//         <div className="cop-suggest">
//           {SUGGESTS.map(s => (
//             <button key={s} onClick={() => send(s)}>{s}</button>
//           ))}
//         </div>
//       )}
//       <div className="copilot-inp">
//         <input
//           placeholder="Ask about markets, earnings, your portfolio…"
//           value={input}
//           onChange={e => setInput(e.target.value)}
//           onKeyDown={e => { if (e.key === "Enter") send(); }}
//           autoFocus
//         />
//         <button className="copilot-send" onClick={() => send()}>
//           <svg viewBox="0 0 24 24" width="16" fill="none">
//             <path d="M4 12l16-8-6 16-2-6-8-2z" fill="#fff" />
//           </svg>
//         </button>
//       </div>
//     </div>
//   );
// }


// The last theme write still in flight to /api/settings. Module-level so it
// survives the IQShell remount when switching between MC (/menu/*) and SI
// (/si): the new shell waits for it before reading settings back, otherwise
// a stale darkMode from the backend would flip the theme on every switch.
let pendingThemeWrite: Promise<unknown> | null = null;

function ContextualBanner({ ent }: { ent: ReturnType<typeof useEntitlements>["data"] }) {
  const kind = bannerKind(ent);
  if (!ent || !kind) return null;

  if (kind === "trial-canceling") {
    const tc = trialCountdown(ent.currentPeriodEnd);
    return (
      <div style={{ background: "rgba(234, 179, 8, 0.12)", borderBottom: "1px solid rgba(234, 179, 8, 0.28)", padding: "9px 20px", display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: ".82rem", color: "#fef08a", zIndex: 10 }}>
        <span data-testid="banner-trial-canceling">ℹ️ Your {ent.planName} free trial ends on {tc.endsAt || "the end of your trial"}. You have full access until then and will not be charged.</span>
        <Link href="/manage-plan" style={{ color: "#ffffff", fontWeight: 700, textDecoration: "underline", marginLeft: 12 }}>Resume plan</Link>
      </div>
    );
  }

  if (kind === "trial") {
    const tc = trialCountdown(ent.currentPeriodEnd);
    const endStr = tc.endsAt ? `${tc.endsAt} (${tc.left.toLowerCase()})` : "";
    return (
      <div style={{ background: "rgba(34, 197, 94, 0.12)", borderBottom: "1px solid rgba(34, 197, 94, 0.28)", padding: "9px 20px", display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: ".82rem", color: "#86efac", zIndex: 10 }}>
        <span data-testid="banner-trial">🎁 {ent.planName} free trial active{endStr ? ` until ${endStr}` : ""}. Nothing is charged until it ends; cancel before then and you pay nothing.</span>
        <Link href="/manage-plan" style={{ color: "#ffffff", fontWeight: 700, textDecoration: "underline", marginLeft: 12 }}>Manage plan</Link>
      </div>
    );
  }

  if (kind === "intro" && ent.introEndsAt) {
    const cd = trialCountdown(ent.introEndsAt);
    return (
      <div data-testid="banner-intro" style={{ background: "rgba(59, 130, 246, 0.12)", borderBottom: "1px solid rgba(59, 130, 246, 0.28)", padding: "9px 20px", display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: ".82rem", color: "#93c5fd", zIndex: 10 }}>
        <span>
          ⏱️ <b>Trial ends {cd.endsAt} · {cd.left}</b>
        </span>
        <Link href="/choose-plan" style={{ color: "#ffffff", fontWeight: 700, textDecoration: "underline", marginLeft: 12 }}>See our plans →</Link>
      </div>
    );
  }

  if (kind === "expired-intro") {
    return (
      <div data-testid="banner-expired-intro" style={{ background: "rgba(239, 68, 68, 0.12)", borderBottom: "1px solid rgba(239, 68, 68, 0.28)", padding: "9px 20px", display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: ".82rem", color: "#fca5a5", zIndex: 10 }}>
        <span>⚠️ Your trial period has ended. See our plans to subscribe.</span>
        <Link href="/choose-plan" style={{ color: "#ffffff", fontWeight: 700, textDecoration: "underline", marginLeft: 12 }}>See our plans →</Link>
      </div>
    );
  }

  return null;
}

// ---- Main IQ Shell ----
export function IQShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user } = useAppSelector(state => state.auth);
  const { data: ent } = useEntitlements();
  const isBillingRoute = pathname?.startsWith("/billing") || pathname?.startsWith("/manage-plan") || pathname?.startsWith("/refer-a-friend");
  const planRequired = !isBillingRoute && ent?.subscriptionsEnabled === true && !ent?.staff && ent?.planId === "none";

  // Same live merge Dashboard's Market Pulse widget uses — keeps the top
  // ticker strip and the index drawer it opens in sync with each other.
  // Backed by the backend's ticker-tape SSE broadcast, not a direct Firestore
  // listener — one shared upstream Polygon call for every connected browser.
  const { frame: tapeFrame } = useTapeStream();
  const liveIndices = tapeFrame ? tapeItemsToIndexDocs(tapeFrame.items) : [];
  const livePulse = pulseFromLive(liveIndices);

  // The top strip scrolls today's 20 biggest gainers then 20 biggest losers, from
  // the same /market-data/movers feed (and the same leveraged/inverse-ETF filter)
  // as the Movers screen. The index tape above still feeds the index drawer.
  // Polled once a minute: it is on every page, so a faster poll multiplies.
  const { data: tapeMovers } = useApiList<LiveMoverDoc>(planRequired ? null : "/market-data/movers", 60_000);
  const tickerStocks = useMemo(() => {
    const seen = new Set<string>();
    const rows = tapeMovers.filter(m => {
      const t = m.ticker?.trim().toUpperCase();
      if (!t || seen.has(t) || m.price == null || m.pctChange == null || isLeveragedProduct(m.name)) return false;
      seen.add(t);
      return true;
    });
    const top = (dir: "gainer" | "loser") => rows
      .filter(m => m.direction === dir)
      .sort((a, b) => (dir === "gainer" ? b.pctChange - a.pctChange : a.pctChange - b.pctChange))
      .slice(0, 20);
    return [...top("gainer"), ...top("loser")];
  }, [tapeMovers]);
  // Two copies, so the -50% scroll loops seamlessly.
  const tickerItems = [...tickerStocks, ...tickerStocks];

  // Shared live data for the shell-level drawers (stock/sector/earnings/index
  // quick-preview popups reachable from every screen via useIQActions()).
  // No plan → the full-page "Choose a plan" renders and no market data is requested.
  const { data: shellCompanies, loading: shellCompaniesLoading } = useApiList<CompanyDoc>(planRequired ? null : "/market-data/companies");
  const { data: shellSectors, loading: shellSectorsLoading } = useApiList<SectorApiDoc>(planRequired ? null : "/market-data/sectors");
  const { data: shellEarnings, loading: shellEarningsLoading } = useApiList<LiveEarningsDoc>(planRequired ? null : "/market-data/earnings");

  const [theme, setThemeState] = useState<"dark" | "light">(() => {
    if (typeof window === "undefined") return "dark";
    return (localStorage.getItem("iq-theme") as "dark" | "light") || "dark";
  });
  // Every theme change (MC toggle, SI toggle, Settings) goes through here so
  // localStorage and the backend always agree and MC/SI stay in sync.
  const themeTouchedRef = useRef(false);
  const setTheme = useCallback((next: "dark" | "light") => {
    themeTouchedRef.current = true;
    try { localStorage.setItem("iq-theme", next); } catch { /* storage unavailable */ }
    setThemeState(next);
    if (user?.uid) {
      const write = apiPatch("/api/settings", { darkMode: next === "dark" }).catch(() => {});
      pendingThemeWrite = write;
      void write.finally(() => { if (pendingThemeWrite === write) pendingThemeWrite = null; });
    }
  }, [user?.uid]);
  const [font, setFont] = useState<FontKey>(() => {
    if (typeof window === "undefined") return "dm-sans";
    return (localStorage.getItem("iq-font") as FontKey) || "dm-sans";
  });
  // Always the US Eastern session clock, regardless of the viewer's own
  // timezone — this label is hard-coded "ET" in the JSX below, so the value
  // itself must actually be ET (previously used the browser's local
  // timezone with no `timeZone` option, so a viewer in India saw IST labelled
  // "ET").
  const [navTime, setNavTime] = useState(() => {
    const d = new Date();
    const day = d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "America/New_York" });
    const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });
    return { day, time };
  });
  // GET /live/market-status (vendor session state), not the local ET-clock
  // computation — falls back to that computation internally on a fetch failure.
  const mkt = useBackendMarketStatus();

  useEffect(() => {
    const tick = () => {
      const d = new Date();
      setNavTime({
        day: d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "America/New_York" }),
        time: d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }),
      });
    };
    tick(); // correct any build-time (static-export) value right after hydration
    // On the minute boundary, so this clock changes together with the real time.
    return everyMinute(tick);
  }, []);

  // Hidden for now (see the CopilotPanel note above).
  // const [copilotOpen, setCopilotOpen] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [expandedChart, setExpandedChart] = useState<{ title: string; node: ReactNode } | null>(null);
  // Collapsed-rail tooltip. A CSS ::after cannot be used here: .rail sets
  // overflow-x:hidden (and overflow-y:auto forces the other axis to compute as
  // auto), so anything drawn to the right of an item is clipped. A fixed-position
  // element positioned from the hovered item's rect escapes that entirely.
  const [navTip, setNavTip] = useState<{ label: string; top: number } | null>(null);
  const [navCollapsed, setNavCollapsed] = useState(() => {
    if (typeof window === "undefined") return false;
    return localStorage.getItem("iq-nav-collapsed") === "1";
  });
  const [searchQ, setSearchQ] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  // One shared watchlists instance for the whole app (provided via context
  // below). The ⌘K search star opens the "which watchlist" picker; membership
  // is the union across every list, and any add/remove is reflected instantly
  // on the Watchlist screen (same state).
  const wl = useWatchlists();
  const searchStarred = new Set(wl.watchlists.flatMap(w => w.tickers));
  const [wlPicker, setWlPicker] = useState<{ sym: string; x: number; y: number } | null>(null);
  function openSearchStar(sym: string, e: React.MouseEvent) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setWlPicker({ sym, x: r.right - 250, y: r.bottom });
  }

  // Open the Search (stock) page for a ticker. Persist it (for a fresh mount),
  // broadcast it (so an already-mounted StockScreen switches immediately), then
  // navigate. Used by both the search Enter key and clicking a result.
  function goToStock(sym: string) {
    const s = sym.trim().toUpperCase();
    if (!s) return;

    logSearchedTicker(s);

    if (typeof window !== "undefined") {
      localStorage.setItem("iq-stock", s);
      window.dispatchEvent(
        new CustomEvent("iq-stock-change", { detail: s })
      );
    }

    // Keep the main sidebar open when viewing a stock.
    setNavCollapsed(false);
    localStorage.setItem("iq-nav-collapsed", "0");

    setSearchOpen(false);
    setSearchQ("");
    router.push("/menu/stock");
  }
  // Live top-by-market-cap companies, used both as the "quick access" list
  // shown before the user types and as a name-match augmentation once they
  // do — useTickerSearch's full ~10,000-ticker universe only matches by
  // ticker prefix, so a company-name search (e.g. "apple") needs this.
  const tickerSearchResults = useTickerSearch(searchQ);
  // Matching and ranking are shared with the admin console's ticker picker.
  const searchMatches = searchMatchesFor(searchQ, tickerSearchResults, shellCompanies);
  // On-demand quote enrichment: /live/search returns only ticker+name (its
  // in-memory universe carries no quote), so searched tickers arrive with a
  // null price. Fetch live quotes for the visible matches and overlay
  // price/pctChange so the search row can show them next to the ticker.
  // Live quotes for the visible search matches — polled every 30s while the
  // dropdown is open, so searched tickers show a LIVE price (the /live/search
  // universe carries no quote), matching watchlist/portfolio.
  const enrichSyms = searchMatches.slice(0, 12).map(m => m.sym).slice(0, 25).join(",");
  // NOTE: deliberately NOT the shared useLiveQuotes poll — this runs in IQShell,
  // which is the component that RENDERS LiveQuotesProvider, so it sits outside
  // its own context and would silently read an empty map. /live/quotes now
  // serves the same shared server-side cache anyway, so the dropdown shows the
  // same numbers as every other surface; only its poll phase is independent.
  const searchQuotesPath = searchOpen && enrichSyms ? `/live/quotes?tickers=${encodeURIComponent(enrichSyms)}` : null;
  // Outside regular hours `price` is the official 4:00 PM close and the
  // extended trade comes separately (backend quoteRow) — shown on its own line.
  type SearchExt = { session: "pre-market" | "after-hours"; price: number; pctChange: number; at: number | null };
  const { data: liveSearchQuotes } = useApiResource<Array<{ ticker: string; price: number | null; pctChange: number | null; extended?: SearchExt | null }>>(searchQuotesPath, 30000);
  const quoteMap = new Map((liveSearchQuotes ?? []).map(q => [q.ticker.toUpperCase(), { price: q.price, pctChange: q.pctChange, extended: q.extended ?? null }]));
  const displayMatches: Array<(typeof searchMatches)[number] & { extended?: SearchExt | null }> = searchMatches.map(m => {
    const q = quoteMap.get(m.sym);
    return q ? { ...m, price: q.price ?? m.price, pctChange: q.pctChange ?? m.pctChange, extended: q.extended } : m;
  });
  const cmdRef = useRef<HTMLDivElement>(null);
  const railRef = useRef<HTMLElement>(null);
  const [drawer, setDrawer] = useState<
    | { type: "stock"; sym: string; context?: StockDrawerContext }
    // | { type: "mover-modal"; sym: string }
    | { type: "stock-detail"; sym: string; list?: string[] }
    | { type: "earnings"; sym: string; list?: string[] }
    | { type: "sector"; name: string }
    | { type: "index"; idx: number | string }
    | { type: "feargreed" }
    | null
  >(null);

  // Overlay scrollbars. The thumb is transparent at rest (see iq.css) and CSS
  // :hover covers the common case, but a trackpad or keyboard scroll can happen
  // with the pointer nowhere near the scroller — this flips the thumb on for a
  // beat whenever anything actually scrolls. Capture phase is required: `scroll`
  // does not bubble, so a listener on document only sees it on the way down.
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const onScroll = () => {
      const root = document.querySelector(".iq-root");
      if (!root) return;
      root.classList.add("is-scrolling");
      if (t) clearTimeout(t);
      t = setTimeout(() => root.classList.remove("is-scrolling"), 800);
    };
    document.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("scroll", onScroll, true);
      if (t) clearTimeout(t);
    };
  }, []);

  // Load saved theme + font from the backend on mount
  useEffect(() => {
    if (!user?.uid) return;
    void (async () => {
      try {
        if (pendingThemeWrite) await pendingThemeWrite;
        const data = await apiGet<{ darkMode?: boolean; font?: string }>("/api/settings");
        // Skip if the user toggled while this was loading — their choice wins.
        if (typeof data.darkMode === "boolean" && !themeTouchedRef.current) {
          const resolved = data.darkMode ? "dark" : "light";
          localStorage.setItem("iq-theme", resolved);
          setThemeState(resolved);
        }
        if (typeof data.font === "string") {
          localStorage.setItem("iq-font", data.font);
          setFont(data.font as FontKey);
        }
      } catch { /* keep defaults on error */ }
    })();
  }, [user?.uid]);

  // Close search dropdown when clicking outside
  useEffect(() => {
    function handleCmdOutside(e: MouseEvent) {
      if (cmdRef.current && !cmdRef.current.contains(e.target as Node)) {
        setSearchOpen(false);
        setSearchQ("");
      }
    }
    if (searchOpen) document.addEventListener("mousedown", handleCmdOutside);
    return () => document.removeEventListener("mousedown", handleCmdOutside);
  }, [searchOpen]);

  // Close mobile nav on route change
  useEffect(() => { setNavOpen(false); }, [pathname]);

  // Auto-collapse the left rail on the stock/search detail page (slug "stock",
  // route /menu/stock) so the ticker view gets the full width. goToStock() routes
  // here on search, so searching a ticker collapses the rail too; landing on the
  // page with a ticker already loaded collapses it as well. Navigating anywhere
  // else restores the user's manual rail preference. setNavCollapsed(true) here
  // is transient — it does NOT write localStorage, so the manual toggle's saved
  // preference is preserved and re-applied on exit.
  useEffect(() => {
    if (typeof window !== "undefined") {
      const saved = localStorage.getItem("iq-nav-collapsed");
      setNavCollapsed(saved === "1");
    }
  }, [pathname]);

  // Persist rail scroll position across page navigations
  useEffect(() => {
    const rail = railRef.current;
    if (!rail) return;
    const saved = sessionStorage.getItem("iq-rail-scroll");
    if (saved) rail.scrollTop = parseInt(saved, 10);
    function onScroll() { sessionStorage.setItem("iq-rail-scroll", String(rail!.scrollTop)); }
    rail.addEventListener("scroll", onScroll, { passive: true });
    return () => rail.removeEventListener("scroll", onScroll);
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    function handler(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") { e.preventDefault(); setSearchOpen(true); (document.querySelector(".cmd-input") as HTMLInputElement)?.focus(); }
      if (e.key === "Escape") { setSearchOpen(false); setSearchQ(""); setDrawer(null); setNavOpen(false); }
    }
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, []);

  // Action context
  const actions: IQActions = {
    openStock: useCallback((sym, context) => setDrawer({ type: "stock", sym, context }), []),
    openMoverModal: useCallback((sym) => setDrawer({ type: "stock-detail", sym }),[]),
    openStockDetail: useCallback((sym, list) => setDrawer({ type: "stock-detail", sym, list }), []),
    openStockFull: useCallback((sym) => {
      const s = sym.trim().toUpperCase();
      if (!s) return;

      if (typeof window !== "undefined") {
        localStorage.setItem("iq-stock", s);
        window.dispatchEvent(
          new CustomEvent("iq-stock-change", {
            detail: s,
          }),
        );
      }

      router.push("/menu/stock");
    }, [router]),
    openEarnings: useCallback((sym, list) => setDrawer({ type: "earnings", sym, list }), []),
    openSector: useCallback((name) => setDrawer({ type: "sector", name }), []),
    openIndex: useCallback((idx) => setDrawer({ type: "index", idx }), []),
    openFearGreed: useCallback(() => setDrawer({ type: "feargreed" }), []),
    openChart: useCallback((title: string, node: ReactNode) => setExpandedChart({ title, node }), []),
    // setCopilot: setCopilotOpen,   // panel hidden
    setCopilot: () => {},
    theme,
    setTheme,
    font,
    setFont,
  };

  const isSiPage = pathname?.startsWith("/si");
  // Strategy Lab is a full-screen module like SI (its own header, no MC chrome).
  const isSlPage = pathname === "/sl" || pathname?.startsWith("/sl/");
  // Money Flow is a full-screen module like SI (its own header, no MC chrome).
  const isMfPage = pathname === "/money-flow" || pathname?.startsWith("/money-flow/");
  // Alpha Signals is a full-screen module like Strategy Lab (its own header, no MC chrome).
  const isAsPage = pathname === "/alpha-signals" || pathname?.startsWith("/alpha-signals/");

  return (
    <AuthGuard>
      <IQActionsContext.Provider value={actions}>
       <WatchlistsContext.Provider value={wl}>
        <LiveQuotesProvider>
         <SIProvider>
          <div className="iq-root" data-theme={theme} data-font={font}>
            <SISweepOverlay />
            {isAsPage ? (
              <main
                style={{ height: "100vh", overflowY: "auto", overflowX: "hidden", background: "var(--bg)", width: "100%" }}
                className="as-main-scroll"
              >
                {ent?.status === "INTRO" && <ContextualBanner ent={ent} />}
                {children}
              </main>
            ) : isSlPage ? (
              <main
                style={{ height: "100vh", overflowY: "auto", overflowX: "hidden", background: "var(--th-08090a, #08090a)", width: "100%" }}
                className="sl-main-scroll"
              >
                {ent?.status === "INTRO" && <ContextualBanner ent={ent} />}
                {children}
              </main>
            ) : isSiPage ? (
              <main
                style={{
                  height: "100vh",
                  overflowY: "auto",
                  overflowX: "hidden",
                  background: "#080b10",
                  width: "100%",
                }}
                className="si-main-scroll"
              >
                {ent?.status === "INTRO" && <ContextualBanner ent={ent} />}
                <style>{`
                  .si-main-scroll::-webkit-scrollbar {
                    width: 8px !important;
                  }
                  .si-main-scroll::-webkit-scrollbar-track {
                    background: #080b10 !important;
                  }
                  .si-main-scroll::-webkit-scrollbar-thumb {
                    background: #2a3a4a !important;
                    border-radius: 4px !important;
                  }
                  .si-main-scroll::-webkit-scrollbar-thumb:hover {
                    background: #5980a6 !important;
                  }
                `}</style>
                {children}
              </main>
            ) : isMfPage ? (
              <main
                style={{
                  height: "100vh",
                  overflowY: "auto",
                  overflowX: "hidden",
                  background: "var(--th-08090a, #08090a)",
                  width: "100%",
                }}
                className="mf-main-scroll"
              >
                {ent?.status === "INTRO" && <ContextualBanner ent={ent} />}
                <style>{`
                  .mf-main-scroll::-webkit-scrollbar {
                    width: 8px !important;
                  }
                  .mf-main-scroll::-webkit-scrollbar-track {
                    background: #08090a !important;
                  }
                  .mf-main-scroll::-webkit-scrollbar-thumb {
                    background: #233038 !important;
                    border-radius: 4px !important;
                  }
                  .mf-main-scroll::-webkit-scrollbar-thumb:hover {
                    background: #e0bb5e !important;
                  }
                `}</style>
                {children}
              </main>
            ) : (
              <div className={`app${navCollapsed ? " nav-collapsed" : ""}`}>
                {/* Brand cell */}
            <div className="brandcell">
              <div className="brand-top">
                <BrandLogo height={28} />
              </div>
            </div>

            {/* Topbar */}
            <div className="topbar">
              {/* Mobile hamburger — hidden on desktop via CSS */}
              <button className="mob-ham" onClick={() => setNavOpen(o => !o)} aria-label="Open navigation">
                <svg viewBox="0 0 24 24" width="18" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                  <path d="M3 7h18M3 12h18M3 17h18" />
                </svg>
              </button>
              {/* Mobile brand — hidden on desktop via CSS */}
              <div className="mob-brand">
                <BrandLogo height={22} />
              </div>
              {/* Ticker tape lives in the top row; search + module switcher moved to the sub-bar below. */}
              <div className="ticker">
                {/* ~3.2 s per tile keeps the old scroll speed however many tiles there are. */}
                <div className="ticker-track" style={{ animationDuration: `${Math.max(35, tickerStocks.length * 3.2)}s` }}>
                  {tickerItems.map((x, i) => (
                    <div key={`${x.ticker}-${i}`} className="tk" role="button" tabIndex={0}
                      style={{ cursor: "pointer" }}
                      title={x.name ? `${x.name} — open ${x.ticker}` : `Open ${x.ticker}`}
                      onClick={() => setDrawer({ type: "stock", sym: x.ticker })}
                      onKeyDown={e => { if (e.key === "Enter") setDrawer({ type: "stock", sym: x.ticker }); }}>
                      <span className="lbl">{x.ticker}</span>
                      <span className="val">{fmt(x.price, 2)}</span>
                      <span className={`chg ${cls(x.pctChange)}`}>{arr(x.pctChange)} {Math.abs(x.pctChange).toFixed(2)}%</span>
                    </div>
                  ))}
                </div>
              </div>
              {/* Session ET clock — sits immediately to the right of the search box. */}
              <div className="topbar-clock">
                {navTime.day} · <span style={{ color: "var(--text-hi)", fontWeight: 700 }}>{navTime.time} ET</span>
              </div>
              <div className={`statuspill${mkt.phase === "open" ? "" : mkt.phase === "closed" ? " mkt-closed" : " mkt-ext"}`}>
                <div className="dot" />
                {mkt.label}
              </div>
              <button
                className="iconbtn"
                title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
                onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
              >
                {theme === "dark"
                  ? <svg viewBox="0 0 24 24" width={16} height={16} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>
                  : <svg viewBox="0 0 24 24" width={16} height={16} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>}
              </button>
              {/* AI Copilot button: hidden for now, no assistant is connected behind it.
              <button className={`iconbtn${copilotOpen ? " ai-active" : ""}`} title="AI Copilot"
                onClick={() => setCopilotOpen(o => !o)}>
                ✦
              </button>
              */}
              {/* Bell sits immediately left of the profile avatar. */}
              <NotificationBell />
              <ProfileMenu />
            </div>

            {/* Resources — sits under the logo, left of the search box */}
            <div className="resbar">
              <a className="resbar-link" href="https://marketcatalyst.ai/posts" target="_blank" rel="noopener noreferrer">
                <svg viewBox="0 0 24 24" width={16} height={16} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5z" />
                  <path d="M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5" />
                </svg>
                <span>Resources</span>
              </a>
            </div>

            {/* Sub-bar: search + module switcher */}
            <div className="subbar">
              <div className="cmd-wrap" ref={cmdRef}>
                <div className={`cmd${searchOpen ? " cmd-active" : ""}`}>
                  <span className="palette-icon">⌕</span>
                  {/* Phones draw the magnifier as an SVG (the ⌕ glyph sits low and small); hidden elsewhere. */}
                  <svg className="palette-icon-svg" viewBox="0 0 24 24" width={18} height={18} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                    <circle cx="11" cy="11" r="7" />
                    <path d="M20 20l-3.5-3.5" />
                  </svg>
                  <input
                    className="cmd-input"
                    placeholder="Search tickers and stocks…"
                    value={searchQ}
                    onFocus={() => setSearchOpen(true)}
                    onChange={e => { setSearchQ(e.target.value); setSearchOpen(true); }}
                    onKeyDown={e => {
                      if (e.key === "Escape") { setSearchOpen(false); setSearchQ(""); }
                      if (e.key === "Enter") {
                        // Use the top match, or fall back to the raw typed ticker
                        // (the stock page fetches any symbol on demand), so pressing
                        // Enter always opens the Search page.
                        goToStock(displayMatches[0]?.sym ?? searchQ);
                      }
                    }}
                  />
                  {searchQ && <button className="cmd-clear" onClick={() => { setSearchQ(""); setSearchOpen(false); }}>✕</button>}
                </div>
                {searchOpen && (
                  <div className="cmd-dropdown">
                    {displayMatches.length > 0 && (
                      <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 6, padding: "6px 12px 2px", fontSize: ".6rem", color: "var(--text-dim-solid)", textTransform: "uppercase", letterSpacing: ".04em" }}>
                        Tickers <VendorTag v={["fmp", "polygon"]} />
                      </div>
                    )}
                    {displayMatches.map(m => (
                      <div key={m.sym} className="palette-item"
                        onMouseDown={e => e.preventDefault()}
                        onClick={() => goToStock(m.sym)}
                      >
                        <div className="palette-item-icon" style={{ color: "var(--brand-2)", fontWeight: 700, fontFamily: "var(--f-mono)" }}>{m.sym[0]}</div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
                            <div className="palette-item-label">{m.sym}</div>
                            {m.price != null && (
                              <div style={{ display: "flex", alignItems: "baseline", gap: 6 }}>
                                <span className="mono" style={{ fontSize: ".78rem", color: "var(--text-hi)" }}>{fmt(m.price)}</span>
                                {m.pctChange != null && <span className={`mono ${cls(m.pctChange)}`} style={{ fontSize: ".72rem" }}>{sign(m.pctChange)}</span>}
                              </div>
                            )}
                          </div>
                          {m.extended && (
                            <div className="mono" style={{ fontSize: ".68rem", color: "var(--text-dim-solid)" }}
                              title="The official 4:00 PM close is shown above; this is the latest extended-hours trade.">
                              {m.extended.session === "pre-market" ? "Pre-market" : "After hours"} {fmt(m.extended.price)}{" "}
                              <span className={cls(m.extended.pctChange)}>{sign(m.extended.pctChange)}</span>
                              {m.extended.at != null && <> · {new Date(m.extended.at).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" })} ET</>}
                            </div>
                          )}
                          <div className="palette-item-sub">{m.name ?? "Stock"} · click to open</div>
                        </div>
                        <button
                          title={searchStarred.has(m.sym) ? "Edit watchlists" : "Add to a watchlist"}
                          onMouseDown={e => e.preventDefault()}
                          onClick={e => { e.stopPropagation(); openSearchStar(m.sym, e); }}
                          style={{ background: "none", border: "none", cursor: "pointer", fontSize: "1rem", color: searchStarred.has(m.sym) ? "var(--warn)" : "var(--text-dim-solid)", padding: "0 4px" }}>
                          {searchStarred.has(m.sym) ? "★" : "☆"}
                        </button>
                      </div>
                    ))}
                    {searchQ && displayMatches.length === 0 && (
                      <div style={{ padding: "12px 15px", color: "var(--text-dim-solid)", fontSize: "0.8125rem" }}>No results for &ldquo;{searchQ}&rdquo;</div>
                    )}
                  </div>
                )}
              </div>

              {/* Integrated Centered Switcher */}
              <div className="subbar-switch" style={{ flex: "none", display: "flex", alignItems: "center" }}>
                <ModuleSwitcher />
              </div>
            </div>

            {/* Floating rail toggle — sits on the sidebar edge, mid-height */}
          <button
            className="nav-float-toggle"
            onClick={() => setNavCollapsed(c => { const next = !c; localStorage.setItem("iq-nav-collapsed", next ? "1" : "0"); return next; })}
            aria-label={navCollapsed ? "Expand navigation" : "Collapse navigation"}
            title={navCollapsed ? "Expand navigation" : "Collapse navigation"}
          >
            <svg viewBox="0 0 24 24" width={14} height={14} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M15 6l-6 6 6 6" />
            </svg>
          </button>

            {/* Mobile nav scrim — inside .app so it shares .app's stacking context with the rail */}
            {navOpen && <div className="mob-nav-scrim" onClick={() => setNavOpen(false)} />}

            {/* Rail / Sidebar */}
            <nav ref={railRef} className={`rail${navOpen ? " mob-open" : ""}`}>
              {/* Mobile rail header — hidden on desktop via CSS */}
              <div className="mob-rail-head">
                <BrandLogo height={22} />
                <button className="mob-nav-close" onClick={() => setNavOpen(false)} aria-label="Close navigation">✕</button>
              </div>
              {NAV_GROUPS.map(group => {
                const items = navItemsByGroup[group];
                // Sections always render expanded — no accordion, nothing to toggle.
                // When the rail is icon-only there is no room for a section header,
                // so it's skipped and every item renders under the icon-only rail.
                return (
                  <div key={group} className="nav-sec open">
                    {!navCollapsed && (
                      <div className="sec-lbl">
                        <span className="sec-name">{group}</span>
                      </div>
                    )}
                    {items.map(item => {
                    const href = slugToHref(item.slug);
                    const isActive = pathname === href;
                    return (
                      <Link
                          key={item.slug}
                          href={href}
                          className={`navitem${isActive ? " active" : ""}`}
                          onClick={() => {
                            if (item.slug === "ai-infrastructure") {
                              window.dispatchEvent(new Event("ai-corner-home"));
                            }
                            if (item.slug === "etf-corner") {
                              window.dispatchEvent(new Event("etf-corner-home"));
                            }
                          }}
                          onMouseEnter={e => {
                            if (!navCollapsed) return;
                            const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                            setNavTip({ label: item.label, top: r.top + r.height / 2 });
                          }}
                          onMouseLeave={() => setNavTip(null)}
                        >
                        <div className="nicon"><NavIcon slug={item.slug} /></div>
                        <span className="nav-label">{item.label}</span>
                        {item.badge && <span className="nav-tag">{item.badge}</span>}
                      </Link>
                    );
                  })}
                  </div>
                );
              })}

            </nav>

            {/* Rendered outside .rail so overflow-x:hidden cannot clip it. */}
            {navCollapsed && navTip && (
              <div className="nav-tip" style={{ top: navTip.top }}>{navTip.label}</div>
            )}

            {/* Main content */}
            <main className="main">
              <ContextualBanner ent={ent} />
              <WelcomeFeedbackModals />
              {/* <SessionNotice phase={tapeFrame?.marketPhase ?? "unknown"} pathname={pathname} /> */}
              {children}
              <footer className="disclaimer-bar">
                <span className="disclaimer-text">
                  MarketCatalyst LLC is not a registered investment advisor and does not manage client assets. Information and tools on this platform are for informational and educational purposes only and do not constitute investment advice. MarketCatalyst is a data provider, not a stock-picks or alert service. Trading stocks and options carries risk — consult your own financial advisor.
                </span>
                {/* Blogs and FAQs live on the marketing site, which is a
                    separate origin from this app — so these are absolute links
                    that open in a new tab rather than router navigations, and a
                    signed-in reader keeps their session here. */}
                <nav className="disclaimer-links">
                  <a href="https://marketcatalyst.ai/posts" target="_blank" rel="noopener noreferrer">Resources</a>
                  <a href="https://marketcatalyst.ai/faqs" target="_blank" rel="noopener noreferrer">FAQs</a>
                </nav>
              </footer>
            </main>
          </div>
          )}

          {/* Drawers */}
          {drawer?.type === "stock" && (
            <StockDrawer sym={drawer.sym} context={drawer.context} companies={shellCompanies} sectorsLive={shellSectors} loading={shellCompaniesLoading} onClose={() => setDrawer(null)} />
          )}
          {/* {drawer?.type === "mover-modal" && (
            <MoverModal key={drawer.sym} sym={drawer.sym} onClose={() => setDrawer(null)} />
          )} */}
          {drawer?.type === "stock-detail" && (
            <StockDetailPopover key={drawer.sym} sym={drawer.sym} list={drawer.list}
              onNavigate={(s) => setDrawer({ type: "stock-detail", sym: s, list: drawer.list })}
              onClose={() => setDrawer(null)} />
          )}
          {drawer?.type === "earnings" && (
            <EarningsDrawer key={drawer.sym} sym={drawer.sym} list={drawer.list} liveEarnings={shellEarnings} loading={shellEarningsLoading}
              onNavigate={(s) => setDrawer({ type: "earnings", sym: s, list: drawer.list })}
              onClose={() => setDrawer(null)} />
          )}
          {drawer?.type === "sector" && (
            <SectorDrawer name={drawer.name} companies={shellCompanies} sectorsLive={shellSectors} loading={shellCompaniesLoading} onClose={() => setDrawer(null)} />
          )}
          {drawer?.type === "index" && (
            <IndexDrawer idx={drawer.idx} pulse={livePulse} sectorsLive={shellSectors} loading={shellSectorsLoading} phase={tapeFrame?.marketPhase ?? "unknown"} onClose={() => setDrawer(null)} onOpenStock={goToStock} />
          )}
          {drawer?.type === "feargreed" && (
            <FearGreedDrawer onClose={() => setDrawer(null)} />
          )}


          {/* Copilot panel: hidden for now.
          {copilotOpen && <CopilotPanel onClose={() => setCopilotOpen(false)} />}
          */}

          {/* Chart expand modal */}
          {expandedChart && (
            <div className="chart-modal-overlay" onClick={() => setExpandedChart(null)}>
              <div className="chart-modal" onClick={e => e.stopPropagation()}>
                <div className="chart-modal-head">
                  <h3>{expandedChart.title}</h3>
                  <button className="chart-modal-close" onClick={() => setExpandedChart(null)}>
                    <svg viewBox="0 0 24 24" width={14} height={14} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M8 3v5H3M21 8h-5V3M16 21v-5h5M3 16h5v5" />
                    </svg>
                  </button>
                </div>
                <div className="chart-modal-body">
                  {expandedChart.node}
                </div>
              </div>
            </div>
          )}

          {wlPicker && (
            <WatchlistPicker
              sym={wlPicker.sym}
              watchlists={wl.watchlists}
              onAdd={id => wl.addTicker(id, wlPicker.sym)}
              tickerLimit={wl.tickerLimit}
              onRemove={id => wl.removeTicker(id, wlPicker.sym)}
              onCreate={name => wl.createList(name)}
              onClose={() => setWlPicker(null)}
              anchor={{ x: wlPicker.x, y: wlPicker.y }}
            />
          )}
        </div>
         </SIProvider>
        </LiveQuotesProvider>
       </WatchlistsContext.Provider>
      </IQActionsContext.Provider>
    </AuthGuard>
  );
}
