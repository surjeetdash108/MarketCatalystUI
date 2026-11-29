/**
 * Support and resistance for the AI technical analysis card.
 *
 * It used to print the 52-week high and low and call them support/resistance.
 * For a stock that has run (SNDK: $23 low, $294 high, trading at $85) those are
 * not levels price reacts to; they are just the ends of the year's range.
 *
 * Real levels are the ones price has to get through next: the weekly pivots
 * (R2/R1/Pivot/S1/S2) and the EMA 50 / SMA 200, taken from whichever side of
 * the current price they sit on. Resistance is the nearest levels above price,
 * support the nearest below.
 *
 * Only when nothing sits on one side (price is above every level, or below
 * every one) does the 52-week extreme stand in for that side, and it is
 * labelled as such.
 */
export type Level = { label: string; price: number };

export type SupportResistance = { resistance: Level[]; support: Level[] };

export type LevelInputs = {
  pivots: { r2?: number | null; r1?: number | null; pivot?: number | null; s1?: number | null; s2?: number | null } | null | undefined;
  ema50?: number | null;
  sma200?: number | null;
  high52?: number | null;
  low52?: number | null;
};

const good = (n: number | null | undefined): n is number => n != null && Number.isFinite(n) && n > 0;

/** `max` levels per side, nearest to price first. Null when there is no usable price. */
export function supportResistance(price: number | null | undefined, inp: LevelInputs, max = 2): SupportResistance | null {
  if (!good(price)) return null;
  const p = inp.pivots ?? {};
  const pool: Level[] = [
    { label: "R2", price: p.r2 as number },
    { label: "R1", price: p.r1 as number },
    { label: "Pivot", price: p.pivot as number },
    { label: "S1", price: p.s1 as number },
    { label: "S2", price: p.s2 as number },
    { label: "EMA 50", price: inp.ema50 as number },
    { label: "SMA 200", price: inp.sma200 as number },
  ].filter(l => good(l.price));

  let resistance = pool.filter(l => l.price > price).sort((a, b) => a.price - b.price).slice(0, max);
  let support = pool.filter(l => l.price < price).sort((a, b) => b.price - a.price).slice(0, max);

  if (resistance.length === 0 && good(inp.high52) && inp.high52 > price) resistance = [{ label: "52W high", price: inp.high52 }];
  if (support.length === 0 && good(inp.low52) && inp.low52 < price) support = [{ label: "52W low", price: inp.low52 }];

  return { resistance, support };
}
