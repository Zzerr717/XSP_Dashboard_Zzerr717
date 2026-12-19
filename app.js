import {
  MEGAS,
  SECTORS,
  analyze,
  compactYahooResult,
  etParts,
  inflateSeries,
  isCashSession,
} from "./engine.js";
import { createChart } from "./chart.js";

// After `npx wrangler deploy`, paste the workers.dev origin here (no trailing path).
// Leave it blank to keep using the public CORS proxy.
const WORKER_URL = "";
const CORS_PROXY = "https://proxy.cors.dev/";
const YAHOO = "https://query1.finance.yahoo.com";
const CALENDAR_URL = "https://nfs.faireconomy.media/ff_calendar_thisweek.json";
const NEWS_URL = "https://www.cnbc.com/id/100003114/device/rss/rss.html";
const ET = "America/New_York";

const nf = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const price = (n) => (Number.isFinite(n) ? nf.format(n) : "—");
const signed = (n, digits = 2) => (Number.isFinite(n) ? `${n > 0 ? "+" : ""}${n.toFixed(digits)}` : "—");
const percent = (n) => (Number.isFinite(n) ? `${n > 0 ? "+" : ""}${n.toFixed(2)}%` : "—");

function h(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value == null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = String(value);
    else if (key.startsWith("on") && typeof value === "function") node.addEventListener(key.slice(2).toLowerCase(), value);
    else node.setAttribute(key, String(value));
  }
  const list = Array.isArray(children) ? children : [children];
  for (const child of list.flat()) {
    if (child == null || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

function safeUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol === "https:") return url.href;
  } catch {
    /* ignore malformed links */
  }
  return null;
}

function workerBase() {
  const query = new URLSearchParams(location.search).get("api");
  const raw = (query && /^https:\/\//.test(query) ? query : WORKER_URL).trim();
  return raw.replace(/\/$/, "");
}

let proxySlots = 0;
const proxyWaiters = [];

function withProxySlot(run) {
  return new Promise((resolve, reject) => {
    const start = () => {
      proxySlots += 1;
      run().then(resolve, reject).finally(() => {
        proxySlots -= 1;
        const next = proxyWaiters.shift();
        if (next) next();
      });
    };
    if (proxySlots < 4) start();
    else proxyWaiters.push(start);
  });
}

async function getJson(url) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await withProxySlot(() => fetch(url, { cache: "no-store", signal: AbortSignal.timeout(20000) }));
    if (res.status === 429 && attempt === 0) {
      await new Promise((resolve) => setTimeout(resolve, 1200));
      continue;
    }
    if (!res.ok) throw new Error(String(res.status));
    return res.json();
  }
  throw new Error("429");
}

function parseRss(xml) {
  const doc = new DOMParser().parseFromString(xml, "text/xml");
  return [...doc.querySelectorAll("item")].slice(0, 8).map((item) => ({
    title: item.querySelector("title")?.textContent?.trim() || "",
    link: item.querySelector("link")?.textContent?.trim() || "",
    pubDate: item.querySelector("pubDate")?.textContent?.trim() || "",
  })).filter((item) => item.title && safeUrl(item.link));
}

async function loadChart(symbol, query) {
  try {
    const json = await getJson(`${CORS_PROXY}${YAHOO}/v8/finance/chart/${encodeURIComponent(symbol)}?${query}`);
    return compactYahooResult(json.chart?.result?.[0]);
  } catch {
    return null;
  }
}

// Spark is close-only. Use it for quotes and day-change batches, never for candles or VWAP.
async function loadCloses(symbols, query) {
  const map = {};
  try {
    const json = await getJson(`${CORS_PROXY}${YAHOO}/v7/finance/spark?symbols=${symbols.map(encodeURIComponent).join(",")}&${query}`);
    for (const item of json.spark?.result || []) {
      if (item?.response?.[0]) map[item.symbol] = compactYahooResult(item.response[0]);
    }
  } catch {
    return map;
  }
  const missing = symbols.filter((symbol) => !map[symbol]?.bars?.length);
  if (missing.length > 3) return map;
  await Promise.all(missing.map(async (symbol) => {
    map[symbol] = await loadChart(symbol, query);
  }));
  return map;
}

async function loadCalendar() {
  const rows = await getJson(CORS_PROXY + CALENDAR_URL);
  if (!Array.isArray(rows)) return [];
  return rows.filter((row) => row && row.country === "USD").map((row) => ({
    title: String(row.title || ""),
    country: "USD",
    date: String(row.date || ""),
    impact: String(row.impact || ""),
    forecast: String(row.forecast || ""),
    previous: String(row.previous || ""),
  }));
}

async function loadHeadlines() {
  let text;
  try {
    const res = await fetch(NEWS_URL, { cache: "no-store", signal: AbortSignal.timeout(12000) });
    if (!res.ok) throw new Error(String(res.status));
    text = await res.text();
  } catch {
    const res = await fetch(CORS_PROXY + NEWS_URL, { cache: "no-store", signal: AbortSignal.timeout(12000) });
    if (!res.ok) throw new Error(String(res.status));
    text = await res.text();
  }
  return parseRss(text);
}

function requireSeries(raw) {
  const required = [
    ["SPY 1H", raw.spy1h],
    ["XSP 1H", raw.xsp1h],
    ["SPY 5m", raw.spy5m],
    ["XSP 5m", raw.xsp5m],
    ["XSP daily", raw.xsp1d],
    ["VIX daily", raw.vix1d],
  ];
  const missing = required.filter(([, series]) => !series?.bars?.length).map(([name]) => name);
  if (missing.length) throw new Error(`Missing ${missing.join(", ")}.`);
}

async function loadProxy() {
  const warnings = [];
  const jobs = await Promise.all([
    loadChart("SPY", "range=6mo&interval=1h"),
    loadChart("^XSP", "range=6mo&interval=1h"),
    loadChart("SPY", "range=5d&interval=5m&includePrePost=true"),
    loadChart("^XSP", "range=5d&interval=5m&includePrePost=true"),
    loadChart("^XSP", "range=2y&interval=1d"),
    loadChart("^XSP", "range=5y&interval=1wk"),
    loadCloses(["^VIX"], "range=1y&interval=1d"),
    loadCloses(["^VIX"], "range=10d&interval=1h"),
    loadCloses(["^VIX1D", "^VIX9D", "^VIX3M", "^VVIX"], "range=5d&interval=1d"),
    loadCloses(SECTORS.map(([symbol]) => symbol), "range=1mo&interval=1d"),
    loadCloses(["SPY", ...MEGAS.map(([symbol]) => symbol), "RSP"], "range=1mo&interval=1d"),
    loadCalendar().catch(() => {
      warnings.push("Calendar unavailable.");
      return [];
    }),
    loadHeadlines().catch(() => {
      warnings.push("Headlines unavailable.");
      return [];
    }),
  ]);
  const [spy1h, xsp1h, spy5m, xsp5m, xsp1d, xsp1w, vixDaily, vixHour, vol, sectors, mega, calendar, headlines] = jobs;
  if (!xsp1w?.bars?.length) warnings.push("Weekly swings unavailable.");
  if (!vol?.["^VIX1D"]?.bars?.length) warnings.push("VIX1D unavailable. Short-dated expected move is blank.");
  const raw = {
    warnings,
    spy1h,
    xsp1h,
    spy5m,
    xsp5m,
    spy1d: mega?.SPY,
    xsp1d,
    xsp1w,
    vix1d: vixDaily?.["^VIX"],
    vix1h: vixHour?.["^VIX"],
    vix1dQuote: vol?.["^VIX1D"],
    vix9d: vol?.["^VIX9D"],
    vix3m: vol?.["^VIX3M"],
    vvix: vol?.["^VVIX"],
    leaders: { ...(sectors || {}), ...(mega || {}) },
    calendar: calendar || [],
    headlines: headlines || [],
  };
  requireSeries(raw);
  raw.source = "proxy";
  return raw;
}

async function loadWorker(base) {
  const res = await fetch(`${base}/api/dashboard`, { cache: "no-store", signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`Worker responded ${res.status}`);
  const raw = await res.json();
  requireSeries(raw);
  raw.source = "worker";
  return raw;
}

async function loadRaw() {
  const base = workerBase();
  if (!base) return loadProxy();
  try {
    return await loadWorker(base);
  } catch (err) {
    const raw = await loadProxy();
    raw.warnings = [`Worker unavailable (${err.message}). Using the public CORS proxy.`, ...(raw.warnings || [])];
    return raw;
  }
}

function prepare(raw) {
  const keys = ["spy1h", "xsp1h", "spy5m", "xsp5m", "spy1d", "xsp1d", "xsp1w", "vix1d", "vix1h", "vix1dQuote", "vix9d", "vix3m", "vvix"];
  const out = {
    warnings: raw.warnings || [],
    calendar: raw.calendar || [],
    headlines: raw.headlines || [],
    leaders: {},
    source: raw.source || "proxy",
  };
  for (const key of keys) out[key] = inflateSeries(raw[key]);
  for (const [symbol, series] of Object.entries(raw.leaders || {})) out.leaders[symbol] = inflateSeries(series);
  out.vixLevel = out.vix1d.price ?? out.vix1d.bars.at(-1)?.c ?? null;
  return out;
}

function barWindow(start, end) {
  const zone = { timeZone: ET };
  const day = new Intl.DateTimeFormat("en-US", { ...zone, weekday: "short", month: "short", day: "numeric" }).format(new Date(start * 1000));
  const from = new Intl.DateTimeFormat("en-US", { ...zone, hour: "numeric", minute: "2-digit" }).format(new Date(start * 1000));
  const to = new Intl.DateTimeFormat("en-US", { ...zone, hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(new Date(end * 1000));
  return `${day}, ${from}–${to}`;
}

function eventWhen(iso) {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: ET,
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(new Date(ms));
}

function summary(result) {
  if (result.go) return "Every rule lines up on the last completed bar.";
  const missing = result.checks.filter((check) => !check.pass).map((check) => check.name);
  return `Missing ${missing.join(", ")}.`;
}

function renderChecks(id, result) {
  const host = document.getElementById(id);
  host.replaceChildren(...[
    h("div", { class: "verdict-row" }, [
      h("div", { class: `verdict ${result.go ? "go" : "nogo"}`, text: result.go ? "GO" : "NO-GO" }),
      h("div", { class: "score", text: `${result.passed} of ${result.total}` }),
    ]),
    result.exception ? h("p", { class: "exception-badge", text: "TREND-DAY BREAKOUT EXCEPTION · ELEVATED RSI" }) : null,
    result.exception ? h("p", { class: "exception-note", text: "Elevated RSI morning trend-day breakout—use a tight stop (bar low / VWAP) and take profits quickly into strength." }) : null,
    h("p", { class: "why", text: summary(result) }),
    ...result.checks.map((check) => h("div", { class: `check ${check.pass ? "pass" : "fail"}` }, [
      h("span", { class: "mark", text: check.pass ? "PASS" : "FAIL" }),
      h("span", { class: "check-copy" }, [
        h("strong", { text: check.name }),
        h("small", { text: check.detail }),
      ]),
    ])),
  ].filter(Boolean));
}

function definition(label, value) {
  return [h("dt", { text: label }), h("dd", { text: value })];
}

function toneOf(verdict) {
  if (verdict === "GO") return "go";
  if (verdict === "WATCH") return "watch";
  return "nogo";
}

function renderDecision(model) {
  const call = model.decision.dte0;
  const swing = model.decision.dte14;
  const callTone = toneOf(call.verdict);
  const swingTone = toneOf(swing.verdict);
  const callHost = document.getElementById("dte0-decision");
  const swingHost = document.getElementById("dte14-decision");
  callHost.className = `card decision-card ${callTone}`;
  swingHost.className = `card decision-card ${swingTone}`;
  const swingMove = model.plans.dte14;
  const swingRange = swingMove.move == null
    ? "2-week expected move unavailable."
    : `2-week 1σ ±${price(swingMove.move)} (${swingMove.pct.toFixed(2)}%), ${price(swingMove.lower)} – ${price(swingMove.upper)}.`;
  callHost.replaceChildren(...[
    h("p", { class: "kicker", text: "0DTE call" }),
    h("p", { class: `decision-verdict ${callTone}`, text: call.label }),
    call.grade && call.grade !== "NO-GO" ? h("p", { class: "kicker", text: `Grade ${call.grade}` }) : null,
    call.exception ? h("p", { class: "exception-badge", text: call.exceptionLabel || "TREND-DAY BREAKOUT EXCEPTION · ELEVATED RSI" }) : null,
    call.exception ? h("p", { class: "exception-note", text: call.exceptionReminder || "Elevated RSI morning trend-day breakout—use a tight stop (bar low / VWAP) and take profits quickly into strength." }) : null,
    h("p", { class: "decision-why", text: call.reason }),
  ].filter(Boolean));
  swingHost.replaceChildren(...[
    h("p", { class: "kicker", text: "2-week call · ~14 DTE" }),
    h("p", { class: `decision-verdict ${swingTone}`, text: swing.label }),
    swing.grade && swing.grade !== "NO-GO" ? h("p", { class: "kicker", text: `Grade ${swing.grade}` }) : null,
    h("p", { class: "decision-why", text: swing.reason }),
    h("p", { class: "meta", text: swingRange }),
  ].filter(Boolean));

  const vol = model.vol;
  const term = vol.backwardation?.length ? "Backwardation" : vol.ratio9 == null ? "Term n/a" : "Contango";
  const clock = model.decision.clock;
  const regime = document.getElementById("regime");
  regime.className = "card decision-card";
  const change = model.xsp.change;
  regime.replaceChildren(
    h("p", { class: "kicker", text: "^XSP regime" }),
    h("p", { class: "regime-px", text: price(model.headerPrice) }),
    h("p", { class: `chg ${change > 0 ? "up" : change < 0 ? "down" : "flat"}`, text: `${signed(change)}  ${percent(model.xsp.changePct)}` }),
    h("p", { class: "decision-why", text: `Signal-bar SPY ${price(model.spy.signal)} is ${model.readings.aboveVwap ? "above" : "below"} session VWAP ${price(model.readings.vwap)}.` }),
    h("p", { class: "meta", text: `^VIX ${vol.vix == null ? "—" : vol.vix.toFixed(2)} ${vol.vixDir || ""} · VIX9D ${vol.vix9d == null ? "—" : vol.vix9d.toFixed(2)} · ${term}${vol.ratio9 == null ? "" : ` · VIX9D/VIX ${vol.ratio9.toFixed(2)}`}` }),
    h("p", { class: `session-pill ${clock.id}`, text: clock.label }),
    h("p", { class: "meta", text: clock.detail }),
    h("p", { class: "meta", text: `Last completed bar ${barWindow(model.barT, model.barEnd)}.` }),
  );
  const banner = document.getElementById("closed-banner");
  if (model.decision.closedLabel) {
    banner.hidden = false;
    banner.textContent = model.decision.closedLabel;
  } else {
    banner.hidden = true;
    banner.textContent = "";
  }
}

function money(value) {
  return value == null ? "—" : `±${price(value)}`;
}

function levelList(rows) {
  if (!rows?.length) return h("p", { class: "meta", text: "None from the current bar." });
  return h("div", { class: "rows" }, rows.map((row) => h("div", { class: "row" }, [
    h("span", { text: row.label }),
    h("span", { text: price(row.price) }),
  ])));
}

function renderStrike(strike, zone) {
  if (!strike) return null;
  return h("div", { class: "strike" }, [
    h("p", { class: "kicker", text: "Strike idea · not a premium" }),
    h("p", { class: "strike-px", text: strike.label }),
    strike.spread ? h("p", { class: "strike-alt", text: strike.spread.label }) : null,
    h("p", { class: "reason", text: strike.rationale }),
    zone ? h("p", { class: "zone", text: zone }) : null,
    h("p", { class: "disclaimer", text: strike.disclaimer }),
  ]);
}

function renderBlockers(title, lines, soft) {
  const items = (lines || []).filter(Boolean);
  if (!items.length) return null;
  return h("div", { class: soft ? "blockers soft" : "blockers" }, [
    h("p", { class: "kicker", text: title }),
    h("ul", {}, items.map((line) => h("li", { text: line }))),
  ]);
}

function renderPlans(model) {
  const zero = model.plans.dte0;
  const two = model.plans.dte14;
  const zeroTone = toneOf(zero.judge.verdict);
  const twoTone = toneOf(two.judge.verdict);
  const zeroHost = document.getElementById("plan0");
  const twoHost = document.getElementById("plan14");
  const zeroKids = [
    h("h2", { text: "0DTE trade plan" }),
    h("p", { class: `grade-line ${zeroTone}`, text: zero.judge.verdict === "GO" ? `Grade ${zero.judge.grade} · high-probability call` : zero.judge.verdict === "WATCH" ? `Grade ${zero.judge.grade} · selective` : "NO-GO · stand down" }),
    zero.judge.exception ? h("p", { class: "exception-badge", text: zero.judge.exceptionLabel || "TREND-DAY BREAKOUT EXCEPTION · ELEVATED RSI" }) : null,
    zero.judge.exception ? h("p", { class: "exception-note", text: zero.judge.exceptionReminder || "Elevated RSI morning trend-day breakout—use a tight stop (bar low / VWAP) and take profits quickly into strength." }) : null,
    renderStrike(zero.strike, zero.zone),
    zero.profitTake ? h("p", { class: "profit-take", text: zero.profitTake.detail }) : null,
    zero.strike && zero.judge.verdict !== "GO" ? renderBlockers("Why this is not a full GO", zero.judge.blockers, true) : null,
    zero.strike ? null : renderBlockers("Why not to enter", zero.judge.blockers.length ? zero.judge.blockers : [zero.judge.reason]),
    zero.judge.warning ? h("p", { class: "banner vix-warn", text: zero.judge.warning }) : null,
    h("div", { class: "rows" }, [
      h("div", { class: "row" }, [h("span", { text: "Remaining-session 1σ" }), h("span", { text: money(zero.emRemaining) })]),
      h("div", { class: "row" }, [h("span", { text: "Full day from VIX1D" }), h("span", { text: money(zero.emDay) })]),
      h("div", { class: "row" }, [h("span", { text: "Full day from VIX" }), h("span", { text: money(zero.emDayVix) })]),
      h("div", { class: "row" }, [h("span", { text: "Full day from VIX9D" }), h("span", { text: money(zero.emDayVix9) })]),
      h("div", { class: "row" }, [h("span", { text: zero.roomLabel ? `Room to ${zero.roomLabel}` : "Overhead structure" }), h("span", { text: zero.room == null ? "Above ORH, PDH, and R1" : `${zero.room.toFixed(2)} pts` })]),
    ]),
    h("p", { class: "meta", text: zero.emNote }),
    h("h3", { class: "sub", text: "Invalidation" }),
    levelList(zero.invalidation),
    h("h3", { class: "sub", text: "Targets" }),
    levelList(zero.targets),
  ];
  const twoKids = [
    h("h2", { text: "2-week trade plan" }),
    h("p", { class: `grade-line ${twoTone}`, text: two.judge.verdict === "GO" ? "GO · 14 DTE call" : two.judge.verdict === "WATCH" ? "WATCH · 14 DTE" : "NO-GO · stand down" }),
    renderStrike(two.strike, two.zone),
    two.strike && two.judge.verdict !== "GO" ? renderBlockers("Why this is not a full GO", two.judge.blockers, true) : null,
    two.strike ? null : renderBlockers("Why not to enter", two.judge.blockers.length ? two.judge.blockers : [two.judge.reason]),
    two.judge.warning ? h("p", { class: "banner vix-warn", text: two.judge.warning }) : h("p", { class: "reason", text: two.regimeDetail }),
    h("p", { class: "formula", text: two.formula }),
    h("div", { class: "rows" }, [
      h("div", { class: "row" }, [h("span", { text: "1σ upper / lower" }), h("span", { text: two.upper == null ? "—" : `${price(two.upper)} / ${price(two.lower)}` })]),
      h("div", { class: "row" }, [h("span", { text: "VIX9D cross-check" }), h("span", { text: two.moveVix9 == null ? "—" : `${money(two.moveVix9)} on the same √(14/365)` })]),
      h("div", { class: "row" }, [h("span", { text: "20D / 50D SMA" }), h("span", { text: `${price(two.sma20)} / ${price(two.sma50)}` })]),
      h("div", { class: "row" }, [h("span", { text: "5-day high / low" }), h("span", { text: `${price(two.fiveHigh)} / ${price(two.fiveLow)}` })]),
      h("div", { class: "row" }, [h("span", { text: "PDH / PDL" }), h("span", { text: `${price(two.pdh)} / ${price(two.pdl)}` })]),
      h("div", { class: "row" }, [h("span", { text: "Swing invalidation" }), h("span", { text: price(two.invalidation) })]),
    ]),
    h("p", { class: "meta", text: "Primary 1σ is ^XSP × (^VIX / 100) × √(14/365). VIX is a 30-day implied vol, scaled by the square root of time. It is not a listed 14-day IV. The VIX9D line uses that same clock with the 9-day tenor as a cross-check." }),
    h("h3", { class: "sub", text: "2-week checklist" }),
    ...two.judge.checklist.map((item) => h("div", { class: `check ${item.pass ? "pass" : "fail"}` }, [
      h("span", { class: "mark", text: item.pass ? "PASS" : "FAIL" }),
      h("span", { class: "check-copy" }, [
        h("strong", { text: item.name }),
        h("small", { text: item.detail }),
      ]),
    ])),
    h("h3", { class: "sub", text: "Magnets" }),
    levelList(two.targets),
  ];
  zeroHost.replaceChildren(...zeroKids.filter(Boolean));
  twoHost.replaceChildren(...twoKids.filter(Boolean));
}

function renderHorizons(model) {
  document.getElementById("horizons").replaceChildren(...model.horizons.map((card) => {
    const band = card.em;
    const big = card.verdict === "HIGH-PROBABILITY GO"
      ? "GO"
      : card.verdict || (card.bias === "neutral" ? "NEUTRAL" : card.bias.toUpperCase());
    const tone = card.verdict ? toneOf(card.verdict === "HIGH-PROBABILITY GO" ? "GO" : card.verdict) : card.bias;
    return h("article", { class: `horizon bias-${card.bias}` }, [
      h("header", {}, [
        h("h3", { text: card.title }),
        h("span", { text: card.window }),
      ]),
      h("div", { class: `bias ${tone}`, text: big }),
      h("p", { class: "reason", text: card.reason }),
      h("dl", {}, [
        definition("Suggested", card.bias === "neutral" ? "Stand aside" : card.bias === "watch" ? "Watch" : card.dte),
        definition("Invalidation", card.invalidation == null ? "—" : price(card.invalidation)),
        definition("VIX 1σ", band ? `${price(band.low)} – ${price(band.high)}` : "—"),
        definition("ATR check", card.atrMove == null ? "—" : `±${price(card.atrMove)}`),
      ]),
      h("p", { class: "meta", text: `${card.formula ? `${card.formula}. ` : ""}${card.emNote}. ${card.atrNote}. Calculated estimate, not a forecast.` }),
    ]);
  }));
}

function levelRows(rows) {
  return h("div", { class: "rows" }, rows.map((row) => h("div", { class: "row" }, [
    h("span", { text: row[0] }),
    h("span", { text: row[1] }),
  ])));
}

function renderLevels(model) {
  const levels = model.levels;
  const prev = levels.previousDay;
  const swing = (point) => (point ? price(point.price) : "—");
  const levelNote = levels.premarket?.scaled
    ? h("p", { class: "meta", text: "^XSP has no premarket prints on Yahoo. High and low are the SPY premarket range, scaled onto XSP." })
    : null;
  const levelTable = levelRows([
    ["Prior high", prev ? price(prev.h) : "—"],
    ["Prior low", prev ? price(prev.l) : "—"],
    ["Prior close", prev ? price(prev.c) : "—"],
    ["Premarket high", levels.premarket ? price(levels.premarket.high) : "—"],
    ["Premarket low", levels.premarket ? price(levels.premarket.low) : "—"],
    ["Daily swing high", swing(levels.swingHigh)],
    ["Daily swing low", swing(levels.swingLow)],
    ["Weekly swing high", swing(levels.weekHigh)],
    ["Weekly swing low", swing(levels.weekLow)],
  ]);
  document.getElementById("levels").replaceChildren(...(levelNote ? [levelTable, levelNote] : [levelTable]));
  const or = (range) => (range ? `${price(range.high)} / ${price(range.low)}${range.complete ? "" : " (forming)"}` : "—");
  const pivots = levels.pivots;
  const band = levels.band;
  document.getElementById("ranges").replaceChildren(
    levelRows([
      ["OR 15m high / low", or(levels.or15)],
      ["OR 30m high / low", or(levels.or30)],
      ["Pivot P", pivots ? price(pivots.p) : "—"],
      ["R1 / R2", pivots ? `${price(pivots.r1)} / ${price(pivots.r2)}` : "—"],
      ["S1 / S2", pivots ? `${price(pivots.s1)} / ${price(pivots.s2)}` : "—"],
      ["VWAP (XSP scale)", price(band.vwap)],
      ["VWAP ±1σ", `${price(band.upper1)} / ${price(band.lower1)}`],
      ["VWAP ±2σ", `${price(band.upper2)} / ${price(band.lower2)}`],
      ["SPY VWAP", `${price(band.spyVwap)} · ${model.readings.aboveVwap ? "SPY above" : "SPY below"}`],
    ]),
    h("p", { class: "meta", text: `VWAP is SPY session volume, scaled onto XSP by ${band.ratio.toFixed(4)}.` }),
  );
}

function renderVol(model) {
  const vol = model.vol;
  const quotes = [
    ["VIX1D", vol.vix1d],
    ["VIX9D", vol.vix9d],
    ["VIX", vol.vix],
    ["VIX3M", vol.vix3m],
    ["VVIX", vol.vvix],
  ];
  const host = document.getElementById("vol");
  const kids = [
    h("div", { class: "vol-grid" }, quotes.map(([label, value]) => h("div", {}, [
      h("span", { class: "k", text: label }),
      h("span", { class: "v", text: value == null ? "—" : value.toFixed(2) }),
    ]))),
    h("div", { class: "rows" }, [
      h("div", { class: "row" }, [h("span", { text: "VIX9D / VIX" }), h("span", { text: vol.ratio9 == null ? "—" : vol.ratio9.toFixed(2) })]),
      h("div", { class: "row" }, [h("span", { text: "VIX / VIX3M" }), h("span", { text: vol.ratio3 == null ? "—" : vol.ratio3.toFixed(2) })]),
      h("div", { class: "row" }, [h("span", { text: "1Y VIX rank" }), h("span", { text: vol.rank == null ? "—" : `${vol.rank.toFixed(0)}%` })]),
    ]),
  ];
  if (vol.rank != null) {
    kids.push(h("div", { class: "meter", title: `Low ${vol.rankLow?.toFixed(1)} · high ${vol.rankHigh?.toFixed(1)} over ${vol.rankDays} sessions` }, [
      h("span", { style: `width:${Math.max(0, Math.min(100, vol.rank)).toFixed(1)}%` }),
    ]));
    kids.push(h("p", { class: "meta", text: `Rank is (VIX − 1Y low) / (1Y high − 1Y low). Range ${vol.rankLow.toFixed(1)}–${vol.rankHigh.toFixed(1)}.` }));
  }
  if (vol.backwardation.length) {
    kids.unshift(h("p", { class: "banner", text: `Backwardation: ${vol.backwardation.join(". ")}.` }));
  } else {
    kids.push(h("p", { class: "meta", text: "Term structure is in contango (short tenor is not above the longer one)." }));
  }
  host.replaceChildren(...kids);
}

function heatCell(item) {
  const pct = item.changePct;
  const tone = pct == null ? "flat" : pct > 0.05 ? "up" : pct < -0.05 ? "down" : "flat";
  const intensity = pct == null ? 0 : Math.min(0.55, Math.abs(pct) / 2.5 * 0.55);
  const bg = tone === "up"
    ? `rgba(61,214,140,${0.08 + intensity})`
    : tone === "down"
      ? `rgba(255,93,115,${0.08 + intensity})`
      : "rgba(255,255,255,0.03)";
  return h("div", { class: "cell", style: `background:${bg}` }, [
    h("span", { class: "sym", text: item.symbol }),
    h("span", { class: `pct ${tone}`, text: percent(pct) }),
    h("span", { class: "rs", text: `RS ${signed(item.rs)} · 5D ${signed(item.ret5)}` }),
  ]);
}

function renderLeaders(model) {
  const leaders = model.leaders;
  const breadth = leaders.breadth;
  const broad = breadth != null && breadth > 0.05;
  const narrow = breadth != null && breadth < -0.05;
  document.getElementById("leaders").replaceChildren(
    h("p", { class: "lead-summary" }, [
      h("strong", { text: leaders.sectorsKnown ? `${leaders.sectorsUp} of ${leaders.sectorsKnown} sectors higher` : "Sectors unavailable" }),
      document.createTextNode(breadth == null
        ? ""
        : broad
          ? ` · RSP is ahead of SPY by ${breadth.toFixed(2)} pts. Equal-weight is leading.`
          : narrow
            ? ` · RSP is behind SPY by ${Math.abs(breadth).toFixed(2)} pts. Cap-weight is leading.`
            : " · RSP and SPY are about even."),
    ]),
    h("h3", { class: "sub", text: "Sectors" }),
    h("div", { class: "heat" }, leaders.sectors.map(heatCell)),
    h("h3", { class: "sub", text: "Mega-caps" }),
    h("div", { class: "heat" }, leaders.megas.map(heatCell)),
    h("p", { class: "meta", text: `RSP ${percent(leaders.rspPct)} versus SPY ${percent(leaders.spyPct)}. RS is the day change minus SPY. 5D is the five-session excess return.` }),
  );
}

function renderRisk(model) {
  const risk = model.risk;
  const vixHigh = risk.vix != null && risk.vix > 20;
  const blocks = [
    h("p", { class: `risk-head ${risk.tone}`, text: risk.headline }),
  ];
  if (risk.side) {
    blocks.push(h("div", { class: "rows" }, [
      h("div", { class: "row" }, [h("span", { text: "Invalidation" }), h("span", { text: price(risk.invalidation) })]),
      h("div", { class: "row" }, [h("span", { text: "Distance from last price" }), h("span", { text: `${Math.abs(risk.points).toFixed(2)} pts · about $${Math.abs(risk.points * 100).toFixed(0)} of index value` })]),
    ]));
  } else {
    blocks.push(h("p", { class: "reason", text: `If a position is already open, the last bar's low is ${price(risk.referenceLow)} and its high is ${price(risk.referenceHigh)}. Those are reference points, not a new entry.` }));
  }
  blocks.push(h("p", { class: "reason", text: "Size from the premium you can lose. XSP pays $100 per index point, which prices the width of a spread. A long option's maximum loss is the debit, and the invalidation is the price that says the thesis is wrong." }));
  blocks.push(h("p", { class: "reason", text: vixHigh
    ? `VIX is ${risk.vix.toFixed(1)}, above 20. Prefer a debit spread so the risk is defined. Short-dated outright premium is expensive in this regime.`
    : `VIX is ${risk.vix == null ? "unavailable" : risk.vix.toFixed(1)}. At 20 or below, outright premium is less punitive, and a spread is still the defined-risk choice.` }));
  blocks.push(h("p", { class: "disclaimer", text: "Not investment advice. Options, especially short-dated, carry a high risk of rapid loss. Cross-check every level on a live chart." }));
  document.getElementById("risk").replaceChildren(...blocks);
}

function renderCalendar(model) {
  const events = model.calendar.upcoming;
  const host = document.getElementById("calendar");
  if (!events.length) {
    host.replaceChildren(h("p", { class: "meta", text: model.warnings.some((w) => w.startsWith("Calendar")) ? "Calendar did not load." : "No upcoming medium or high-impact USD events in this week's feed." }));
    return;
  }
  host.replaceChildren(h("ul", { class: "events" }, events.map((event) => h("li", {}, [
    h("span", { class: `impact ${event.impact === "High" ? "high" : "med"}`, text: event.impact }),
    h("span", { class: "event-copy" }, [
      h("strong", { text: event.title }),
      h("small", { text: `${eventWhen(event.date)}${event.forecast ? ` · fcst ${event.forecast}` : ""}${event.previous ? ` · prev ${event.previous}` : ""}` }),
    ]),
  ]))));
}

function renderHeadlines(model) {
  const host = document.getElementById("headlines");
  if (!model.headlines.length) {
    host.replaceChildren(h("p", { class: "meta", text: "Headlines did not load." }));
    return;
  }
  host.replaceChildren(h("ul", { class: "news" }, model.headlines.slice(0, 6).map((item) => {
    const href = safeUrl(item.link);
    const when = item.pubDate ? new Intl.DateTimeFormat("en-US", { timeZone: ET, hour: "numeric", minute: "2-digit", month: "short", day: "numeric" }).format(new Date(item.pubDate)) : "";
    return h("li", {}, [
      href ? h("a", { href, target: "_blank", rel: "noopener noreferrer", text: item.title }) : h("span", { text: item.title }),
      when ? h("small", { text: when }) : null,
    ]);
  })));
}

function renderQuote(model) {
  const change = model.xsp.change;
  const tone = change > 0 ? "up" : change < 0 ? "down" : "flat";
  const open = model.marketOpen;
  const quote = [
    h("div", { class: "quote-main" }, [
      h("div", { class: "px", text: price(model.headerPrice) }),
      h("div", { class: `chg ${tone}` }, [
        h("span", { text: signed(change) }),
        h("span", { text: percent(model.xsp.changePct) }),
      ]),
      h("div", { class: `pill ${open ? "live" : "closed"}`, text: open ? "CASH OPEN" : "MARKET CLOSED" }),
    ]),
    h("p", { class: "subline", text: `SPY ${price(model.spy.price)} · VWAP ${price(model.readings.vwap)} · volume ${model.readings.volRatio.toFixed(2)}× · VIX ${model.vol.vix?.toFixed(2) ?? "—"} ${model.vol.vixDir}` }),
    h("p", { class: "subline", text: `VIX1D ${model.vol.vix1d?.toFixed(2) ?? "—"} · VIX9D ${model.vol.vix9d?.toFixed(2) ?? "—"} · VIX3M ${model.vol.vix3m?.toFixed(2) ?? "—"}` }),
    h("p", { class: "bar-time" }, [
      h("time", { datetime: new Date(model.barT * 1000).toISOString(), text: `Last completed bar ${barWindow(model.barT, model.barEnd)}` }),
      document.createTextNode(open ? " · refreshes about every 60s" : " · Market Closed — Showing Last Completed RTH Bar"),
    ]),
  ];
  if (Math.abs(model.headerPrice - model.readings.close) > 0.05) {
    quote.push(h("p", { class: "meta", text: `Signal bar close ${price(model.readings.close)}. The header price is the latest print.` }));
  }
  document.getElementById("quote").replaceChildren(...quote);
}

function renderReadings(model) {
  const r = model.readings;
  const chips = [
    ["9 EMA", price(r.ema9)],
    ["20 EMA", price(r.ema20)],
    ["RSI", r.rsi.toFixed(1)],
    ["RSI prior", r.rsiPrev.toFixed(1)],
    ["MACD", r.macd.toFixed(2)],
    ["Hist", r.hist.toFixed(2)],
    ["ATR", r.atr.toFixed(2)],
    ["Vol", `${r.volRatio.toFixed(2)}×`],
  ];
  document.getElementById("readings").replaceChildren(...chips.map(([label, value]) => h("span", { class: "chip" }, [
    document.createTextNode(`${label} `),
    h("b", { text: value }),
  ])));
}

function renderFlag(model) {
  const host = document.getElementById("flag");
  if (!model.calendar.block0dte) {
    host.replaceChildren();
    return;
  }
  const event = model.calendar.impactSession[0] || model.calendar.impactNext[0];
  host.replaceChildren(h("p", { class: "banner", text: `0DTE caution: high-impact USD${event ? ` — ${event.title}` : ""}. Do not hold a same-day contract into that release.` }));
}

const HISTORY_KEY = "xsp-score-history-v1";

function recordScores(model) {
  let rows = [];
  try {
    rows = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
    if (!Array.isArray(rows)) rows = [];
  } catch {
    rows = [];
  }
  const last = rows[rows.length - 1];
  const point = { t: model.barT, call: model.call.score, put: model.put.score };
  if (last && last.t === point.t) rows[rows.length - 1] = point;
  else rows.push(point);
  rows = rows.slice(-80);
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(rows));
  } catch {
    /* private mode or a full disk */
  }
  return rows;
}

function drawHistory(canvas, rows) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const width = canvas.clientWidth || 280;
  const height = 56;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.beginPath();
  ctx.moveTo(0, height / 2);
  ctx.lineTo(width, height / 2);
  ctx.stroke();
  const line = (key, color) => {
    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    rows.forEach((row, index) => {
      const x = rows.length === 1 ? width / 2 : (index / (rows.length - 1)) * (width - 8) + 4;
      const y = height - 6 - (row[key] / 100) * (height - 12);
      if (index === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  };
  line("call", "#3dd68c");
  line("put", "#ff5d73");
}

function renderHistory(model) {
  const rows = recordScores(model);
  const host = document.getElementById("history");
  const canvas = h("canvas", { class: "spark", ariaHidden: "true" });
  const last = rows[rows.length - 1];
  host.replaceChildren(
    canvas,
    h("p", { class: "meta", text: `${rows.length} bar${rows.length === 1 ? "" : "s"} on this device. Latest call ${last.call}, put ${last.put}. Green is the call score, red is the put score.` }),
  );
  requestAnimationFrame(() => drawHistory(canvas, rows));
}

function renderStatus(model) {
  const source = model.source === "worker" ? "Cloudflare Worker" : "public CORS proxy";
  const bits = [`Source: ${source}`, ...model.warnings];
  document.getElementById("chart-meta").textContent = bits.join(" · ");
  const status = document.getElementById("status");
  status.textContent = "";
  status.className = "status";
}

let model = null;
let timeframe = "h1";
let lastFetch = 0;
let loading = false;
const chart = createChart(document.getElementById("chart-canvas"));

function paint(next) {
  model = next;
  renderQuote(next);
  renderDecision(next);
  renderPlans(next);
  renderFlag(next);
  renderHorizons(next);
  renderChecks("call", next.call0dte || next.call);
  renderChecks("put", next.put);
  renderReadings(next);
  renderLevels(next);
  renderVol(next);
  renderLeaders(next);
  renderRisk(next);
  renderCalendar(next);
  renderHeadlines(next);
  renderHistory(next);
  renderStatus(next);
  chart.setSeries(next.chart[timeframe], { preserve: true });
  document.querySelectorAll("#tf button").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.tf === timeframe));
  });
}

function showError(message) {
  const status = document.getElementById("status");
  status.textContent = message;
  status.className = "status error";
}

async function refresh() {
  if (loading) return;
  loading = true;
  document.getElementById("refresh").disabled = true;
  try {
    const raw = await loadRaw();
    const next = analyze(prepare(raw), Math.floor(Date.now() / 1000));
    if (next.error) throw new Error(next.error);
    next.source = raw.source;
    paint(next);
  } catch (err) {
    showError(err.message || "Data load failed.");
  } finally {
    loading = false;
    lastFetch = Date.now();
    document.getElementById("refresh").disabled = false;
  }
}

function pollDelay() {
  const now = Math.floor(Date.now() / 1000);
  if (!isCashSession(now)) return null;
  if (model && etParts(model.barT).dateKey < etParts(now).dateKey && etParts(now).minutes > 10 * 60 + 15) return 10 * 60 * 1000;
  return 60 * 1000;
}

setInterval(() => {
  if (document.hidden || loading) return;
  const wait = pollDelay();
  if (wait == null) return;
  if (Date.now() - lastFetch < wait) return;
  refresh();
}, 15000);

document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  const wait = pollDelay();
  if (wait != null && Date.now() - lastFetch >= wait) refresh();
});

document.getElementById("refresh").addEventListener("click", () => refresh());
document.getElementById("tf").addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button || !model) return;
  timeframe = button.dataset.tf;
  chart.setSeries(model.chart[timeframe]);
  document.querySelectorAll("#tf button").forEach((item) => {
    item.setAttribute("aria-pressed", String(item === button));
  });
});
document.getElementById("zoom-in").addEventListener("click", () => chart.zoomIn());
document.getElementById("zoom-out").addEventListener("click", () => chart.zoomOut());
document.getElementById("zoom-fit").addEventListener("click", () => chart.fit());

refresh();
