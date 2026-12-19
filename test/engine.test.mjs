import assert from "node:assert/strict";
import test from "node:test";
import {
  atrWilder,
  analyze,
  barSessionClass,
  callExtension,
  callStrikeIdea,
  completedRthBars,
  completedWeeks,
  debitSpreadWidth,
  ema,
  etParts,
  evaluateChecks,
  evaluateTrendDayBreakout,
  expectedMove,
  floorPivots,
  isMorningTrendBar,
  judge0dteCall,
  judge2WeekCall,
  macd,
  profitTakeZone,
  rthEndSec,
  rsiWilder,
  sessionFractionRemaining,
  sessionWindow,
  sma,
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
  assert.equal(go.passed, 7);
  assert.equal(go.checks.find((c) => c.id === "extension").pass, true);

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

test("a doji and a stretched call are rejected", () => {
  const base = {
    open: 103.2,
    high: 104,
    low: 100,
    close: 103.35,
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
  const doji = evaluateChecks("call", base);
  assert.equal(doji.checks.find((c) => c.id === "trigger").pass, false);
  assert.match(doji.checks.find((c) => c.id === "trigger").detail, /doji/i);

  const stretched = evaluateChecks("call", {
    open: 100,
    high: 104,
    low: 100,
    close: 103.5,
    prev: base.prev,
    prevClose: 100,
    ema9: 100,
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
    scaledVwap: 100,
    volRatio: 1.4,
    brokeOutUp: true,
    brokeOutDown: false,
    vixDir: "flat",
    vixChangePct: 0,
    supports: [99],
    resistances: [110],
  });
  assert.equal(stretched.go, false);
  const extension = stretched.checks.find((c) => c.id === "extension");
  assert.equal(extension.pass, false);
  assert.match(extension.detail, /Mean-Reversion Risk/);
  assert.equal(callExtension({ close: 103.5, ema9: 101, atr: 2 }).extended, false);
});

function passingChecks(fail = {}) {
  return ["trigger", "location", "rsi", "macd", "volume", "vix", "extension"].map((id) => ({
    id,
    pass: fail[id] !== false,
    detail: fail[`${id}Detail`] || `${id} ok`,
  }));
}

const openPrime = {
  barClass: "prime",
  clockId: "prime",
  marketOpen: true,
  signalToday: true,
  fresh: true,
  releaseBlocked: false,
  macdStrong: true,
  volRatio: 1.4,
  rsi: 60,
  vix: 16,
  liveExtended: false,
  structure: { brokeOrh: true, higherLows: true },
};

test("0DTE GO survives VIX above 20 and blocks the chase, the 3:30 bar, and a closed market", () => {
  const go = judge0dteCall({ ...openPrime, checks: passingChecks(), vix: 22.4 });
  assert.equal(go.verdict, "GO");
  assert.equal(go.grade, "A+");
  assert.equal(go.showStrike, true);
  assert.match(go.warning, /Elevated VIX/);
  assert.match(go.reason, /ORH breakout/);

  const midday = judge0dteCall({ ...openPrime, barClass: "midday", clockId: "midday", checks: passingChecks() });
  assert.equal(midday.verdict, "GO");
  assert.equal(midday.grade, "A");

  const chase = judge0dteCall({ ...openPrime, rsi: 74, checks: passingChecks({ rsi: false, rsiDetail: "RSI 74.0 is above 72. Do not chase." }) });
  assert.equal(chase.verdict, "NO-GO");
  assert.equal(chase.showStrike, false);
  assert.match(chase.reason, /72/);

  const lateBar = judge0dteCall({ ...openPrime, barClass: "hard-no", clockId: "hard-no", checks: passingChecks() });
  assert.equal(lateBar.verdict, "NO-GO");
  assert.match(lateBar.reason, /3:30/);

  const closed = judge0dteCall({ ...openPrime, marketOpen: false, clockId: "closed", checks: passingChecks() });
  assert.equal(closed.verdict, "NO-GO");
  assert.equal(closed.showStrike, false);
  assert.match(closed.reason, /Market Closed — Showing Last Completed RTH Bar/);

  const watch = judge0dteCall({ ...openPrime, macdStrong: false, checks: passingChecks() });
  assert.equal(watch.verdict, "WATCH");
  assert.equal(watch.conviction, "high");
  assert.equal(watch.showStrike, true);

  const thin = judge0dteCall({ ...openPrime, volRatio: 0.82, checks: passingChecks() });
  assert.equal(thin.showStrike, false);
  assert.match(thin.reason, /drift|1\.10|volume/i);
});

test("session windows and $1 call strikes stay on the published rules", () => {
  assert.equal(sessionWindow(et(10, 15)).id, "prime");
  assert.equal(sessionWindow(et(11, 30)).id, "midday");
  assert.equal(sessionWindow(et(14, 45)).id, "late");
  assert.equal(sessionWindow(et(15, 40)).id, "hard-no");
  assert.equal(sessionWindow(et(16, 10)).id, "closed");
  assert.match(sessionWindow(et(16, 10)).detail, /Market Closed — Showing Last Completed RTH Bar/);
  assert.equal(sessionWindow(et(8, 15)).id, "closed");
  const saturday = Date.UTC(2026, 11, 19, 15, 0, 0) / 1000;
  assert.equal(sessionWindow(saturday).id, "closed");
  assert.equal(barSessionClass(et(9, 30)), "prime");
  assert.equal(barSessionClass(et(13, 30)), "midday");
  assert.equal(barSessionClass(et(14, 30)), "late");
  assert.equal(barSessionClass(et(15, 30)), "hard-no");

  const calm = callStrikeIdea(715.42, { expectedMove: 4.1, vix: 16, horizon: "0dte" });
  assert.equal(calm.label, "$715 Call");
  assert.equal(calm.spread, null);
  assert.match(calm.rationale, /715\.42/);
  assert.match(calm.disclaimer, /not financial advice/i);

  const hot = callStrikeIdea(715.42, { expectedMove: 6.4, vix: 22.4, horizon: "0dte" });
  assert.equal(hot.label, "$715 Call");
  assert.equal(hot.spread.label, "$715 / $718 Call Spread");
  assert.equal(debitSpreadWidth(6, "0dte"), 3);
  assert.equal(debitSpreadWidth(1, "0dte"), 2);
  assert.equal(debitSpreadWidth(30, "14d"), 12);

  const itm = callStrikeIdea(715.8, { expectedMove: 4, vix: 15, horizon: "0dte" });
  assert.equal(itm.strike, 715);
  assert.equal(itm.relation, "1-strike ITM");
  assert.equal(callStrikeIdea(715, { vix: 14 }).relation, "ATM");
});

test("14-day expected move and the 2-week grade use VIX, not a made-up rate", () => {
  const move = expectedMove(700, 16, 14);
  const manual = 700 * 0.16 * Math.sqrt(14 / 365);
  assert.ok(Math.abs(move - manual) < 1e-9);
  const closes = Array.from({ length: 60 }, (_, i) => 100 + i);
  const got = sma(closes, 20);
  assert.equal(got[19], closes.slice(0, 20).reduce((a, b) => a + b, 0) / 20);
  assert.equal(got[18], null);

  const aligned = {
    close: 720,
    ema9: 716,
    ema20: 710,
    sma20: 700,
    sma50: 680,
    fiveHigh: 722,
    fiveLow: 690,
    pdl: 705,
    pdh: 718,
    swingLow: 688,
    rsi: 58,
    extended: false,
    vix: 18,
    marketOpen: true,
  };
  const go = judge2WeekCall(aligned);
  assert.equal(go.verdict, "GO");
  assert.equal(go.showStrike, true);
  assert.equal(go.checklist.filter((item) => item.pass).length, 4);

  const hot = judge2WeekCall({ ...aligned, vix: 24, marketOpen: false });
  assert.equal(hot.verdict, "GO");
  assert.match(hot.reason, /Next cash open/);
  assert.match(hot.warning, /debit spread/);

  const chase = judge2WeekCall({ ...aligned, rsi: 74 });
  assert.equal(chase.verdict, "WATCH");
  assert.equal(chase.showStrike, false);
  assert.match(chase.reason, /72/);

  const broken = judge2WeekCall({ ...aligned, close: 680, ema9: 700, ema20: 710, sma20: 700, sma50: 690, fiveLow: 690, pdl: 695 });
  assert.equal(broken.verdict, "NO-GO");
  assert.equal(broken.showStrike, false);
});

function stamp(day, hour, minute) {
  return Date.UTC(2026, 11, day, hour + 5, minute, 0) / 1000;
}

function weekdayHours() {
  const days = [];
  for (let day = 1; day <= 15; day++) {
    const wd = new Date(Date.UTC(2026, 11, day)).getUTCDay();
    if (wd !== 0 && wd !== 6) days.push(day);
  }
  return days;
}

function buildTape({ vix = 16, vixPrev = 16.4 } = {}) {
  const days = weekdayHours();
  const hours = [[9, 30], [10, 30], [11, 30], [12, 30], [13, 30], [14, 30], [15, 30]];
  let price = 708;
  const xsp1h = [];
  const spy1h = [];
  for (const day of days) {
    for (const [hour, minute] of hours) {
      const pullback = xsp1h.length % 4 === 0;
      const open = price;
      const close = pullback ? price - 0.42 : price + 0.24;
      const high = Math.max(open, close) + 0.55;
      const low = Math.min(open, close) - 0.5;
      const bar = { t: stamp(day, hour, minute), o: open, h: high, l: low, c: close, v: 0 };
      xsp1h.push(bar);
      spy1h.push({ ...bar, v: 1_000_000 });
      price = close;
    }
  }
  const signal = xsp1h.find((bar) => bar.t === stamp(15, 9, 30));
  signal.o = 710;
  signal.h = 714;
  signal.l = 709.6;
  signal.c = 713.6;
  const spySignal = spy1h.find((bar) => bar.t === stamp(15, 9, 30));
  Object.assign(spySignal, { o: 710, h: 714, l: 709.6, c: 713.6, v: 2_400_000 });
  const prior = xsp1h.filter((bar) => bar.t < signal.t).slice(-2);
  prior[0].l = 707.2;
  prior[1].l = 708.4;

  const spy5 = [];
  const xsp5 = [];
  let leg = 709.2;
  for (let minute = 9 * 60 + 30; minute < 10 * 60 + 30; minute += 5) {
    const hour = Math.floor(minute / 60);
    const min = minute % 60;
    const close = minute < 10 * 60 ? leg : 713.4;
    const bar = { t: stamp(15, hour, min), o: close - 0.2, h: close + 0.15, l: close - 0.35, c: close, v: 80_000 };
    spy5.push(bar);
    xsp5.push({ ...bar, v: 0 });
    if (minute < 10 * 60) leg += 0.18;
  }

  const daily = [];
  for (let i = 0; i < 80; i++) {
    const day = 15 - (79 - i);
    const close = 690 + i * 0.28;
    daily.push({ t: stamp(day, 16, 0), o: close - 0.4, h: close + 0.6, l: close - 0.8, c: close, v: 1 });
  }
  const vixBars = [];
  for (let i = 0; i < 40; i++) {
    vixBars.push({ t: stamp(15 - (39 - i), 16, 0), o: vixPrev, h: vixPrev, l: vixPrev, c: i === 39 ? vix : vixPrev, v: 0 });
  }
  const quote = (level) => ({ price: level, changePct: null, bars: [{ t: stamp(14, 16, 0), o: level, h: level, l: level, c: level, v: 0 }] });
  return {
    warnings: [],
    calendar: [],
    headlines: [],
    leaders: {},
    xsp1h: { price: 713.6, bars: xsp1h },
    spy1h: { price: 713.6, bars: spy1h },
    xsp5m: { bars: xsp5 },
    spy5m: { bars: spy5 },
    xsp1d: { price: 713.6, bars: daily },
    xsp1w: { bars: [] },
    spy1d: { price: 713.6, bars: daily },
    vix1d: { price: vix, bars: vixBars },
    vix1h: { bars: [
      { t: stamp(15, 8, 30), o: vixPrev, h: vixPrev, l: vix, c: vix, v: 0 },
      { t: stamp(15, 9, 30), o: vix, h: vix, l: vix - 0.2, c: vix - 0.2, v: 0 },
    ] },
    vix1dQuote: quote(vix),
    vix9d: quote(vix - 0.8),
    vix3m: quote(vix + 1.2),
    vvix: quote(90),
    vixLevel: vix,
  };
}

test("a completed prime-hour breakout is a 0DTE GO with a $1 strike, including when VIX is above 20", () => {
  const now = stamp(15, 11, 0);
  const calm = analyze(buildTape({ vix: 16, vixPrev: 16.8 }), now);
  assert.equal(calm.error, undefined);
  assert.equal(calm.decision.clock.id, "prime");
  assert.equal(calm.decision.dte0.verdict, "GO", calm.decision.dte0.reason);
  assert.equal(calm.decision.dte0.showStrike, true);
  const nearest = Math.round(calm.headerPrice);
  const strike = nearest <= calm.headerPrice ? nearest : nearest - 1;
  assert.equal(calm.plans.dte0.strike.strike, strike);
  assert.equal(calm.plans.dte0.strike.spread, null);
  assert.match(calm.plans.dte0.profitTake.detail, /\$150–\$200 Profit-Take Zone/);
  assert.match(calm.plans.dte0.profitTake.detail, /not a guaranteed fill/);
  assert.ok(calm.readings.rsi > 50 && calm.readings.rsi <= 68);
  assert.ok(calm.chart.h1.levels.some((level) => level.label === "+1σ"));
  const manual = calm.headerPrice * (16 / 100) * Math.sqrt(14 / 365);
  assert.ok(Math.abs(calm.plans.dte14.move - manual) < 1e-6);
  assert.match(calm.plans.dte14.formula, /√\(14\/365\)/);

  const hot = analyze(buildTape({ vix: 22.5, vixPrev: 23.4 }), now);
  assert.equal(hot.decision.dte0.verdict, "GO", hot.decision.dte0.reason);
  assert.match(hot.decision.dte0.warning, /Elevated VIX/);
  const width = Math.max(2, Math.min(5, Math.round(hot.plans.dte0.emRemaining * 0.5)));
  assert.equal(hot.plans.dte0.strike.spread.width, width);
  assert.match(hot.plans.dte0.strike.disclaimer, /not financial advice/i);

  const closed = analyze(buildTape(), stamp(15, 18, 5));
  assert.equal(closed.marketOpen, false);
  assert.match(closed.decision.closedLabel, /Market Closed — Showing Last Completed RTH Bar/);
  assert.equal(closed.decision.dte0.verdict, "NO-GO");
  assert.equal(closed.plans.dte0.strike, null);
  assert.match(closed.decision.dte0.blockers.join(" "), /3:30/);

  const hardNo = analyze(buildTape(), stamp(15, 15, 50));
  assert.equal(hardNo.decision.clock.id, "hard-no");
  assert.equal(hardNo.decision.dte0.verdict, "NO-GO");
  assert.equal(hardNo.plans.dte0.strike, null);
});

function trendDayCtx(overrides = {}) {
  return {
    barT: et(9, 30),
    marketOpen: true,
    signalToday: true,
    clockId: "prime",
    rsi: 73,
    open: 712.1,
    high: 716.05,
    low: 712.0,
    close: 716.0,
    atr: 2.45,
    ema9: 711.9,
    ema20: 709.4,
    aboveVwap: true,
    volRatio: 1.93,
    vix: 18.92,
    vixFallingOnBar: true,
    hist: 0.42,
    histPrev: 0.21,
    pdh: 713.4,
    orh: 713.8,
    dailyResistances: [
      { label: "PDH", price: 713.4 },
      { label: "R1", price: 722.5 },
      { label: "Swing high", price: 724.0 },
    ],
    ...overrides,
  };
}

test("a gated 9:30 or 10:30 trend-day breakout can override RSI 72–76 and the extension block", () => {
  assert.equal(isMorningTrendBar(et(9, 30)), true);
  assert.equal(isMorningTrendBar(et(10, 30)), true);
  assert.equal(isMorningTrendBar(et(11, 30)), false);

  const morning = evaluateTrendDayBreakout(trendDayCtx());
  assert.equal(morning.triggered, true, morning.failed.map((item) => item.detail).join(" | "));
  assert.ok(morning.rangeRatio >= 1.65 - 0.02);
  assert.ok(morning.closePosition >= 0.99 - 0.01);
  assert.equal(morning.brokePdh, true);

  const tenThirty = evaluateTrendDayBreakout(trendDayCtx({ barT: et(10, 30), clockId: "midday" }));
  assert.equal(tenThirty.triggered, true, tenThirty.failed.map((item) => item.detail).join(" | "));

  const go = judge0dteCall({
    ...openPrime,
    rsi: 73,
    vix: 18.92,
    vixFallingOnBar: true,
    volRatio: 1.93,
    checks: passingChecks({
      rsi: false,
      extension: false,
      rsiDetail: "RSI 73.0 is above 72. Do not chase.",
      extensionDetail: "Extended / Mean-Reversion Risk.",
    }),
    trendDayException: morning,
  });
  assert.equal(go.verdict, "GO");
  assert.equal(go.exception, true);
  assert.equal(go.showStrike, true);
  assert.match(go.exceptionLabel, /TREND-DAY BREAKOUT EXCEPTION · ELEVATED RSI/);
  assert.match(go.exceptionReminder, /tight stop/);
  const strike = callStrikeIdea(716.0, { expectedMove: 4.2, vix: 18.92, horizon: "0dte" });
  assert.equal(strike.strike, 716);
  const zone = profitTakeZone(716.0, [{ label: "R1", price: 719.1 }]);
  assert.match(zone.detail, /\$150–\$200 Profit-Take Zone/);
  assert.match(zone.detail, /\+\$2\.50 to \+\$3\.50/);
  assert.match(zone.detail, /not a guaranteed fill/);
});

test("trend-day exception stays NO-GO when any conservative gate fails", () => {
  const fails = [
    ["RSI above 76", { rsi: 76.1 }],
    ["VIX at 20", { vix: 20 }],
    ["VIX rising on the bar", { vixFallingOnBar: false }],
    ["volume under 1.50×", { volRatio: 1.49 }],
    ["close below the top 20%", { close: 714.6, high: 716.05, low: 712.0 }],
    ["range under 1.0× ATR", { high: 713.9, low: 712.0, close: 713.85, atr: 2.45 }],
    ["11:30 midday bar", { barT: et(11, 30), clockId: "midday" }],
    ["3:30 PM bar", { barT: et(15, 30), clockId: "hard-no" }],
    ["market closed", { marketOpen: false, clockId: "closed" }],
    ["immediate overhead resistance", { dailyResistances: [{ label: "R1", price: 716.4 }] }],
  ];
  for (const [name, override] of fails) {
    const got = evaluateTrendDayBreakout(trendDayCtx(override));
    assert.equal(got.triggered, false, name);
  }

  const blocked = judge0dteCall({
    ...openPrime,
    rsi: 76.4,
    vix: 18.92,
    checks: passingChecks({ rsi: false, rsiDetail: "RSI 76.4 is above 72. Do not chase." }),
    trendDayException: evaluateTrendDayBreakout(trendDayCtx({ rsi: 76.4 })),
  });
  assert.equal(blocked.verdict, "NO-GO");
  assert.equal(blocked.exception, false);
  assert.equal(blocked.showStrike, false);
  assert.match(blocked.blockers.join(" "), /76/);

  const stillChase = judge0dteCall({
    ...openPrime,
    rsi: 73,
    checks: passingChecks({ rsi: false, rsiDetail: "RSI 73.0 is above 72. Do not chase." }),
  });
  assert.equal(stillChase.verdict, "NO-GO");
  assert.match(stillChase.reason, /72/);
});

function buildTrendDayTape({
  up = 0.18,
  down = 0.34,
  lastJump = 2.8,
  vix = 18.92,
  vol = 1_930_000,
  vixNow = 18.92,
  vixPrevHour = 19.25,
  closeHaircut = 0.03,
  signalHour = 9,
  signalMin = 30,
  overhead = false,
} = {}) {
  const days = weekdayHours();
  const hours = [[9, 30], [10, 30], [11, 30], [12, 30], [13, 30], [14, 30], [15, 30]];
  let price = 700;
  const xsp1h = [];
  const spy1h = [];
  for (const day of days) {
    for (const [hour, minute] of hours) {
      const pullback = xsp1h.length % 3 === 0;
      const open = price;
      const close = pullback ? price - down : price + up;
      const high = Math.max(open, close) + 0.35;
      const low = Math.min(open, close) - 0.3;
      const bar = { t: stamp(day, hour, minute), o: open, h: high, l: low, c: close, v: 0 };
      xsp1h.push(bar);
      spy1h.push({ ...bar, v: 1_000_000 });
      price = close;
    }
  }
  const signalT = stamp(15, signalHour, signalMin);
  const signal = xsp1h.find((bar) => bar.t === signalT);
  const prevClose = xsp1h[xsp1h.indexOf(signal) - 1].c;
  signal.o = prevClose + 0.04;
  signal.l = prevClose - 0.06;
  signal.c = prevClose + lastJump;
  signal.h = signal.c + closeHaircut;
  const spySignal = spy1h.find((bar) => bar.t === signalT);
  Object.assign(spySignal, { o: signal.o, h: signal.h, l: signal.l, c: signal.c, v: vol });

  const spy5 = [];
  const xsp5 = [];
  const endMin = signalHour * 60 + signalMin + 60;
  for (let minute = 9 * 60 + 30; minute < endMin; minute += 5) {
    const hour = Math.floor(minute / 60);
    const min = minute % 60;
    const close = minute < endMin - 30 ? Math.min(signal.o + 0.3, signal.c - 0.2) : signal.c - 0.04;
    const bar = { t: stamp(15, hour, min), o: close - 0.08, h: Math.min(close + 0.06, signal.h), l: close - 0.1, c: close, v: 80_000 };
    spy5.push(bar);
    xsp5.push({ ...bar, v: 0 });
  }

  const daily = [];
  for (let i = 0; i < 80; i++) {
    const day = 15 - (79 - i);
    const close = 670 + i * 0.4;
    daily.push({ t: stamp(day, 16, 0), o: close - 0.3, h: close + 0.5, l: close - 0.6, c: close, v: 1 });
  }
  const priorDaily = daily[daily.length - 2];
  priorDaily.h = signal.c - 1.1;
  priorDaily.c = Math.min(priorDaily.c, priorDaily.h - 0.8);
  priorDaily.l = Math.min(priorDaily.l, priorDaily.c - 1.2);
  for (let i = 0; i < daily.length - 2; i++) daily[i].h = Math.min(daily[i].h, priorDaily.h - 0.5);
  if (overhead) daily[daily.length - 4].h = signal.c + 0.28;

  const vixBars = [];
  for (let i = 0; i < 40; i++) {
    vixBars.push({ t: stamp(15 - (39 - i), 16, 0), o: 19.35, h: 19.35, l: 19.35, c: i === 39 ? vix : 19.35, v: 0 });
  }
  const quote = (level) => ({ price: level, changePct: null, bars: [{ t: stamp(14, 16, 0), o: level, h: level, l: level, c: level, v: 0 }] });
  const vixHours = [[8, 30], [9, 30], [10, 30], [11, 30], [12, 30]].map(([hour, minute]) => {
    const afterSignal = hour > signalHour || (hour === signalHour && minute >= signalMin);
    const close = afterSignal ? vixNow : vixPrevHour;
    return { t: stamp(15, hour, minute), o: vixPrevHour, h: Math.max(vixPrevHour, close), l: Math.min(vixPrevHour, close), c: close, v: 0 };
  });
  return {
    warnings: [],
    calendar: [],
    headlines: [],
    leaders: {},
    xsp1h: { price: signal.c, bars: xsp1h },
    spy1h: { price: signal.c, bars: spy1h },
    xsp5m: { bars: xsp5 },
    spy5m: { bars: spy5 },
    xsp1d: { price: signal.c, bars: daily },
    xsp1w: { bars: [] },
    spy1d: { price: signal.c, bars: daily },
    vix1d: { price: vix, bars: vixBars },
    vix1h: { bars: vixHours },
    vix1dQuote: quote(12.4),
    vix9d: quote(18.3),
    vix3m: quote(20.1),
    vvix: quote(88),
    vixLevel: vix,
  };
}

test("analyze marks a 9:30 trend-day breakout as a 0DTE GO with a $1 strike", () => {
  const got = analyze(buildTrendDayTape(), stamp(15, 11, 0));
  assert.equal(got.error, undefined);
  assert.ok(got.readings.rsi >= 72 && got.readings.rsi <= 76, `RSI ${got.readings.rsi}`);
  assert.equal(got.vol.vix, 18.92);
  assert.ok(got.readings.volRatio >= 1.9);
  assert.equal(got.decision.trendDayException.triggered, true, got.decision.trendDayException.failed.map((item) => item.id).join(","));
  assert.equal(got.decision.dte0.verdict, "GO", got.decision.dte0.reason);
  assert.equal(got.decision.dte0.exception, true);
  assert.match(got.decision.dte0.exceptionLabel, /TREND-DAY BREAKOUT EXCEPTION · ELEVATED RSI/);
  assert.equal(got.decision.dte0.showStrike, true);
  assert.equal(got.plans.dte0.strike.strike, Math.round(got.headerPrice) <= got.headerPrice ? Math.round(got.headerPrice) : Math.round(got.headerPrice) - 1);
  assert.match(got.plans.dte0.profitTake.detail, /\$150–\$200/);
  assert.equal(got.call0dte.exception, true);
  assert.equal(got.call.go, false);

  const ten = analyze(buildTrendDayTape({ signalHour: 10, signalMin: 30 }), stamp(15, 11, 40));
  assert.equal(ten.decision.dte0.verdict, "GO", ten.decision.dte0.reason);
  assert.equal(ten.decision.dte0.exception, true);
});

test("analyze keeps the conservative NO-GO when a trend-day gate fails", () => {
  const cases = [
    ["RSI above 76", buildTrendDayTape({ lastJump: 4.0 }), stamp(15, 11, 0)],
    ["VIX at 20", buildTrendDayTape({ vix: 20, vixNow: 20 }), stamp(15, 11, 0)],
    ["VIX rising", buildTrendDayTape({ vixNow: 19.6 }), stamp(15, 11, 0)],
    ["volume under 1.50×", buildTrendDayTape({ vol: 1_200_000 }), stamp(15, 11, 0)],
    ["close below top 20%", buildTrendDayTape({ closeHaircut: 1.1 }), stamp(15, 11, 0)],
    ["11:30 bar", buildTrendDayTape({ signalHour: 11, signalMin: 30 }), stamp(15, 12, 40)],
    ["overhead resistance", buildTrendDayTape({ overhead: true }), stamp(15, 11, 0)],
    ["market closed", buildTrendDayTape(), stamp(15, 18, 5)],
  ];
  for (const [name, raw, now] of cases) {
    const got = analyze(raw, now);
    assert.equal(got.error, undefined, name);
    assert.equal(got.decision.dte0.verdict, "NO-GO", `${name}: ${got.decision.dte0.reason}`);
    assert.equal(got.decision.dte0.exception, false, name);
    assert.equal(got.plans.dte0.strike, null, name);
    assert.ok(got.decision.dte0.blockers.length > 0, name);
  }
  const chase = analyze(buildTrendDayTape({ lastJump: 4.0 }), stamp(15, 11, 0));
  assert.match(chase.decision.dte0.blockers.join(" "), /76|72|Extended/);
  const thin = analyze(buildTrendDayTape({ vol: 1_200_000 }), stamp(15, 11, 0));
  assert.match(thin.decision.dte0.blockers.join(" "), /RSI|72|Extended/);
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
