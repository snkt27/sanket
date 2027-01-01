#!/usr/bin/env python3
"""Exit Planner, Fractional Position Sizer & Risk Gate for BTC, ETH, Gold, and SOL.

Supports Long and Short plans, ATR-based stops, fractional sizing, USD & INR display,
and PASS/BLOCK risk checks. Paper trading only. Never places real orders.

    python3 core4_trader/plan.py BTC --side long --stop atr:1.5 --target 2R --write
    python3 core4_trader/plan.py XAU --side short --stop pct:0.8 --target 2R
    python3 core4_trader/plan.py SOL --entry 59.5 --stop 57.9 --target 63.0 --write
"""

import argparse
import datetime
import json
import sys

from common import (
    DataError,
    calc_atr,
    fetch_usd_inr,
    fmt_inr,
    fmt_usd,
    load_bars_for_asset,
    load_config,
    resolve_asset,
    round_qty,
    write_json,
)


def parse_stop(spec, side, entry, atr):
    s = spec.strip().lower()
    if s.startswith("atr:"):
        mult = float(s.split(":", 1)[1])
        dist = atr * mult
        if dist <= 0:
            raise ValueError("ATR is zero; pass price:X or pct:X stop instead")
        return (entry - dist) if side == "long" else (entry + dist)
    if s.startswith("pct:"):
        pct = float(s.split(":", 1)[1]) / 100.0
        return entry * (1.0 - pct) if side == "long" else entry * (1.0 + pct)
    if s.startswith("price:"):
        return float(s.split(":", 1)[1])
    return float(s)


def parse_target(spec, side, entry, risk_per_unit):
    s = spec.strip().lower()
    if s.endswith("r") and not s.startswith("price:"):
        mult = float(s[:-1])
        return (entry + risk_per_unit * mult) if side == "long" else (entry - risk_per_unit * mult)
    if s.startswith("price:"):
        return float(s.split(":", 1)[1])
    return float(s)


def build_plan(asset, side, entry, stop, target, cfg, inr_rate, interval="15m", atr=0.0):
    if side not in ("long", "short"):
        raise ValueError("side must be long or short")
    if entry <= 0 or stop <= 0 or target <= 0:
        raise ValueError("entry, stop, and target must be positive")

    risk_per_unit = (entry - stop) if side == "long" else (stop - entry)
    reward_per_unit = (target - entry) if side == "long" else (entry - target)
    if risk_per_unit <= 0:
        raise ValueError("Invalid %s stop: entry=%.4f stop=%.4f" % (side, entry, stop))
    if reward_per_unit <= 0:
        raise ValueError("Invalid %s target: entry=%.4f target=%.4f" % (side, entry, target))

    stop_pct = (risk_per_unit / entry) * 100.0
    rr = reward_per_unit / risk_per_unit

    budget = float(cfg.get("budget", 5000.0))
    cash_buf_pct = float(cfg.get("cash_buffer_pct", 10.0))
    max_pos_pct = float(cfg.get("max_position_pct", 75.0))
    max_order_usd = float(cfg.get("max_order_usd", 4000.0))
    min_order_usd = float(cfg.get("min_order_usd", 5.0))
    max_loss_cfg = float(cfg.get("max_loss_per_trade_usd", 50.0))
    max_risk_pct = float(cfg.get("max_risk_pct", 1.0))
    fee_rate = float(cfg.get("fee_rate", 0.001))

    # Effective dollar risk cap is the tighter of max_loss_per_trade_usd and budget * max_risk_pct
    risk_budget_usd = min(max_loss_cfg, budget * (max_risk_pct / 100.0))
    avail_cash = budget * (1.0 - cash_buf_pct / 100.0)
    pos_cap = budget * (max_pos_pct / 100.0)

    raw_by_risk = risk_budget_usd / risk_per_unit
    raw_by_pos = pos_cap / entry
    raw_by_order = max_order_usd / entry
    raw_by_cash = avail_cash / entry

    candidates = [
        ("max_loss", raw_by_risk),
        ("position_cap", raw_by_pos),
        ("max_order", raw_by_order),
        ("available_cash", raw_by_cash),
    ]
    limiter, raw_qty = min(candidates, key=lambda x: x[1])
    qty = round_qty(raw_qty, asset["qty_decimals"]) if cfg.get("fractional", True) else float(int(raw_qty))

    notional_usd = qty * entry
    round_trip_fee_usd = notional_usd * fee_rate * 2.0
    max_loss_usd = qty * risk_per_unit + round_trip_fee_usd
    target_gain_usd = qty * reward_per_unit - round_trip_fee_usd
    net_rr = (target_gain_usd / max_loss_usd) if max_loss_usd > 0 else 0.0

    # Risk gate checks
    blocks = []
    warns = []
    if qty <= 0:
        blocks.append("size: calculated qty is 0 (stop too wide for risk budget)")
    if notional_usd < min_order_usd:
        blocks.append("size: notional $%.2f is under min_order_usd $%.2f" % (notional_usd, min_order_usd))
    if notional_usd > max_order_usd + 1e-6:
        blocks.append("size: notional $%.2f exceeds max_order_usd $%.2f" % (notional_usd, max_order_usd))
    if side == "short" and not cfg.get("allow_short", False):
        blocks.append("short: short trades disabled (allow_short: false)")
    if asset["kind"] in ("crypto", "crypto_gold") and not cfg.get("allow_crypto", False):
        blocks.append("asset: crypto trades disabled (allow_crypto: false)")
    if asset["kind"] == "commodity" and not cfg.get("allow_futures", False):
        blocks.append("asset: futures trades disabled (allow_futures: false)")
    if stop_pct < 0.10:
        blocks.append("stop: %.3f%% stop is too tight to survive spread/noise" % stop_pct)
    min_rr = float(cfg.get("min_reward_risk", 2.0))
    if rr + 1e-9 < min_rr:
        blocks.append("reward_risk: gross R:R 1:%.2f is below min_reward_risk 1:%.2f" % (rr, min_rr))
    if net_rr < min_rr - 0.15 and not blocks:
        warns.append("fees reduce net R:R to 1:%.2f (from gross 1:%.2f)" % (net_rr, rr))
    if not cfg.get("paper", True):
        warns.append("LIVE MODE flag set in config - double check every number before trading")
    if asset["kind"] in ("crypto", "crypto_gold"):
        warns.append("India tax note: crypto/PAXG gains taxed as VDA (30% flat + applicable 1% TDS).")

    verdict = "PASS" if not blocks else "BLOCK"
    now_iso = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    plan = {
        "created_at": now_iso,
        "paper": bool(cfg.get("paper", True)),
        "symbol": asset["symbol"],
        "yahoo": asset["yahoo"],
        "name": asset["name"],
        "unit": asset["unit"],
        "side": side,
        "interval": interval,
        "entry": round(entry, asset["decimals"]),
        "stop": round(stop, asset["decimals"]),
        "target": round(target, asset["decimals"]),
        "risk_per_unit": round(risk_per_unit, asset["decimals"]),
        "stop_pct": round(stop_pct, 3),
        "atr14": round(atr, asset["decimals"]),
        "target_r": round(rr, 2),
        "net_rr": round(net_rr, 2),
        "qty": qty,
        "limiter": limiter,
        "notional_usd": round(notional_usd, 2),
        "est_roundtrip_fee_usd": round(round_trip_fee_usd, 2),
        "max_loss_usd": round(max_loss_usd, 2),
        "target_gain_usd": round(target_gain_usd, 2),
        "inr_rate": inr_rate,
        "verdict": verdict,
        "blocks": blocks,
        "warnings": warns,
    }

    order = {
        "symbol": asset["yahoo"],
        "side": "buy" if side == "long" else "sell",
        "qty": str(qty),
        "type": "limit",
        "time_in_force": "gtc",
        "limit_price": str(round(entry, asset["decimals"])),
        "order_class": "bracket",
        "take_profit_limit_price": str(round(target, asset["decimals"])),
        "stop_loss_stop_price": str(round(stop, asset["decimals"])),
    }
    return plan, order


def print_plan(plan):
    r = plan["inr_rate"]
    print("Core 4 Trade Plan | %s (%s) | %s | %s" % (
        plan["symbol"], plan["yahoo"], plan["side"].upper(), "PAPER" if plan["paper"] else "LIVE"
    ))
    print("-" * 74)
    print("  Entry        : %12s  (%s)" % (fmt_usd(plan["entry"]), fmt_inr(plan["entry"], r)))
    print("  Stop-Loss    : %12s  (%s)  [%.2f%%]" % (fmt_usd(plan["stop"]), fmt_inr(plan["stop"], r), plan["stop_pct"]))
    print("  Take-Profit  : %12s  (%s)  [1:%.2f gross | 1:%.2f net]" % (fmt_usd(plan["target"]), fmt_inr(plan["target"], r), plan["target_r"], plan["net_rr"]))
    print("  Size         : %s %s  (limited by: %s)" % (plan["qty"], plan["unit"], plan["limiter"]))
    print("  Notional     : %12s  (%s)" % (fmt_usd(plan["notional_usd"]), fmt_inr(plan["notional_usd"], r)))
    print("  Max Loss     : %12s  (%s)  [incl. ~$%.2f est. fees]" % (fmt_usd(plan["max_loss_usd"]), fmt_inr(plan["max_loss_usd"], r), plan["est_roundtrip_fee_usd"]))
    print("  Target Gain  : %12s  (%s)" % (fmt_usd(plan["target_gain_usd"]), fmt_inr(plan["target_gain_usd"], r)))
    print("-" * 74)
    print("  RISK VERDICT : %s" % plan["verdict"])
    for b in plan["blocks"]:
        print("    [BLOCK] %s" % b)
    for w in plan["warnings"]:
        print("    [WARN]  %s" % w)
    print("\nPaper-only plan. Never auto-executes. Not financial advice.")


def main(argv=None):
    ap = argparse.ArgumentParser(description="Plan, size & risk-check a BTC, ETH, Gold, or SOL day trade")
    ap.add_argument("asset", help="BTC, ETH, XAU (Gold), PAXG, or SOL")
    ap.add_argument("--side", default="long", choices=("long", "short"))
    ap.add_argument("--interval", default="15m", choices=("5m", "15m", "30m", "1h", "4h"))
    ap.add_argument("--entry", type=float, default=None, help="Entry price USD (default: live Yahoo spot)")
    ap.add_argument("--stop", default="atr:1.5", help="atr:1.5, pct:1.0, or price:X")
    ap.add_argument("--target", default="2R", help="2R, 1.5R, or price:X")
    ap.add_argument("--budget", type=float, default=None, help="Override budget USD")
    ap.add_argument("--risk-pct", type=float, default=None, help="Override max_risk_pct")
    ap.add_argument("--config", default="trader/config.json")
    ap.add_argument("--offline", default=None, help="Read Yahoo JSON fixture instead of network")
    ap.add_argument("--write", action="store_true", help="Write trader/plan.json and trader/orders.json")
    ap.add_argument("--json", action="store_true")
    args = ap.parse_args(argv)

    cfg = load_config(args.config)
    if args.budget is not None:
        cfg["budget"] = args.budget
    if args.risk_pct is not None:
        cfg["max_risk_pct"] = args.risk_pct
        cfg["max_loss_per_trade_usd"] = cfg["budget"] * (args.risk_pct / 100.0)

    asset = resolve_asset(args.asset)
    atr = 0.0
    if args.entry is None or args.stop.lower().startswith("atr:"):
        bars, spot, _, _ = load_bars_for_asset(asset, interval=args.interval, offline_path=args.offline)
        atr = calc_atr(bars, 14)
        entry = args.entry if args.entry is not None else spot
    else:
        entry = args.entry

    stop = parse_stop(args.stop, args.side, entry, atr)
    risk_per_unit = (entry - stop) if args.side == "long" else (stop - entry)
    target = parse_target(args.target, args.side, entry, risk_per_unit)

    inr_rate = cfg.get("inr_rate", 93.51) if args.offline else fetch_usd_inr(cfg.get("inr_rate", 93.51))
    plan, order = build_plan(asset, args.side, entry, stop, target, cfg, inr_rate, interval=args.interval, atr=atr)

    if args.write:
        write_json("trader/plan.json", plan)
        if plan["verdict"] == "PASS":
            write_json("trader/orders.json", {"orders": [order]})

    if args.json:
        print(json.dumps({"plan": plan, "order": order}, indent=2))
    else:
        print_plan(plan)
    return 0 if plan["verdict"] == "PASS" else 2


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (ValueError, DataError) as exc:
        print("plan.py: %s" % exc, file=sys.stderr)
        raise SystemExit(1)
