/**
 * Indicator math and Mason's XSP call / put rules.
 * Bars are completed regular-session candles only. EMA is seeded with an SMA.
 * RSI and ATR use Wilder smoothing. MACD is 12, 26, 9. Session VWAP and its
 * standard-deviation bands are volume-weighted from 5-minute bars.
 */

export const ET = "America/New_York";

const etFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: ET,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  weekday: "short",
  hourCycle: "h23",
});
const etCache = new Map();

export function etParts(epochSec) {
  const cached = etCache.get(epochSec);
  if (cached) return cached;
  const parts = etFormat.formatToParts(new Date(epochSec * 1000));
  const map = {};
  for (const part of parts) map[part.type] = part.value;
  let hour = Number(map.hour);
  if (hour === 24) hour = 0;
  const minute = Number(map.minute);
  const result = {
    year: map.year,
    month: map.month,
    day: map.day,
    hour,
    minute,
    minutes: hour * 60 + minute,
    weekday: map.weekday,
    dateKey: `${map.year}-${map.month}-${map.day}`,
  };
  etCache.set(epochSec, result);
  return result;
}

export function isCashSession(epochSec) {
  const p = etParts(epochSec);
  if (p.weekday === "Sat" || p.weekday === "Sun") return false;
  return p.minutes >= 9 * 60 + 30 && p.minutes < 16 * 60;
}

/** Bar end, capped at 16:00 ET so the 15:30 hour finishes at the cash close. */
export function rthEndSec(epochSec, intervalSec) {
  const p = etParts(epochSec);
  const toClose = (16 * 60 - p.minutes) * 60;
  return epochSec + Math.min(intervalSec, Math.max(toClose, 0));
}

export function completedRthBars(bars, intervalSec, nowSec) {
  const out = [];
  for (const b of bars) {
    if (![b.o, b.h, b.l, b.c].every((n) => Number.isFinite(n))) continue;
    const p = etParts(b.t);
    if (p.minutes < 9 * 60 + 30 || p.minutes >= 16 * 60) continue;
    if (nowSec < rthEndSec(b.t, intervalSec)) continue;
    const range = b.h - b.l;
    if (intervalSec <= 300 && !(b.v > 0) && b.c > 0 && range > b.c * 0.025) continue;
    out.push(b);
  }
  return out;
}

export function dropIncomplete(bars, nowSec) {
  if (bars.length < 2) return bars.slice();
  const last = bars[bars.length - 1];
  const gap = Math.max(60, last.t - bars[bars.length - 2].t);
  if (nowSec < last.t + gap) return bars.slice(0, -1);
  return bars.slice();
}

export function weekKey(epochSec) {
  const p = etParts(epochSec);
  const utc = new Date(Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day)));
  const day = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - day);
  const yearStart = Date.UTC(utc.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((utc.getTime() - yearStart) / 86400000 + 1) / 7);
  return `${utc.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

export function completedWeeks(bars, nowSec) {
  if (!bars.length) return [];
  const last = bars[bars.length - 1];
  if (weekKey(last.t) !== weekKey(nowSec)) return bars.slice();
  const now = etParts(nowSec);
  const done = now.weekday === "Sat" || now.weekday === "Sun" || (now.weekday === "Fri" && now.minutes >= 16 * 60);
  return done ? bars.slice() : bars.slice(0, -1);
}

export function ema(values, period) {
  const out = new Array(values.length).fill(null);
  if (values.length < period) return out;
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  let prev = sum / period;
  out[period - 1] = prev;
  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

export function rsiWilder(closes, period = 14) {
  const out = new Array(closes.length).fill(null);
  if (closes.length <= period) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gain += d;
    else loss -= d;
  }
  let avgGain = gain / period;
  let avgLoss = loss / period;
  const value = (ag, al) => (al === 0 ? 100 : 100 - 100 / (1 + ag / al));
  out[period] = value(avgGain, avgLoss);
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    const g = d > 0 ? d : 0;
    const l = d < 0 ? -d : 0;
    avgGain = (avgGain * (period - 1) + g) / period;
    avgLoss = (avgLoss * (period - 1) + l) / period;
    out[i] = value(avgGain, avgLoss);
  }
  return out;
}

export function atrWilder(bars, period = 14) {
  const out = new Array(bars.length).fill(null);
  if (bars.length <= period) return out;
  const trs = [];
  for (let i = 1; i < bars.length; i++) {
    const prev = bars[i - 1].c;
    trs.push(Math.max(bars[i].h - bars[i].l, Math.abs(bars[i].h - prev), Math.abs(bars[i].l - prev)));
  }
  let atr = 0;
  for (let i = 0; i < period; i++) atr += trs[i];
  atr /= period;
  out[period] = atr;
  for (let i = period; i < trs.length; i++) {
    atr = (atr * (period - 1) + trs[i]) / period;
    out[i + 1] = atr;
  }
  return out;
}

export function macd(closes, fast = 12, slow = 26, signal = 9) {
  const emaFast = ema(closes, fast);
  const emaSlow = ema(closes, slow);
  const line = closes.map((_, i) => (emaFast[i] == null || emaSlow[i] == null ? null : emaFast[i] - emaSlow[i]));
  const compact = [];
  const index = [];
  for (let i = 0; i < line.length; i++) {
    if (line[i] != null) {
      compact.push(line[i]);
      index.push(i);
    }
  }
  const sigCompact = ema(compact, signal);
  const sig = new Array(closes.length).fill(null);
  const hist = new Array(closes.length).fill(null);
  for (let j = 0; j < index.length; j++) {
    sig[index[j]] = sigCompact[j];
    if (sigCompact[j] != null) hist[index[j]] = line[index[j]] - sigCompact[j];
  }
  return { line, signal: sig, hist };
}

export function vwapBands(bars) {
  let pv = 0;
  let pv2 = 0;
  let vv = 0;
  let last = null;
  const vwap = [];
  const upper1 = [];
  const lower1 = [];
  const upper2 = [];
  const lower2 = [];
  for (const b of bars) {
    if (b.v > 0) {
      const tp = (b.h + b.l + b.c) / 3;
      pv += tp * b.v;
      pv2 += tp * tp * b.v;
      vv += b.v;
      const mid = pv / vv;
      const sd = Math.sqrt(Math.max(0, pv2 / vv - mid * mid));
      last = { vwap: mid, sd };
    }
    if (!last) {
      vwap.push(null);
      upper1.push(null);
      lower1.push(null);
      upper2.push(null);
      lower2.push(null);
    } else {
      vwap.push(last.vwap);
      upper1.push(last.vwap + last.sd);
      lower1.push(last.vwap - last.sd);
      upper2.push(last.vwap + 2 * last.sd);
      lower2.push(last.vwap - 2 * last.sd);
    }
  }
  return { vwap, upper1, lower1, upper2, lower2 };
}

export function floorPivots(high, low, close) {
  const p = (high + low + close) / 3;
  return {
    p,
    r1: 2 * p - low,
    s1: 2 * p - high,
    r2: p + (high - low),
    s2: p - (high - low),
  };
}

export function swingPoints(bars, span) {
  const highs = [];
  const lows = [];
  for (let i = span; i < bars.length - span; i++) {
    let isHigh = true;
    let isLow = true;
    for (let j = 1; j <= span; j++) {
      if (bars[i].h <= bars[i - j].h || bars[i].h <= bars[i + j].h) isHigh = false;
      if (bars[i].l >= bars[i - j].l || bars[i].l >= bars[i + j].l) isLow = false;
    }
    if (isHigh) highs.push({ t: bars[i].t, price: bars[i].h });
    if (isLow) lows.push({ t: bars[i].t, price: bars[i].l });
  }
  return { highs, lows };
}

export function expectedMove(price, ivPercent, days) {
  if (![price, ivPercent, days].every((n) => Number.isFinite(n) && n > 0)) return null;
  return price * (ivPercent / 100) * Math.sqrt(days / 365);
}

export function sessionFractionRemaining(nowSec, sessionDate) {
  const p = etParts(nowSec);
  if (p.dateKey !== sessionDate) return 0;
  if (p.minutes >= 16 * 60) return 0;
  if (p.minutes <= 9 * 60 + 30) return 1;
  return (16 * 60 - p.minutes) / 390;
}

export function remainingHourBars(nowSec, sessionDate) {
  const p = etParts(nowSec);
  if (p.dateKey !== sessionDate || p.minutes >= 16 * 60) return 0;
  let n = 0;
  for (let m = 9 * 60 + 30; m < 16 * 60; m += 60) {
    if (p.minutes < m + 60) n += 1;
  }
  return n;
}

export function dailyStats(series) {
  const bars = series?.bars || [];
  const price = Number.isFinite(series?.price) ? series.price : bars.at?.(-1)?.c ?? bars[bars.length - 1]?.c ?? null;
  if (!bars.length || !Number.isFinite(price)) {
    return { price, prev: null, change: null, changePct: null, ret5: null };
  }
  const last = bars[bars.length - 1].c;
  const aligned = Math.abs(price - last) / Math.abs(last) < 0.001;
  const prev = aligned ? (bars.length >= 2 ? bars[bars.length - 2].c : null) : last;
  const change = prev ? price - prev : null;
  const changePct = prev ? (price / prev - 1) * 100 : series.changePct ?? null;
  const baseIdx = (aligned ? bars.length - 1 : bars.length) - 5;
  const base = baseIdx >= 0 ? bars[baseIdx].c : null;
  const ret5 = base ? (price / base - 1) * 100 : null;
  return { price, prev, change, changePct, ret5 };
}

export function compactYahooResult(result) {
  const q = result?.indicators?.quote?.[0];
  if (!result?.timestamp || !q?.close) return null;
  const bars = [];
  const num = (value) => (typeof value === "number" && Number.isFinite(value) ? value : null);
  for (let i = 0; i < result.timestamp.length; i++) {
    const c = num(q.close[i]);
    if (c == null) continue;
    const o = num(q.open?.[i]) ?? c;
    const h = num(q.high?.[i]) ?? c;
    const l = num(q.low?.[i]) ?? c;
    bars.push([result.timestamp[i], o, h, l, c, q.volume?.[i] || 0]);
  }
  const meta = result.meta || {};
  return {
    price: typeof meta.regularMarketPrice === "number" ? meta.regularMarketPrice : null,
    changePct: typeof meta.regularMarketChangePercent === "number" ? meta.regularMarketChangePercent : null,
    bars,
  };
}

export function inflateSeries(series) {
  if (!series) return { price: null, changePct: null, bars: [] };
  return {
    price: series.price ?? null,
    changePct: series.changePct ?? null,
    bars: (series.bars || []).map((bar) =>
      Array.isArray(bar) ? { t: bar[0], o: bar[1], h: bar[2], l: bar[3], c: bar[4], v: bar[5] || 0 } : bar,
    ),
  };
}

function lastFinite(values, offset = 0) {
  let seen = 0;
  for (let i = values.length - 1; i >= 0; i--) {
    if (values[i] == null || !Number.isFinite(values[i])) continue;
    if (seen === offset) return { index: i, value: values[i] };
    seen += 1;
  }
  return null;
}

function ohlc(bar) {
  if (!bar) return null;
  return {
    o: bar.o ?? bar.open,
    h: bar.h ?? bar.high,
    l: bar.l ?? bar.low,
    c: bar.c ?? bar.close,
  };
}

function closeLocation(bar) {
  const b = ohlc(bar);
  const range = b.h - b.l;
  if (!(range > 0)) return null;
  return (b.c - b.l) / range;
}

function bullishEngulfing(cur, prev) {
  const a = ohlc(cur);
  const b = ohlc(prev);
  if (!a || !b) return false;
  return b.c < b.o && a.c > a.o && a.o <= b.c && a.c >= b.o;
}

function bearishEngulfing(cur, prev) {
  const a = ohlc(cur);
  const b = ohlc(prev);
  if (!a || !b) return false;
  return b.c > b.o && a.c < a.o && a.o >= b.c && a.c <= b.o;
}

function taggedReversal(bar, levels, pad, side) {
  for (const level of levels) {
    if (!Number.isFinite(level)) continue;
    if (side === "call" && bar.c > bar.o && bar.l <= level + pad && bar.c > level) return level;
    if (side === "put" && bar.c < bar.o && bar.h >= level - pad && bar.c < level) return level;
  }
  return null;
}

/**
 * Call rules need every check. Puts mirror them.
 * Volume at 1.1× is required on a breakout or breakdown; other triggers
 * still report the ratio and do not fail the volume rule.
 * RSI above 72 (calls) or below 28 (puts) is a hard veto.
 */
export function evaluateChecks(side, f) {
  const bull = f.close > f.open;
  const bear = f.close < f.open;
  const loc = closeLocation(f);
  const topPct = loc == null ? null : (1 - loc) * 100;
  const bottomPct = loc == null ? null : loc * 100;
  const range = f.high - f.low;
  const rangeRatio = f.atr > 0 ? range / f.atr : 0;
  const wide = rangeRatio >= 0.75;
  const engulf = side === "call" ? bullishEngulfing(f, f.prev) : bearishEngulfing(f, f.prev);
  const reversal = taggedReversal(
    { o: f.open, h: f.high, l: f.low, c: f.close },
    side === "call" ? f.supports : f.resistances,
    f.atr * 0.15,
    side,
  );
  const locationTrigger =
    side === "call" ? bull && topPct != null && topPct <= 30 && wide : bear && bottomPct != null && bottomPct <= 30 && wide;
  const trigger = locationTrigger || engulf || reversal != null;

  let triggerDetail;
  if (locationTrigger) {
    const where = side === "call" ? `top ${topPct.toFixed(0)}%` : `bottom ${bottomPct.toFixed(0)}%`;
    const strong = (side === "call" ? topPct : bottomPct) <= 25;
    triggerDetail = `${side === "call" ? "Bullish" : "Bearish"} close in the ${where} of a ${range.toFixed(2)} range (${rangeRatio.toFixed(2)}× ATR)${strong ? ". Strong close." : "."}`;
  } else if (engulf) {
    triggerDetail = side === "call" ? "Bullish engulfing of the prior candle." : "Bearish engulfing of the prior candle.";
  } else if (reversal != null) {
    triggerDetail = `${side === "call" ? "Reversal off support" : "Reversal off resistance"} near ${reversal.toFixed(2)}.`;
  } else {
    const where = topPct == null
      ? "the bar has no range"
      : side === "call"
        ? `close is ${topPct.toFixed(0)}% below the high`
        : `close is ${bottomPct.toFixed(0)}% above the low`;
    triggerDetail = `No trigger. ${where}, range ${rangeRatio.toFixed(2)}× ATR. Need a close in the outer 30% and at least 0.75× ATR, an engulfing bar, or a reversal.`;
  }

  const above9 = f.close > f.ema9;
  const above20 = f.close > f.ema20;
  const held20 = f.prevClose > f.ema20;
  let location;
  let locationDetail;
  if (side === "call") {
    location = f.aboveVwap && above9 && above20;
    const ema20Word = above20 ? (held20 ? "holding the 20 EMA" : "reclaimed the 20 EMA") : "below the 20 EMA";
    locationDetail = `SPY ${f.spyClose.toFixed(2)} ${f.aboveVwap ? "above" : "below"} VWAP ${f.vwap.toFixed(2)}. XSP ${f.close.toFixed(2)} ${above9 ? "above" : "below"} the 9 EMA (${f.ema9.toFixed(2)}), ${ema20Word} (${f.ema20.toFixed(2)}).`;
  } else {
    location = !f.aboveVwap && !above9 && !above20;
    const ema20Word = !above20 ? (held20 ? "lost the 20 EMA" : "below the 20 EMA") : "still above the 20 EMA";
    locationDetail = `SPY ${f.spyClose.toFixed(2)} ${f.aboveVwap ? "above" : "below"} VWAP ${f.vwap.toFixed(2)}. XSP ${f.close.toFixed(2)} ${above9 ? "above" : "below"} the 9 EMA (${f.ema9.toFixed(2)}), ${ema20Word} (${f.ema20.toFixed(2)}).`;
  }

  const rising = f.rsi > f.rsiPrev;
  let rsiPass;
  let rsiDetail;
  if (side === "call") {
    const chase = f.rsi > 72;
    const band = rising && f.rsi >= 50 && f.rsi <= 68;
    const curl = f.rsiPrev < 40 && rising && f.rsi <= 68;
    rsiPass = !chase && (band || curl);
    rsiDetail = chase
      ? `RSI ${f.rsi.toFixed(1)} (prior ${f.rsiPrev.toFixed(1)}) is above 72. Do not chase.`
      : `RSI ${f.rsi.toFixed(1)} from ${f.rsiPrev.toFixed(1)}. ${band ? "Rising inside 50–68." : curl ? "Curling up from below 40." : "Need a rise inside 50–68, or a curl up from below 40."}`;
  } else {
    const chase = f.rsi < 28;
    const band = !rising && f.rsi >= 32 && f.rsi <= 50;
    const curl = f.rsiPrev > 60 && !rising && f.rsi >= 28;
    rsiPass = !chase && (band || curl);
    rsiDetail = chase
      ? `RSI ${f.rsi.toFixed(1)} (prior ${f.rsiPrev.toFixed(1)}) is below 28. Do not chase.`
      : `RSI ${f.rsi.toFixed(1)} from ${f.rsiPrev.toFixed(1)}. ${band ? "Falling inside 32–50." : curl ? "Curling down from above 60." : "Need a fall inside 32–50, or a curl down from above 60."}`;
  }

  const histUp = f.hist > f.histPrev;
  const lineUp = f.macd > f.macdPrev;
  const macdPass = side === "call" ? f.hist > 0 || (histUp && lineUp) : f.hist < 0 || (!histUp && !lineUp);
  const macdDetail = `MACD ${f.macd.toFixed(2)}, signal ${(f.macd - f.hist).toFixed(2)}, hist ${f.hist.toFixed(2)} (${histUp ? "rising" : "falling"}).`;

  const breakout = side === "call" ? f.brokeOutUp : f.brokeOutDown;
  const volPass = !breakout || f.volRatio >= 1.1;
  const volDetail = breakout
    ? `Breakout volume ${f.volRatio.toFixed(2)}× the prior 20-bar average (${f.volRatio >= 1.1 ? "clears" : "below"} 1.10×).`
    : `Not a ${side === "call" ? "breakout" : "breakdown"}. Volume is ${f.volRatio.toFixed(2)}× and does not gate this bar.`;

  const vixPass = side === "call" ? f.vixDir === "falling" || f.vixDir === "flat" : f.vixDir === "rising";
  const vixDetail = `VIX is ${f.vixDir} (${f.vixChangePct >= 0 ? "+" : ""}${f.vixChangePct.toFixed(1)}% on the day). ${
    side === "call" ? "Calls want flat or falling VIX." : "Puts want rising VIX."
  }`;

  const checks = [
    { id: "trigger", name: "Trigger candle", pass: trigger, detail: triggerDetail },
    { id: "location", name: side === "call" ? "VWAP and 9 / 20 EMA" : "Below VWAP and 9 / 20 EMA", pass: location, detail: locationDetail },
    { id: "rsi", name: "RSI (14)", pass: rsiPass, detail: rsiDetail },
    { id: "macd", name: "MACD (12, 26, 9)", pass: macdPass, detail: macdDetail },
    { id: "volume", name: "Volume", pass: volPass, detail: volDetail },
    { id: "vix", name: "VIX", pass: vixPass, detail: vixDetail },
  ];
  const passed = checks.filter((c) => c.pass).length;
  return {
    go: passed === checks.length,
    score: Math.round((passed / checks.length) * 100),
    passed,
    total: checks.length,
    checks,
    trigger,
    locationTrigger,
    engulf,
    reversal,
    breakout,
    topPct,
    bottomPct,
    rangeRatio,
  };
}

function vixDirection(dayChangePct, hourChange) {
  if (dayChangePct <= -1 || (hourChange <= -0.15 && dayChangePct <= 0.5)) return "falling";
  if (dayChangePct >= 1 || hourChange >= 0.25) return "rising";
  return "flat";
}

function barsOnDate(bars, dateKey) {
  return bars.filter((b) => etParts(b.t).dateKey === dateKey);
}

function openingRange(bars, minutes) {
  const start = 9 * 60 + 30;
  const end = start + minutes;
  const slice = bars.filter((b) => {
    const m = etParts(b.t).minutes;
    return m >= start && m < end;
  });
  if (!slice.length) return null;
  return {
    high: Math.max(...slice.map((b) => b.h)),
    low: Math.min(...slice.map((b) => b.l)),
    complete: slice.length >= minutes / 5,
    bars: slice.length,
  };
}

function premarket(bars, dateKey) {
  const slice = bars.filter((b) => {
    const p = etParts(b.t);
    if (p.dateKey !== dateKey || p.minutes < 4 * 60 || p.minutes >= 9 * 60 + 30) return false;
    if (!(b.v > 0) && b.c > 0 && b.h - b.l > b.c * 0.02) return false;
    return true;
  });
  if (!slice.length) return null;
  return {
    high: Math.max(...slice.map((b) => b.h)),
    low: Math.min(...slice.map((b) => b.l)),
  };
}

function priorDaily(daily, sessionDate) {
  const prior = [...daily].reverse().find((b) => etParts(b.t).dateKey < sessionDate);
  return prior || null;
}

function completedDaily(daily, nowSec) {
  const today = etParts(nowSec).dateKey;
  const open = isCashSession(nowSec);
  return daily.filter((b) => etParts(b.t).dateKey < today || (!open && etParts(b.t).dateKey === today));
}

function scaleAt(spyBar, xspBar, fallback) {
  if (spyBar && xspBar && spyBar.c) return xspBar.c / spyBar.c;
  return fallback;
}

function eventDateKey(iso) {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return etParts(Math.floor(ms / 1000)).dateKey;
}

function nextWeekday(dateKey) {
  const [y, m, d] = dateKey.split("-").map(Number);
  for (let i = 1; i <= 7; i++) {
    const dt = new Date(Date.UTC(y, m - 1, d + i));
    const wd = dt.getUTCDay();
    if (wd !== 0 && wd !== 6) return dt.toISOString().slice(0, 10);
  }
  return dateKey;
}

function highImpact(events, dateKey) {
  return (events || []).filter((e) => e.country === "USD" && e.impact === "High" && eventDateKey(e.date) === dateKey);
}

export function analyze(raw, nowSec = Math.floor(Date.now() / 1000)) {
  const xsp1h = completedRthBars(raw.xsp1h.bars, 3600, nowSec);
  const spy1h = completedRthBars(raw.spy1h.bars, 3600, nowSec);
  const xsp5 = completedRthBars(raw.xsp5m.bars, 300, nowSec);
  const spy5 = completedRthBars(raw.spy5m.bars, 300, nowSec);
  if (xsp1h.length < 40 || spy1h.length < 40) {
    return { error: "Not enough completed 1H bars to compute the indicators." };
  }

  const signal = xsp1h[xsp1h.length - 1];
  const sessionDate = etParts(signal.t).dateKey;
  const signalEnd = rthEndSec(signal.t, 3600);
  const spyByTime = new Map(spy1h.map((b) => [b.t, b]));
  let spySignal = spyByTime.get(signal.t) || null;
  if (!spySignal) {
    for (let i = spy1h.length - 1; i >= 0; i--) {
      if (spy1h[i].t <= signal.t) {
        spySignal = spy1h[i];
        break;
      }
    }
  }
  if (!spySignal) return { error: "SPY hourly bars are missing for the last XSP bar." };

  const xCloses = xsp1h.map((b) => b.c);
  const ema9 = ema(xCloses, 9);
  const ema20 = ema(xCloses, 20);
  const rsi = rsiWilder(xCloses, 14);
  const atr = atrWilder(xsp1h, 14);
  const macdAll = macd(xCloses);
  const i = xsp1h.length - 1;
  const ema9Now = ema9[i];
  const ema20Now = ema20[i];
  const rsiNow = rsi[i];
  const rsiPrev = rsi[i - 1];
  const atrNow = atr[i];
  const macdNow = macdAll.line[i];
  const histNow = macdAll.hist[i];
  const macdPrev = macdAll.line[i - 1];
  const histPrev = macdAll.hist[i - 1];
  if ([ema9Now, ema20Now, rsiNow, rsiPrev, atrNow, macdNow, histNow, macdPrev, histPrev].some((n) => n == null)) {
    return { error: "Indicator warmup is incomplete." };
  }

  const sessionSpy5 = barsOnDate(spy5, sessionDate).filter((b) => rthEndSec(b.t, 300) <= signalEnd && b.v > 0);
  const sessionXsp5 = barsOnDate(xsp5, sessionDate).filter((b) => rthEndSec(b.t, 300) <= signalEnd);
  const vwapAll = vwapBands(sessionSpy5);
  const vwapNow = vwapAll.vwap.length ? vwapAll.vwap[vwapAll.vwap.length - 1] : null;
  if (vwapNow == null) return { error: "Session VWAP is unavailable for the last completed bar." };

  const vols = spy1h.map((b) => b.v);
  const spyIndex = spy1h.indexOf(spySignal);
  const volStart = Math.max(0, spyIndex - 20);
  const volWindow = vols.slice(volStart, spyIndex).filter((v) => v > 0);
  const volAvg = volWindow.length ? volWindow.reduce((a, b) => a + b, 0) / volWindow.length : 0;
  const volRatio = volAvg > 0 ? spySignal.v / volAvg : 0;

  const prev20 = xsp1h.slice(Math.max(0, i - 20), i);
  const priorHigh = prev20.length ? Math.max(...prev20.map((b) => b.h)) : null;
  const priorLow = prev20.length ? Math.min(...prev20.map((b) => b.l)) : null;

  const daily = completedDaily(raw.xsp1d.bars, nowSec);
  const previousDay = priorDaily(daily, sessionDate);
  const pivots = previousDay ? floorPivots(previousDay.h, previousDay.l, previousDay.c) : null;
  const dailySwings = swingPoints(daily, 5);
  const weekly = completedWeeks(raw.xsp1w.bars, nowSec);
  const weeklySwings = swingPoints(weekly, 2);
  const swingHigh = dailySwings.highs.at(-1) || null;
  const swingLow = dailySwings.lows.at(-1) || null;
  const weekHigh = weeklySwings.highs.at(-1) || null;
  const weekLow = weeklySwings.lows.at(-1) || null;

  const or15 = openingRange(sessionXsp5, 15);
  const or30 = openingRange(sessionXsp5, 30);
  const pmXsp = premarket(raw.xsp5m.bars, sessionDate);

  const ratio = spySignal.c ? signal.c / spySignal.c : 1;
  const pmSpy = premarket(raw.spy5m.bars, sessionDate);
  const pm = pmXsp || (pmSpy ? { high: pmSpy.high * ratio, low: pmSpy.low * ratio, scaled: true } : null);
  const scaled = (value) => (Number.isFinite(value) ? value * ratio : null);
  const scaledVwap = scaled(vwapNow);
  const band = {
    vwap: scaledVwap,
    upper1: scaled(vwapAll.upper1.at(-1)),
    lower1: scaled(vwapAll.lower1.at(-1)),
    upper2: scaled(vwapAll.upper2.at(-1)),
    lower2: scaled(vwapAll.lower2.at(-1)),
    spyVwap: vwapNow,
    ratio,
  };

  const supports = [previousDay?.l, pivots?.s1, swingLow?.price, ema20Now, scaledVwap].filter((n) => Number.isFinite(n));
  const resistances = [previousDay?.h, pivots?.r1, swingHigh?.price, ema20Now, scaledVwap].filter((n) => Number.isFinite(n));
  const brokeOutUp =
    (priorHigh != null && signal.c > priorHigh) ||
    (previousDay && signal.c > previousDay.h) ||
    (or30 && signal.c > or30.high);
  const brokeOutDown =
    (priorLow != null && signal.c < priorLow) ||
    (previousDay && signal.c < previousDay.l) ||
    (or30 && signal.c < or30.low);

  const vixDaily = raw.vix1d.bars.filter((b) => {
    if (!Number.isFinite(b.c)) return false;
    const key = etParts(b.t).dateKey;
    const today = etParts(nowSec).dateKey;
    return key < today || (key === today && !isCashSession(nowSec));
  });
  const vixHourly = dropIncomplete(raw.vix1h.bars.filter((b) => Number.isFinite(b.c)), nowSec);
  const vixLast = vixDaily.at(-1);
  const vixPrevDay = vixDaily.at(-2);
  const vixChangePct = vixLast && vixPrevDay ? (vixLast.c / vixPrevDay.c - 1) * 100 : 0;
  let hourChange = 0;
  if (vixHourly.length >= 2) hourChange = vixHourly.at(-1).c - vixHourly.at(-2).c;
  const vixDir = vixDirection(vixChangePct, hourChange);
  const vixLevel = raw.vixLevel ?? vixLast?.c ?? null;

  const volQuote = (series) => {
    const stats = dailyStats(series);
    return stats.price;
  };
  const vix1d = volQuote(raw.vix1dQuote) ?? vixLevel;
  const vix9d = volQuote(raw.vix9d);
  const vix3m = volQuote(raw.vix3m);
  const vvix = volQuote(raw.vvix);

  const prevBar = xsp1h[i - 1];
  const features = {
    open: signal.o,
    high: signal.h,
    low: signal.l,
    close: signal.c,
    prev: prevBar,
    prevClose: prevBar.c,
    ema9: ema9Now,
    ema20: ema20Now,
    atr: atrNow,
    rsi: rsiNow,
    rsiPrev,
    macd: macdNow,
    macdPrev,
    hist: histNow,
    histPrev,
    aboveVwap: spySignal.c > vwapNow,
    spyClose: spySignal.c,
    vwap: vwapNow,
    volRatio,
    brokeOutUp,
    brokeOutDown,
    vixDir,
    vixChangePct,
    supports,
    resistances,
  };
  const call = evaluateChecks("call", features);
  const put = evaluateChecks("put", features);

  const xspStats = dailyStats(raw.xsp1d.price ? raw.xsp1d : { ...raw.xsp1d, price: signal.c });
  const spyStats = dailyStats(raw.spy1d);
  const headerPrice = Number.isFinite(raw.xsp1h.price) ? raw.xsp1h.price : xspStats.price;

  const cashOpen = isCashSession(nowSec);
  const fraction = sessionFractionRemaining(nowSec, sessionDate);
  const barsLeft = remainingHourBars(nowSec, sessionDate);
  const barMinutes = etParts(signal.t).minutes;
  const is1530 = barMinutes >= 15 * 60 + 30;
  const morningMidday = barMinutes <= 13 * 60 + 30;
  const todayKey = etParts(nowSec).dateKey;
  const nextKey = nextWeekday(cashOpen ? todayKey : sessionDate);
  const impactSession = highImpact(raw.calendar, sessionDate);
  const impactNext = highImpact(raw.calendar, nextKey);
  const blockToday = impactSession.length > 0 && (sessionDate === todayKey || cashOpen);

  const priceForMove = headerPrice;
  const dayMove = (iv) => expectedMove(priceForMove, iv, 1);
  const atrFull = atrNow * Math.sqrt(7);

  function rangeAround(move) {
    if (move == null) return null;
    return { low: priceForMove - move, high: priceForMove + move, move };
  }

  const dte0Move = fraction > 0 ? expectedMove(priceForMove, vix1d, fraction) : dayMove(vix1d);
  const dte0 = {
    id: "0dte",
    title: "0DTE",
    window: "Same day",
    bias: "neutral",
    dte: "0DTE",
    reason: "",
    invalidation: null,
    em: rangeAround(dte0Move),
    emNote: fraction > 0 ? "VIX1D, fraction of the session still open" : "Session closed. Next session uses VIX1D and 1 day",
    atrMove: barsLeft > 0 ? atrNow * Math.sqrt(barsLeft) : atrFull,
    atrNote: barsLeft > 0 ? `${barsLeft} hour bars left` : "ATR × √7, a full session",
    flag: null,
  };
  const highConvictionCall = call.go && call.breakout && features.volRatio >= 1.1 && vixDir === "falling" && morningMidday && !is1530;
  const highConvictionPut = put.go && put.breakout && features.volRatio >= 1.1 && vixDir === "rising" && morningMidday && !is1530;
  if (is1530) {
    dte0.reason = "The 3:30 PM bar is never a 0DTE entry.";
  } else if (blockToday) {
    dte0.reason = `Blocked. High-impact USD: ${impactSession[0].title}.`;
    dte0.flag = "release";
  } else if (!morningMidday || fraction === 0) {
    dte0.reason = fraction === 0 ? "Session is closed. 0DTE is finished for this bar." : "0DTE is only for a morning or midday breakout.";
  } else if (highConvictionCall) {
    dte0.bias = "call";
    dte0.reason = "High-conviction breakout: strong volume, falling VIX, and full call confluence.";
    dte0.invalidation = signal.l;
  } else if (highConvictionPut) {
    dte0.bias = "put";
    dte0.reason = "High-conviction breakdown: strong volume, rising VIX, and full put confluence.";
    dte0.invalidation = signal.h;
  } else {
    dte0.reason = "0DTE stays off without a high-conviction morning or midday breakout, strong volume, and a VIX tailwind.";
  }
  if (impactNext.length && fraction === 0) {
    dte0.flag = "release";
    dte0.reason += ` Next session has ${impactNext[0].title}.`;
  }

  const dte1Move = dayMove(vix1d);
  const dte1 = {
    id: "1dte",
    title: "1DTE",
    window: "Next session",
    bias: "neutral",
    dte: "1DTE",
    reason: "",
    invalidation: null,
    em: rangeAround(dte1Move),
    emNote: "VIX1D, 1 calendar day",
    atrMove: atrFull,
    atrNote: "ATR × √7 hourly bars",
    flag: null,
  };
  const block1 = impactSession.length > 0 || impactNext.length > 0;
  if (is1530) dte1.reason = "The 3:30 PM bar is never a 1DTE entry.";
  else if (block1) {
    const name = (impactSession[0] || impactNext[0]).title;
    dte1.reason = `Blocked around a high-impact release (${name}).`;
    dte1.flag = "release";
  } else if (!morningMidday) dte1.reason = "1DTE is only for a morning or midday breakout.";
  else if (highConvictionCall) {
    dte1.bias = "call";
    dte1.reason = "Same high-conviction breakout as 0DTE. 1DTE if the fill needs the next session.";
    dte1.invalidation = signal.l;
  } else if (highConvictionPut) {
    dte1.bias = "put";
    dte1.reason = "Same high-conviction breakdown as 0DTE.";
    dte1.invalidation = signal.h;
  } else dte1.reason = "1DTE stays off without a high-conviction breakout, strong volume, and a VIX tailwind.";

  const trendUp = signal.c > ema9Now && ema9Now > ema20Now && (histNow > 0 || histNow > histPrev);
  const trendDown = signal.c < ema9Now && ema9Now < ema20Now && (histNow < 0 || histNow < histPrev);
  const bounceUp = signal.c > signal.o && signal.l <= ema9Now + atrNow * 0.2 && signal.c > ema9Now;
  const bounceDown = signal.c < signal.o && signal.h >= ema9Now - atrNow * 0.2 && signal.c < ema9Now;
  const weeklyMove = expectedMove(priceForMove, vix9d, 7);
  const weeklyCard = {
    id: "weekly",
    title: "Weekly",
    window: "5–10 DTE",
    bias: "neutral",
    dte: "5–10 DTE",
    reason: "No trend continuation and no 9/20 EMA bounce on this bar.",
    invalidation: null,
    em: rangeAround(weeklyMove),
    emNote: "VIX9D, 7-day horizon",
    atrMove: atrNow * Math.sqrt(35),
    atrNote: "ATR × √35 (about a week of hours)",
    flag: null,
  };
  if ((trendUp || bounceUp) && !(trendDown || bounceDown) && rsiNow <= 72) {
    weeklyCard.bias = "call";
    weeklyCard.invalidation = Math.min(signal.l, ema20Now);
    weeklyCard.reason = bounceUp && !trendUp
      ? "1H bounce off the 9 EMA. Weekly calls fit a continuation, not a chase."
      : rsiNow > 68
        ? "Uptrend, but RSI is elevated. Prefer a pullback to the 9 or 20 EMA."
        : "Trend continuation above the 9 and 20 EMA. Weekly 5–10 DTE fits.";
  } else if ((trendDown || bounceDown) && !(trendUp || bounceUp) && rsiNow >= 28) {
    weeklyCard.bias = "put";
    weeklyCard.invalidation = Math.max(signal.h, ema9Now);
    weeklyCard.reason = bounceDown && !trendDown
      ? "1H rejection at the 9 EMA. Weekly puts fit if the bounce fails."
      : "Downtrend under the 9 and 20 EMA. Weekly 5–10 DTE fits better than 0DTE.";
  } else if (trendDown && rsiNow < 28) {
    weeklyCard.bias = "put";
    weeklyCard.invalidation = signal.h;
    weeklyCard.reason = "Downtrend, but RSI is below 28. Wait for a bounce to the 9 or 20 EMA instead of chasing.";
    weeklyCard.flag = "extended";
  } else if (trendUp && rsiNow > 72) {
    weeklyCard.bias = "call";
    weeklyCard.invalidation = signal.l;
    weeklyCard.reason = "Uptrend, but RSI is above 72. Wait for a pullback to the 9 or 20 EMA.";
    weeklyCard.flag = "extended";
  }

  const dailyAtr = atrNow * Math.sqrt(7);
  const pad = Math.max(atrNow * 0.35, dailyAtr * 0.12);
  const dailySupports = [previousDay?.l, pivots?.s1, swingLow?.price].filter((n) => Number.isFinite(n));
  const dailyResistances = [previousDay?.h, pivots?.r1, swingHigh?.price].filter((n) => Number.isFinite(n));
  const reversalUp = signal.c > signal.o && dailySupports.some((level) => signal.l <= level + pad && signal.c > level);
  const reversalDown = signal.c < signal.o && dailyResistances.some((level) => signal.h >= level - pad && signal.c < level);
  const monthMove = expectedMove(priceForMove, vixLevel, 30);
  const monthCard = {
    id: "monthly",
    title: "Monthly",
    window: "21–45 DTE",
    bias: "neutral",
    dte: "21–45 DTE",
    reason: vixLevel > 20 ? "VIX is elevated, but this bar is not a swing reversal." : "Monthly is for a swing reversal, or for when VIX is above 20.",
    invalidation: null,
    em: rangeAround(monthMove),
    emNote: "VIX, 30-day tenor",
    atrMove: atrNow * Math.sqrt(21 * 7),
    atrNote: "ATR × √147 (about 21 sessions)",
    flag: null,
  };
  if (reversalUp) {
    monthCard.bias = "call";
    monthCard.invalidation = swingLow?.price ?? previousDay?.l ?? signal.l;
    monthCard.reason = "Swing reversal off daily support. Monthly 21–45 DTE fits.";
  } else if (reversalDown && signal.c < ema20Now) {
    monthCard.bias = "put";
    monthCard.invalidation = swingHigh?.price ?? previousDay?.h ?? signal.h;
    monthCard.reason = "Rejection from daily resistance. Monthly 21–45 DTE fits.";
  } else if (vixLevel > 20 && weeklyCard.bias !== "neutral") {
    monthCard.bias = weeklyCard.bias;
    monthCard.invalidation = weeklyCard.invalidation;
    monthCard.reason = `VIX is ${vixLevel.toFixed(1)}, above 20. Express the ${weeklyCard.bias} idea with 21–45 DTE instead of short-dated premium.`;
    monthCard.flag = "vix";
  }

  const rankWindow = vixDaily.slice(-252).map((b) => b.c);
  const rankLow = rankWindow.length ? Math.min(...rankWindow) : null;
  const rankHigh = rankWindow.length ? Math.max(...rankWindow) : null;
  const vixRank = rankLow != null && rankHigh > rankLow && vixLevel != null ? ((vixLevel - rankLow) / (rankHigh - rankLow)) * 100 : null;
  const ratio9 = vix9d && vixLevel ? vix9d / vixLevel : null;
  const ratio3 = vix3m && vixLevel ? vixLevel / vix3m : null;
  const backwardation = [];
  if (ratio9 != null && ratio9 > 1) backwardation.push("VIX9D is above VIX");
  if (ratio3 != null && ratio3 > 1) backwardation.push("VIX is above VIX3M");

  const spyPct = spyStats.changePct;
  const mapLeaders = (list, group) =>
    list.map(([symbol, name]) => {
      const series = raw.leaders?.[symbol];
      const stats = dailyStats(series || { bars: [] });
      const pct = stats.changePct;
      return {
        symbol,
        name,
        group,
        changePct: pct,
        rs: pct != null && spyPct != null ? pct - spyPct : null,
        ret5: stats.ret5 != null && spyStats.ret5 != null ? stats.ret5 - spyStats.ret5 : null,
      };
    });

  const sectors = mapLeaders(SECTORS, "sector");
  const megas = mapLeaders(MEGAS, "mega");
  const rsp = dailyStats(raw.leaders?.RSP || { bars: [] });
  const sectorsUp = sectors.filter((s) => s.changePct != null && s.changePct > 0).length;
  const sectorsKnown = sectors.filter((s) => s.changePct != null).length;

  const invalidationCall = signal.l;
  const invalidationPut = signal.h;
  let risk;
  if (call.go) {
    risk = {
      tone: "call",
      headline: "Call confluence is complete. Invalidation is the signal-bar low.",
      side: "call",
      invalidation: invalidationCall,
      points: headerPrice - invalidationCall,
    };
  } else if (put.go) {
    risk = {
      tone: "put",
      headline: "Put confluence is complete. Invalidation is the signal-bar high.",
      side: "put",
      invalidation: invalidationPut,
      points: invalidationPut - headerPrice,
    };
  } else {
    risk = {
      tone: "stand-aside",
      headline: "Stand aside. Neither checklist has confluence.",
      side: null,
      invalidation: null,
      points: null,
      referenceLow: invalidationCall,
      referenceHigh: invalidationPut,
    };
  }

  const readings = {
    close: signal.c,
    ema9: ema9Now,
    ema20: ema20Now,
    rsi: rsiNow,
    rsiPrev,
    macd: macdNow,
    signal: macdNow - histNow,
    hist: histNow,
    histPrev,
    atr: atrNow,
    volRatio,
    vol: spySignal.v,
    volAvg,
    vwap: vwapNow,
    scaledVwap,
    aboveVwap: features.aboveVwap,
    ratio,
  };

  const chart = buildCharts({
    xsp1h,
    spy1h,
    xsp5,
    spy5,
    ema9,
    ema20,
    sessionDate,
    band,
    levels: chartLevels({ previousDay, or15, or30, pivots }),
    ratio,
  });

  return {
    barT: signal.t,
    barEnd: signalEnd,
    sessionDate,
    marketOpen: cashOpen,
    headerPrice,
    xsp: xspStats,
    spy: { ...spyStats, signal: spySignal.c },
    readings,
    call,
    put,
    horizons: [dte0, dte1, weeklyCard, monthCard],
    levels: {
      previousDay,
      premarket: pm,
      or15,
      or30,
      pivots,
      swingHigh,
      swingLow,
      weekHigh,
      weekLow,
      band,
    },
    vol: {
      vix: vixLevel,
      vixPrev: vixPrevDay?.c ?? null,
      vixChangePct,
      vixDir,
      vix1d,
      vix9d,
      vix3m,
      vvix,
      ratio9,
      ratio3,
      backwardation,
      rank: vixRank,
      rankLow,
      rankHigh,
      rankDays: rankWindow.length,
    },
    calendar: {
      upcoming: upcomingEvents(raw.calendar, nowSec),
      block0dte: blockToday || (fraction === 0 && impactNext.length > 0),
      impactSession,
      impactNext,
    },
    headlines: raw.headlines || [],
    leaders: {
      sectors,
      megas,
      sectorsUp,
      sectorsKnown,
      rspPct: rsp.changePct,
      spyPct,
      breadth: rsp.changePct != null && spyPct != null ? rsp.changePct - spyPct : null,
    },
    risk: {
      ...risk,
      vix: vixLevel,
      price: headerPrice,
    },
    chart,
    warnings: raw.warnings || [],
  };
}

export const SECTORS = [
  ["XLK", "Technology"],
  ["XLF", "Financials"],
  ["XLE", "Energy"],
  ["XLV", "Health care"],
  ["XLI", "Industrials"],
  ["XLY", "Discretionary"],
  ["XLP", "Staples"],
  ["XLU", "Utilities"],
  ["XLRE", "Real estate"],
  ["XLB", "Materials"],
  ["XLC", "Communications"],
];

export const MEGAS = [
  ["AAPL", "Apple"],
  ["MSFT", "Microsoft"],
  ["NVDA", "Nvidia"],
  ["AMZN", "Amazon"],
  ["GOOGL", "Alphabet"],
  ["META", "Meta"],
  ["TSLA", "Tesla"],
];

function chartLevels({ previousDay, or15, or30, pivots }) {
  const levels = [];
  if (previousDay) {
    levels.push({ price: previousDay.h, label: "PDH", color: "#3dd68c" });
    levels.push({ price: previousDay.l, label: "PDL", color: "#ff5d73" });
  }
  if (or15?.complete) {
    levels.push({ price: or15.high, label: "OR15", color: "#f5b042" });
    levels.push({ price: or15.low, label: "OR15", color: "#f5b042" });
  }
  if (or30?.complete) {
    levels.push({ price: or30.high, label: "OR30", color: "#f0d090" });
    levels.push({ price: or30.low, label: "OR30", color: "#f0d090" });
  }
  if (pivots) levels.push({ price: pivots.p, label: "P", color: "#8eb4ff" });
  return levels;
}

function buildCharts({ xsp1h, spy1h, xsp5, spy5, ema9, ema20, sessionDate, band, levels, ratio }) {
  const spyMap = new Map(spy1h.map((b) => [b.t, b]));
  const h1 = xsp1h.map((b, idx) => ({
    t: b.t,
    o: b.o,
    h: b.h,
    l: b.l,
    c: b.c,
    v: spyMap.get(b.t)?.v || 0,
    ema9: ema9[idx],
    ema20: ema20[idx],
  }));

  const sessions = new Map();
  for (const b of spy5) {
    if (!(b.v > 0)) continue;
    const key = etParts(b.t).dateKey;
    if (!sessions.has(key)) sessions.set(key, []);
    sessions.get(key).push(b);
  }
  const xsp5Map = new Map(xsp5.map((b) => [b.t, b]));
  const spy5ByTime = new Map(spy5.map((b) => [b.t, b]));
  const vwapByTime = new Map();
  for (const [key, bars] of sessions) {
    const bands = vwapBands(bars);
    bars.forEach((b, idx) => {
      const mid = bands.vwap[idx];
      if (mid == null) return;
      const x = xsp5Map.get(b.t);
      const r = scaleAt(b, x, ratio);
      vwapByTime.set(b.t, {
        vwap: mid * r,
        u1: bands.upper1[idx] * r,
        l1: bands.lower1[idx] * r,
        u2: bands.upper2[idx] * r,
        l2: bands.lower2[idx] * r,
      });
    });
  }
  const h1View = h1.map((b) => {
    const key = etParts(b.t).dateKey;
    const day = sessions.get(key) || [];
    const end = rthEndSec(b.t, 3600);
    let snap = null;
    for (const bar of day) {
      if (bar.t + 300 <= end) snap = vwapByTime.get(bar.t);
      else break;
    }
    return { ...b, ...(snap || { vwap: null, u1: null, l1: null, u2: null, l2: null }) };
  });

  const x5closes = xsp5.map((b) => b.c);
  const e9 = ema(x5closes, 9);
  const e20 = ema(x5closes, 20);
  const m5 = xsp5
    .map((b, idx) => {
      const snap = vwapByTime.get(b.t);
      const spy = spy5ByTime.get(b.t);
      return {
        t: b.t,
        o: b.o,
        h: b.h,
        l: b.l,
        c: b.c,
        v: spy?.v || 0,
        ema9: e9[idx],
        ema20: e20[idx],
        vwap: snap?.vwap ?? null,
        u1: snap?.u1 ?? null,
        l1: snap?.l1 ?? null,
        u2: snap?.u2 ?? null,
        l2: snap?.l2 ?? null,
        date: etParts(b.t).dateKey,
      };
    })
    .filter((b) => b.date === sessionDate);

  return {
    h1: { candles: h1View, levels, intervalSec: 3600, defaultCount: 48 },
    m5: { candles: m5, levels, intervalSec: 300, defaultCount: m5.length || 78 },
    band,
  };
}

function upcomingEvents(events, nowSec) {
  return (events || [])
    .filter((e) => e.country === "USD" && (e.impact === "High" || e.impact === "Medium"))
    .map((e) => ({ ...e, ts: Date.parse(e.date) }))
    .filter((e) => Number.isFinite(e.ts) && e.ts >= nowSec - 60 * 60 * 1000)
    .sort((a, b) => a.ts - b.ts)
    .slice(0, 6);
}
