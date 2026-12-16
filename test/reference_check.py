"""Independent indicator check. Same formulas as engine.js, written separately."""
import json
import math
import urllib.request
from datetime import datetime
from zoneinfo import ZoneInfo

ET = ZoneInfo("America/New_York")
UA = {"User-Agent": "Mozilla/5.0"}


def get(url):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=40) as res:
        return json.load(res)


def series(symbol, query):
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{symbol}?{query}"
    result = get(url)["chart"]["result"][0]
    quote = result["indicators"]["quote"][0]
    bars = []
    for i, ts in enumerate(result["timestamp"]):
        o, h, l, c = quote["open"][i], quote["high"][i], quote["low"][i], quote["close"][i]
        if None in (o, h, l, c):
            continue
        bars.append((ts, o, h, l, c, quote["volume"][i] or 0))
    return bars


def et_minutes(ts):
    dt = datetime.fromtimestamp(ts, ET)
    return dt.hour * 60 + dt.minute, dt


def completed(bars, interval, now):
    out = []
    for ts, o, h, l, c, v in bars:
        mins, _ = et_minutes(ts)
        if mins < 9 * 60 + 30 or mins >= 16 * 60:
            continue
        end = ts + min(interval, max((16 * 60 - mins) * 60, 0))
        if now < end:
            continue
        out.append((ts, o, h, l, c, v))
    return out


def ema(values, period):
    k = 2 / (period + 1)
    seed = sum(values[:period]) / period
    out = [None] * (period - 1) + [seed]
    prev = seed
    for value in values[period:]:
        prev = value * k + prev * (1 - k)
        out.append(prev)
    return out


def rsi(closes, period=14):
    gains = []
    losses = []
    for i in range(1, period + 1):
        d = closes[i] - closes[i - 1]
        gains.append(max(d, 0))
        losses.append(max(-d, 0))
    ag = sum(gains) / period
    al = sum(losses) / period
    out = [None] * period + [100 if al == 0 else 100 - 100 / (1 + ag / al)]
    for i in range(period + 1, len(closes)):
        d = closes[i] - closes[i - 1]
        ag = (ag * (period - 1) + max(d, 0)) / period
        al = (al * (period - 1) + max(-d, 0)) / period
        out.append(100 if al == 0 else 100 - 100 / (1 + ag / al))
    return out


def atr(bars, period=14):
    trs = []
    for i in range(1, len(bars)):
        h, l, prev = bars[i][2], bars[i][3], bars[i - 1][4]
        trs.append(max(h - l, abs(h - prev), abs(l - prev)))
    value = sum(trs[:period]) / period
    out = [None] * period + [value]
    for i in range(period, len(trs)):
        value = (value * (period - 1) + trs[i]) / period
        out.append(value)
    return out


def macd(closes):
    fast = ema(closes, 12)
    slow = ema(closes, 26)
    line = [None if fast[i] is None or slow[i] is None else fast[i] - slow[i] for i in range(len(closes))]
    compact = [v for v in line if v is not None]
    sig = ema(compact, 9)
    hist = [None if sig[i] is None else compact[i] - sig[i] for i in range(len(compact))]
    return compact[-1], sig[-1], hist[-1]


now = datetime.now(ET).timestamp()
xsp = completed(series("%5EXSP", "range=6mo&interval=1h"), 3600, now)
spy = completed(series("SPY", "range=6mo&interval=1h"), 3600, now)
spy5 = completed(series("SPY", "range=5d&interval=5m&includePrePost=true"), 300, now)
closes = [b[4] for b in xsp]
day = et_minutes(xsp[-1][0])[1].strftime("%Y-%m-%d")
end = xsp[-1][0] + min(3600, max((16 * 60 - et_minutes(xsp[-1][0])[0]) * 60, 0))
sess = []
for ts, o, h, l, c, v in spy5:
    if not v:
        continue
    mins, dt = et_minutes(ts)
    if dt.strftime("%Y-%m-%d") != day:
        continue
    bar_end = ts + min(300, max((16 * 60 - mins) * 60, 0))
    if bar_end <= end:
        sess.append((h, l, c, v))
pv = pv2 = vv = 0
for h, l, c, v in sess:
    tp = (h + l + c) / 3
    pv += tp * v
    pv2 += tp * tp * v
    vv += v
vwap = pv / vv
vols = [b[5] for b in spy]
# align volume to the XSP timestamp
spy_map = {b[0]: b[5] for b in spy}
vol = spy_map[xsp[-1][0]]
prior = [spy_map[b[0]] for b in xsp[-21:-1] if b[0] in spy_map]
line, sig, hist = macd(closes)
print(json.dumps({
    "bars": len(xsp),
    "last": datetime.fromtimestamp(xsp[-1][0], ET).isoformat(),
    "close": closes[-1],
    "ema9": ema(closes, 9)[-1],
    "ema20": ema(closes, 20)[-1],
    "rsi": rsi(closes)[-1],
    "rsiPrev": rsi(closes)[-2],
    "macd": line,
    "hist": hist,
    "atr": atr(xsp)[-1],
    "vwap": vwap,
    "volRatio": vol / (sum(prior) / len(prior)),
    "spyAbove": spy_map and spy[-1][4] > vwap,
}, indent=2))
