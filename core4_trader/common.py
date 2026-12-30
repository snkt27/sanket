"""Shared market data (public-apis/public-apis keyless feeds + Yahoo Finance fallback),
technical indicators, IST session clock, and config helpers for Core 4 intraday trading:
BTC, ETH, Gold (GC=F / XAU spot / PAXG-USD), and SOL.

Standard library only. Python 3.8+ compatible.
"""

import datetime
import json
import math
import os
import time
import urllib.error
import urllib.request

DEFAULT_INR_RATE = 93.51
DEFAULT_FEE_RATE = 0.001  # 0.10% spot fee

IST = datetime.timezone(datetime.timedelta(hours=5, minutes=30), name="IST")

BINANCE_MAP = {
    "BTC": "BTCUSDT",
    "ETH": "ETHUSDT",
    "PAXG": "PAXGUSDT",
    "SOL": "SOLUSDT",
}

BINANCE_INTERVALS = {
    "5m": "5m",
    "15m": "15m",
    "30m": "30m",
    "1h": "1h",
    "1H": "1h",
    "4h": "4h",
    "4H": "4h",
    "1d": "1d",
    "1D": "1d",
}

ASSETS = {
    "BTC": {
        "symbol": "BTC",
        "yahoo": "BTC-USD",
        "name": "Bitcoin",
        "kind": "crypto",
        "unit": "BTC",
        "decimals": 2,
        "qty_decimals": 6,
    },
    "ETH": {
        "symbol": "ETH",
        "yahoo": "ETH-USD",
        "name": "Ethereum",
        "kind": "crypto",
        "unit": "ETH",
        "decimals": 2,
        "qty_decimals": 5,
    },
    "XAU": {
        "symbol": "XAU",
        "yahoo": "GC=F",
        "name": "Gold Futures (COMEX)",
        "kind": "commodity",
        "unit": "oz",
        "decimals": 2,
        "qty_decimals": 3,
    },
    "PAXG": {
        "symbol": "PAXG",
        "yahoo": "PAXG-USD",
        "name": "PAX Gold (24/7)",
        "kind": "crypto_gold",
        "unit": "oz",
        "decimals": 2,
        "qty_decimals": 4,
    },
    "SOL": {
        "symbol": "SOL",
        "yahoo": "SOL-USD",
        "name": "Solana",
        "kind": "crypto",
        "unit": "SOL",
        "decimals": 2,
        "qty_decimals": 3,
    },
}

ALIASES = {
    "BIT": "BTC",
    "BITCOIN": "BTC",
    "BTC-USD": "BTC",
    "BTCUSD": "BTC",
    "ETHEREUM": "ETH",
    "ETH-USD": "ETH",
    "ETHUSD": "ETH",
    "GOLD": "XAU",
    "XAUUSD": "XAU",
    "XAU/USD": "XAU",
    "GC=F": "XAU",
    "PAXG-USD": "PAXG",
    "PAXGUSD": "PAXG",
    "SOLANA": "SOL",
    "SOL-USD": "SOL",
    "SOLUSD": "SOL",
}

DEFAULT_SCAN_LIST = ["BTC", "ETH", "XAU", "PAXG", "SOL"]

DEFAULT_CONFIG = {
    "budget": 5000.0,
    "cash_buffer_pct": 10.0,
    "max_position_pct": 75.0,
    "max_order_usd": 4000.0,
    "min_order_usd": 5.0,
    "max_loss_per_trade_usd": 50.0,
    "max_daily_loss_usd": 150.0,
    "max_risk_pct": 1.0,
    "max_correlated_crypto_risk_pct": 1.5,
    "max_trades_per_day": 3,
    "min_reward_risk": 2.0,
    "fee_rate": DEFAULT_FEE_RATE,
    "inr_rate": DEFAULT_INR_RATE,
    "require_stop": True,
    "fractional": True,
    "paper": True,
    "allow_crypto": True,
    "allow_futures": True,
    "allow_short": True,
    "allow_margin": False,
    "allow_options": False,
}

INTERVAL_TO_RANGE = {
    "5m": "5d",
    "15m": "10d",
    "30m": "20d",
    "1h": "30d",
    "1H": "30d",
    "4h": "60d",
    "4H": "60d",
    "1d": "6mo",
    "1D": "6mo",
}

INTERVAL_ALIASES = {
    "1H": "1h",
    "4H": "1h",  # Yahoo v8 has 1h; we aggregate 4 consecutive 1h bars into 4h
    "4h": "1h",
    "1D": "1d",
}


class DataError(RuntimeError):
    """Raised when Yahoo Finance data cannot be retrieved or parsed."""


def resolve_asset(raw):
    key = raw.strip().upper()
    if key in ASSETS:
        return ASSETS[key]
    if key in ALIASES:
        return ASSETS[ALIASES[key]]
    raise ValueError("Unknown Core 4 asset %r (expected BTC, ETH, XAU/GOLD, PAXG, or SOL)" % raw)


def load_config(path="trader/config.json"):
    cfg = dict(DEFAULT_CONFIG)
    if path and os.path.isfile(path):
        with open(path, encoding="utf-8") as fh:
            user = json.load(fh)
        if isinstance(user, dict):
            cfg.update(user)
    return cfg


def ensure_parent(path):
    parent = os.path.dirname(path)
    if parent:
        os.makedirs(parent, exist_ok=True)


def write_json(path, payload):
    ensure_parent(path)
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(payload, fh, indent=2, sort_keys=False)
        fh.write("\n")


def fetch_yahoo_chart(yahoo_symbol, rng="10d", interval="15m", timeout=10, pause=0.2):
    """Fetch Yahoo Finance v8 chart JSON with query2 -> query1 fallback."""
    hosts = ("query2.finance.yahoo.com", "query1.finance.yahoo.com")
    last_err = None
    for attempt in range(2):
        host = hosts[attempt % len(hosts)]
        url = "https://%s/v8/finance/chart/%s?range=%s&interval=%s" % (
            host,
            urllib.request.quote(yahoo_symbol, safe="=-."),
            urllib.request.quote(rng),
            urllib.request.quote(interval),
        )
        req = urllib.request.Request(
            url,
            headers={"User-Agent": "Mozilla/5.0 (compatible; core4-day-trader/1.0)"},
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            chart = data.get("chart", {})
            if chart.get("error"):
                raise DataError("Yahoo error for %s: %s" % (yahoo_symbol, chart["error"]))
            results = chart.get("result") or []
            if not results:
                raise DataError("Yahoo returned no data for %s" % yahoo_symbol)
            return results[0]
        except urllib.error.HTTPError as exc:
            last_err = exc
            if exc.code in (429, 500, 502, 503, 504) and attempt == 0:
                time.sleep(max(pause, 0.8))
                continue
            raise DataError("HTTP %d from %s for %s" % (exc.code, host, yahoo_symbol))
        except Exception as exc:
            last_err = exc
            if attempt == 0:
                time.sleep(pause)
                continue
    raise DataError("Failed to fetch %s: %s" % (yahoo_symbol, last_err))


def fetch_json_url(url, timeout=8):
    req = urllib.request.Request(
        url,
        headers={"User-Agent": "PulseTrade/1.0 (+https://github.com/public-apis/public-apis)"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _binance_limit(interval, rng):
    iv = interval.lower()
    r = (rng or "").lower()
    if iv == "1d":
        if r in ("2y", "5y", "max"):
            return 750
        if r == "1y":
            return 370
        return 240
    if r == "60d":
        return 1000
    if r == "30d":
        return 720
    if r == "20d":
        return 960
    return 240


def fetch_binance_bars(binance_sym, interval="15m", rng=None, timeout=8):
    """Fetch zero-lag public OHLCV bars and 24h prev close from Binance Vision."""
    b_iv = BINANCE_INTERVALS.get(interval, "15m")
    limit = _binance_limit(interval, rng)
    k_url = "https://data-api.binance.vision/api/v3/klines?symbol=%s&interval=%s&limit=%d" % (
        urllib.request.quote(binance_sym),
        urllib.request.quote(b_iv),
        limit,
    )
    raw = fetch_json_url(k_url, timeout=timeout)
    if not isinstance(raw, list) or not raw:
        raise DataError("Empty Binance klines for %s" % binance_sym)
    bars = []
    for k in raw:
        bars.append({
            "t": int(k[0]) // 1000,
            "o": float(k[1]),
            "h": float(k[2]),
            "l": float(k[3]),
            "c": float(k[4]),
            "v": float(k[5]),
        })
    spot = bars[-1]["c"]
    prev_close = None
    try:
        t_url = "https://data-api.binance.vision/api/v3/ticker/24hr?symbol=%s" % urllib.request.quote(binance_sym)
        ticker = fetch_json_url(t_url, timeout=5)
        if ticker.get("lastPrice"):
            spot = float(ticker["lastPrice"])
        if ticker.get("prevClosePrice"):
            prev_close = float(ticker["prevClosePrice"])
    except Exception:
        pass
    if prev_close is None:
        if interval.lower() == "1d" and len(bars) >= 2:
            prev_close = bars[-2]["c"]
        else:
            target_t = bars[-1]["t"] - 86400
            closest = min(bars[:-1], key=lambda b: abs(b["t"] - target_t)) if len(bars) > 1 else bars[0]
            prev_close = closest["c"]
    meta = {
        "regularMarketPrice": spot,
        "previousClose": prev_close,
        "_source": "Binance Vision",
    }
    return bars, spot, prev_close, meta


def fetch_gold_spot(timeout=6):
    """Fetch live spot XAU/USD from gold-api.com (no key, seconds lag)."""
    try:
        data = fetch_json_url("https://api.gold-api.com/price/XAU", timeout=timeout)
        price = float(data.get("price") or 0)
        if price > 500:
            return price, data.get("updatedAt") or ""
    except Exception:
        pass
    return None, ""


def fetch_usd_inr(fallback=DEFAULT_INR_RATE):
    """Fetch live USD/INR via Frankfurter (ECB) -> Currency-api -> Yahoo INR=X."""
    try:
        data = fetch_json_url("https://api.frankfurter.dev/v1/latest?base=USD&symbols=INR", timeout=6)
        rate = float((data.get("rates") or {}).get("INR") or 0)
        if rate > 40:
            return round(rate, 4)
    except Exception:
        pass
    try:
        data = fetch_json_url("https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json", timeout=6)
        rate = float((data.get("usd") or {}).get("inr") or 0)
        if rate > 40:
            return round(rate, 4)
    except Exception:
        pass
    try:
        res = fetch_yahoo_chart("INR=X", rng="2d", interval="1d", timeout=6, pause=0.1)
        price = res.get("meta", {}).get("regularMarketPrice")
        if price and float(price) > 40:
            return round(float(price), 4)
    except Exception:
        pass
    return float(fallback)


def parse_bars(result, aggregate_4h=False):
    """Parse Yahoo v8 chart JSON result into a clean list of OHLCV bar dicts."""
    timestamps = result.get("timestamp") or []
    quote = ((result.get("indicators") or {}).get("quote") or [{}])[0]
    opens = quote.get("open") or []
    highs = quote.get("high") or []
    lows = quote.get("low") or []
    closes = quote.get("close") or []
    vols = quote.get("volume") or []

    bars = []
    for i, ts in enumerate(timestamps):
        if i >= len(closes) or closes[i] is None or opens[i] is None:
            continue
        if highs[i] is None or lows[i] is None:
            continue
        o = float(opens[i])
        h = float(highs[i])
        l = float(lows[i])
        c = float(closes[i])
        v = float(vols[i]) if i < len(vols) and vols[i] is not None else 0.0
        bars.append({"t": int(ts), "o": o, "h": h, "l": l, "c": c, "v": v})

    if aggregate_4h and bars:
        buckets = {}
        order = []
        for b in bars:
            key = b["t"] // 14400
            if key not in buckets:
                buckets[key] = {"t": key * 14400, "o": b["o"], "h": b["h"], "l": b["l"], "c": b["c"], "v": b["v"]}
                order.append(key)
            else:
                cur = buckets[key]
                cur["h"] = max(cur["h"], b["h"])
                cur["l"] = min(cur["l"], b["l"])
                cur["c"] = b["c"]
                cur["v"] += b["v"]
        bars = [buckets[k] for k in order]
    return bars


def load_bars_for_asset(asset, interval="15m", rng=None, offline_path=None):
    """Load OHLCV bars from public-apis keyless feeds (Binance Vision / Gold-API) with Yahoo fallback."""
    if not offline_path and asset["symbol"] in BINANCE_MAP:
        try:
            return fetch_binance_bars(BINANCE_MAP[asset["symbol"]], interval=interval, rng=rng)
        except Exception:
            pass

    agg_4h = interval.lower() == "4h"
    y_interval = INTERVAL_ALIASES.get(interval, interval)
    y_range = rng or INTERVAL_TO_RANGE.get(interval, "10d")

    if offline_path:
        with open(offline_path, encoding="utf-8") as fh:
            raw = json.load(fh)
        if "chart" in raw:
            res = raw["chart"]["result"][0]
        else:
            res = raw
    else:
        res = fetch_yahoo_chart(asset["yahoo"], rng=y_range, interval=y_interval)

    meta = dict(res.get("meta") or {})
    meta["_source"] = "Yahoo Finance"
    bars = parse_bars(res, aggregate_4h=agg_4h)
    if not bars:
        raise DataError("No valid OHLCV bars returned for %s" % asset["symbol"])
    spot = float(meta.get("regularMarketPrice") or bars[-1]["c"])
    if not offline_path and asset["symbol"] == "XAU":
        live_xau, updated_at = fetch_gold_spot(timeout=5)
        if live_xau and abs(live_xau - spot) / spot < 0.06:
            spot = live_xau
            meta["_source"] = "Yahoo + Gold-API"
            meta["_gold_api_updated"] = updated_at
    if meta.get("previousClose"):
        prev_close = float(meta["previousClose"])
    elif interval.lower() == "1d" and len(bars) >= 2:
        prev_close = float(bars[-2]["c"])
    else:
        target_t = bars[-1]["t"] - 86400
        closest = min(bars[:-1], key=lambda b: abs(b["t"] - target_t)) if len(bars) > 1 else bars[0]
        prev_close = float(closest["c"])
    return bars, spot, prev_close, meta


# --- Indicators ---

def calc_sma(values, period):
    out = [None] * len(values)
    if len(values) < period:
        return out
    total = 0.0
    for i, val in enumerate(values):
        total += val
        if i >= period:
            total -= values[i - period]
        if i >= period - 1:
            out[i] = total / period
    return out


def calc_ema(values, period):
    out = [None] * len(values)
    if len(values) < period:
        return out
    ema = sum(values[:period]) / period
    out[period - 1] = ema
    k = 2.0 / (period + 1.0)
    for i in range(period, len(values)):
        ema = values[i] * k + ema * (1.0 - k)
        out[i] = ema
    return out


def calc_vwap(bars, session_reset_utc=True):
    """Calculate VWAP. For intraday crypto/gold, resets at 00:00 UTC each day when enabled."""
    out = []
    cum_pv = 0.0
    cum_v = 0.0
    last_day = None
    for b in bars:
        day = b["t"] // 86400
        if session_reset_utc and last_day is not None and day != last_day:
            cum_pv = 0.0
            cum_v = 0.0
        last_day = day
        tp = (b["h"] + b["l"] + b["c"]) / 3.0
        vol = b["v"] if b["v"] > 0 else 1.0
        cum_pv += tp * vol
        cum_v += vol
        out.append(cum_pv / cum_v)
    return out


def calc_rsi(values, period=14):
    """Wilder's RSI(14)."""
    out = [None] * len(values)
    if len(values) <= period:
        return out
    gains = 0.0
    losses = 0.0
    for i in range(1, period + 1):
        diff = values[i] - values[i - 1]
        if diff >= 0:
            gains += diff
        else:
            losses -= diff
    avg_gain = gains / period
    avg_loss = losses / period
    out[period] = 100.0 if avg_loss == 0 else 100.0 - 100.0 / (1.0 + avg_gain / avg_loss)
    for i in range(period + 1, len(values)):
        diff = values[i] - values[i - 1]
        avg_gain = (avg_gain * (period - 1) + max(diff, 0.0)) / period
        avg_loss = (avg_loss * (period - 1) + max(-diff, 0.0)) / period
        out[i] = 100.0 if avg_loss == 0 else 100.0 - 100.0 / (1.0 + avg_gain / avg_loss)
    return out


def calc_atr(bars, period=14):
    """Wilder-style simple-mean ATR(14) over the latest bars."""
    if len(bars) < 2:
        return 0.0
    trs = []
    start = max(1, len(bars) - period)
    for i in range(start, len(bars)):
        cur = bars[i]
        prev = bars[i - 1]
        tr = max(cur["h"] - cur["l"], abs(cur["h"] - prev["c"]), abs(cur["l"] - prev["c"]))
        trs.append(tr)
    return sum(trs) / len(trs) if trs else 0.0


def ist_session(now_utc=None):
    """Return current IST timestamp string and active trading session summary."""
    dt = (now_utc or datetime.datetime.now(datetime.timezone.utc)).astimezone(IST)
    mins = dt.hour * 60 + dt.minute
    if 18 * 60 + 30 <= mins < 23 * 60:
        name = "London-NY Overlap"
        note = "Peak liquidity window for Gold (COMEX) and crypto breakouts (BTC/ETH/SOL)."
    elif 13 * 60 + 30 <= mins < 18 * 60 + 30:
        name = "London Session"
        note = "Active London AM/PM Gold liquidity and European crypto flow."
    elif mins >= 23 * 60 or mins < 2 * 60 + 30:
        name = "NY Late Session"
        note = "Crypto stays active 24/7; Gold futures liquidity tapers near close."
    else:
        name = "Asia Session"
        note = "Lower volatility range session. Good for marking key support/resistance."
    return {
        "ist_time": dt.strftime("%Y-%m-%d %H:%M IST"),
        "session": name,
        "note": note,
        "weekend": dt.weekday() >= 5,
    }


def analyze_bars(asset, bars, spot, prev_close, source=None):
    closes = [b["c"] for b in bars]
    ema9_arr = calc_ema(closes, 9)
    ema21_arr = calc_ema(closes, 21)
    vwap_arr = calc_vwap(bars, session_reset_utc=True)
    rsi_arr = calc_rsi(closes, 14)
    atr = calc_atr(bars, 14)

    last_idx = len(bars) - 1
    ema9 = ema9_arr[last_idx] if ema9_arr[last_idx] is not None else spot
    ema21 = ema21_arr[last_idx] if ema21_arr[last_idx] is not None else spot
    vwap = vwap_arr[last_idx] if vwap_arr[last_idx] is not None else spot
    rsi = rsi_arr[last_idx] if rsi_arr[last_idx] is not None else 50.0

    # Last 24 bars range for intraday Pivot / S1 / R1
    recent = bars[-24:] if len(bars) >= 24 else bars
    hi = max(b["h"] for b in recent)
    lo = min(b["l"] for b in recent)
    pivot = (hi + lo + spot) / 3.0
    r1 = 2.0 * pivot - lo
    s1 = 2.0 * pivot - hi

    chg_pct = ((spot - prev_close) / prev_close * 100.0) if prev_close else 0.0
    vwap_pct = ((spot - vwap) / vwap * 100.0) if vwap else 0.0
    ema_bull = ema9 >= ema21
    above_vwap = spot >= vwap

    if rsi > 72:
        bias = "OVERBOUGHT"
        setup = "RSI > 72; avoid chasing longs, watch exhaustion"
    elif rsi < 28:
        bias = "OVERSOLD"
        setup = "RSI < 28; watch reclaim/bounce confirmation"
    elif ema_bull and above_vwap and 48 <= rsi <= 72:
        bias = "BULLISH"
        setup = "EMA9 > EMA21 and price above VWAP; pullback long bias"
    elif not ema_bull and not above_vwap and 28 <= rsi <= 52:
        bias = "BEARISH"
        setup = "EMA9 < EMA21 and price below VWAP; rejection short bias"
    else:
        bias = "RANGE"
        setup = "Mixed EMA/VWAP alignment; wait for clean break"

    now_ts = datetime.datetime.now(datetime.timezone.utc).timestamp()
    if source in ("Binance Vision", "Yahoo + Gold-API"):
        lag_minutes = 0.0
    else:
        lag_minutes = round(max(0.0, (now_ts - bars[-1]["t"]) / 60.0), 1)
    return {
        "symbol": asset["symbol"],
        "yahoo": asset["yahoo"],
        "name": asset["name"],
        "kind": asset["kind"],
        "unit": asset["unit"],
        "price_usd": round(spot, asset["decimals"]),
        "prev_close_usd": round(prev_close, asset["decimals"]),
        "change_pct": round(chg_pct, 2),
        "ema9": round(ema9, asset["decimals"]),
        "ema21": round(ema21, asset["decimals"]),
        "ema_cross": "BULL" if ema_bull else "BEAR",
        "vwap": round(vwap, asset["decimals"]),
        "vs_vwap_pct": round(vwap_pct, 2),
        "rsi14": round(rsi, 1),
        "atr14": round(atr, asset["decimals"]),
        "sl_1_5_atr": round(atr * 1.5, asset["decimals"]),
        "range_high": round(hi, asset["decimals"]),
        "range_low": round(lo, asset["decimals"]),
        "support_s1": round(s1, asset["decimals"]),
        "pivot": round(pivot, asset["decimals"]),
        "resist_r1": round(r1, asset["decimals"]),
        "bias": bias,
        "setup_note": setup,
        "bars_count": len(bars),
        "lag_minutes": lag_minutes,
        "source": source or "Yahoo Finance",
        "last_bar_utc": datetime.datetime.fromtimestamp(bars[-1]["t"], datetime.timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
    }


def fmt_usd(val, decimals=2):
    return "$%s" % ("{:,.{}f}".format(val, decimals))


def fmt_inr(val, inr_rate, decimals=2):
    return "Rs %s" % ("{:,.{}f}".format(val * inr_rate, 0 if decimals == 2 and abs(val * inr_rate) >= 100 else decimals))


def round_qty(qty, decimals):
    factor = 10 ** decimals
    return math.floor(qty * factor + 1e-12) / factor
