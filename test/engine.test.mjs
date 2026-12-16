import assert from "node:assert/strict";
import test from "node:test";
import {
  atrWilder,
  completedRthBars,
  completedWeeks,
  ema,
  etParts,
  evaluateChecks,
  expectedMove,
  floorPivots,
  macd,
  rthEndSec,
  rsiWilder,
  sessionFractionRemaining,
  swingPoints,
  vwapBands,
} from "../engine.js";

function et(hour, minute, day = 15) {
  return Date.UTC(2026, 11, day, hour + 5, minute, 0) / 1000;
}

function bar(hour, minute, o, h, l, c, v = 1000) {
  return { t: et(hour, minute), o, h, l, c, v };
}

test("drops the 16:00 zero-volume print and the in-progress hour", () => {
  const bars = [
    bar(9, 30, 1, 2, 1, 2, 10),
    bar(14, 30, 2, 3, 2, 3, 10),
    bar(15, 30, 3, 4, 2, 2.2, 10),
    bar(16, 0, 2.2, 2.2, 2.2, 2.2, 0),
  ];
  const afterClose = completedRthBars(bars, 3600, et(16, 5));
  assert.deepEqual(afterClose.map((b) => b.t), [et(9, 30), et(14, 30), et(15, 30)]);

  const duringLastHour = completedRthBars(bars, 3600, et(15, 50));
  assert.deepEqual(duringLastHour.map((b) => etParts(b.t).minutes), [9 * 60 + 30, 14 * 60 + 30]);

  const duringFirstHour = completedRthBars(bars, 3600, et(10, 0));
  assert.equal(duringFirstHour.length, 0);
  const afterFirstHour = completedRthBars(bars, 3600, et(10, 31));
  assert.equal(afterFirstHour.length, 1);
  assert.equal(rthEndSec(et(15, 30), 3600), et(16, 0));
});

test("15:30 bar finishes at 16:00 even in daylight time", () => {
  const july = Date.UTC(2026, 6, 15, 19, 30, 0) / 1000;
  const done = Date.UTC(2026, 6, 15, 20, 1, 0) / 1000;
  const bars = [{ t: july, o: 1, h: 2, l: 1, c: 2, v: 5 }];
  assert.equal(etParts(july).minutes, 15 * 60 + 30);
  assert.equal(completedRthBars(bars, 3600, done).length, 1);
  assert.equal(completedRthBars(bars, 3600, done - 120).length, 0);
});

test("EMA is seeded with an SMA and then uses the 2/(n+1) weight", () => {
  const values = [1, 2, 3, 4, 5, 6, 7];
  const out = ema(values, 3);
  assert.equal(out[0], null);
  assert.equal(out[2], 2);
  const k = 2 / 4;
  let prev = 2;
  for (const value of [4, 5, 6, 7]) prev = value * k + prev * (1 - k);
  assert.ok(Math.abs(out[6] - prev) < 1e-12);
});

test("Wilder RSI matches an independent smoother", () => {
  const closes = [44, 44.3, 44.5, 43.8, 44.1, 44.9, 45.2, 45.0, 44.4, 44.8, 45.5, 45.9, 45.2, 44.7, 45.1, 45.8, 46.2, 45.6];
  const got = rsiWilder(closes, 14);
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= 14; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gain += d;
    else loss -= d;
  }
  let ag = gain / 14;
  let al = loss / 14;
  for (let i = 15; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    ag = (ag * 13 + Math.max(d, 0)) / 14;
    al = (al * 13 + Math.max(-d, 0)) / 14;
  }
  const expect = 100 - 100 / (1 + ag / al);
  assert.ok(Math.abs(got[got.length - 1] - expect) < 1e-9);
  assert.ok(got[13] == null);
  assert.equal(typeof got[14], "number");
});

test("Wilder ATR uses true range, not the high-low average", () => {
  const bars = [];
  for (let i = 0; i < 20; i++) {
    const c = 100 + i;
    bars.push({ t: i, o: c - 1, h: c + 2, l: c - 3, c, v: 1 });
  }
  bars[10].h = 130;
  bars[10].l = 90;
  const out = atrWilder(bars, 14);
  const trs = [];
  for (let i = 1; i < bars.length; i++) {
    const prev = bars[i - 1].c;
    trs.push(Math.max(bars[i].h - bars[i].l, Math.abs(bars[i].h - prev), Math.abs(bars[i].l - prev)));
  }
  let atr = trs.slice(0, 14).reduce((a, b) => a + b, 0) / 14;
  for (let i = 14; i < trs.length; i++) atr = (atr * 13 + trs[i]) / 14;
  assert.ok(Math.abs(out[19] - atr) < 1e-9);
  assert.ok(out[19] > 5);
});

test("MACD signal is a 9 EMA of the 12/26 line", () => {
  const closes = Array.from({ length: 80 }, (_, i) => 50 + Math.sin(i / 5) * 3 + i * 0.1);
  const got = macd(closes);
  const fast = ema(closes, 12);
  const slow = ema(closes, 26);
  const last = closes.length - 1;
  assert.ok(Math.abs(got.line[last] - (fast[last] - slow[last])) < 1e-9);
  assert.ok(Math.abs(got.hist[last] - (got.line[last] - got.signal[last])) < 1e-9);
  assert.equal(got.signal[32], null);
  assert.equal(typeof got.signal[33], "number");
});

test("session VWAP is volume-weighted and bands use weighted variance", () => {
  const bars = [
    { t: 1, o: 10, h: 12, l: 8, c: 10, v: 100 },
    { t: 2, o: 10, h: 14, l: 10, c: 12, v: 300 },
  ];
  const got = vwapBands(bars);
  const tp1 = (12 + 8 + 10) / 3;
  const tp2 = (14 + 10 + 12) / 3;
  const vv = 400;
  const mid = (tp1 * 100 + tp2 * 300) / vv;
  const variance = (tp1 * tp1 * 100 + tp2 * tp2 * 300) / vv - mid * mid;
  assert.ok(Math.abs(got.vwap[1] - mid) < 1e-9);
  assert.ok(Math.abs(got.upper1[1] - (mid + Math.sqrt(variance))) < 1e-9);
  assert.ok(Math.abs(got.lower2[1] - (mid - 2 * Math.sqrt(variance))) < 1e-9);
});

test("floor pivots and swings", () => {
  const p = floorPivots(110, 90, 100);
  assert.equal(p.p, 100);
  assert.equal(p.r1, 110);
  assert.equal(p.s1, 90);
  assert.equal(p.r2, 120);
  assert.equal(p.s2, 80);
  const bars = [1, 2, 3, 4, 9, 4, 3, 2, 1].map((n, i) => ({ t: i, h: n, l: n - 5, c: n, o: n, v: 1 }));
  const swings = swingPoints(bars, 2);
  assert.equal(swings.highs.length, 1);
  assert.equal(swings.highs[0].price, 9);
});

test("expected move uses price × IV × sqrt(days/365)", () => {
  const move = expectedMove(689.35, 24.06, 1);
  const manual = 689.35 * 0.2406 * Math.sqrt(1 / 365);
  assert.ok(Math.abs(move - manual) < 1e-9);
  assert.equal(expectedMove(100, 20, 0), null);
  assert.equal(sessionFractionRemaining(et(16, 10), "2026-12-15"), 0);
  assert.ok(sessionFractionRemaining(et(9, 30), "2026-12-15") > 0.99);
});

test("call GO requires every rule, and RSI above 72 is a veto", () => {
  const base = {
    open: 100,
    high: 104,
    low: 100,
    close: 103.5,
    prev: { o: 101, h: 102, l: 99, c: 100 },
    prevClose: 100,
    ema9: 101,
    ema20: 99,
    atr: 2,
    rsi: 60,
    rsiPrev: 55,
    macd: 0.4,
    macdPrev: 0.2,
    hist: 0.15,
    histPrev: 0.05,
    aboveVwap: true,
    spyClose: 100,
    vwap: 99,
    volRatio: 1.4,
    brokeOutUp: true,
    brokeOutDown: false,
    vixDir: "falling",
    vixChangePct: -2,
    supports: [99],
    resistances: [110],
  };
  const go = evaluateChecks("call", base);
  assert.equal(go.go, true);
  assert.equal(go.passed, 6);

  const chase = evaluateChecks("call", { ...base, rsi: 74, rsiPrev: 70 });
  assert.equal(chase.go, false);
  assert.equal(chase.checks.find((c) => c.id === "rsi").pass, false);

  const thinVolume = evaluateChecks("call", { ...base, volRatio: 0.9 });
  assert.equal(thinVolume.checks.find((c) => c.id === "volume").pass, false);

  const bounce = evaluateChecks("call", { ...base, brokeOutUp: false, volRatio: 0.7 });
  assert.equal(bounce.checks.find((c) => c.id === "volume").pass, true);
  assert.equal(bounce.go, true);
});

test("put checklist mirrors the call rules and will not chase RSI under 28", () => {
  const base = {
    open: 104,
    high: 104,
    low: 100,
    close: 100.4,
    prev: { o: 100, h: 101, l: 99, c: 101 },
    prevClose: 103,
    ema9: 105,
    ema20: 106,
    atr: 2,
    rsi: 42,
    rsiPrev: 48,
    macd: -0.4,
    macdPrev: -0.2,
    hist: -0.2,
    histPrev: -0.1,
    aboveVwap: false,
    spyClose: 100,
    vwap: 102,
    volRatio: 1.5,
    brokeOutUp: false,
    brokeOutDown: true,
    vixDir: "rising",
    vixChangePct: 3,
    supports: [90],
    resistances: [108],
  };
  const go = evaluateChecks("put", base);
  assert.equal(go.go, true, go.checks.filter((c) => !c.pass).map((c) => c.id).join(","));

  const chase = evaluateChecks("put", { ...base, rsi: 24, rsiPrev: 30 });
  assert.equal(chase.go, false);
  assert.match(chase.checks.find((c) => c.id === "rsi").detail, /below 28/);
});

test("a NO-GO checklist is not described as acceptable", () => {
  const failed = evaluateChecks("call", {
    open: 103,
    high: 104,
    low: 100,
    close: 100.2,
    prev: { o: 101, h: 102, l: 100, c: 101.5 },
    prevClose: 101,
    ema9: 110,
    ema20: 112,
    atr: 4,
    rsi: 24,
    rsiPrev: 28,
    macd: -1,
    macdPrev: -0.8,
    hist: -0.4,
    histPrev: -0.2,
    aboveVwap: false,
    spyClose: 100,
    vwap: 105,
    volRatio: 0.4,
    brokeOutUp: false,
    brokeOutDown: true,
    vixDir: "rising",
    vixChangePct: 4,
    supports: [],
    resistances: [],
  });
  assert.equal(failed.go, false);
  const text = failed.checks.map((c) => c.detail).join(" ");
  assert.doesNotMatch(text, /acceptable/i);
});

test("the developing week is not a completed swing week", () => {
  const monday = Date.UTC(2026, 11, 14, 21, 0, 0) / 1000;
  const prior = Date.UTC(2026, 11, 11, 21, 0, 0) / 1000;
  const wednesday = et(12, 0, 16);
  const bars = [
    { t: prior, o: 1, h: 2, l: 1, c: 2, v: 1 },
    { t: monday, o: 2, h: 3, l: 2, c: 3, v: 1 },
  ];
  const done = completedWeeks(bars, wednesday);
  assert.equal(done.length, 1);
  assert.equal(done[0].t, prior);
});
