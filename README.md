# XSP Weekly Call Dashboard

A static dashboard for Mason's XSP call and put process. The page shows the **^XSP** price. **SPY** supplies volume and session VWAP, because ^XSP has no volume on Yahoo. Signals use the last **completed** regular-session bar. The 4:00 PM ET zero-volume print and the bar still forming are ignored, and the clock on the page is that bar's time, not the browser clock.

Live page: https://zzerr717.github.io/XSP_Dashboard_Zzerr717/

This is not investment advice. Options, especially short-dated, can lose value quickly. Cross-check every level on a live chart.

## What the page checks

A **call is GO only when every rule passes** on the last completed 1H bar:

- Bullish close in the top 30% of its range, with range at least 0.75× the 1H ATR(14), or a bullish engulfing bar, or a reversal off support.
- SPY above its session VWAP, and ^XSP above the 1H 9 EMA while holding or reclaiming the 1H 20 EMA.
- Wilder RSI(14) rising inside 50–68, or curling up from below 40. Above 72 is a veto.
- Constructive MACD (12, 26, 9): histogram above zero, or both the line and the histogram rising.
- On a breakout, SPY 1H volume at least 1.1× its prior 20-bar average. Other triggers report volume and do not fail the rule.
- ^VIX flat to falling on the day.

The put checklist mirrors those rules (close in the bottom 30%, below VWAP and both EMAs, RSI falling, bearish MACD, breakdown volume, VIX rising). RSI below 28 is a veto.

Horizon cards:

| Card | When it is eligible | IV used in the 1σ range |
| --- | --- | --- |
| 0DTE | High-conviction morning or midday breakout, strong volume, VIX in the trade's favor. Never the 3:30 PM bar. Blocked on a high-impact USD release. | ^VIX1D, fraction of the session left (1.0 at the open) |
| 1DTE | Same breakout rules | ^VIX1D, 1 day |
| Weekly | Trend continuation or a 1H 9/20 EMA bounce | ^VIX9D, 7 days |
| Monthly | Swing reversal off daily support or resistance, or VIX above 20 | ^VIX, 30 days |

The range is `price × IV × sqrt(days / 365)`. Each card also shows an ATR cross-check, `ATR(14) × sqrt(bars)`. Both are estimates, not forecasts.

0DTE and 1DTE stay neutral unless the breakout rules are all true. If neither checklist is GO, the risk panel says to stand aside. It does not call a failing setup acceptable. With VIX above 20 it prefers a debit spread. XSP is $100 per index point; a long option can still lose the whole debit.

Options flow (put/call, open interest, max pain, walls, gamma, true IV rank) and internals (TICK, ADD) are shown as unavailable. Yahoo's option chain returns 401 and Cboe's delayed quotes return 403, so those panels are not filled with estimates.

## Indicators

- **EMA**: seeded with an SMA of the first N closes, then `2 / (N + 1)`. Periods 9 and 20.
- **RSI(14)**: Wilder smoothing. The prior value is the previous completed bar.
- **MACD**: EMA(12) − EMA(26), signal EMA(9) of that line, histogram = line − signal.
- **ATR(14)**: Wilder smoothing of true range.
- **Session VWAP**: SPY 5-minute regular-session bars, typical price `(H+L+C)/3`, volume-weighted. ±1σ and ±2σ use the volume-weighted variance. The line on the ^XSP chart is scaled by the ^XSP/SPY price ratio.
- **VIX rank**: `(VIX − 1Y low) / (1Y high − 1Y low)` over the last 252 daily closes.
- **Backwardation**: VIX9D/VIX above 1, or VIX/VIX3M above 1.

Outside 9:30–16:00 ET on weekdays the page loads once and does not poll. During the session it refreshes about every 60 seconds, and about every 10 minutes if the session has not produced a bar (a holiday). A hidden tab does not refresh. Score history is kept in this browser only.

`node --test test/engine.test.mjs test/worker.test.mjs` covers the math, the 16:00 bar filter, and the GO / NO-GO rules. `node test/spotcheck.mjs` and `python3 test/reference_check.py` recompute the live bar independently and should agree.

## Run it locally

Any static server works:

```bash
python3 -m http.server 4173
```

Open http://127.0.0.1:4173 . With `WORKER_URL` left blank, the page uses `https://proxy.cors.dev/` for Yahoo and the economic calendar, and loads CNBC's RSS directly (that feed sends `Access-Control-Allow-Origin: *`).

## Cloudflare Worker

The Worker in `worker/` fetches Yahoo, the Forex Factory week file, and the CNBC RSS on the server, caches the bundle for 60 seconds, and sets CORS only for `https://zzerr717.github.io`. It has no API keys and no bindings. It is not deployed by this repo.

```bash
cd worker
npm install
npx wrangler login
npx wrangler deploy
```

Wrangler prints a `*.workers.dev` URL. Put that origin, with no path, in `WORKER_URL` at the top of `app.js`, commit, and push. GitHub Pages then calls `https://<name>.<account>.workers.dev/api/dashboard` instead of the public proxy. `npx wrangler dev` serves the same route locally; a browser on localhost cannot call the deployed Worker, because the origin allow-list is only the GitHub Pages host. `curl` with no `Origin` header can still read it.

`?api=https://<worker>` overrides `WORKER_URL` for one page load. If the Worker fails, the page falls back to the public proxy and says so.

Observability (Workers Logs and traces) is turned on in `worker/wrangler.jsonc`. Compatibility date is 2026-12-16.

## Layout

Header (XSP price, change, VIX term, last completed bar), calendar and headlines, four horizon cards, chart beside the call and put checklists, levels, VWAP and pivots, volatility, leadership, the unavailable flow and internals panels, then risk. The chart is 1H or 5-minute candles with the 9 EMA, 20 EMA, VWAP bands, and level lines. Drag pans it. There is no chart library to load.

Sector ETFs and the mega-caps show the day change and the excess return versus SPY. RSP versus SPY is the breadth read. The share of sectors that are green is counted above the heatmap.
