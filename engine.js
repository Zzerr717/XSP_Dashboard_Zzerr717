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
 * Distance above the 9 EMA or session VWAP that means the call is chasing.
 * 1.50× ATR above the 9 EMA, or 1.75× ATR above VWAP scaled onto ^XSP.
 * A missing VWAP does not fail the check.
 */
export function callExtension(f) {
  if (!(f.atr > 0) || !Number.isFinite(f.close) || !Number.isFinite(f.ema9)) {
    return { extended: false, emaDist: null, vwapDist: null, detail: "Extension is unavailable without ATR and the 9 EMA." };
  }
  const emaDist = (f.close - f.ema9) / f.atr;
  const vwapDist = Number.isFinite(f.scaledVwap) ? (f.close - f.scaledVwap) / f.atr : null;
  const extended = emaDist > 1.5 || (vwapDist != null && vwapDist > 1.75);
  const emaText = `${emaDist.toFixed(2)}× ATR ${emaDist >= 0 ? "above" : "below"} the 9 EMA`;
  const vwapText = vwapDist == null ? "VWAP distance not on this bar" : `${vwapDist.toFixed(2)}× ATR vs session VWAP`;
  const detail = extended
    ? `Extended / Mean-Reversion Risk. ${emaText}; ${vwapText}. Do not buy the top.`
    : `Not stretched. ${emaText}; ${vwapText}. The block is 1.50× ATR above the 9 EMA or 1.75× ATR above VWAP.`;
  return { extended, emaDist, vwapDist, detail };
}

export const TREND_DAY_EXCEPTION_LABEL = "TREND-DAY BREAKOUT EXCEPTION · ELEVATED RSI";
export const TREND_DAY_EXCEPTION_REMINDER =
  "Elevated RSI morning trend-day breakout—use a tight stop (bar low / VWAP) and take profits quickly into strength.";

/** Completed 9:30 or 10:30 ET hour only. Midday and afternoon bars never qualify. */
export function isMorningTrendBar(epochSec) {
  if (!Number.isFinite(epochSec)) return false;
  const minutes = etParts(epochSec).minutes;
  return minutes === 9 * 60 + 30 || minutes === 10 * 60 + 30;
}

function closePosition(bar) {
  const loc = closeLocation(bar);
  return loc;
}

function overheadDailyRoom(close, atr, levels) {
  const overhead = (levels || [])
    .filter((item) => item && Number.isFinite(item.price) && item.price > close + 0.02)
    .sort((a, b) => a.price - b.price);
  if (!overhead.length) return { nearest: null, room: null, blocked: false };
  const nearest = overhead[0];
  const room = nearest.price - close;
  const blocked = atr > 0 && room < 0.5 * atr;
  return { nearest, room, blocked };
}

/**
 * Narrow 0DTE override for a morning trend-day breakout.
 * It can lift only the RSI 72–76 ceiling and the 9-EMA / VWAP extension block.
 * Every listed gate must pass. RSI above 76 stays a hard NO-GO.
 */
export function evaluateTrendDayBreakout(ctx) {
  const checks = [];
  const add = (id, name, pass, detail) => {
    checks.push({ id, name, pass: pass === true, detail });
  };

  const morningBar = isMorningTrendBar(ctx.barT);
  const timingOk = ctx.marketOpen === true && morningBar && ctx.signalToday !== false && ctx.clockId !== "closed";
  add(
    "timing",
    "Morning bar",
    timingOk,
    !ctx.marketOpen
      ? "Market Closed — Showing Last Completed RTH Bar. The trend-day exception is off."
      : morningBar
        ? `Completed ${etParts(ctx.barT).hour === 9 ? "9:30" : "10:30"} AM ET bar. Midday and afternoon bars cannot use this exception.`
        : "Need the completed 9:30 AM or 10:30 AM ET bar. Midday, 3:30 PM, and a closed market stay conservative.",
  );

  const rsi = ctx.rsi;
  const rsiOk = Number.isFinite(rsi) && rsi >= 72 && rsi <= 76;
  add(
    "rsiBand",
    "RSI 72–76",
    rsiOk,
    !Number.isFinite(rsi)
      ? "RSI is unavailable."
      : rsi > 76
        ? `RSI ${rsi.toFixed(1)} is above 76.0. Hard NO-GO.`
        : rsi < 72
          ? `RSI ${rsi.toFixed(1)} is below 72.0. The exception is only for the 72.0–76.0 band.`
          : `RSI ${rsi.toFixed(1)} is inside 72.0–76.0.`,
  );

  const pdh = ctx.pdh;
  const orh = ctx.orh;
  const brokePdh = Number.isFinite(pdh) && ctx.close > pdh;
  const brokeOrh = Number.isFinite(orh) && ctx.close > orh;
  const room = overheadDailyRoom(ctx.close, ctx.atr, ctx.dailyResistances);
  const structureOk = (brokePdh || brokeOrh) && !room.blocked;
  const breakText = brokePdh && brokeOrh
    ? `Close ${ctx.close.toFixed(2)} is above PDH ${pdh.toFixed(2)} and ORH ${orh.toFixed(2)}.`
    : brokePdh
      ? `Close ${ctx.close.toFixed(2)} is above PDH ${pdh.toFixed(2)}.`
      : brokeOrh
        ? `Close ${ctx.close.toFixed(2)} is above ORH ${orh.toFixed(2)}.`
        : `Close ${Number.isFinite(ctx.close) ? ctx.close.toFixed(2) : "—"} is not above PDH ${Number.isFinite(pdh) ? pdh.toFixed(2) : "—"} or ORH ${Number.isFinite(orh) ? orh.toFixed(2) : "—"}.`;
  const roomText = room.nearest
    ? ` Room to ${room.nearest.label} ${room.nearest.price.toFixed(2)} is ${room.room.toFixed(2)} pts${room.blocked ? ", under 0.50× 1H ATR. Immediate overhead resistance blocks the exception." : "."}`
    : " No immediate daily resistance is sitting above the close.";
  add("structure", "PDH / ORH breakout with room", structureOk, `${breakText}${roomText}`);

  const range = ctx.high - ctx.low;
  const loc = closePosition({ h: ctx.high, l: ctx.low, c: ctx.close });
  const rangeRatio = ctx.atr > 0 ? range / ctx.atr : 0;
  const body = Math.abs(ctx.close - ctx.open);
  const bodyShare = range > 0 ? body / range : 0;
  const bull = ctx.close > ctx.open;
  const candleOk = bull && loc != null && loc >= 0.8 && rangeRatio >= 1 && bodyShare >= 0.5;
  add(
    "candle",
    "Full-body range expansion",
    candleOk,
    `Close is ${loc == null ? "—" : `${(loc * 100).toFixed(0)}%`} up the range, body ${(bodyShare * 100).toFixed(0)}%, range ${rangeRatio.toFixed(2)}× ATR. Need a bullish full body, close in the top 20%, and at least 1.00× ATR.`,
  );

  const trendOk = ctx.close > ctx.ema9 && ctx.close > ctx.ema20 && ctx.aboveVwap === true;
  add(
    "trend",
    "Above 9 / 20 EMA and VWAP",
    trendOk,
    `XSP ${Number.isFinite(ctx.close) ? ctx.close.toFixed(2) : "—"} vs 9 EMA ${Number.isFinite(ctx.ema9) ? ctx.ema9.toFixed(2) : "—"} and 20 EMA ${Number.isFinite(ctx.ema20) ? ctx.ema20.toFixed(2) : "—"}. SPY is ${ctx.aboveVwap ? "above" : "below"} session VWAP.`,
  );

  const volumeOk = Number.isFinite(ctx.volRatio) && ctx.volRatio >= 1.5;
  add(
    "volume",
    "Institutional volume",
    volumeOk,
    `SPY 1H volume is ${Number.isFinite(ctx.volRatio) ? ctx.volRatio.toFixed(2) : "—"}× the prior 20-bar average. Need at least 1.50×.`,
  );

  const vixOk = Number.isFinite(ctx.vix) && ctx.vix < 20 && ctx.vixFallingOnBar === true;
  add(
    "vix",
    "VIX below 20 and falling",
    vixOk,
    !Number.isFinite(ctx.vix)
      ? "VIX is unavailable."
      : `VIX ${ctx.vix.toFixed(2)} is ${ctx.vix < 20 ? "below" : "at or above"} 20 and ${ctx.vixFallingOnBar ? "falling" : "not falling"} during the bar. Need VIX strictly below 20 and falling.`,
  );

  const macdOk = Number.isFinite(ctx.hist) && Number.isFinite(ctx.histPrev) && ctx.hist > ctx.histPrev;
  add(
    "macd",
    "Expanding MACD histogram",
    macdOk,
    `Histogram ${Number.isFinite(ctx.hist) ? ctx.hist.toFixed(2) : "—"} vs prior ${Number.isFinite(ctx.histPrev) ? ctx.histPrev.toFixed(2) : "—"}. Need an expanding 1H MACD histogram.`,
  );

  const triggered = checks.every((item) => item.pass);
  return {
    triggered,
    label: TREND_DAY_EXCEPTION_LABEL,
    reminder: TREND_DAY_EXCEPTION_REMINDER,
    checks,
    failed: checks.filter((item) => !item.pass),
    brokePdh,
    brokeOrh,
    room: room.room,
    roomLabel: room.nearest?.label ?? null,
    closePosition: loc,
    rangeRatio,
  };
}

/** Keep the conservative call checklist, and show the 0DTE exception on that card. */
export function applyTrendDayChecklist(call, exception, rsi, extended) {
  const show = exception?.triggered === true || (Number.isFinite(rsi) && rsi >= 72) || (extended && exception?.checks?.some((item) => item.id === "timing" && item.pass));
  const checks = call.checks.map((check) => {
    if (!exception?.triggered) return check;
    if (check.id === "rsi" && !check.pass) {
      return {
        ...check,
        pass: true,
        detail: `${check.detail} ${TREND_DAY_EXCEPTION_LABEL}: RSI is inside 72.0–76.0 on a gated morning breakout.`,
      };
    }
    if (check.id === "extension" && !check.pass) {
      return {
        ...check,
        pass: true,
        detail: `${check.detail} ${TREND_DAY_EXCEPTION_LABEL} overrides the extension block on this morning breakout.`,
      };
    }
    return check;
  });
  if (show) {
    checks.push({
      id: "trendDay",
      name: "Trend-day breakout exception",
      pass: exception?.triggered === true,
      detail: exception?.triggered
        ? `${TREND_DAY_EXCEPTION_LABEL}. ${TREND_DAY_EXCEPTION_REMINDER}`
        : `Exception stays off. Failed: ${(exception?.failed || []).map((item) => item.name).join(", ") || "one or more gates"}. Conservative RSI 72 and extension blocks stay on.`,
    });
  }
  const passed = checks.filter((item) => item.pass).length;
  return {
    ...call,
    checks,
    passed,
    total: checks.length,
    go: passed === checks.length,
    score: Math.round((passed / checks.length) * 100),
    exception: exception?.triggered === true,
  };
}

/** Informational 0DTE profit-take reference. Not a quoted premium or a fill. */
export function profitTakeZone(price, targets = []) {
  if (!Number.isFinite(price) || price <= 0) return null;
  const low = price + 2.5;
  const high = price + 3.5;
  const magnets = (targets || []).filter((item) => item && Number.isFinite(item.price) && !/1σ/.test(item.label || ""));
  const magnet = magnets.find((item) => item.price >= price + 2.5 && item.price <= price + 3.5)
    || magnets.find((item) => item.price > price + 0.05)
    || null;
  const magnetText = magnet
    ? ` Nearby ${magnet.label} magnet ${magnet.price.toFixed(2)}.`
    : "";
  return {
    low,
    high,
    moveLow: 2.5,
    moveHigh: 3.5,
    magnet,
    label: "$150–$200 Profit-Take Zone",
    detail: `$150–$200 Profit-Take Zone for 1 ATM / 1-strike-ITM contract. Approximate ^XSP target +$2.50 to +$3.50 above entry (${low.toFixed(2)}–${high.toFixed(2)}).${magnetText} Informational delta-based estimate, not a guaranteed fill.`,
  };
}

/**
 * Call rules need every check. Puts mirror them, without the call anti-chase row.
 * Volume at 1.1× is required on a breakout or breakdown; other triggers
 * still report the ratio and do not fail the volume rule.
 * RSI above 72 (calls) or below 28 (puts) is a hard veto.
 * A call trigger also rejects a doji, a weak body, and a heavy upper wick.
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
  const body = Math.abs(f.close - f.open);
  const upperWick = f.high - Math.max(f.open, f.close);
  const lowerWick = Math.min(f.open, f.close) - f.low;
  const bodyShare = range > 0 ? body / range : 0;
  const upperShare = range > 0 ? upperWick / range : 0;
  const lowerShare = range > 0 ? lowerWick / range : 0;
  const doji = range > 0 && bodyShare < 0.25;
  const weakBody = range > 0 && bodyShare < 0.4;
  const engulf = side === "call" ? bullishEngulfing(f, f.prev) : bearishEngulfing(f, f.prev);
  const reversal = taggedReversal(
    { o: f.open, h: f.high, l: f.low, c: f.close },
    side === "call" ? f.supports : f.resistances,
    f.atr * 0.15,
    side,
  );
  const locationTrigger = side === "call"
    ? bull && topPct != null && topPct <= 30 && wide && !doji && !weakBody
    : bear && bottomPct != null && bottomPct <= 30 && wide && !doji && !weakBody;
  const engulfOk = engulf && bodyShare >= 0.35 && (side === "call" ? upperShare <= 0.35 : lowerShare <= 0.35);
  const reversalOk = reversal != null && (side === "call" ? bull && upperShare <= 0.35 : bear && lowerShare <= 0.35);
  const trigger = locationTrigger || engulfOk || reversalOk;

  let triggerDetail;
  if (locationTrigger) {
    const where = side === "call" ? `top ${topPct.toFixed(0)}%` : `bottom ${bottomPct.toFixed(0)}%`;
    const strong = (side === "call" ? topPct : bottomPct) <= 25;
    triggerDetail = `${side === "call" ? "Bullish" : "Bearish"} close in the ${where} of a ${range.toFixed(2)} range (${rangeRatio.toFixed(2)}× ATR)${strong ? ". Strong close." : "."}`;
  } else if (engulfOk) {
    triggerDetail = side === "call" ? "Bullish engulfing of the prior candle." : "Bearish engulfing of the prior candle.";
  } else if (reversalOk) {
    triggerDetail = `${side === "call" ? "Reversal off support" : "Reversal off resistance"} near ${reversal.toFixed(2)}.`;
  } else if ((side === "call" ? bull : bear) && wide && (doji || weakBody) && (side === "call" ? topPct != null && topPct <= 30 : bottomPct != null && bottomPct <= 30)) {
    triggerDetail = `Weak body / doji. Body is ${(bodyShare * 100).toFixed(0)}% of the range. Need at least 40% to call it a real close.`;
  } else if (side === "call" && (engulf || reversal != null) && upperShare > 0.35) {
    triggerDetail = `Upper wick is ${(upperShare * 100).toFixed(0)}% of the range. Heavy upper-wick rejections are not a call trigger.`;
  } else if ((side === "call" ? bull : bear) && (side === "call" ? topPct != null && topPct <= 30 : bottomPct != null && bottomPct <= 30) && !wide) {
    const edge = side === "call"
      ? (topPct <= 1 ? "at the high" : `in the top ${topPct.toFixed(0)}%`)
      : (bottomPct <= 1 ? "at the low" : `in the bottom ${bottomPct.toFixed(0)}%`);
    triggerDetail = `Close is ${edge}, but the range is only ${rangeRatio.toFixed(2)}× ATR. Need at least 0.75× ATR, or an engulfing bar, or a reversal.`;
  } else {
    const where = topPct == null
      ? "the bar has no range"
      : side === "call"
        ? `close is ${topPct.toFixed(0)}% below the high`
        : `close is ${bottomPct.toFixed(0)}% above the low`;
    const wickNote = side === "call" && upperShare > 0.35
      ? ` Upper wick is ${(upperShare * 100).toFixed(0)}% of the range.`
      : side === "put" && lowerShare > 0.35
        ? ` Lower wick is ${(lowerShare * 100).toFixed(0)}% of the range.`
        : "";
    triggerDetail = `No trigger. ${where}, range ${rangeRatio.toFixed(2)}× ATR.${wickNote} Need a close in the outer 30% and at least 0.75× ATR, an engulfing bar, or a reversal.`;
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
  if (side === "call") {
    const extension = callExtension(f);
    checks.push({ id: "extension", name: "Anti-chase", pass: !extension.extended, detail: extension.detail });
  }
  const passed = checks.filter((c) => c.pass).length;
  return {
    go: passed === checks.length,
    score: Math.round((passed / checks.length) * 100),
    passed,
    total: checks.length,
    checks,
    trigger,
    locationTrigger,
    engulf: engulfOk,
    reversal: reversalOk ? reversal : null,
    breakout,
    topPct,
    bottomPct,
    rangeRatio,
    bodyShare,
    upperShare,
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

export function sma(values, period) {
  const out = new Array(values.length).fill(null);
  if (values.length < period || period <= 0) return out;
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  out[period - 1] = sum / period;
  for (let i = period; i < values.length; i++) {
    sum += values[i] - values[i - period];
    out[i] = sum / period;
  }
  return out;
}

/** Hour the signal bar opened in. 9:30 and 10:30 are prime. 15:30 is the hard no. */
export function barSessionClass(epochSec) {
  const m = etParts(epochSec).minutes;
  if (m >= 15 * 60 + 30) return "hard-no";
  if (m >= 14 * 60 + 30) return "late";
  if (m >= 11 * 60 + 30) return "midday";
  if (m >= 9 * 60 + 30) return "prime";
  return "other";
}

/** Clock window for the regime strip. Independent of which bar has closed. */
export function sessionWindow(nowSec) {
  const p = etParts(nowSec);
  const weekend = p.weekday === "Sat" || p.weekday === "Sun";
  if (weekend || p.minutes < 9 * 60 + 30 || p.minutes >= 16 * 60) {
    const premarket = !weekend && p.minutes >= 4 * 60 && p.minutes < 9 * 60 + 30;
    return {
      id: "closed",
      label: "Market Closed",
      detail: premarket
        ? "Pre-market. Market Closed — Showing Last Completed RTH Bar. Cash session opens 9:30 AM ET."
        : "Market Closed — Showing Last Completed RTH Bar",
    };
  }
  const m = p.minutes;
  if (m >= 15 * 60 + 30) {
    return { id: "hard-no", label: "Hard No-0DTE", detail: "3:30–4:00 PM ET. No new 0DTE — theta crush into the close." };
  }
  if (m >= 14 * 60 + 30) {
    return { id: "late", label: "Late-Day Theta Caution", detail: "2:30–3:30 PM ET. A new 0DTE call is not a GO in this window." };
  }
  if (m >= 11 * 60 + 30) {
    return { id: "midday", label: "Midday Selective", detail: "11:30 AM–2:30 PM ET. Clean breakouts only." };
  }
  return { id: "prime", label: "Prime Opening / Mid-Morning", detail: "9:30–11:30 AM ET." };
}

/** Half the 1σ move, in $1 strikes. 0DTE wings stay $2–$5. 14 DTE wings stay $3–$12. */
export function debitSpreadWidth(expectedMove, horizon) {
  if (!Number.isFinite(expectedMove) || expectedMove <= 0) return null;
  const raw = Math.round(expectedMove * 0.5);
  const cap = horizon === "14d" ? 12 : 5;
  const floor = horizon === "14d" ? 3 : 2;
  return Math.max(floor, Math.min(cap, raw));
}

export const STRIKE_DISCLAIMER =
  "Informational only, not financial advice. This is a $1 strike level derived from the ^XSP price and the expected move. It is not a quoted option premium, a fill, or a recommendation. Options can expire worthless.";

/**
 * XSP calls list in $1 strikes. The idea is the nearest strike that is not
 * out of the money (ATM, or one strike ITM when the nearest dollar is above spot).
 * A debit spread is added only when VIX is above 20 and the expected move exists.
 */
export function callStrikeIdea(price, { expectedMove = null, vix = null, horizon = "0dte" } = {}) {
  if (!Number.isFinite(price) || price <= 0) return null;
  const nearest = Math.round(price);
  const strike = nearest <= price + 1e-9 ? nearest : nearest - 1;
  const itmPoints = price - strike;
  let relation = "1-strike ITM";
  if (itmPoints <= 0.005) relation = "ATM";
  else if (itmPoints <= 0.5) relation = "ATM / slightly ITM";
  const width = Number.isFinite(vix) && vix > 20 ? debitSpreadWidth(expectedMove, horizon) : null;
  const spread = width
    ? { long: strike, short: strike + width, width, label: `$${strike} / $${strike + width} Call Spread` }
    : null;
  const spot = price.toFixed(2);
  const moneyness = itmPoints <= 0.005
    ? `^XSP is ${spot}, on the $${strike} strike (ATM).`
    : `^XSP is ${spot}, so the $${strike} strike is $${itmPoints.toFixed(2)} in the money — higher delta and less theta than the $${strike + 1} call.`;
  let rationale = `$${strike} Call — ${moneyness}`;
  if (spread && Number.isFinite(expectedMove)) {
    rationale = `$${strike} Call, or ${spread.label} — ${moneyness} VIX ${vix.toFixed(1)} is above 20, so the $${width}-wide debit (nearest $1 to half the ±$${expectedMove.toFixed(2)} 1σ) defines the risk.`;
  } else if (Number.isFinite(vix) && vix > 20) {
    rationale = `$${strike} Call — ${moneyness} VIX ${vix.toFixed(1)} is above 20. A debit spread is the defined-risk choice, but no short strike is shown without an expected move.`;
  } else if (Number.isFinite(expectedMove)) {
    rationale = `$${strike} Call — ${moneyness} 1σ expected move is ±$${expectedMove.toFixed(2)}.`;
  }
  return {
    strike,
    label: `$${strike} Call`,
    itmPoints,
    relation,
    spread,
    rationale,
    disclaimer: STRIKE_DISCLAIMER,
  };
}

function uniqueLines(lines) {
  const out = [];
  for (const line of lines) {
    if (!line || out.includes(line)) continue;
    out.push(line);
  }
  return out;
}

/**
 * 0DTE call grade. GO needs the full checklist, an expanding or freshly
 * crossed MACD, volume of at least 1.10×, and a prime or midday bar while
 * that window is still open. VIX above 20 does not block a clean GO.
 */
export function judge0dteCall(ctx) {
  const map = {};
  for (const check of ctx.checks || []) map[check.id] = check;
  const pass = (id) => map[id]?.pass === true;
  const hard = [];
  const notes = [];

  if (!ctx.marketOpen) hard.push("Market Closed — Showing Last Completed RTH Bar. No new 0DTE entry.");
  else if (!ctx.signalToday) hard.push("No completed 1H bar from this session yet. Stand down until the 9:30 ET bar closes at 10:30.");
  else if (!ctx.fresh) hard.push("That 1H bar is no longer a fresh 0DTE signal.");

  if (ctx.barClass === "hard-no") hard.push("The 3:30 PM ET bar is a hard NO-GO. Theta crush. It is never a 0DTE entry.");
  else if (ctx.clockId === "hard-no") hard.push("Hard No-0DTE. The clock is 3:30–4:00 PM ET, so a new 0DTE call is off.");
  else if (ctx.barClass === "late") hard.push("The completed bar is the 2:30 PM hour. That hour is late-day theta, not a 0DTE entry.");

  const exception = ctx.trendDayException || null;
  const exceptionOn = exception?.triggered === true;

  if (ctx.releaseBlocked) hard.push(ctx.releaseText || "High-impact USD release blocks a new 0DTE call.");
  if (!pass("trigger")) hard.push(map.trigger?.detail || "Candle quality failed. Weak bodies, dojis, and upper-wick rejections are out.");
  if (!pass("location")) hard.push(map.location?.detail || "Need ^XSP above the 1H 9 and 20 EMA, and SPY above session VWAP.");
  if (ctx.rsi > 76) hard.push(Number.isFinite(ctx.rsi) ? `RSI ${ctx.rsi.toFixed(1)} is above 76.0. Hard NO-GO.` : "RSI is above 76.0. Hard NO-GO.");
  else if (ctx.rsi > 72 && !exceptionOn) hard.push(map.rsi?.detail || "RSI is above 72. Do not chase.");
  else if (!exceptionOn && !pass("rsi")) notes.push(map.rsi?.detail || "RSI is outside the rising 50–68 band.");
  if (!exceptionOn && ctx.liveExtended) hard.push("Live ^XSP is stretched above the 1H 9 EMA. Extended / Mean-Reversion Risk. Do not buy the top.");
  else if (!exceptionOn && !pass("extension")) hard.push(map.extension?.detail || "Extended / Mean-Reversion Risk.");
  if (!pass("vix")) hard.push(map.vix?.detail || "VIX is rising. 0DTE calls want flat or falling VIX.");
  if (!pass("macd")) hard.push(map.macd?.detail || "MACD is not constructive.");
  if (!pass("volume")) {
    if (ctx.volRatio >= 1) notes.push(map.volume?.detail || "Breakout volume is short of 1.10×.");
    else hard.push(map.volume?.detail || "Breakout volume is below the prior 20-bar average.");
  }
  if (exceptionOn) {
    if (!(ctx.volRatio >= 1.5)) hard.push(`Trend-day exception needs SPY volume of at least 1.50×. This bar is ${Number.isFinite(ctx.volRatio) ? ctx.volRatio.toFixed(2) : "—"}×.`);
    if (!(Number.isFinite(ctx.vix) && ctx.vix < 20)) hard.push("Trend-day exception needs ^VIX strictly below 20.");
    if (ctx.vixFallingOnBar !== true) hard.push("Trend-day exception needs ^VIX falling during the bar.");
    if (!ctx.macdStrong) hard.push("Trend-day exception needs an expanding 1H MACD histogram.");
  }

  const structureBits = [];
  const structure = ctx.structure || {};
  if (structure.brokeOrh) structureBits.push("ORH breakout");
  else if (structure.holdingOrh) structureBits.push("holding above ORH");
  if (structure.reclaimedPdh) structureBits.push("PDH reclaim");
  else if (structure.holdingPdh) structureBits.push("holding PDH");
  if (structure.higherLows) structureBits.push("higher lows");
  const structureText = structureBits.length ? ` Structure: ${structureBits.join(", ")}.` : "";
  const vixHot = Number.isFinite(ctx.vix) && ctx.vix > 20;
  const warning = vixHot
    ? `Elevated VIX (${ctx.vix.toFixed(1)} > 20). Smaller size, quicker profit-taking, consider a call debit spread.`
    : null;
  const vixSentence = warning ? ` ${warning}` : "";

  const rsiOk = exceptionOn || pass("rsi");
  const extensionOk = exceptionOn || (pass("extension") && !ctx.liveExtended);
  const aligned = pass("trigger") && pass("location") && rsiOk && extensionOk && pass("vix") && pass("macd");
  const clockTradable = ctx.clockId === "prime" || ctx.clockId === "midday";
  const timingGo = ctx.marketOpen && ctx.signalToday && ctx.fresh && !ctx.releaseBlocked
    && clockTradable
    && (ctx.barClass === "prime" || ctx.barClass === "midday");
  const clockCaution = ctx.marketOpen && ctx.signalToday && ctx.fresh && !ctx.releaseBlocked
    && ctx.clockId === "late"
    && ctx.barClass === "midday"
    && ctx.barClass !== "hard-no";
  const volumeOk = ctx.volRatio >= 1.1;

  const pack = (fields) => ({
    blockers: fields.verdict === "GO" ? [] : uniqueLines([...(fields.blockers || hard), ...notes]),
    notes,
    warning: fields.verdict === "NO-GO" ? null : warning,
    exception: exceptionOn && fields.verdict === "GO",
    exceptionLabel: exceptionOn && fields.verdict === "GO" ? TREND_DAY_EXCEPTION_LABEL : null,
    exceptionReminder: exceptionOn && fields.verdict === "GO" ? TREND_DAY_EXCEPTION_REMINDER : null,
    exceptionChecks: exception?.checks || [],
    ...fields,
  });

  if (hard.length) {
    return pack({
      verdict: "NO-GO",
      grade: "NO-GO",
      label: "NO-GO",
      conviction: "none",
      showStrike: false,
      reason: hard[0],
      blockers: hard,
    });
  }

  if (timingGo && aligned && ctx.macdStrong && volumeOk && (!exceptionOn || (ctx.volRatio >= 1.5 && Number.isFinite(ctx.vix) && ctx.vix < 20 && ctx.vixFallingOnBar === true))) {
    const prime = ctx.barClass === "prime";
    if (exceptionOn) {
      return pack({
        verdict: "GO",
        grade: "A+",
        label: "HIGH-PROBABILITY GO",
        conviction: "high",
        showStrike: true,
        reason: `${TREND_DAY_EXCEPTION_LABEL}. Grade A+ morning trend-day breakout. RSI is elevated inside 72–76, the bar is a full-body expansion through PDH or ORH, SPY volume is at least 1.50×, and VIX is below 20 and falling. ${TREND_DAY_EXCEPTION_REMINDER}${structureText}`,
      });
    }
    return pack({
      verdict: "GO",
      grade: prime ? "A+" : "A",
      label: "HIGH-PROBABILITY GO",
      conviction: "high",
      showStrike: true,
      reason: `Grade ${prime ? "A+" : "A"} high-conviction. Bullish 1H close, ^XSP above the 9 and 20 EMA, SPY above VWAP, RSI in the buy zone, MACD expanding or freshly crossed, volume at least 1.10×. ${prime ? "Prime window, 9:30–11:30 AM ET." : "Midday selective window, through the 2:30 PM ET close."}${structureText}${vixSentence}`,
    });
  }

  const directional = pass("trigger") && pass("location") && rsiOk && extensionOk && pass("vix");
  const macdSoft = pass("macd") && !ctx.macdStrong;
  const volumeSoft = !pass("volume") && ctx.volRatio >= 1 && ctx.volRatio < 1.1;
  const opened = ctx.marketOpen && ctx.signalToday && ctx.fresh && !ctx.releaseBlocked && ctx.clockId !== "hard-no" && ctx.barClass !== "hard-no" && ctx.barClass !== "late";

  if (clockCaution && aligned && ctx.macdStrong && volumeOk) {
    return pack({
      verdict: "WATCH",
      grade: "B",
      label: "WATCH",
      conviction: "high",
      showStrike: true,
      reason: `Grade B watch. The 1:30–2:30 PM ET bar met the call rules, but the clock is in Late-Day Theta Caution (2:30–3:30 PM ET). Not a GO.${structureText}${vixSentence}`,
      blockers: ["Late-day theta caution. Act on the 1:30–2:30 bar only if you are taking that close now. The 3:30 bar is a hard no."],
    });
  }

  if (opened && clockTradable && directional && macdSoft && volumeOk) {
    return pack({
      verdict: "WATCH",
      grade: "B",
      label: "WATCH",
      conviction: "high",
      showStrike: true,
      reason: `Grade B watch. Trend, candle, RSI, and volume line up, but MACD is not expanding and there is no fresh bullish cross.${structureText}${vixSentence}`,
      blockers: ["MACD is constructive, but the histogram is not expanding and there is no fresh bullish cross."],
    });
  }

  if (opened && clockTradable && directional && ctx.macdStrong && volumeSoft) {
    return pack({
      verdict: "WATCH",
      grade: "B",
      label: "WATCH",
      conviction: "high",
      showStrike: true,
      reason: `Grade B watch. The breakout has the trend and the candle, but volume is ${ctx.volRatio.toFixed(2)}×, short of 1.10×.${structureText}${vixSentence}`,
      blockers: [`Volume is ${ctx.volRatio.toFixed(2)}× the prior 20-bar average, short of the 1.10× breakout rule.`],
    });
  }

  if (opened && clockTradable && aligned && !volumeOk) {
    return pack({
      verdict: "WATCH",
      grade: "B",
      label: "WATCH",
      conviction: "low",
      showStrike: false,
      reason: `Low-volume drift. Volume is ${ctx.volRatio.toFixed(2)}×, under 1.10×, and this bar is not a confirmed breakout. Not a 0DTE call.`,
      blockers: [`Volume is ${ctx.volRatio.toFixed(2)}×. Reject the low-volume drift.`],
    });
  }

  if (opened && clockTradable && pass("trigger") && pass("location") && pass("extension") && pass("vix") && !pass("rsi") && ctx.rsi <= 72) {
    return pack({
      verdict: "WATCH",
      grade: "B",
      label: "WATCH",
      conviction: "low",
      showStrike: false,
      reason: notes[0] || "RSI is outside the buy zone. Watch only.",
      blockers: notes.length ? notes : ["RSI is outside the rising 50–68 band."],
    });
  }

  const why = notes[0] || "Stand down. The strict 0DTE call rules are not all in.";
  return pack({
    verdict: "NO-GO",
    grade: "NO-GO",
    label: "NO-GO",
    conviction: "none",
    showStrike: false,
    reason: why,
    blockers: notes.length ? notes : [why],
  });
}

/**
 * 14 DTE call grade from the 1H EMA stack plus completed daily structure.
 * VIX above 20 changes the expression to a debit spread. It does not hide the trend.
 */
export function judge2WeekCall(ctx) {
  const above9 = ctx.close > ctx.ema9;
  const above20 = ctx.close > ctx.ema20;
  const aligned = above9 && above20 && ctx.ema9 > ctx.ema20;
  const reclaim = above9 && above20 && !(ctx.ema9 > ctx.ema20);
  const have20 = Number.isFinite(ctx.sma20);
  const have50 = Number.isFinite(ctx.sma50);
  const aboveSma20 = have20 && ctx.close > ctx.sma20;
  const aboveSma50 = have50 && ctx.close > ctx.sma50;
  const lostDaily = (ctx.fiveLow != null && ctx.close < ctx.fiveLow)
    || (ctx.pdl != null && ctx.close < ctx.pdl)
    || (ctx.swingLow != null && ctx.close < ctx.swingLow);
  const extended = ctx.extended === true || ctx.rsi > 72;
  const heldBits = [
    ctx.pdl != null ? `PDL ${ctx.pdl.toFixed(2)}` : null,
    ctx.fiveLow != null ? `5-day low ${ctx.fiveLow.toFixed(2)}` : null,
    ctx.swingLow != null ? `swing low ${ctx.swingLow.toFixed(2)}` : null,
  ].filter(Boolean);
  const momentumDetail = ctx.rsi > 72
    ? `RSI ${ctx.rsi.toFixed(1)} is above 72. Extended / Mean-Reversion Risk — wait for a pullback to the 9 or 20 EMA.`
    : ctx.extended
      ? "Extended / Mean-Reversion Risk versus the 1H 9 EMA. Do not chase the 2-week call."
      : ctx.rsi > 68
        ? `RSI ${ctx.rsi.toFixed(1)} is elevated, between 68 and 72. The trend can stay, but this is not a fresh add.`
        : ctx.rsi < 45
          ? `RSI ${ctx.rsi.toFixed(1)} is below 45. Not a confirmed 2-week upswing yet.`
          : `RSI ${ctx.rsi.toFixed(1)} is inside 45–68, and price is not stretched past 1.50× ATR above the 9 EMA.`;
  const checklist = [
    {
      id: "ema",
      name: "1H 9 / 20 EMA",
      pass: aligned,
      detail: aligned
        ? `^XSP ${ctx.close.toFixed(2)} is above the 9 EMA (${ctx.ema9.toFixed(2)}), and the 9 is above the 20 (${ctx.ema20.toFixed(2)}).`
        : reclaim
          ? `Close is back above both EMAs, but the 9 (${ctx.ema9.toFixed(2)}) is not above the 20 (${ctx.ema20.toFixed(2)}) yet.`
          : `Need the close above the 9 and the 20, with the 9 above the 20. Close ${ctx.close.toFixed(2)}, 9 EMA ${ctx.ema9.toFixed(2)}, 20 EMA ${ctx.ema20.toFixed(2)}.`,
    },
    {
      id: "daily",
      name: "Daily 20 / 50 SMA",
      pass: aboveSma20 && aboveSma50,
      detail: !have20 || !have50
        ? "20D or 50D SMA is unavailable, so the daily trend cannot confirm a GO."
        : `Price is ${aboveSma20 ? "above" : "below"} the 20D SMA at ${ctx.sma20.toFixed(2)} and ${aboveSma50 ? "above" : "below"} the 50D SMA at ${ctx.sma50.toFixed(2)}. 5-day high ${ctx.fiveHigh != null ? ctx.fiveHigh.toFixed(2) : "—"}, 5-day low ${ctx.fiveLow != null ? ctx.fiveLow.toFixed(2) : "—"}.`,
    },
    {
      id: "structure",
      name: "Daily structure",
      pass: !lostDaily,
      detail: lostDaily
        ? "Price lost the 5-day low, the prior-day low, or the last daily swing low."
        : `Holding above ${heldBits.join(", ") || "the available daily supports"}.`,
    },
    {
      id: "momentum",
      name: "RSI and extension",
      pass: !extended && ctx.rsi >= 45 && ctx.rsi <= 68,
      detail: momentumDetail,
    },
  ];
  const regimeDetail = !Number.isFinite(ctx.vix)
    ? "VIX is unavailable, so there is no long-call versus spread guidance."
    : ctx.vix > 20
      ? `VIX ${ctx.vix.toFixed(1)} is above 20. Prefer a call debit spread over a naked long call.`
      : `VIX ${ctx.vix.toFixed(1)} is at or below 20. A long call is the simpler expression. A spread still caps the debit.`;
  const warning = Number.isFinite(ctx.vix) && ctx.vix > 20 ? regimeDetail : null;
  const momentumOk = !extended && ctx.rsi >= 45 && ctx.rsi <= 68;
  const dailyOk = aboveSma20 && aboveSma50;
  const dailyPartial = aboveSma20 && !aboveSma50;

  let verdict = "NO-GO";
  let conviction = "none";
  let showStrike = false;
  let reason = "Stand down on the 2-week call.";

  if (aligned && dailyOk && !lostDaily && momentumOk) {
    verdict = "GO";
    conviction = "high";
    showStrike = true;
    reason = `2-week GO. The 1H 9/20 EMAs are stacked up, price is above the 20D and 50D SMAs, and RSI ${ctx.rsi.toFixed(1)} is not extended. ${regimeDetail}`;
  } else if ((aligned || reclaim) && (dailyOk || dailyPartial) && !lostDaily && !extended && ctx.rsi <= 72) {
    const high = aligned && aboveSma20 && ctx.rsi >= 45 && ctx.rsi <= 68;
    verdict = "WATCH";
    conviction = high ? "high" : "low";
    showStrike = high;
    const gap = !aligned
      ? "The 9 EMA has not crossed above the 20 yet."
      : !have50 || !aboveSma50
        ? "Daily price is above the 20D SMA and still under the 50D SMA."
        : momentumDetail;
    reason = `2-week WATCH. ${gap} ${regimeDetail}`;
  } else if ((!have20 || !have50) && (aligned || reclaim) && !lostDaily && !extended) {
    verdict = "WATCH";
    conviction = "low";
    showStrike = false;
    reason = "2-week WATCH. The 20D or 50D SMA is missing, so this cannot be a GO.";
  } else if (extended && (aligned || aboveSma20 || reclaim)) {
    verdict = "WATCH";
    conviction = "low";
    showStrike = false;
    reason = `2-week WATCH only. ${momentumDetail}`;
  } else if (!above20 && !aboveSma20) {
    reason = "2-week NO-GO. ^XSP is under the 1H 20 EMA and under the 20D SMA.";
  } else if (lostDaily) {
    reason = "2-week NO-GO. Daily structure broke through the 5-day low, prior-day low, or swing low.";
  } else {
    const miss = checklist.find((item) => !item.pass);
    reason = miss ? `2-week NO-GO. ${miss.detail}` : reason;
  }

  if (!ctx.marketOpen && (verdict === "GO" || verdict === "WATCH")) reason = `Next cash open. ${reason}`;

  const blockers = verdict === "GO"
    ? []
    : uniqueLines([
      ...checklist.filter((item) => !item.pass).map((item) => item.detail),
    ]);

  return {
    verdict,
    grade: verdict === "GO" ? "A" : verdict === "WATCH" ? "B" : "NO-GO",
    label: verdict,
    conviction,
    showStrike,
    reason,
    blockers,
    checklist,
    regimeDetail,
    warning: verdict === "NO-GO" ? null : warning,
  };
}

function pricedLevel(label, value) {
  return Number.isFinite(value) ? { label, price: value } : null;
}

function levelsAbove(price, items) {
  return items
    .map((item) => (Array.isArray(item) ? pricedLevel(item[0], item[1]) : item))
    .filter((item) => item && item.price > price + 0.05)
    .sort((a, b) => a.price - b.price);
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
  let vixBarChange = null;
  let vixIndex = -1;
  for (let n = vixHourly.length - 1; n >= 0; n--) {
    if (Math.abs(vixHourly[n].t - signal.t) <= 20 * 60 || vixHourly[n].t <= signal.t) {
      vixIndex = n;
      break;
    }
  }
  if (vixIndex > 0) vixBarChange = vixHourly[vixIndex].c - vixHourly[vixIndex - 1].c;
  const vixFallingOnBar = vixBarChange != null && vixBarChange < 0;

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
    scaledVwap,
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
  const orh = or30?.high ?? or15?.high ?? null;
  const structure = {
    brokeOrh: orh != null && signal.c > orh && prevBar.c <= orh,
    holdingOrh: orh != null && signal.c > orh && prevBar.c > orh,
    reclaimedPdh: !!(previousDay && signal.c > previousDay.h && prevBar.c <= previousDay.h),
    holdingPdh: !!(previousDay && signal.c > previousDay.h && prevBar.c > previousDay.h),
    higherLows: signal.l > prevBar.l && prevBar.l > xsp1h[i - 2].l,
  };
  const clock = sessionWindow(nowSec);
  const barClass = barSessionClass(signal.t);
  const signalToday = sessionDate === todayKey;
  const fresh = nowSec - signalEnd <= 70 * 60;
  const barExtended = call.checks.some((item) => item.id === "extension" && item.pass === false);
  const liveExtended = cashOpen && !barExtended && atrNow > 0 && (headerPrice - ema9Now) / atrNow > 1.5;
  const macdStrong = (histNow > 0 && histNow > histPrev) || (histNow > 0 && histPrev <= 0);
  const last5ForRoom = daily.slice(-5);
  const fiveHighForRoom = last5ForRoom.length ? Math.max(...last5ForRoom.map((b) => b.h)) : null;
  const trendDayResistances = [
    previousDay?.h != null ? { label: "PDH", price: previousDay.h } : null,
    pivots?.r1 != null ? { label: "R1", price: pivots.r1 } : null,
    swingHigh?.price != null ? { label: "Swing high", price: swingHigh.price } : null,
    fiveHighForRoom != null ? { label: "5-day high", price: fiveHighForRoom } : null,
    weekHigh?.price != null ? { label: "Week high", price: weekHigh.price } : null,
  ].filter(Boolean);
  const trendDayException = evaluateTrendDayBreakout({
    barT: signal.t,
    marketOpen: cashOpen,
    signalToday,
    clockId: clock.id,
    rsi: rsiNow,
    open: signal.o,
    high: signal.h,
    low: signal.l,
    close: signal.c,
    atr: atrNow,
    ema9: ema9Now,
    ema20: ema20Now,
    aboveVwap: features.aboveVwap,
    volRatio,
    vix: vixLevel,
    vixFallingOnBar,
    hist: histNow,
    histPrev,
    pdh: previousDay?.h ?? null,
    orh,
    dailyResistances: trendDayResistances,
  });
  const call0dte = applyTrendDayChecklist(call, trendDayException, rsiNow, barExtended);
  const dte0Judge = judge0dteCall({
    checks: call.checks,
    barClass,
    clockId: clock.id,
    marketOpen: cashOpen,
    signalToday,
    fresh,
    releaseBlocked: blockToday,
    releaseText: blockToday ? `Blocked. High-impact USD: ${impactSession[0].title}.` : "",
    macdStrong,
    volRatio,
    rsi: rsiNow,
    vix: vixLevel,
    vixFallingOnBar,
    liveExtended,
    structure,
    trendDayException,
  });
  dte0.reason = dte0Judge.reason;
  dte0.verdict = dte0Judge.label;
  dte0.grade = dte0Judge.grade;
  if (dte0Judge.verdict === "GO") {
    dte0.bias = "call";
    dte0.invalidation = signal.l;
    if (dte0Judge.warning) dte0.flag = "vix";
  } else if (dte0Judge.verdict === "WATCH") {
    dte0.bias = "watch";
  } else if (highConvictionPut && cashOpen && signalToday && barClass !== "hard-no" && clock.id !== "hard-no") {
    dte0.bias = "put";
    dte0.verdict = "NO-GO";
    dte0.reason = "Put checklist is complete on this bar. Call buying stays NO-GO.";
    dte0.invalidation = signal.h;
  } else {
    dte0.bias = "neutral";
  }
  if (blockToday) dte0.flag = "release";
  if (impactNext.length && fraction === 0) {
    dte0.flag = "release";
    if (!dte0.reason.includes(impactNext[0].title)) dte0.reason += ` Next session has ${impactNext[0].title}.`;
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
  if (call.go || dte0Judge.verdict === "GO") {
    risk = {
      tone: "call",
      headline: dte0Judge.exception
        ? `${TREND_DAY_EXCEPTION_LABEL}. Invalidation is the signal-bar low or VWAP. Take profits quickly into strength.`
        : "Call confluence is complete. Invalidation is the signal-bar low.",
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

  const dailyCloses = daily.map((b) => b.c);
  const sma20 = sma(dailyCloses, 20).at(-1);
  const sma50 = sma(dailyCloses, 50).at(-1);
  const last5 = daily.slice(-5);
  const fiveHigh = last5.length ? Math.max(...last5.map((b) => b.h)) : null;
  const fiveLow = last5.length ? Math.min(...last5.map((b) => b.l)) : null;
  const extensionNow = callExtension({ close: signal.c, ema9: ema9Now, atr: atrNow, scaledVwap });
  const dte14Judge = judge2WeekCall({
    close: signal.c,
    ema9: ema9Now,
    ema20: ema20Now,
    sma20,
    sma50,
    fiveHigh,
    fiveLow,
    pdl: previousDay?.l ?? null,
    pdh: previousDay?.h ?? null,
    swingLow: swingLow?.price ?? null,
    rsi: rsiNow,
    extended: extensionNow.extended,
    vix: vixLevel,
    marketOpen: cashOpen,
  });
  const move14 = expectedMove(priceForMove, vixLevel, 14);
  const move14vix9 = expectedMove(priceForMove, vix9d, 14);
  const pct14 = move14 != null && priceForMove ? (move14 / priceForMove) * 100 : null;
  const formula14 = move14 != null && Number.isFinite(vixLevel)
    ? `${priceForMove.toFixed(2)} × (${vixLevel.toFixed(2)} / 100) × √(14/365) = ±${move14.toFixed(2)} (${pct14.toFixed(2)}%)`
    : "2-week expected move needs a ^XSP price and ^VIX.";
  const structural14 = [ema20Now, swingLow?.price, previousDay?.l].filter((n) => Number.isFinite(n) && n < priceForMove - 0.25);
  const support14 = [ema20Now, swingLow?.price, previousDay?.l, sma20].filter((n) => Number.isFinite(n) && n < priceForMove);
  const invalid14 = structural14.length ? Math.max(...structural14) : support14.length ? Math.max(...support14) : signal.l;
  const twoWeek = {
    id: "14dte",
    title: "2-Week",
    window: "10–16 DTE",
    bias: dte14Judge.verdict === "GO" ? "call" : dte14Judge.verdict === "WATCH" ? "watch" : "neutral",
    verdict: dte14Judge.label,
    dte: "~14 DTE",
    reason: dte14Judge.reason,
    invalidation: invalid14,
    em: rangeAround(move14),
    emNote: "^VIX × √(14/365)",
    atrMove: atrNow * Math.sqrt(14 * 7),
    atrNote: "ATR × √98, about 14 sessions of hours",
    flag: dte14Judge.warning ? "vix" : null,
    formula: formula14,
  };
  if (dte14Judge.verdict === "NO-GO" && signal.c < ema9Now && ema9Now < ema20Now && rsiNow >= 28) {
    twoWeek.bias = "put";
    twoWeek.reason = `${dte14Judge.reason} Put context: the 1H trend is down under the 9 and 20 EMA.`;
  }

  const fullDayVix1d = dayMove(vix1d);
  const fullDayVix = dayMove(vixLevel);
  const fullDayVix9 = dayMove(vix9d);
  const strikeMove0 = dte0Move ?? fullDayVix1d ?? fullDayVix;
  const strike0 = dte0Judge.showStrike
    ? callStrikeIdea(priceForMove, { expectedMove: strikeMove0, vix: vixLevel, horizon: "0dte" })
    : null;
  const strike14 = dte14Judge.showStrike
    ? callStrikeIdea(priceForMove, { expectedMove: move14, vix: vixLevel, horizon: "14d" })
    : null;
  const round5 = Math.ceil((priceForMove + 0.01) / 5) * 5;
  const targets0 = levelsAbove(priceForMove, [
    ["ORH", orh],
    ["PDH", previousDay?.h],
    ["0.5× session 1σ", strikeMove0 != null ? priceForMove + strikeMove0 * 0.5 : null],
    ["1× session 1σ", strikeMove0 != null ? priceForMove + strikeMove0 : null],
    ["R1", pivots?.r1],
    ["Next $5", round5],
  ]);
  const targets14 = levelsAbove(priceForMove, [
    ["5-day high", fiveHigh],
    ["PDH", previousDay?.h],
    ["0.5× 14-day 1σ", move14 != null ? priceForMove + move14 * 0.5 : null],
    ["1× 14-day 1σ", move14 != null ? priceForMove + move14 : null],
    ["Next $5", round5],
  ]);
  const invalidation0 = [
    pricedLevel("Signal bar low", signal.l),
    pricedLevel("VWAP on XSP", scaledVwap),
    pricedLevel("1H 9 EMA", ema9Now),
    pricedLevel("1H 20 EMA", ema20Now),
  ].filter((item) => item && item.price <= priceForMove + 0.02);
  const overhead0 = levelsAbove(priceForMove, [
    ["ORH", orh],
    ["PDH", previousDay?.h],
    ["R1", pivots?.r1],
    ["Swing high", swingHigh?.price],
  ]);
  const nearest0 = overhead0[0] || null;
  const emDay = fullDayVix1d ?? fullDayVix;
  const plan0 = {
    horizon: "0DTE",
    judge: dte0Judge,
    strike: strike0,
    emRemaining: dte0Move,
    emDay: fullDayVix1d,
    emDayVix: fullDayVix,
    emDayVix9: fullDayVix9,
    fraction,
    emNote: fraction > 0
      ? `Remaining-session 1σ is ^XSP × (^VIX1D / 100) × √(${fraction.toFixed(3)}), the fraction of the 6.5h cash session still open.`
      : "Cash session is closed. The reference 1σ is ^XSP × (^VIX1D / 100) × √(1/365).",
    room: nearest0 ? nearest0.price - priceForMove : null,
    roomLabel: nearest0 ? nearest0.label : null,
    invalidation: invalidation0,
    targets: targets0,
    profitTake: strike0 ? profitTakeZone(priceForMove, targets0) : null,
    zone: strike0
      ? `${strike0.relation} $${strike0.strike} call. The $${strike0.strike + 1} call is the first OTM strike and is not the idea.`
      : "No strike while this is not a GO or a high-conviction watch.",
  };
  const plan14 = {
    horizon: "14 DTE",
    judge: dte14Judge,
    strike: strike14,
    move: move14,
    moveVix9: move14vix9,
    pct: pct14,
    formula: formula14,
    upper: move14 != null ? priceForMove + move14 : null,
    lower: move14 != null ? priceForMove - move14 : null,
    invalidation: invalid14,
    targets: targets14,
    sma20,
    sma50,
    fiveHigh,
    fiveLow,
    pdh: previousDay?.h ?? null,
    pdl: previousDay?.l ?? null,
    zone: strike14
      ? `${strike14.relation} $${strike14.strike} call. A spread, when VIX is above 20, sells the wing near half of the 14-day 1σ.`
      : "No strike while the 2-week call is not a GO or a high-conviction watch.",
    regimeDetail: dte14Judge.regimeDetail,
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
    levels: chartLevels({
      previousDay,
      or15,
      or30,
      pivots,
      emHigh: emDay != null ? priceForMove + emDay : null,
      emLow: emDay != null ? priceForMove - emDay : null,
    }),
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
    call0dte,
    put,
    horizons: [dte0, twoWeek, dte1, weeklyCard, monthCard],
    decision: {
      clock,
      barClass,
      signalToday,
      closedLabel: cashOpen ? null : clock.detail,
      dte0: dte0Judge,
      dte14: dte14Judge,
      trendDayException,
    },
    plans: { dte0: plan0, dte14: plan14 },
    daily: { sma20, sma50, fiveHigh, fiveLow },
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

function chartLevels({ previousDay, or15, or30, pivots, emHigh, emLow }) {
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
  if (Number.isFinite(emHigh) && Number.isFinite(emLow) && emHigh > emLow) {
    levels.push({ price: emHigh, label: "+1σ", color: "#9fd7c4" });
    levels.push({ price: emLow, label: "−1σ", color: "#9fd7c4" });
  }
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
