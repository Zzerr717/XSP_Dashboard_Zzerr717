# XSP 0DTE & 2-Week Call Dashboard

A static dashboard for Mason's XSP call and put process. The page shows the **^XSP** price. **SPY** supplies volume and session VWAP, because ^XSP has no volume on Yahoo. Signals use the last **completed** regular-session bar. The 4:00 PM ET zero-volume print and the bar still forming are ignored, and the clock on the page is that bar's time, not the browser clock.

The top of the page is the call decision: a **0DTE** verdict, a **2-week (~14 DTE)** verdict, and the live regime (price, SPY versus VWAP, VIX term structure, session window). Nothing on the page is a win rate. Every verdict is the rule list below, calculated from the fetched bars.

Live page: https://zzerr717.github.io/XSP_Dashboard_Zzerr717/

This is not investment advice. Options, especially short-dated, can lose value quickly. Cross-check every level on a live chart.

## What the page checks

A **call checklist is GO only when every rule passes** on the last completed 1H bar:

- Bullish close in the top 30% of its range (top 25% is marked strong), with range at least 0.75× the 1H ATR(14), or a bullish engulfing bar, or a reversal off support. A doji or a body under 40% of the range is rejected, and so is a heavy upper wick.
- SPY above its session VWAP, and ^XSP above the 1H 9 EMA while holding or reclaiming the 1H 20 EMA.
- Wilder RSI(14) rising inside 50–68, or curling up from below 40. Above 72 is a veto, unless the 0DTE Trend-Day Breakout Exception is fully gated.
- Constructive MACD (12, 26, 9): histogram above zero, or both the line and the histogram rising.
- On a breakout, SPY 1H volume at least 1.1× its prior 20-bar average. Other triggers report volume and do not fail this row.
- ^VIX flat to falling on the day. A VIX reading above 20 does **not** by itself fail this row.
- Anti-chase: block when price is more than 1.50× ATR above the 1H 9 EMA, or more than 1.75× ATR above session VWAP scaled onto ^XSP. The line says **Extended / Mean-Reversion Risk**.

The put checklist mirrors the candle, location, RSI, MACD, volume, and VIX rules (close in the bottom 30%, below VWAP and both EMAs, RSI falling, bearish MACD, breakdown volume, VIX rising). RSI below 28 is a veto. The anti-chase row is call-only.

### 0DTE call verdict

The checklist is necessary. The **0DTE verdict** is stricter:

| Verdict | What has to be true |
| --- | --- |
| HIGH-PROBABILITY GO, Grade A+ | Every call rule, MACD histogram expanding or a fresh cross above zero, volume at least 1.10×, and the signal bar opened at 9:30 or 10:30 ET while the cash session is still open. |
| HIGH-PROBABILITY GO, Grade A | The same rules on a bar that opened at 11:30, 12:30, or 1:30 ET (the midday window, through the 2:30 close). |
| WATCH, Grade B | The directional rules pass and one soft item is open: MACD is positive but not expanding, or breakout volume is at least 1.00× and under 1.10×. A full 1:30–2:30 bar read after 2:30 PM ET is also a watch, because that clock is late-day theta caution. |
| NO-GO | Anything else. Hard blocks: market closed, the opening bar still forming, RSI above 72, the extension block, a rising VIX, a 2:30 PM hour bar, the 3:30–4:00 PM ET window, and a high-impact USD release. RSI above 76 is always a hard NO-GO. |
| TREND-DAY BREAKOUT EXCEPTION · ELEVATED RSI | A narrow 0DTE override of only the RSI 72–76 ceiling and the extension block. Every gate must pass: completed 9:30 or 10:30 ET bar, RSI 72.0–76.0, close above PDH or ORH with at least ~0.50× ATR of room under the next daily resistance, bullish full-body close in the top 20% with at least 1.00× ATR range, ^XSP above the 1H 9 and 20 EMA, SPY above VWAP, SPY volume at least 1.50×, ^VIX strictly below 20 and falling on the bar, and an expanding MACD histogram. If any gate fails, the conservative NO-GO stays. |

VIX above 20 does not hide a clean GO. The plan adds **Elevated VIX (>20)** and, when the verdict is GO or a high-conviction watch, a debit-spread alternative. The wing width is the nearest $1 to half the 1σ move, held between $2 and $5.

The primary strike is the nearest **$1** XSP strike that is not out of the money (ATM, or one strike in the money when the nearest dollar is above the price). It is a strike level, not a premium. The chain is not available, so no price, delta, or win rate is shown. The line under it says the idea is informational and not advice.

When 0DTE is GO or a high-conviction watch with a strike, the plan also prints a **$150–$200 Profit-Take Zone** for 1 ATM / 1-strike-ITM contract. That line is an informational delta-based estimate tied to an approximate ^XSP move of +$2.50 to +$3.50 above entry, or a nearby resistance magnet. It is not a guaranteed fill.

Session clock, separate from the signal bar:

| Window | Clock (ET) |
| --- | --- |
| Prime Opening / Mid-Morning | 9:30–11:30 AM |
| Midday Selective | 11:30 AM–2:30 PM |
| Late-Day Theta Caution | 2:30–3:30 PM |
| Hard No-0DTE | 3:30–4:00 PM |
| Market Closed | Outside 9:30–4:00, including pre-market and weekends. The page says **Market Closed — Showing Last Completed RTH Bar**. |

0DTE expected move: `^XSP × (^VIX1D / 100) × √(fraction of the 6.5h session left)`. After the close it falls back to one calendar day. The plan also shows the full-day figure from VIX1D, ^VIX, and VIX9D. The chart draws the VIX1D day band as **+1σ / −1σ** when that band is on scale.

### 2-week (~14 DTE, 10–16 DTE) call verdict

| Verdict | What has to be true |
| --- | --- |
| GO | 1H close above the 9 EMA, 9 EMA above the 20 EMA, close above both the 20-day and 50-day SMA, holding the prior-day low, the 5-day low, and the last daily swing low, RSI inside 45–68, and not extended. |
| WATCH | Aligned or reclaiming the 1H EMAs, above the 20-day SMA, structure intact, and not extended. A high-conviction watch (stacked 1H EMAs, above the 20-day, RSI still 45–68, missing only the 50-day) shows a strike. Extended RSI above 72 is a low-conviction watch with no strike. |
| NO-GO | Under the 1H 20 EMA and the 20-day SMA, or through daily support. |

The 14-day 1σ is `^XSP × (^VIX / 100) × √(14/365)`. The page prints that formula with the dollar and percent band. A VIX9D figure with the same square-root clock is a cross-check, not a second official IV. VIX above 20 prefers a call debit spread; the short strike is half the 14-day 1σ, in $1 steps, between $3 and $12 wide.

After the close, a 2-week GO stays a GO for the next cash open. A 0DTE GO does not.

### Other horizons

| Card | When it is eligible | IV used in the 1σ range |
| --- | --- | --- |
| 1DTE | Morning or midday breakout, strong volume, VIX in the trade's favor. Never the 3:30 PM bar. | ^VIX1D, 1 day |
| Weekly | Trend continuation or a 1H 9/20 EMA bounce | ^VIX9D, 7 days |
| Monthly | Swing reversal off daily support or resistance, or VIX above 20 | ^VIX, 30 days |

The range is `price × IV × sqrt(days / 365)`. Each card also shows an ATR cross-check, `ATR(14) × sqrt(bars)`. Both are estimates, not forecasts.

If neither checklist is GO, the risk panel says to stand aside. It does not call a failing setup acceptable. With VIX above 20 it prefers a debit spread. XSP is $100 per index point; a long option can still lose the whole debit.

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

`node --test test/engine.test.mjs test/worker.test.mjs` covers the math, the 16:00 bar filter, the GO / NO-GO rules, the 0DTE and 14 DTE grades, the Trend-Day Breakout Exception, the session windows, and the $1 strike. `node test/spotcheck.mjs` and `python3 test/reference_check.py` recompute the live bar independently and should agree.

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

Header (XSP price, change, and the last completed bar), then the 0DTE verdict, the 2-week verdict, and the regime strip (price, SPY versus VWAP, VIX / VIX9D, session window). Under that are the two trade plans, then calendar and headlines, the horizon row (0DTE, 2-week, 1DTE, weekly, monthly), the chart beside the call and put checklists, levels, VWAP and pivots, volatility, leadership, the unavailable flow and internals panels, then risk. The chart is 1H or 5-minute candles with the 9 EMA, 20 EMA, VWAP bands, day 1σ bands, and level lines. Drag pans it. There is no chart library to load.

Sector ETFs and the mega-caps show the day change and the excess return versus SPY. RSP versus SPY is the breadth read. The share of sectors that are green is counted above the heatmap.
