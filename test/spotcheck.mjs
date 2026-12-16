import { analyze, compactYahooResult, inflateSeries } from "../engine.js";

const YAHOO = "https://query1.finance.yahoo.com";

async function chart(symbol, query) {
  const res = await fetch(`${YAHOO}/v8/finance/chart/${encodeURIComponent(symbol)}?${query}`, {
    headers: { "user-agent": "Mozilla/5.0" },
  });
  if (!res.ok) throw new Error(`${res.status} ${symbol}`);
  const json = await res.json();
  return compactYahooResult(json.chart.result[0]);
}

async function closes(symbols, query) {
  const res = await fetch(`${YAHOO}/v7/finance/spark?symbols=${symbols.map(encodeURIComponent).join(",")}&${query}`, {
    headers: { "user-agent": "Mozilla/5.0" },
  });
  if (!res.ok) throw new Error(`${res.status} spark`);
  const json = await res.json();
  const map = {};
  for (const item of json.spark?.result || []) map[item.symbol] = compactYahooResult(item.response[0]);
  return map;
}

const [spy1h, xsp1h, spy5m, xsp5m, xsp1d, xsp1w, vixDaily, vixHour, vol] = await Promise.all([
  chart("SPY", "range=6mo&interval=1h"),
  chart("^XSP", "range=6mo&interval=1h"),
  chart("SPY", "range=5d&interval=5m&includePrePost=true"),
  chart("^XSP", "range=5d&interval=5m&includePrePost=true"),
  chart("^XSP", "range=2y&interval=1d"),
  chart("^XSP", "range=5y&interval=1wk"),
  closes(["^VIX"], "range=1y&interval=1d"),
  closes(["^VIX"], "range=10d&interval=1h"),
  closes(["^VIX1D", "^VIX9D", "^VIX3M", "^VVIX"], "range=5d&interval=1d"),
]);

const raw = {
  spy1h, xsp1h, spy5m, xsp5m, xsp1d, xsp1w,
  spy1d: spy1h,
  vix1d: vixDaily["^VIX"],
  vix1h: vixHour["^VIX"],
  vix1dQuote: vol["^VIX1D"],
  vix9d: vol["^VIX9D"],
  vix3m: vol["^VIX3M"],
  vvix: vol["^VVIX"],
  leaders: {},
  calendar: [],
  headlines: [],
  warnings: [],
};
const prepared = { leaders: {}, warnings: [], calendar: [], headlines: [] };
for (const key of ["spy1h", "xsp1h", "spy5m", "xsp5m", "spy1d", "xsp1d", "xsp1w", "vix1d", "vix1h", "vix1dQuote", "vix9d", "vix3m", "vvix"]) {
  prepared[key] = inflateSeries(raw[key]);
}
prepared.vixLevel = prepared.vix1d.price ?? prepared.vix1d.bars.at(-1)?.c ?? null;
const view = analyze(prepared);
if (view.error) {
  console.error(view.error);
  process.exit(1);
}
const r = view.readings;
console.log(JSON.stringify({
  bar: new Date(view.barT * 1000).toISOString(),
  xsp: r.close,
  ema9: r.ema9,
  ema20: r.ema20,
  rsi: r.rsi,
  rsiPrev: r.rsiPrev,
  macd: r.macd,
  hist: r.hist,
  atr: r.atr,
  vwap: r.vwap,
  volRatio: r.volRatio,
  aboveVwap: r.aboveVwap,
  call: view.call.go,
  put: view.put.go,
  callFails: view.call.checks.filter((c) => !c.pass).map((c) => c.id),
  putFails: view.put.checks.filter((c) => !c.pass).map((c) => c.id),
  horizons: view.horizons.map((h) => ({ id: h.id, bias: h.bias, move: h.em?.move ?? null, reason: h.reason })),
  vix: view.vol.vix,
  vixDir: view.vol.vixDir,
  rank: view.vol.rank,
  ratio9: view.vol.ratio9,
  ratio3: view.vol.ratio3,
  risk: view.risk.headline,
  or15: view.levels.or15,
  pivots: view.levels.pivots,
}, null, 2));
