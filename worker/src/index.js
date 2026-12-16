/**
 * Read-only market proxy for the XSP dashboard.
 * No API keys. Upstream URLs are fixed. CORS is limited to the GitHub Pages origin.
 */
import { MEGAS, SECTORS, compactYahooResult } from "../../engine.js";

const ALLOWED_ORIGIN = "https://zzerr717.github.io";
const YAHOO = "https://query1.finance.yahoo.com";
const CALENDAR_URL = "https://nfs.faireconomy.media/ff_calendar_thisweek.json";
const NEWS_URL = "https://www.cnbc.com/id/100003114/device/rss/rss.html";
const CACHE_SECONDS = 60;

export function parseRss(xml) {
  const items = [];
  const blocks = xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi);
  for (const match of blocks) {
    if (items.length >= 8) break;
    const block = match[1];
    const title = decodeXml(readTag(block, "title"));
    const link = decodeXml(readTag(block, "link"));
    const pubDate = decodeXml(readTag(block, "pubDate"));
    if (title && link.startsWith("https://")) items.push({ title, link, pubDate });
  }
  return items;
}

function readTag(block, name) {
  const match = block.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, "i"));
  return match ? match[1] : "";
}

function decodeXml(value) {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .trim();
}

async function readBody(response, limit = 2_000_000) {
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared > limit) throw new Error("upstream too large");
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength > limit) throw new Error("upstream too large");
  return new TextDecoder().decode(buffer);
}

async function pull(url, expect) {
  const started = Date.now();
  const response = await fetch(url, {
    headers: {
      accept: expect === "xml" ? "application/xml,text/xml,*/*" : "application/json",
      "user-agent": "xsp-dashboard/1.0",
    },
    redirect: "follow",
    signal: AbortSignal.timeout(8000),
  });
  console.log(JSON.stringify({
    message: "upstream",
    status: response.status,
    ms: Date.now() - started,
    host: new URL(url).host,
  }));
  if (!response.ok) throw new Error(`${response.status} ${new URL(url).host}`);
  const text = await readBody(response);
  return expect === "xml" ? text : JSON.parse(text);
}

async function loadChart(symbol, query) {
  try {
    const json = await pull(`${YAHOO}/v8/finance/chart/${encodeURIComponent(symbol)}?${query}`, "json");
    return compactYahooResult(json.chart?.result?.[0]);
  } catch (error) {
    console.error(JSON.stringify({
      message: "chart failed",
      symbol,
      error: error instanceof Error ? error.message : String(error),
    }));
    return null;
  }
}

// Spark responses are close-only. Candles, volume, and VWAP use loadChart.
async function loadCloses(symbols, query) {
  const map = {};
  const list = symbols.map(encodeURIComponent).join(",");
  try {
    const json = await pull(`${YAHOO}/v7/finance/spark?symbols=${list}&${query}`, "json");
    for (const item of json.spark?.result || []) {
      if (item?.response?.[0]) map[item.symbol] = compactYahooResult(item.response[0]);
    }
  } catch (error) {
    console.error(JSON.stringify({ message: "spark failed", error: error instanceof Error ? error.message : String(error) }));
  }
  const missing = symbols.filter((symbol) => !map[symbol]?.bars?.length);
  await Promise.all(missing.map(async (symbol) => {
    map[symbol] = await loadChart(symbol, query);
  }));
  return map;
}

export async function buildDashboard() {
  const warnings = [];
  const [spy1h, xsp1h, spy5m, xsp5m, xsp1d, xsp1w, vixDaily, vixHour, vol, sectors, mega, calendarResult, newsResult] = await Promise.all([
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
    pull(CALENDAR_URL, "json").catch((error) => {
      warnings.push("Calendar unavailable.");
      console.error(JSON.stringify({ message: "calendar failed", error: error instanceof Error ? error.message : String(error) }));
      return [];
    }),
    pull(NEWS_URL, "xml").catch((error) => {
      warnings.push("Headlines unavailable.");
      console.error(JSON.stringify({ message: "news failed", error: error instanceof Error ? error.message : String(error) }));
      return "";
    }),
  ]);

  if (!xsp1w?.bars?.length) warnings.push("Weekly swings unavailable.");
  if (!vol?.["^VIX1D"]?.bars?.length) warnings.push("VIX1D unavailable. Short-dated expected move is blank.");

  const calendar = Array.isArray(calendarResult)
    ? calendarResult.filter((row) => row && row.country === "USD").map((row) => ({
      title: String(row.title || ""),
      country: "USD",
      date: String(row.date || ""),
      impact: String(row.impact || ""),
      forecast: String(row.forecast || ""),
      previous: String(row.previous || ""),
    }))
    : [];
  const headlines = typeof newsResult === "string" ? parseRss(newsResult) : [];
  const required = [spy1h, xsp1h, spy5m, xsp5m, xsp1d, vixDaily?.["^VIX"]];
  if (required.some((series) => !series?.bars?.length)) {
    const error = new Error("required market data missing");
    error.status = 502;
    throw error;
  }

  return {
    warnings,
    spy1h,
    xsp1h,
    spy5m,
    xsp5m,
    spy1d: mega?.SPY || null,
    xsp1d,
    xsp1w,
    vix1d: vixDaily["^VIX"],
    vix1h: vixHour?.["^VIX"] || null,
    vix1dQuote: vol["^VIX1D"],
    vix9d: vol["^VIX9D"],
    vix3m: vol["^VIX3M"],
    vvix: vol["^VVIX"],
    leaders: { ...sectors, ...mega },
    calendar,
    headlines,
  };
}

function corsHeaders(origin) {
  const headers = new Headers();
  headers.set("vary", "Origin");
  if (origin === ALLOWED_ORIGIN) {
    headers.set("access-control-allow-origin", ALLOWED_ORIGIN);
    headers.set("access-control-allow-methods", "GET, OPTIONS");
    headers.set("access-control-allow-headers", "Content-Type");
    headers.set("access-control-max-age", "86400");
  }
  return headers;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin");
    if (origin && origin !== ALLOWED_ORIGIN) {
      return Response.json({ error: "origin not allowed" }, { status: 403 });
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    if (request.method !== "GET") {
      return Response.json({ error: "method not allowed" }, { status: 405, headers: corsHeaders(origin) });
    }
    if (url.pathname === "/" || url.pathname === "/health") {
      return Response.json({ ok: true, service: "xsp-dashboard" }, { headers: corsHeaders(origin) });
    }
    if (url.pathname !== "/api/dashboard") {
      return Response.json({ error: "not found" }, { status: 404, headers: corsHeaders(origin) });
    }

    const cache = caches.default;
    const cacheKey = new Request(new URL("/api/dashboard", url.origin).toString(), { method: "GET" });
    const cached = await cache.match(cacheKey);
    let payload;
    if (cached) {
      payload = await cached.json();
    } else {
      try {
        payload = await buildDashboard();
      } catch (error) {
        console.error(JSON.stringify({
          message: "dashboard failed",
          error: error instanceof Error ? error.message : String(error),
        }));
        return Response.json({ error: "market data unavailable" }, { status: 502, headers: corsHeaders(origin) });
      }
      const stored = Response.json(payload, {
        headers: { "cache-control": `public, max-age=${CACHE_SECONDS}` },
      });
      ctx.waitUntil(cache.put(cacheKey, stored));
    }

    const headers = corsHeaders(origin);
    headers.set("content-type", "application/json; charset=utf-8");
    headers.set("cache-control", `public, max-age=${CACHE_SECONDS}`);
    return new Response(JSON.stringify(payload), { headers });
  },
};
