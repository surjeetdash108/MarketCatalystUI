import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { supportResistance } from "./support-resistance";

const pivots = { r2: 368.76, r1: 363.65, pivot: 354.39, s1: 349.28, s2: 340.02 };
const labels = (l: { label: string }[]) => l.map(x => x.label);

describe("supportResistance", () => {
  it("takes the nearest levels above price as resistance and below as support", () => {
    const r = supportResistance(352, { pivots, ema50: 343, sma200: 305 })!;
    assert.deepEqual(labels(r.resistance), ["Pivot", "R1"]);
    assert.deepEqual(labels(r.support), ["S1", "EMA 50"]);
  });

  it("is not the 52-week range: the year's extremes are ignored while real levels exist", () => {
    const r = supportResistance(352, { pivots, high52: 500, low52: 23 })!;
    assert.ok(!labels(r.resistance).includes("52W high"));
    assert.ok(!labels(r.support).includes("52W low"));
  });

  it("uses the 52-week high as resistance only when every level is below price", () => {
    const r = supportResistance(400, { pivots, high52: 450, low52: 100 })!;
    assert.deepEqual(r.resistance, [{ label: "52W high", price: 450 }]);
    assert.deepEqual(labels(r.support), ["R2", "R1"]);
  });

  it("uses the 52-week low as support only when every level is above price", () => {
    const r = supportResistance(300, { pivots, high52: 450, low52: 120 })!;
    assert.deepEqual(r.support, [{ label: "52W low", price: 120 }]);
    assert.deepEqual(labels(r.resistance), ["S2", "S1"]);
  });

  it("leaves a side empty when there is nothing on it (price at the 52-week high)", () => {
    const r = supportResistance(400, { pivots, high52: 400, low52: 100 })!;
    assert.deepEqual(r.resistance, []);
  });

  it("skips missing pivots and zero or NaN values", () => {
    const r = supportResistance(100, { pivots: { r1: null, s1: 0, r2: NaN, pivot: 105, s2: 95 }, ema50: undefined })!;
    assert.deepEqual(labels(r.resistance), ["Pivot"]);
    assert.deepEqual(labels(r.support), ["S2"]);
  });

  it("returns null without a usable price", () => {
    assert.equal(supportResistance(null, { pivots }), null);
    assert.equal(supportResistance(0, { pivots }), null);
  });

  it("caps each side at max, nearest first", () => {
    const r = supportResistance(300, { pivots, ema50: 343, sma200: 305 }, 3)!;
    assert.deepEqual(labels(r.resistance), ["SMA 200", "S2", "EMA 50"]);
  });
});
