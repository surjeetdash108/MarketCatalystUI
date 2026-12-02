"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

/** Space between tiles. Must match `gap` on .srch-row in iq.css. */
const TILE_GAP = 10;
/** The fitted tile widths are fractional, so edge checks allow a couple of pixels. */
const EDGE_SLACK = 2;

function Chevron({ dir }: { dir: "left" | "right" }) {
  return (
    <svg viewBox="0 0 24 24" width={14} height={14} fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={dir === "left" ? "M15 6l-6 6 6 6" : "M9 6l6 6-6 6"} />
    </svg>
  );
}

/**
 * Dashboard "Most Searched Tickers": one row of tiles that pages left and right
 * with an arrow button on each side. The arrows sit in their own gutters, so they
 * never cover a tile or trigger its hover popover.
 *
 * iq.css sizes the tiles so one page holds whole tiles only, and scroll-snap lands
 * every page on a tile edge. An arrow moves exactly one page; it is disabled at
 * that end of the list (no wrap-around, like the popover's ◀ ▶), and both arrows
 * hide when every tile already fits. Swipe and trackpad scrolling still work.
 *
 * Mounted only while the card is expanded and has tiles, so collapsing and
 * expanding starts it fresh.
 */
export function SearchedStrip({ listKey, children }: {
  /** Changes whenever the tiles change: adding or removing tiles changes the scroll width without resizing the row. */
  listKey: string;
  children: ReactNode;
}) {
  const rowRef = useRef<HTMLDivElement | null>(null);
  const [edges, setEdges] = useState({ canLeft: false, canRight: false });

  const measure = useCallback(() => {
    const el = rowRef.current;
    if (!el) return;
    const canLeft = el.scrollLeft > EDGE_SLACK;
    const canRight = el.scrollLeft + el.clientWidth < el.scrollWidth - EDGE_SLACK;
    setEdges(prev => (prev.canLeft === canLeft && prev.canRight === canRight ? prev : { canLeft, canRight }));
  }, []);

  useEffect(() => {
    const el = rowRef.current;
    if (!el) return;
    el.addEventListener("scroll", measure, { passive: true });
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", measure);
      ro.disconnect();
    };
  }, [measure]);

  useEffect(() => { measure(); }, [listKey, measure]);

  const page = (dir: -1 | 1) => {
    const el = rowRef.current;
    if (!el) return;
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    el.scrollBy({ left: dir * (el.clientWidth + TILE_GAP), behavior: reduceMotion ? "auto" : "smooth" });
  };

  // Hidden (not removed) when nothing overflows, so the row keeps its width and
  // the tile count per page does not change.
  const hidden = !edges.canLeft && !edges.canRight;

  return (
    <div className="srch-carousel">
      <button type="button" className="srch-nav" aria-label="Scroll left" title="Previous"
        disabled={!edges.canLeft} style={hidden ? { visibility: "hidden" } : undefined}
        onClick={() => page(-1)}>
        <Chevron dir="left" />
      </button>
      <div className="srch-viewport">
        <div className="srch-row" ref={rowRef}>{children}</div>
      </div>
      <button type="button" className="srch-nav" aria-label="Scroll right" title="Next"
        disabled={!edges.canRight} style={hidden ? { visibility: "hidden" } : undefined}
        onClick={() => page(1)}>
        <Chevron dir="right" />
      </button>
    </div>
  );
}
