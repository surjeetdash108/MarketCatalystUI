"use client";

import { useEffect, useMemo, useState } from "react";
import { DataState, VendorTag, formatUsDate } from "./utils";
import { useApiList } from "./hooks/useApiList";
import { apiGet } from "./backend";
import { useWatchlistsContext } from "./hooks/useWatchlists";
import type { AnalystConsensusDoc, AnalystRatingChange, CompanyDoc } from "./types";
import { buildAnalystActions, type FirmStat, type ProcessedAction } from "./analyst-actions-engine";
import { latestFirmTargets, trendLine, trendWindow, type FirmTarget, type TrendWindow } from "./analyst-trend";

type SortKey = "date" | "firm" | "act" | "to" | "pt" | "up" | "score";
const PAGE_SIZE = 20;
/**
 * Calls older than this are hidden until "Show older" is clicked. FMP's full
 * history reaches back to 2012; rows from firms that left coverage years ago
 * (HOFT / Sidoti 2018–2020) read as current and cannot be checked against
 * today's public feeds.
 */
const RECENT_MONTHS = 12;
const COLS = "minmax(95px,.7fr) minmax(150px,1.3fr) minmax(100px,.8fr) minmax(150px,1.2fr) minmax(120px,.9fr) minmax(90px,.7fr) minmax(100px,.9fr)";

/**
 * The stock's own rows from the Analyst Actions screen's "All Actions" table —
 * same calls, same action labels, same % to target and Signal Score, built by
 * the shared analyst-actions-engine from the stock's FMP rating history.
 */
export function StockAnalystActionsView({
  symbol,
  consensusDocs,
  companies,
  livePrice,
  loading,
}: {
  symbol: string;
  consensusDocs: AnalystConsensusDoc[];
  companies: CompanyDoc[];
  livePrice: number | null;
  loading: boolean;
}) {
  const sym = symbol.trim().toUpperCase();
  const { data: firmStatsList } = useApiList<FirmStat>("/market-data/analyst-firm-stats");
  const firmStatsByKey = useMemo(() => new Map(firmStatsList.map((f) => [f.firmKey, f] as const)), [firmStatsList]);

  // Fetch complete rating change history for this stock from FMP grades
  const { data: fullHistory, loading: historyLoading } = useApiList<AnalystRatingChange>(
    sym ? `/market-data/analyst-history?ticker=${encodeURIComponent(sym)}` : null
  );

  const [holdings, setHoldings] = useState<Set<string>>(new Set());
  useEffect(() => {
    apiGet<{ holdings: Array<{ ticker: string }> }>("/api/portfolio")
      .then((res) => setHoldings(new Set((res?.holdings ?? []).map((h) => (h.ticker || "").trim().toUpperCase()))))
      .catch(() => {});
  }, []);
  const { watchlists } = useWatchlistsContext();
  const watchKey = watchlists.map((w) => `${w.id}:${(w.tickers ?? []).join(",")}`).join(";");
  const watchedTickers = useMemo(() => {
    const s = new Set<string>();
    for (const w of watchlists) for (const t of w.tickers ?? []) s.add((t || "").trim().toUpperCase());
    return s;
    // watchKey is the stable identity of the lists.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watchKey]);

  const companyMap = useMemo(() => {
    const m = new Map<string, CompanyDoc>();
    for (const c of companies) if (c.ticker) m.set(c.ticker.trim().toUpperCase(), c);
    return m;
  }, [companies]);

  const effectiveConsensusDocs = useMemo(() => {
    const existing = consensusDocs.find((c) => (c.ticker || "").trim().toUpperCase() === sym);
    if (fullHistory && fullHistory.length > 0) {
      if (existing) {
        return [{ ...existing, recentGrades: fullHistory }];
      }
      return [{
        id: sym,
        ticker: sym,
        strongBuy: 0,
        buy: 0,
        hold: 0,
        sell: 0,
        strongSell: 0,
        consensus: "Hold",
        recentGrades: fullHistory,
      }];
    }
    return consensusDocs;
  }, [consensusDocs, fullHistory, sym]);

  const rows = useMemo<ProcessedAction[]>(
    () =>
      buildAnalystActions({
        consensusDocs: effectiveConsensusDocs.filter((c) => (c.ticker || "").trim().toUpperCase() === sym),
        companyMap,
        livePrice: (t) => (t === sym ? livePrice : null),
        firmStatsByKey,
        holdings,
        watchedTickers,
      }),
    [effectiveConsensusDocs, sym, companyMap, livePrice, firmStatsByKey, holdings, watchedTickers],
  );

  // Keyed by symbol, so another stock opens on the recent view again.
  const [olderFor, setOlderFor] = useState<string | null>(null);
  const showOlder = olderFor === sym;
  const cutoff = useMemo(() => {
    const d = new Date();
    d.setMonth(d.getMonth() - RECENT_MONTHS);
    return d.toISOString().slice(0, 10);
  }, []);
  const olderCount = useMemo(() => rows.filter((r) => r.date < cutoff).length, [rows, cutoff]);
  const visible = useMemo(() => (showOlder ? rows : rows.filter((r) => r.date >= cutoff)), [rows, showOlder, cutoff]);

  const [sortKey, setSortKey] = useState<SortKey>("date");
  const [sortDir, setSortDir] = useState<-1 | 1>(-1);
  const [page, setPage] = useState(0);
  useEffect(() => setPage(0), [sym]);
  const sorted = useMemo(() => {
    const v = (r: ProcessedAction): string | number =>
      sortKey === "date" ? r.date : sortKey === "firm" ? r.firm : sortKey === "act" ? r.act
        : sortKey === "to" ? r.to : sortKey === "pt" ? r.pt1 : sortKey === "up" ? (r.upPct ?? -Infinity) : r.score;
    return [...visible].sort((a, b) => {
      const x = v(a), y = v(b);
      const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
      return c * sortDir || b.date.localeCompare(a.date);
    });
  }, [visible, sortKey, sortDir]);
  const pages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const pg = Math.min(page, pages - 1);
  const shown = sorted.slice(pg * PAGE_SIZE, (pg + 1) * PAGE_SIZE);

  const head = (k: SortKey, label: string, right = false) => (
    <span
      onClick={() => {
        if (sortKey === k) setSortDir((d) => (d === -1 ? 1 : -1));
        else { setSortKey(k); setSortDir(-1); }
      }}
      style={{ cursor: "pointer", userSelect: "none", textAlign: right ? "right" : "left" }}
      title={`Sort by ${label.toLowerCase()}`}
    >
      {label} {sortKey === k ? (sortDir === -1 ? "▼" : "▲") : ""}
    </span>
  );

  // Summary above the table: consensus, average target, and the last 30/90 days' direction.
  const consensus = consensusDocs.find((c) => (c.ticker || "").trim().toUpperCase() === sym) ?? null;
  const today = new Date().toISOString().slice(0, 10);
  const w30 = trendWindow(rows, today, 30);
  const w90 = trendWindow(rows, today, 90);
  const line = trendLine(w30, w90);
  const lineTone = line.startsWith("Leaning bullish") ? "var(--up)" : line.startsWith("Leaning bearish") ? "var(--down)" : "var(--text-hi)";
  const buys = consensus ? consensus.strongBuy + consensus.buy : 0;
  const sells = consensus ? consensus.sell + (consensus.strongSell ?? 0) : 0;
  const holds = consensus ? consensus.hold : 0;
  const rated = buys + holds + sells;
  const target = consensus?.priceTargetConsensus ?? w90.avgTarget;
  const upside = target != null && target > 0 && livePrice != null && livePrice > 0 ? ((target - livePrice) / livePrice) * 100 : null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14, width: "100%" }}>
    {(rows.length > 0 || rated > 0) && (
      <StockAnalystSummary
        line={line}
        lineTone={lineTone}
        consensusLabel={rated > 0 ? (consensus?.consensus ?? null) : null}
        buys={buys}
        holds={holds}
        sells={sells}
        target={target != null && target > 0 ? target : null}
        targetLow={consensus?.priceTargetLow ?? null}
        targetHigh={consensus?.priceTargetHigh ?? null}
        upside={upside}
        price={livePrice}
        windows={[w30, w90]}
        firms={latestFirmTargets(rows, cutoff)}
      />
    )}
    <div className="card" style={{ width: "100%" }}>
      <div className="card-h" style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <h3>Analyst Actions<span className="sd-unit">{visible.length} {visible.length === 1 ? "call" : "calls"}{showOlder ? "" : ` · last ${RECENT_MONTHS} months`}</span></h3>
        <VendorTag v="fmp" />
        {olderCount > 0 && (
          <button type="button" className="pill" onClick={() => { setOlderFor(showOlder ? null : sym); setPage(0); }} style={{ marginLeft: "auto" }}>
            {showOlder ? `Hide older` : `Show older (${olderCount})`}
          </button>
        )}
      </div>
      <div className="card-b" style={{ padding: 0 }}>
        {visible.length === 0 ? (
          <div style={{ padding: 36 }}>
            <DataState
              loading={loading || historyLoading}
              label={rows.length > 0 ? `No analyst actions on ${sym} in the last ${RECENT_MONTHS} months.` : `No analyst rating actions on file for ${sym}.`}
            />
          </div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <div style={{ minWidth: 880 }}>
              <div style={{ display: "grid", gridTemplateColumns: COLS, gap: 12, padding: "10px 18px", borderBottom: "1px solid var(--border-soft)", background: "var(--surface-1)", fontSize: ".7rem", fontWeight: 700, letterSpacing: ".08em", color: "var(--text-dim-solid)" }}>
                {head("date", "Date")}
                {head("firm", "Firm")}
                {head("act", "Action")}
                {head("to", "Previous → New")}
                {head("pt", "Price Target", true)}
                {head("up", "To Target", true)}
                {head("score", "Signal", true)}
              </div>
              {shown.map((r) => {
                const sc = r.score >= 75 ? "var(--up)" : r.score >= 50 ? "var(--warn)" : "var(--text-dim-solid)";
                return (
                  <div
                    key={r.id}
                    title={r.headline}
                    style={{ display: "grid", gridTemplateColumns: COLS, gap: 12, alignItems: "center", padding: "11px 18px", borderBottom: "1px solid var(--border-soft)", fontSize: ".82rem" }}
                  >
                    <span className="mono" style={{ color: "var(--text-dim-solid)", whiteSpace: "nowrap" }}>{formatUsDate(r.date)}</span>
                    <span style={{ color: "var(--text-hi)", fontWeight: 700 }}>{r.firm}</span>
                    <span style={{ color: r.dir > 0 ? "var(--up)" : r.dir < 0 ? "var(--down)" : "var(--text-dim-solid)", fontWeight: 700 }}>
                      {r.dir > 0 ? "▲ " : r.dir < 0 ? "▼ " : ""}{r.act}
                    </span>
                    <span style={{ color: "var(--text-dim-solid)" }}>
                      {r.from} → <b style={{ color: "var(--text-hi)" }}>{r.to}</b>
                    </span>
                    {r.ptSource === "firm" ? (
                      <span className="mono" style={{ textAlign: "right", color: "var(--text-hi)", fontWeight: 700 }}>
                        ${r.pt1.toFixed(2)}
                      </span>
                    ) : (
                      <span className="mono" title="Not available from data source" style={{ textAlign: "right", color: "var(--text-dim-solid)" }}>—</span>
                    )}
                    <span className="mono" style={{ textAlign: "right", fontWeight: 700, color: r.upPct != null && r.upPct >= 0 ? "var(--up)" : "var(--down)" }}>
                      {r.ptSource === "firm" && r.upPct != null ? `${r.upPct >= 0 ? "+" : ""}${r.upPct.toFixed(1)}%` : "—"}
                    </span>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 8 }}>
                      <div style={{ width: 44, height: 4, borderRadius: 2, background: "var(--surface-3)", overflow: "hidden" }}>
                        <div style={{ height: 4, width: `${r.score}%`, background: sc }} />
                      </div>
                      <span className="mono" style={{ fontWeight: 700, color: sc }}>{r.score}</span>
                    </div>
                  </div>
                );
              })}
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "12px 18px", borderTop: "1px solid var(--border-soft)", fontSize: ".78rem", color: "var(--text-dim-solid)", flexWrap: "wrap", gap: 10 }}>
              <span>Showing {sorted.length === 0 ? 0 : pg * PAGE_SIZE + 1}–{Math.min((pg + 1) * PAGE_SIZE, sorted.length)} of {sorted.length} (Page {pg + 1} of {pages})</span>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <button
                  type="button"
                  className="pill"
                  disabled={pg <= 0}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                  style={{ opacity: pg <= 0 ? 0.45 : 1, cursor: pg <= 0 ? "not-allowed" : "pointer" }}
                >
                  ‹ Prev
                </button>
                <span style={{ fontFamily: "var(--f-mono, monospace)", fontSize: ".75rem", padding: "0 6px" }}>
                  {pg + 1} / {pages}
                </span>
                <button
                  type="button"
                  className="pill"
                  disabled={pg >= pages - 1}
                  onClick={() => setPage((p) => Math.min(pages - 1, p + 1))}
                  style={{ opacity: pg >= pages - 1 ? 0.45 : 1, cursor: pg >= pages - 1 ? "not-allowed" : "pointer" }}
                >
                  Next ›
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
    </div>
  );
}

/* ── Summary above the table, in the Analyst Actions screen's style ──────── */

const LBL: React.CSSProperties = { fontSize: 12, fontWeight: 700, letterSpacing: ".08em", color: "var(--text-dim-solid)", textTransform: "uppercase" };
const SEC: React.CSSProperties = { fontSize: 11, fontWeight: 700, letterSpacing: ".1em", color: "var(--text-dim-solid)", textTransform: "uppercase", marginBottom: 8 };
const VAL: React.CSSProperties = { fontFamily: "var(--f-mono, monospace)", fontSize: 16, fontWeight: 800, marginTop: 2, color: "var(--text-hi)" };
const money = (v: number) => "$" + v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const ratingTone = (r: string | null | undefined) => {
  const s = (r ?? "").toLowerCase();
  if (/buy|outperform|overweight|positive|accumulate/.test(s)) return "var(--up)";
  if (/sell|underperform|underweight|negative|reduce/.test(s)) return "var(--down)";
  return "var(--warn)";
};

function StockAnalystSummary({
  line, lineTone, consensusLabel, buys, holds, sells, target, targetLow, targetHigh, upside, price, windows, firms,
}: {
  line: string;
  lineTone: string;
  consensusLabel: string | null;
  buys: number;
  holds: number;
  sells: number;
  target: number | null;
  targetLow: number | null;
  targetHigh: number | null;
  upside: number | null;
  price: number | null;
  windows: TrendWindow[];
  firms: FirmTarget[];
}) {
  const rated = buys + holds + sells;
  // The street's range: the consensus doc's low/high, else the firms' own targets.
  const lo = targetLow != null && targetLow > 0 ? targetLow : firms.length ? Math.min(...firms.map(f => f.pt)) : null;
  const hi = targetHigh != null && targetHigh > 0 ? targetHigh : firms.length ? Math.max(...firms.map(f => f.pt)) : null;
  const pts = [lo, hi, price, target].filter((v): v is number => v != null && v > 0);
  const min = pts.length ? Math.min(...pts) : 0, max = pts.length ? Math.max(...pts) : 0;
  const pad = (max - min) * 0.06 || max * 0.05 || 1;
  const pos = (v: number) => `${Math.max(0, Math.min(100, ((v - (min - pad)) / (max - min + 2 * pad)) * 100))}%`;
  const showRail = lo != null && hi != null && price != null && price > 0;
  const maxFirm = firms.length ? Math.max(...firms.map(f => f.pt), price ?? 0) : 0;
  const shownFirms = firms.slice(0, 8);
  // The 30-day card sits in the top row with Rating mix; the 90-day card sits
  // beside the firm list, in the space the list leaves empty.
  const [shortWindow, ...longWindows] = windows;

  const windowCard = (w: TrendWindow) => (
    <div key={w.days} style={{ border: "1px solid var(--border)", borderRadius: 10, padding: "10px 12px" }}>
      <div style={{ ...SEC, fontSize: 13 }}>Last {w.days} days · {w.calls} call{w.calls === 1 ? "" : "s"}</div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px 12px", fontSize: 15 }}>
        <span style={{ color: "var(--up)" }}>▲ Upgrades <b className="mono">{w.upgrades}</b></span>
        <span style={{ color: "var(--down)" }}>▼ Downgrades <b className="mono">{w.downgrades}</b></span>
        <span style={{ color: "var(--up)" }}>▲ Target raises <b className="mono">{w.raises}</b></span>
        <span style={{ color: "var(--down)" }}>▼ Target cuts <b className="mono">{w.cuts}</b></span>
      </div>
      {w.avgTarget != null && (
        <div style={{ marginTop: 10, fontSize: 14.5, color: "var(--text-dim-solid)" }}>Avg new target<b className="mono" style={{ color: "var(--text-hi)" }}>{money(w.avgTarget)}</b></div>
      )}
    </div>
  );

  return (
    <div className="card" style={{ width: "100%" }}>
      <div className="card-b" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        <div style={{ fontSize: ".95rem", fontWeight: 700, color: lineTone }}>{line}</div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", border: "1px solid var(--border)", borderRadius: 10, overflow: "hidden" }}>
          {[
            { k: "Consensus", v: consensusLabel ?? "—", c: consensusLabel ? ratingTone(consensusLabel) : "var(--text-hi)", mono: false },
            { k: "Average target", v: target != null ? money(target) : "—", c: "var(--text-hi)", mono: true },
            { k: "Implied upside", v: upside != null ? `${upside >= 0 ? "+" : ""}${upside.toFixed(1)}%` : "—", c: upside == null ? "var(--text-hi)" : upside >= 0 ? "var(--up)" : "var(--down)", mono: true },
            { k: "Analysts", v: rated > 0 ? String(rated) : "—", c: "var(--text-hi)", mono: true },
          ].map((m, i) => (
            <div key={m.k} style={{ padding: "10px 12px", borderLeft: i > 0 ? "1px solid var(--border)" : undefined }}>
              <div style={LBL}>{m.k}</div>
              <div style={{ ...VAL, color: m.c, fontFamily: m.mono ? VAL.fontFamily : "inherit" }}>{m.v}</div>
            </div>
          ))}
        </div>

        {showRail && (
          <div>
            <div style={SEC}>Where targets sit</div>
            <div style={{ position: "relative", height: 78, margin: "0 18px" }}>
              <div style={{ position: "absolute", left: 0, right: 0, top: 34, height: 2, background: "var(--border)" }} />
              <div style={{ position: "absolute", top: 34, height: 2, left: pos(lo as number), width: `calc(${pos(hi as number)} - ${pos(lo as number)})`, background: "var(--brand-2)", opacity: 0.55 }} />
              {firms.map((f, i) => (
                <div key={i} title={`${f.firm}: ${money(f.pt)}`} style={{ position: "absolute", top: 28, left: pos(f.pt), width: 2, height: 14, background: f.pt >= (price as number) ? "var(--up)" : "var(--down)", opacity: 0.8 }} />
              ))}
              <div style={{ position: "absolute", top: 44, left: pos(lo as number), transform: "translateX(-50%)", fontSize: 11, color: "var(--text-dim-solid)", fontFamily: "var(--f-mono, monospace)", whiteSpace: "nowrap" }}>Low {money(lo as number)}</div>
              <div style={{ position: "absolute", top: 44, left: pos(hi as number), transform: "translateX(-50%)", fontSize: 11, color: "var(--text-dim-solid)", fontFamily: "var(--f-mono, monospace)", whiteSpace: "nowrap" }}>High {money(hi as number)}</div>
              <div style={{ position: "absolute", top: 40, left: pos(price as number), transform: "translateX(-50%)", textAlign: "center", fontSize: 12, fontFamily: "var(--f-mono, monospace)", color: "var(--text-hi)", whiteSpace: "nowrap", marginTop: 18 }}>
                <div style={{ width: 0, height: 0, borderLeft: "5px solid transparent", borderRight: "5px solid transparent", borderBottom: "6px solid var(--text-hi)", margin: "0 auto 2px" }} />
                Now {money(price as number)}
              </div>
              {target != null && (
                <div style={{ position: "absolute", top: 0, left: pos(target), transform: "translateX(-50%)", textAlign: "center", whiteSpace: "nowrap" }}>
                  <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text-hi)", fontFamily: "var(--f-mono, monospace)" }}>Avg {money(target)}</div>
                  <div style={{ width: 12, height: 12, borderRadius: "50%", margin: "6px auto 0", background: (target >= (price as number)) ? "var(--up)" : "var(--down)", boxShadow: "0 0 0 3px var(--surface-1)" }} />
                </div>
              )}
            </div>
          </div>
        )}

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 420px), 1fr))", gap: "12px 32px" }}>
          {rated > 0 && (
            <div style={{ border: "1px solid var(--border)", borderRadius: 10, padding: "10px 12px" }}>
              <div style={{ ...SEC, fontSize: 13 }}>Rating mix</div>
              <div style={{ display: "flex", height: 8, borderRadius: 4, overflow: "hidden", background: "var(--surface-3)" }}>
                <div style={{ width: `${(buys / rated) * 100}%`, background: "var(--up)" }} />
                <div style={{ width: `${(holds / rated) * 100}%`, background: "var(--warn)" }} />
                <div style={{ width: `${(sells / rated) * 100}%`, background: "var(--down)" }} />
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", marginTop: 8, fontSize: 15, fontFamily: "var(--f-mono, monospace)" }}>
                <span style={{ color: "var(--up)" }}>Buy {buys}</span>
                <span style={{ color: "var(--warn)" }}>Hold {holds}</span>
                <span style={{ color: "var(--down)" }}>Sell {sells}</span>
              </div>
            </div>
          )}
          {shortWindow && windowCard(shortWindow)}
        </div>

        {(shownFirms.length > 0 || longWindows.length > 0) && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 420px), 1fr))", gap: "12px 32px", alignItems: "start" }}>
          {shownFirms.length > 0 && (
          <div style={{ minWidth: 0 }}>
            <div style={SEC}>Latest target by firm{firms.length > shownFirms.length ? ` · top ${shownFirms.length} of ${firms.length}` : ""}</div>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {shownFirms.map(f => (
                <div key={f.firm} style={{ display: "grid", gridTemplateColumns: "minmax(110px, 150px) minmax(80px, 280px) 84px 100px 90px", gap: 14, alignItems: "center", fontSize: 12.5 }}>
                  <span style={{ color: "var(--text-hi)", fontWeight: 700, fontSize: ".82rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{f.firm}</span>
                  <div style={{ height: 6, borderRadius: 3, background: "var(--surface-3)", overflow: "hidden" }}>
                    <div style={{ height: 6, width: `${Math.max(8, (f.pt / maxFirm) * 100)}%`, background: price != null && f.pt >= price ? "var(--up)" : "var(--down)" }} />
                  </div>
                  <span className="mono" style={{ textAlign: "right", color: "var(--text-hi)", fontWeight: 700 }}>{money(f.pt)}</span>
                  <span style={{ color: ratingTone(f.rating), fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{f.rating}</span>
                  <span className="mono" style={{ color: "var(--text-dim-solid)", textAlign: "right" }}>{formatUsDate(f.date)}</span>
                </div>
              ))}
            </div>
          </div>
          )}
          {longWindows.length > 0 && (
            <div style={{ minWidth: 0 }}>
              {longWindows.map(windowCard)}
            </div>
          )}
          </div>
        )}
      </div>
    </div>
  );
}
