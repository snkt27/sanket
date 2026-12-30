#!/usr/bin/env python3
"""HTTP API + static frontend server for Core 4 Day Trader (BTC, ETH, Gold, SOL).

Standard library only. Zero pip installs. Serves web/dist/ if built, and exposes:
  GET  /api/health
  GET  /api/scan?interval=15m&symbols=BTC,ETH,XAU,PAXG,SOL
  GET  /api/candles?symbol=BTC&interval=15m&range=10d
  POST /api/plan
  POST /api/timemachine
  GET  /api/alerts | POST /api/alerts | DELETE /api/alerts/<id> | POST /api/alerts/check
  GET  /api/config | POST /api/config
  GET  /api/portfolio | POST /api/paper-order | DELETE /api/paper-orders/<id> | POST /api/paper-reset

Usage:
  python3 core4_trader/server.py --port 8000
"""

import argparse
import datetime
import email.utils
import json
import mimetypes
import os
import random
import re
import sys
import threading
import time
import urllib.request
import xml.etree.ElementTree as ET
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, quote, urlparse

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import common
import plan as planner
import timemachine as tm

CONFIG_PATH = os.path.join(ROOT, "trader", "config.json")
ALERTS_PATH = os.path.join(ROOT, "trader", "core4_alerts.json")
PAPER_PATH = os.path.join(ROOT, "trader", "paper_state.json")
WEB_DIST = os.path.join(ROOT, "web", "dist")

_CACHE_LOCK = threading.Lock()
_BARS_CACHE = {}  # (yahoo, interval, rng) -> (ts, (bars, spot, prev_close, meta))
_FX_CACHE = {"ts": 0.0, "rate": common.DEFAULT_INR_RATE}
_NEWS_CACHE = {}  # sym -> (ts, items)
_PULSE_CACHE = {"ts": 0.0, "data": None}


def fetch_public_pulse(ttl=60):
    """Aggregate keyless market-context feeds sourced from public-apis/public-apis (507k+ stars)."""
    now = time.time()
    with _CACHE_LOCK:
        if _PULSE_CACHE["data"] is not None and now - _PULSE_CACHE["ts"] < ttl:
            return _PULSE_CACHE["data"]

    pulse = {
        "catalog_repo": "public-apis/public-apis",
        "catalog_stars": 507107,
        "updated_ist": datetime.datetime.now(common.IST).strftime("%d %b %H:%M IST"),
        "fear_greed": None,
        "mempool_fees": None,
        "gold_spot": None,
        "fx_frankfurter": None,
        "coingecko": {},
        "calendar": [],
        "sources": [],
    }

    # 1. Crypto Fear & Greed Index (Alternative.me)
    try:
        fg = common.fetch_json_url("https://api.alternative.me/fng/?limit=1", timeout=6)
        item = (fg.get("data") or [{}])[0]
        if item.get("value") is not None:
            pulse["fear_greed"] = {
                "value": int(item["value"]),
                "label": item.get("value_classification") or "",
            }
            pulse["sources"].append("Alternative.me")
    except Exception:
        pass

    # 2. Bitcoin Mempool Fees (Mempool.space — listed in public-apis)
    try:
        mp = common.fetch_json_url("https://mempool.space/api/v1/fees/recommended", timeout=6)
        if mp.get("fastestFee") is not None:
            pulse["mempool_fees"] = {
                "fastest": int(mp["fastestFee"]),
                "half_hour": int(mp.get("halfHourFee") or mp["fastestFee"]),
                "economy": int(mp.get("economyFee") or mp["fastestFee"]),
            }
            pulse["sources"].append("Mempool.space")
    except Exception:
        pass

    # 3. Live Spot Gold XAU/USD (gold-api.com)
    xau_p, xau_ts = common.fetch_gold_spot(timeout=6)
    if xau_p:
        pulse["gold_spot"] = {"price_usd": round(xau_p, 2), "updated_at": xau_ts}
        pulse["sources"].append("Gold-API")

    # 4. ECB Reference USD/INR (Frankfurter — listed in public-apis)
    try:
        fx = common.fetch_json_url("https://api.frankfurter.dev/v1/latest?base=USD&symbols=INR", timeout=6)
        inr = (fx.get("rates") or {}).get("INR")
        if inr:
            pulse["fx_frankfurter"] = {"rate": round(float(inr), 4), "date": fx.get("date") or ""}
            pulse["sources"].append("Frankfurter")
    except Exception:
        pass

    # 5. CoinGecko USD + INR cross-check (listed in public-apis)
    try:
        cg = common.fetch_json_url(
            "https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum,solana,pax-gold&vs_currencies=usd,inr&include_24hr_change=true",
            timeout=6,
        )
        cg_map = {"BTC": "bitcoin", "ETH": "ethereum", "PAXG": "pax-gold", "SOL": "solana"}
        for sym, cid in cg_map.items():
            row = cg.get(cid)
            if row and row.get("usd"):
                pulse["coingecko"][sym] = {
                    "usd": float(row["usd"]),
                    "inr": float(row.get("inr") or 0),
                    "change_24h": round(float(row.get("usd_24h_change") or 0), 2),
                }
        if pulse["coingecko"]:
            pulse["sources"].append("CoinGecko")
    except Exception:
        pass

    # 6. Economic Calendar JSON (PipAtlas / ForexFactory — listed in public-apis)
    try:
        cal = common.fetch_json_url("https://pipatlas.com/api/calendar", timeout=6)
        events = []
        now_dt = datetime.datetime.now(datetime.timezone.utc)
        for ev in (cal.get("events") or []):
            cur = (ev.get("currency") or "").upper()
            imp = ev.get("impact") or ""
            if cur not in ("USD", "EUR", "INR") or imp == "Holiday":
                continue
            raw_dt = ev.get("date") or ""
            dt_ist = raw_dt
            mins_away = None
            try:
                dt = datetime.datetime.fromisoformat(raw_dt)
                if dt.tzinfo is None:
                    dt = dt.replace(tzinfo=datetime.timezone.utc)
                mins_away = int(round((dt - now_dt).total_seconds() / 60.0))
                if mins_away < -180:
                    continue
                dt_ist = dt.astimezone(common.IST).strftime("%d %b %H:%M IST")
            except Exception:
                pass
            events.append({
                "name": ev.get("name") or "",
                "currency": cur,
                "impact": imp,
                "date_ist": dt_ist,
                "mins_away": mins_away,
                "forecast": ev.get("forecast") or "",
                "previous": ev.get("previous") or "",
                "url": ev.get("url") or "",
            })
        events.sort(key=lambda x: (x["mins_away"] if x["mins_away"] is not None else 999999))
        pulse["calendar"] = events[:15]
        if events:
            pulse["sources"].append("PipAtlas")
    except Exception:
        pass

    with _CACHE_LOCK:
        _PULSE_CACHE["ts"] = now
        _PULSE_CACHE["data"] = pulse
    return pulse

NEWS_TAGS = (
    ("macro", re.compile(r"\b(fed|fomc|cpi|pce|rate|yield|inflation|treasury|dollar|dxy|jobs|nfp|tariff|gold)\b", re.I)),
    ("capital", re.compile(r"\b(etf|inflow|outflow|buyback|treasury|microstrategy|strategy|strive|raise|billion|million)\b", re.I)),
    ("risk", re.compile(r"\b(hack|freeze|exploit|crash|liquidat|drop|plunge|zero|bankrupt|sec|lawsuit|ban|war|strike|bomb)\b", re.I)),
    ("mining", re.compile(r"\b(mining|hashrate|difficulty|halving|validator|upgrade|staking)\b", re.I)),
)


def fetch_news_for_symbol(yahoo_sym, sym_label, ttl=90):
    now = time.time()
    with _CACHE_LOCK:
        hit = _NEWS_CACHE.get(yahoo_sym)
        if hit and now - hit[0] < ttl:
            return hit[1]
    url = "https://feeds.finance.yahoo.com/rss/2.0/headline?s=%s&region=US&lang=en-US" % quote(yahoo_sym, safe="=-.")
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (compatible; core4-day-trader/1.0)"})
    items = []
    try:
        with urllib.request.urlopen(req, timeout=8) as resp:
            xml_bytes = resp.read()
        root = ET.fromstring(xml_bytes)
        for node in root.findall("./channel/item")[:15]:
            title = (node.findtext("title") or "").strip()
            link = (node.findtext("link") or "").strip()
            pub_raw = (node.findtext("pubDate") or "").strip()
            ts = 0
            pub_ist = pub_raw
            if pub_raw:
                try:
                    dt = email.utils.parsedate_to_datetime(pub_raw)
                    if dt.tzinfo is None:
                        dt = dt.replace(tzinfo=datetime.timezone.utc)
                    ts = int(dt.timestamp())
                    pub_ist = dt.astimezone(common.IST).strftime("%d %b %H:%M IST")
                except Exception:
                    pass
            tags = [name for name, pat in NEWS_TAGS if pat.search(title)]
            if title and link:
                items.append({
                    "symbol": sym_label,
                    "yahoo": yahoo_sym,
                    "title": title,
                    "link": link,
                    "ts": ts,
                    "pub_ist": pub_ist,
                    "tags": tags,
                    "source": "Yahoo Finance RSS",
                })
    except Exception:
        items = []
    with _CACHE_LOCK:
        _NEWS_CACHE[yahoo_sym] = (now, items)
    return items


TREND_RULES = {
    "BTC":  {"default_sma": 50,  "buffer_pct": 1.0, "five_yr_pre": "+271.0%", "five_yr_post": "+127.9%", "max_dd": "30.7%", "bh_dd": "65.5%", "is_vda": True},
    "ETH":  {"default_sma": 50,  "buffer_pct": 1.0, "five_yr_pre": "+233.2%", "five_yr_post": "+109.7%", "max_dd": "41.6%", "bh_dd": "72.5%", "is_vda": True},
    "XAU":  {"default_sma": 50,  "buffer_pct": 1.0, "five_yr_pre": "+97.4%",  "five_yr_post": "+68.2%",  "max_dd": "14.7%", "bh_dd": "33.9%", "is_vda": False},
    "PAXG": {"default_sma": 50,  "buffer_pct": 1.0, "five_yr_pre": "Tracks XAU", "five_yr_post": "VDA-taxed", "max_dd": "~15%", "bh_dd": "~34%", "is_vda": True},
    "SOL":  {"default_sma": 200, "buffer_pct": 1.0, "five_yr_pre": "+179.4%", "five_yr_post": "+58.0%",  "max_dd": "58.3%", "bh_dd": "79.3%", "is_vda": True},
}


def compute_trend_shield(buffer_pct=1.0):
    out = []
    for sym in common.DEFAULT_SCAN_LIST:
        asset = common.resolve_asset(sym)
        rule = TREND_RULES[sym]
        bars, spot, _, _ = get_cached_bars(asset, interval="1d", rng="1y", ttl=120)
        closes = [b["c"] for b in bars]
        sma50_v = common.calc_sma(closes, 50)[-1]
        sma100_v = common.calc_sma(closes, 100)[-1]
        sma200_v = common.calc_sma(closes, 200)[-1]
        def_p = rule["default_sma"]
        def_sma = {50: sma50_v, 100: sma100_v, 200: sma200_v}.get(def_p) or sma50_v or spot
        trigger_up = def_sma * (1.0 + buffer_pct / 100.0)
        trigger_dn = def_sma * (1.0 - buffer_pct / 100.0)
        if spot > trigger_up:
            signal = "LONG"
        elif spot < trigger_dn:
            signal = "CASH"
        else:
            signal = "BUFFER"
        dist_pct = ((spot - trigger_up) / trigger_up) * 100.0 if trigger_up else 0.0
        out.append({
            "symbol": sym,
            "yahoo": asset["yahoo"],
            "name": asset["name"],
            "price_usd": round(spot, asset["decimals"]),
            "default_sma_period": def_p,
            "default_sma": round(def_sma, asset["decimals"]),
            "sma50": round(sma50_v, asset["decimals"]) if sma50_v else None,
            "sma100": round(sma100_v, asset["decimals"]) if sma100_v else None,
            "sma200": round(sma200_v, asset["decimals"]) if sma200_v else None,
            "buffer_pct": buffer_pct,
            "trigger_long": round(trigger_up, asset["decimals"]),
            "trigger_cash": round(trigger_dn, asset["decimals"]),
            "dist_to_trigger_pct": round(dist_pct, 2),
            "signal": signal,
            "is_vda": rule["is_vda"],
            "backtest": {
                "five_yr_pre": rule["five_yr_pre"],
                "five_yr_post": rule["five_yr_post"],
                "max_dd": rule["max_dd"],
                "bh_dd": rule["bh_dd"],
            },
        })
    return out


def compute_entry_check(asset, interval="15m", setup="breakout", level=None, lookback=16):
    bars, spot, _, _ = get_cached_bars(asset, interval=interval, ttl=10)
    if len(bars) < lookback + 3:
        raise ValueError("Not enough bars for entry check")
    # Latest bar from Yahoo can be incomplete live tick; use bars[-2] as last COMPLETED candle
    done = bars[-2]
    prev_bars = bars[-(lookback + 2):-2]
    range_high = max(b["h"] for b in prev_bars)
    range_low = min(b["l"] for b in prev_bars)
    avg_vol = sum(b["v"] for b in prev_bars) / len(prev_bars) if prev_bars else 0.0
    vol_ratio = (done["v"] / avg_vol) if avg_vol > 0 else 0.0

    target_level = float(level) if level not in (None, "", 0) else range_high
    wick_only = False
    status = "WAITING"
    side = "long"
    reason = "Last completed close (%s) has not closed above %s." % (common.fmt_usd(done["c"]), common.fmt_usd(target_level))

    if setup == "breakdown":
        side = "short"
        target_level = float(level) if level not in (None, "", 0) else range_low
        if done["c"] < target_level:
            status = "TRIGGERED"
            reason = "Completed %s bar CLOSED below %s at %s." % (interval, common.fmt_usd(target_level), common.fmt_usd(done["c"]))
        elif done["l"] < target_level:
            wick_only = True
            reason = "Wick dipped below %s (%s) but candle closed back inside at %s - NOT a valid trigger." % (common.fmt_usd(target_level), common.fmt_usd(done["l"]), common.fmt_usd(done["c"]))
        else:
            reason = "Last completed close (%s) is still above breakdown level %s." % (common.fmt_usd(done["c"]), common.fmt_usd(target_level))
    else:
        if done["c"] > target_level:
            status = "TRIGGERED"
            reason = "Completed %s bar CLOSED above %s at %s." % (interval, common.fmt_usd(target_level), common.fmt_usd(done["c"]))
        elif done["h"] > target_level:
            wick_only = True
            reason = "Wick poked above %s (%s) but candle closed back below at %s - NOT a valid trigger." % (common.fmt_usd(target_level), common.fmt_usd(done["h"]), common.fmt_usd(done["c"]))

    bar_ist = datetime.datetime.fromtimestamp(done["t"], datetime.timezone.utc).astimezone(common.IST).strftime("%d %b %H:%M IST")
    return {
        "symbol": asset["symbol"],
        "yahoo": asset["yahoo"],
        "interval": interval,
        "setup": setup,
        "side": side,
        "status": status,
        "wick_only": wick_only,
        "level": round(target_level, asset["decimals"]),
        "range_high": round(range_high, asset["decimals"]),
        "range_low": round(range_low, asset["decimals"]),
        "last_closed_price": round(done["c"], asset["decimals"]),
        "last_closed_high": round(done["h"], asset["decimals"]),
        "last_closed_low": round(done["l"], asset["decimals"]),
        "last_closed_ist": bar_ist,
        "live_spot": round(spot, asset["decimals"]),
        "vol_ratio": round(vol_ratio, 2),
        "reason": reason,
    }


def get_cached_bars(asset, interval="15m", rng=None, ttl=25):
    key = (asset["yahoo"], interval, rng or "")
    now = time.time()
    with _CACHE_LOCK:
        hit = _BARS_CACHE.get(key)
        if hit and now - hit[0] < ttl:
            return hit[1]
    data = common.load_bars_for_asset(asset, interval=interval, rng=rng)
    with _CACHE_LOCK:
        _BARS_CACHE[key] = (now, data)
    return data


def get_cached_inr(cfg):
    override = cfg.get("inr_rate_override")
    if override and float(override) > 40:
        return round(float(override), 4)
    now = time.time()
    with _CACHE_LOCK:
        if now - _FX_CACHE["ts"] < 300:
            return _FX_CACHE["rate"]
    rate = common.fetch_usd_inr(cfg.get("inr_rate", common.DEFAULT_INR_RATE))
    with _CACHE_LOCK:
        _FX_CACHE["ts"] = now
        _FX_CACHE["rate"] = rate
    return rate


def load_alerts():
    if not os.path.isfile(ALERTS_PATH):
        return []
    try:
        with open(ALERTS_PATH, encoding="utf-8") as fh:
            data = json.load(fh)
        return data if isinstance(data, list) else data.get("alerts", [])
    except Exception:
        return []


def save_alerts(alerts):
    common.write_json(ALERTS_PATH, alerts)


def default_paper_state(mode="seeded", live_prices=None):
    now_ms = int(time.time() * 1000)
    lp = live_prices or {"BTC": 48650.0, "ETH": 1555.0, "XAU": 3605.0, "SOL": 59.35}
    if mode == "fresh":
        return {
            "cash_usd": 50000.0,
            "initial_equity_usd": 50000.0,
            "realized_pnl_usd": 0.0,
            "total_fees_usd": 0.0,
            "holdings": {},
            "open_orders": [],
            "history": [],
            "equity_curve": [{"ts": now_ms, "value_usd": 50000.0}],
        }
    btc_avg = round(lp.get("BTC", 48650.0) * 0.972, 2)
    eth_avg = round(lp.get("ETH", 1555.0) * 1.018, 2)
    xau_avg = round(lp.get("XAU", 3605.0) * 1.007, 2)
    sol_avg = round(lp.get("SOL", 59.35) * 0.955, 2)
    return {
        "cash_usd": 25000.0,
        "initial_equity_usd": 44000.0,
        "realized_pnl_usd": 214.80,
        "total_fees_usd": 41.15,
        "holdings": {
            "BTC": {"qty": 0.16, "avg_cost_usd": btc_avg},
            "ETH": {"qty": 2.2, "avg_cost_usd": eth_avg},
            "XAU": {"qty": 1.5, "avg_cost_usd": xau_avg},
            "SOL": {"qty": 40.0, "avg_cost_usd": sol_avg},
        },
        "open_orders": [
            {
                "id": "ord_seed_1",
                "symbol": "XAU",
                "side": "buy",
                "limit_price_usd": round(lp.get("XAU", 3605.0) * 0.985, 2),
                "qty": 0.5,
                "created_at": now_ms - 3600000 * 3,
            }
        ],
        "history": [
            {"id": "tr_s1", "ts": now_ms - 86400000 * 3, "symbol": "BTC", "side": "buy", "type": "market", "qty": 0.16, "fill_price_usd": btc_avg, "fee_usd": round(0.16 * btc_avg * 0.001, 2), "realized_pnl_usd": 0.0, "total_usd": round(0.16 * btc_avg * 1.001, 2)},
            {"id": "tr_s2", "ts": now_ms - 86400000 * 2, "symbol": "XAU", "side": "buy", "type": "limit", "qty": 1.5, "fill_price_usd": xau_avg, "fee_usd": round(1.5 * xau_avg * 0.001, 2), "realized_pnl_usd": 0.0, "total_usd": round(1.5 * xau_avg * 1.001, 2)},
            {"id": "tr_s3", "ts": now_ms - 86400000 * 1, "symbol": "ETH", "side": "buy", "type": "market", "qty": 2.2, "fill_price_usd": eth_avg, "fee_usd": round(2.2 * eth_avg * 0.001, 2), "realized_pnl_usd": 0.0, "total_usd": round(2.2 * eth_avg * 1.001, 2)},
            {"id": "tr_s4", "ts": now_ms - 3600000 * 14, "symbol": "SOL", "side": "buy", "type": "limit", "qty": 40.0, "fill_price_usd": sol_avg, "fee_usd": round(40.0 * sol_avg * 0.001, 2), "realized_pnl_usd": 0.0, "total_usd": round(40.0 * sol_avg * 1.001, 2)},
            {"id": "tr_s5", "ts": now_ms - 3600000 * 6, "symbol": "SOL", "side": "sell", "type": "market", "qty": 20.0, "fill_price_usd": round(sol_avg * 1.08, 2), "fee_usd": round(20.0 * sol_avg * 1.08 * 0.001, 2), "realized_pnl_usd": 214.80, "total_usd": round(20.0 * sol_avg * 1.08 * 0.999, 2)},
        ],
        "equity_curve": [],
    }


def load_paper_state(live_prices=None):
    if not os.path.isfile(PAPER_PATH):
        st = default_paper_state("seeded", live_prices)
        common.write_json(PAPER_PATH, st)
        return st
    try:
        with open(PAPER_PATH, encoding="utf-8") as fh:
            return json.load(fh)
    except Exception:
        st = default_paper_state("seeded", live_prices)
        common.write_json(PAPER_PATH, st)
        return st


def get_live_prices_map(symbols=None):
    syms = symbols or common.DEFAULT_SCAN_LIST
    out = {}
    for s in syms:
        try:
            asset = common.resolve_asset(s)
            _, spot, _, _ = get_cached_bars(asset, interval="15m", rng="2d", ttl=30)
            out[asset["symbol"]] = spot
        except Exception:
            pass
    return out


def compute_fan_series(pool, side, entry, stop, target, horizon_bars, paths=600, seed=19):
    """Compute step-by-step p05/p25/p50/p75/p95 percentile bands for fan charting."""
    rng = random.Random(seed)
    n_pool = len(pool)
    steps = [[] for _ in range(horizon_bars + 1)]
    for _ in range(paths):
        cur = entry
        steps[0].append(cur)
        locked = False
        for i in range(1, horizon_bars + 1):
            if not locked:
                _o_r, h_r, l_r, c_r = pool[rng.randrange(n_pool)]
                bh, bl, bc = cur * h_r, cur * l_r, cur * c_r
                if side == "long":
                    if bl <= stop:
                        cur = stop
                        locked = True
                    elif bh >= target:
                        cur = target
                        locked = True
                    else:
                        cur = bc
                else:
                    if bh >= stop:
                        cur = stop
                        locked = True
                    elif bl <= target:
                        cur = target
                        locked = True
                    else:
                        cur = bc
            steps[i].append(cur)

    fan = []
    for i, vals in enumerate(steps):
        vals.sort()
        fan.append({
            "step": i,
            "p05": round(tm.pct(vals, 0.05), 4),
            "p25": round(tm.pct(vals, 0.25), 4),
            "p50": round(tm.pct(vals, 0.50), 4),
            "p75": round(tm.pct(vals, 0.75), 4),
            "p95": round(tm.pct(vals, 0.95), 4),
        })
    return fan


def compute_histogram(pool, side, entry, stop, target, horizon_bars, replays=2000, seed=19):
    rng = random.Random(seed + 101)
    n_pool = len(pool)
    finals = []
    for _ in range(replays):
        cur = entry
        for _i in range(horizon_bars):
            _o_r, h_r, l_r, c_r = pool[rng.randrange(n_pool)]
            bh, bl, bc = cur * h_r, cur * l_r, cur * c_r
            if side == "long":
                if bl <= stop:
                    cur = stop
                    break
                if bh >= target:
                    cur = target
                    break
            else:
                if bh >= stop:
                    cur = stop
                    break
                if bl <= target:
                    cur = target
                    break
            cur = bc
        finals.append(cur)
    finals.sort()
    lo, hi = finals[0], finals[-1]
    if hi <= lo:
        return [{"low": lo, "high": hi, "count": len(finals)}]
    bins = 16
    width = (hi - lo) / bins
    counts = [0] * bins
    for v in finals:
        idx = min(bins - 1, int((v - lo) / width))
        counts[idx] += 1
    return [{"low": round(lo + i * width, 2), "high": round(lo + (i + 1) * width, 2), "count": counts[i]} for i in range(bins)]


class ApiHandler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        # Keep console output crisp
        pass

    def _send_json(self, code, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _read_json(self):
        length = int(self.headers.get("Content-Length", "0") or 0)
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path
        qs = parse_qs(parsed.query)

        try:
            if path == "/api/health":
                return self._send_json(200, {"ok": True, "paper": True, "service": "core4-day-trader"})

            if path == "/api/config":
                cfg = common.load_config(CONFIG_PATH)
                cfg["live_inr_rate"] = get_cached_inr(cfg)
                return self._send_json(200, cfg)

            if path == "/api/scan":
                interval = (qs.get("interval") or ["15m"])[0]
                symbols_raw = (qs.get("symbols") or [",".join(common.DEFAULT_SCAN_LIST)])[0]
                cfg = common.load_config(CONFIG_PATH)
                inr_rate = get_cached_inr(cfg)
                sess = common.ist_session()
                results = []
                errors = []
                for sym in [s.strip() for s in symbols_raw.split(",") if s.strip()]:
                    try:
                        asset = common.resolve_asset(sym)
                        bars, spot, prev_close, meta = get_cached_bars(asset, interval=interval, ttl=10)
                        item = common.analyze_bars(asset, bars, spot, prev_close, source=(meta or {}).get("_source"))
                        item["spark"] = [round(b["c"], asset["decimals"]) for b in bars[-24:]]
                        results.append(item)
                    except Exception as exc:
                        errors.append({"symbol": sym, "error": str(exc)})
                return self._send_json(200, {
                    "generated_at": sess["ist_time"],
                    "session": sess,
                    "interval": interval,
                    "inr_rate": inr_rate,
                    "results": results,
                    "errors": errors,
                })

            if path == "/api/candles":
                sym = (qs.get("symbol") or ["BTC"])[0]
                interval = (qs.get("interval") or ["15m"])[0]
                rng = (qs.get("range") or [None])[0]
                asset = common.resolve_asset(sym)
                bars, spot, prev_close, meta = get_cached_bars(asset, interval=interval, rng=rng, ttl=10)
                closes = [b["c"] for b in bars]
                ema9 = common.calc_ema(closes, 9)
                ema21 = common.calc_ema(closes, 21)
                sma20 = common.calc_sma(closes, 20)
                vwap = common.calc_vwap(bars, session_reset_utc=True)
                rsi = common.calc_rsi(closes, 14)
                analysis = common.analyze_bars(asset, bars, spot, prev_close, source=(meta or {}).get("_source"))
                cfg = common.load_config(CONFIG_PATH)
                return self._send_json(200, {
                    "asset": asset,
                    "interval": interval,
                    "inr_rate": get_cached_inr(cfg),
                    "analysis": analysis,
                    "bars": bars[-160:],
                    "indicators": {
                        "ema9": ema9[-160:],
                        "ema21": ema21[-160:],
                        "sma20": sma20[-160:],
                        "vwap": vwap[-160:],
                        "rsi14": rsi[-160:],
                    },
                })

            if path == "/api/public-pulse":
                return self._send_json(200, fetch_public_pulse(ttl=60))

            if path == "/api/news":
                sym_q = (qs.get("symbol") or ["ALL"])[0].upper()
                if sym_q == "ALL":
                    syms = common.DEFAULT_SCAN_LIST
                else:
                    syms = [common.resolve_asset(sym_q)["symbol"]]
                seen = set()
                items = []
                for s in syms:
                    asset = common.resolve_asset(s)
                    for it in fetch_news_for_symbol(asset["yahoo"], asset["symbol"], ttl=90):
                        if it["link"] in seen:
                            continue
                        seen.add(it["link"])
                        items.append(it)
                items.sort(key=lambda x: x.get("ts", 0), reverse=True)
                return self._send_json(200, {
                    "symbol": sym_q,
                    "count": len(items),
                    "items": items[:40],
                })

            if path == "/api/trend-shield":
                buf = float((qs.get("buffer_pct") or ["1.0"])[0])
                cfg = common.load_config(CONFIG_PATH)
                return self._send_json(200, {
                    "buffer_pct": buf,
                    "inr_rate": get_cached_inr(cfg),
                    "signals": compute_trend_shield(buffer_pct=buf),
                })

            if path == "/api/entry-check":
                asset = common.resolve_asset((qs.get("symbol") or ["BTC"])[0])
                interval = (qs.get("interval") or ["15m"])[0]
                setup = (qs.get("setup") or ["breakout"])[0]
                level_q = (qs.get("level") or [None])[0]
                lookback = int((qs.get("lookback") or ["16"])[0])
                return self._send_json(200, compute_entry_check(asset, interval=interval, setup=setup, level=level_q, lookback=lookback))

            if path == "/api/alerts":
                return self._send_json(200, {"alerts": load_alerts()})

            if path == "/api/plan":
                cfg = common.load_config(CONFIG_PATH)
                budget_q = (qs.get("budget") or [None])[0]
                risk_q = (qs.get("risk_pct") or [None])[0]
                if budget_q:
                    cfg["budget"] = float(budget_q)
                if risk_q:
                    cfg["max_risk_pct"] = float(risk_q)
                    cfg["max_loss_per_trade_usd"] = cfg["budget"] * (cfg["max_risk_pct"] / 100.0)
                asset = common.resolve_asset((qs.get("symbol") or ["BTC"])[0])
                side = (qs.get("side") or ["long"])[0]
                interval = (qs.get("interval") or ["15m"])[0]
                stop_spec = (qs.get("stop") or ["atr:1.5"])[0]
                target_spec = (qs.get("target") or ["2R"])[0]
                entry_q = (qs.get("entry") or [None])[0]
                bars, spot, _, _ = get_cached_bars(asset, interval=interval, ttl=25)
                atr = common.calc_atr(bars, 14)
                entry = float(entry_q) if entry_q else spot
                stop = planner.parse_stop(stop_spec, side, entry, atr)
                rpu = (entry - stop) if side == "long" else (stop - entry)
                target = planner.parse_target(target_spec, side, entry, rpu)
                inr_rate = get_cached_inr(cfg)
                plan, order = planner.build_plan(asset, side, entry, stop, target, cfg, inr_rate, interval=interval, atr=atr)
                return self._send_json(200, {"plan": plan, "order": order})

            if path == "/api/timemachine":
                asset = common.resolve_asset((qs.get("symbol") or ["BTC"])[0])
                side = (qs.get("side") or ["long"])[0]
                interval = (qs.get("interval") or ["15m"])[0]
                rng = (qs.get("range") or ["60d"])[0]
                horizon_hours = float((qs.get("horizon_hours") or ["8"])[0])
                replays = min(25000, max(500, int((qs.get("replays") or ["10000"])[0])))
                seed = int((qs.get("seed") or ["19"])[0])
                entry_q = (qs.get("entry") or [None])[0]
                stop_q = (qs.get("stop") or [None])[0]
                target_q = (qs.get("target") or [None])[0]
                bars, spot, _, _ = get_cached_bars(asset, interval=interval, rng=rng, ttl=60)
                atr = common.calc_atr(bars, 14)
                entry = float(entry_q) if entry_q else spot
                stop = float(stop_q) if stop_q else planner.parse_stop("atr:1.5", side, entry, atr)
                rpu = (entry - stop) if side == "long" else (stop - entry)
                target = float(target_q) if target_q else planner.parse_target("2R", side, entry, rpu)
                pool = tm.build_ratio_pool(bars)
                mins_per_bar = {"5m": 5, "15m": 15, "30m": 30, "1h": 60}.get(interval.lower(), 15)
                horizon_bars = max(4, min(192, int(round((horizon_hours * 60.0) / mins_per_bar))))
                sim = tm.simulate_replays(pool, side, entry, stop, target, horizon_bars=horizon_bars, replays=replays, seed=seed)
                hist = tm.backtest_rule_on_history(bars, side, abs(entry - stop) / entry, sim["target_r"], horizon_bars=horizon_bars)
                fan = compute_fan_series(pool, side, entry, stop, target, horizon_bars=horizon_bars, paths=600, seed=seed)
                histogram = compute_histogram(pool, side, entry, stop, target, horizon_bars=horizon_bars, replays=2000, seed=seed)
                return self._send_json(200, {
                    "symbol": asset["symbol"],
                    "yahoo": asset["yahoo"],
                    "side": side,
                    "interval": interval,
                    "range": rng,
                    "horizon_hours": horizon_hours,
                    "entry": round(entry, asset["decimals"]),
                    "stop": round(stop, asset["decimals"]),
                    "target": round(target, asset["decimals"]),
                    "simulation": sim,
                    "history_check": hist,
                    "fan": fan,
                    "histogram": histogram,
                })

            if path == "/api/portfolio":
                cfg = common.load_config(CONFIG_PATH)
                live_prices = get_live_prices_map()
                st = load_paper_state(live_prices)
                # Ensure equity curve is populated
                if len(st.get("equity_curve", [])) < 2:
                    hold_val = sum(p["qty"] * live_prices.get(sym, p["avg_cost_usd"]) for sym, p in st.get("holdings", {}).items())
                    eq = st["cash_usd"] + hold_val
                    base = st.get("initial_equity_usd", eq)
                    now_ms = int(time.time() * 1000)
                    st["equity_curve"] = [
                        {"ts": now_ms - i * 3600000 * 4, "value_usd": round(base + (eq - base) * (1 - i / 20.0), 2)}
                        for i in range(20, -1, -1)
                    ]
                    common.write_json(PAPER_PATH, st)
                return self._send_json(200, {
                    "state": st,
                    "prices": live_prices,
                    "inr_rate": get_cached_inr(cfg),
                })

            # Static SPA files from web/dist
            return self._serve_static(path)

        except Exception as exc:
            return self._send_json(400, {"error": str(exc)})

    def do_POST(self):
        parsed = urlparse(self.path)
        path = parsed.path

        try:
            body = self._read_json()

            if path == "/api/config":
                cfg = common.load_config(CONFIG_PATH)
                allowed_keys = {
                    "budget", "cash_buffer_pct", "max_position_pct", "max_order_usd",
                    "min_order_usd", "max_loss_per_trade_usd", "max_daily_loss_usd",
                    "max_risk_pct", "min_reward_risk", "fee_rate", "inr_rate_override",
                    "allow_short", "allow_crypto", "allow_futures", "fractional", "market_24h",
                }
                for k, v in body.items():
                    if k in allowed_keys:
                        cfg[k] = v
                cfg["paper"] = True  # Enforce paper safety inside web UI
                common.write_json(CONFIG_PATH, cfg)
                cfg["live_inr_rate"] = get_cached_inr(cfg)
                return self._send_json(200, cfg)

            if path == "/api/plan":
                cfg = common.load_config(CONFIG_PATH)
                if body.get("budget") is not None:
                    cfg["budget"] = float(body["budget"])
                if body.get("risk_pct") is not None:
                    cfg["max_risk_pct"] = float(body["risk_pct"])
                    cfg["max_loss_per_trade_usd"] = cfg["budget"] * (cfg["max_risk_pct"] / 100.0)
                asset = common.resolve_asset(body.get("symbol", "BTC"))
                side = body.get("side", "long")
                interval = body.get("interval", "15m")
                stop_spec = str(body.get("stop", "atr:1.5"))
                target_spec = str(body.get("target", "2R"))
                bars, spot, _, _ = get_cached_bars(asset, interval=interval, ttl=25)
                atr = common.calc_atr(bars, 14)
                entry = float(body["entry"]) if body.get("entry") not in (None, "", 0) else spot
                stop = planner.parse_stop(stop_spec, side, entry, atr)
                rpu = (entry - stop) if side == "long" else (stop - entry)
                target = planner.parse_target(target_spec, side, entry, rpu)
                inr_rate = get_cached_inr(cfg)
                plan, order = planner.build_plan(asset, side, entry, stop, target, cfg, inr_rate, interval=interval, atr=atr)
                return self._send_json(200, {"plan": plan, "order": order})

            if path == "/api/timemachine":
                asset = common.resolve_asset(body.get("symbol", "BTC"))
                side = body.get("side", "long")
                interval = body.get("interval", "15m")
                rng = body.get("range", "60d")
                horizon_hours = float(body.get("horizon_hours", 8.0))
                replays = min(25000, max(500, int(body.get("replays", 10000))))
                seed = int(body.get("seed", 19))

                bars, spot, _, _ = get_cached_bars(asset, interval=interval, rng=rng, ttl=60)
                atr = common.calc_atr(bars, 14)
                entry = float(body["entry"]) if body.get("entry") not in (None, "", 0) else spot
                stop = float(body["stop"]) if body.get("stop") not in (None, "", 0) else planner.parse_stop("atr:1.5", side, entry, atr)
                rpu = (entry - stop) if side == "long" else (stop - entry)
                target = float(body["target"]) if body.get("target") not in (None, "", 0) else planner.parse_target("2R", side, entry, rpu)

                pool = tm.build_ratio_pool(bars)
                mins_per_bar = {"5m": 5, "15m": 15, "30m": 30, "1h": 60}.get(interval.lower(), 15)
                horizon_bars = max(4, min(192, int(round((horizon_hours * 60.0) / mins_per_bar))))

                sim = tm.simulate_replays(pool, side, entry, stop, target, horizon_bars=horizon_bars, replays=replays, seed=seed)
                hist = tm.backtest_rule_on_history(bars, side, abs(entry - stop) / entry, sim["target_r"], horizon_bars=horizon_bars)
                fan = compute_fan_series(pool, side, entry, stop, target, horizon_bars=horizon_bars, paths=600, seed=seed)
                histogram = compute_histogram(pool, side, entry, stop, target, horizon_bars=horizon_bars, replays=2000, seed=seed)
                return self._send_json(200, {
                    "symbol": asset["symbol"],
                    "yahoo": asset["yahoo"],
                    "side": side,
                    "interval": interval,
                    "range": rng,
                    "horizon_hours": horizon_hours,
                    "entry": round(entry, asset["decimals"]),
                    "stop": round(stop, asset["decimals"]),
                    "target": round(target, asset["decimals"]),
                    "simulation": sim,
                    "history_check": hist,
                    "fan": fan,
                    "histogram": histogram,
                })

            if path == "/api/alerts":
                alerts = load_alerts()
                asset = common.resolve_asset(body.get("symbol", "BTC"))
                cond = body.get("condition", "above")
                if cond not in ("above", "below"):
                    raise ValueError("condition must be above or below")
                target = float(body.get("target", 0))
                if target <= 0:
                    raise ValueError("target must be positive")
                item = {
                    "id": "al_%d" % int(time.time() * 1000),
                    "symbol": asset["symbol"],
                    "condition": cond,
                    "target": target,
                    "note": str(body.get("note", ""))[:80],
                    "triggered": False,
                    "created_at": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                }
                alerts.insert(0, item)
                save_alerts(alerts)
                return self._send_json(201, {"alert": item, "alerts": alerts})

            if path == "/api/alerts/check":
                alerts = load_alerts()
                prices = get_live_prices_map()
                now_iso = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
                hits = []
                for a in alerts:
                    if a.get("triggered"):
                        continue
                    spot = prices.get(a["symbol"])
                    if spot is None:
                        continue
                    if (a["condition"] == "above" and spot >= a["target"]) or (a["condition"] == "below" and spot <= a["target"]):
                        a["triggered"] = True
                        a["triggered_at"] = now_iso
                        a["triggered_price"] = spot
                        hits.append(a)
                save_alerts(alerts)
                return self._send_json(200, {"hits": hits, "alerts": alerts, "prices": prices})

            if path == "/api/paper-order":
                cfg = common.load_config(CONFIG_PATH)
                fee_rate = float(cfg.get("fee_rate", 0.001))
                asset = common.resolve_asset(body.get("symbol", "BTC"))
                sym = asset["symbol"]
                side = body.get("side", "buy")
                otype = body.get("type", "market")
                qty = float(body.get("qty", 0))
                if side not in ("buy", "sell") or qty <= 0:
                    raise ValueError("Invalid side or quantity")
                live_prices = get_live_prices_map()
                spot = live_prices.get(sym)
                if not spot:
                    raise ValueError("Live quote unavailable for %s" % sym)
                st = load_paper_state(live_prices)
                now_ms = int(time.time() * 1000)

                if otype == "limit":
                    lim = float(body.get("limit_price", 0))
                    if lim <= 0:
                        raise ValueError("Limit price must be positive")
                    if side == "buy" and qty * lim * (1 + fee_rate) > st["cash_usd"] + 1e-6:
                        raise ValueError("Insufficient paper cash for limit order")
                    if side == "sell" and qty > st["holdings"].get(sym, {}).get("qty", 0) + 1e-9:
                        raise ValueError("Insufficient %s balance for limit sell" % sym)
                    ord_obj = {"id": "ord_%d" % now_ms, "symbol": sym, "side": side, "limit_price_usd": round(lim, asset["decimals"]), "qty": qty, "created_at": now_ms}
                    st["open_orders"].insert(0, ord_obj)
                    common.write_json(PAPER_PATH, st)
                    return self._send_json(201, {"state": st, "prices": live_prices, "order": ord_obj})

                notional = qty * spot
                fee = notional * fee_rate
                realized = 0.0
                if side == "buy":
                    total = notional + fee
                    if total > st["cash_usd"] + 1e-6:
                        raise ValueError("Insufficient cash: need $%.2f, have $%.2f" % (total, st["cash_usd"]))
                    st["cash_usd"] = max(0.0, st["cash_usd"] - total)
                    cur = st["holdings"].get(sym, {"qty": 0.0, "avg_cost_usd": 0.0})
                    nq = cur["qty"] + qty
                    st["holdings"][sym] = {"qty": nq, "avg_cost_usd": (cur["qty"] * cur["avg_cost_usd"] + notional) / nq}
                else:
                    cur = st["holdings"].get(sym)
                    if not cur or qty > cur["qty"] + 1e-9:
                        raise ValueError("Insufficient %s holdings" % sym)
                    sq = min(qty, cur["qty"])
                    total = sq * spot - fee
                    realized = (spot - cur["avg_cost_usd"]) * sq - fee
                    st["cash_usd"] += total
                    st["realized_pnl_usd"] += realized
                    rem = cur["qty"] - sq
                    if rem <= 1e-8:
                        st["holdings"].pop(sym, None)
                    else:
                        st["holdings"][sym] = {"qty": rem, "avg_cost_usd": cur["avg_cost_usd"]}
                st["total_fees_usd"] += fee
                tx = {
                    "id": "tr_%d" % now_ms, "ts": now_ms, "symbol": sym, "side": side,
                    "type": "market", "qty": qty, "fill_price_usd": round(spot, asset["decimals"]),
                    "fee_usd": round(fee, 2), "realized_pnl_usd": round(realized, 2), "total_usd": round(total, 2),
                }
                st["history"].insert(0, tx)
                hold_val = sum(p["qty"] * live_prices.get(s, p["avg_cost_usd"]) for s, p in st["holdings"].items())
                st["equity_curve"].append({"ts": now_ms, "value_usd": round(st["cash_usd"] + hold_val, 2)})
                st["equity_curve"] = st["equity_curve"][-80:]
                common.write_json(PAPER_PATH, st)
                return self._send_json(201, {"state": st, "prices": live_prices, "trade": tx})

            if path == "/api/paper-reset":
                mode = body.get("mode", "seeded")
                live_prices = get_live_prices_map()
                st = default_paper_state(mode, live_prices)
                common.write_json(PAPER_PATH, st)
                return self._send_json(200, {"state": st, "prices": live_prices})

            return self._send_json(404, {"error": "Unknown API endpoint"})

        except Exception as exc:
            return self._send_json(400, {"error": str(exc)})

    def do_DELETE(self):
        parsed = urlparse(self.path)
        path = parsed.path
        try:
            if path.startswith("/api/alerts/"):
                aid = path.split("/api/alerts/", 1)[1]
                alerts = [a for a in load_alerts() if a.get("id") != aid]
                save_alerts(alerts)
                return self._send_json(200, {"alerts": alerts})
            if path.startswith("/api/paper-orders/"):
                oid = path.split("/api/paper-orders/", 1)[1]
                st = load_paper_state()
                st["open_orders"] = [o for o in st.get("open_orders", []) if o.get("id") != oid]
                common.write_json(PAPER_PATH, st)
                return self._send_json(200, {"state": st})
            return self._send_json(404, {"error": "Not found"})
        except Exception as exc:
            return self._send_json(400, {"error": str(exc)})

    def _serve_static(self, req_path):
        if not os.path.isdir(WEB_DIST):
            return self._send_json(404, {"error": "web/dist not built yet. Run npm --prefix web run build"})
        clean = req_path.lstrip("/") or "index.html"
        full = os.path.normpath(os.path.join(WEB_DIST, clean))
        if not full.startswith(os.path.normpath(WEB_DIST)) or not os.path.isfile(full):
            full = os.path.join(WEB_DIST, "index.html")
        ctype, _ = mimetypes.guess_type(full)
        with open(full, "rb") as fh:
            data = fh.read()
        self.send_response(200)
        self.send_header("Content-Type", ctype or "application/octet-stream")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


def main():
    ap = argparse.ArgumentParser(description="Core 4 Day Trader Web API & Static Server")
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8000)
    args = ap.parse_args()
    srv = ThreadingHTTPServer((args.host, args.port), ApiHandler)
    print("Core 4 Day Trader running at http://%s:%d (serving %s)" % (args.host, args.port, WEB_DIST), flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()


if __name__ == "__main__":
    main()
