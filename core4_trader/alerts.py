#!/usr/bin/env python3
"""Local price alerts for BTC, ETH, Gold (GC=F/PAXG), and SOL via Yahoo Finance.

    python3 core4_trader/alerts.py add BTC above 50000 --note "Breakout"
    python3 core4_trader/alerts.py add --from-plan
    python3 core4_trader/alerts.py list
    python3 core4_trader/alerts.py check
"""

import argparse
import datetime
import json
import os
import sys

from common import DataError, fmt_usd, load_bars_for_asset, resolve_asset, write_json

DEFAULT_ALERTS_FILE = "trader/core4_alerts.json"


def load_alerts(path):
    if not os.path.isfile(path):
        return []
    with open(path, encoding="utf-8") as fh:
        data = json.load(fh)
    return data if isinstance(data, list) else data.get("alerts", [])


def main(argv=None):
    ap = argparse.ArgumentParser(description="Price alerts for BTC, ETH, Gold, and SOL")
    ap.add_argument("--file", default=DEFAULT_ALERTS_FILE)
    sub = ap.add_subparsers(dest="cmd", required=True)

    p_add = sub.add_parser("add")
    p_add.add_argument("asset", nargs="?")
    p_add.add_argument("condition", nargs="?", choices=("above", "below"))
    p_add.add_argument("price", nargs="?", type=float)
    p_add.add_argument("--note", default="")
    p_add.add_argument("--from-plan", action="store_true", help="Add stop & target alerts from trader/plan.json")
    p_add.add_argument("--plan", default="trader/plan.json")

    sub.add_parser("list")
    sub.add_parser("check")

    args = ap.parse_args(argv)
    alerts = load_alerts(args.file)
    now_iso = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    if args.cmd == "add":
        if args.from_plan:
            with open(args.plan, encoding="utf-8") as fh:
                plan = json.load(fh)
            sym = plan["symbol"]
            side = plan["side"]
            stop_cond = "below" if side == "long" else "above"
            tgt_cond = "above" if side == "long" else "below"
            alerts.append({"id": "al_%s_sl" % int(datetime.datetime.now().timestamp()), "symbol": sym, "condition": stop_cond, "target": float(plan["stop"]), "note": "Stop-Loss (%s)" % side, "triggered": False, "created_at": now_iso})
            alerts.append({"id": "al_%s_tp" % (int(datetime.datetime.now().timestamp()) + 1), "symbol": sym, "condition": tgt_cond, "target": float(plan["target"]), "note": "Take-Profit (%s)" % side, "triggered": False, "created_at": now_iso})
            write_json(args.file, alerts)
            print("Added Stop & Target alerts for %s (%s)." % (sym, side))
            return 0
        if not (args.asset and args.condition and args.price is not None):
            raise ValueError("Provide ASSET above|below PRICE or --from-plan")
        asset = resolve_asset(args.asset)
        alerts.append({"id": "al_%d" % int(datetime.datetime.now().timestamp() * 1000), "symbol": asset["symbol"], "condition": args.condition, "target": args.price, "note": args.note, "triggered": False, "created_at": now_iso})
        write_json(args.file, alerts)
        print("Added alert: %s %s %s" % (asset["symbol"], args.condition, fmt_usd(args.price)))
        return 0

    if args.cmd == "list":
        if not alerts:
            print("No alerts set.")
            return 0
        for a in alerts:
            status = "TRIGGERED" if a.get("triggered") else "ACTIVE"
            print("[%s] %-4s %-5s %10s  %s" % (status, a["symbol"], a["condition"], fmt_usd(a["target"]), a.get("note", "")))
        return 0

    if args.cmd == "check":
        prices = {}
        hit_any = False
        for a in alerts:
            if a.get("triggered"):
                continue
            sym = a["symbol"]
            if sym not in prices:
                asset = resolve_asset(sym)
                _, spot, _, _ = load_bars_for_asset(asset, interval="15m", rng="2d")
                prices[sym] = spot
            spot = prices[sym]
            hit = (spot >= a["target"]) if a["condition"] == "above" else (spot <= a["target"])
            if hit:
                a["triggered"] = True
                a["triggered_at"] = now_iso
                a["triggered_price"] = spot
                hit_any = True
                print("ALERT HIT: %s %s %s (live %s) %s" % (sym, a["condition"], fmt_usd(a["target"]), fmt_usd(spot), a.get("note", "")))
        write_json(args.file, alerts)
        if not hit_any:
            print("No new alerts triggered (%d checked)." % sum(1 for a in alerts if not a.get("triggered")))
        return 0
    return 1


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (ValueError, DataError, FileNotFoundError) as exc:
        print("alerts.py: %s" % exc, file=sys.stderr)
        raise SystemExit(1)
