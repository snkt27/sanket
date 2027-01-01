#!/usr/bin/env python3
"""Live intraday scanner for BTC, ETH, Gold (GC=F & PAXG-USD), and SOL.

Reads free Yahoo Finance v8 chart data. Standard library only. Never places orders.

    python3 core4_trader/scan.py
    python3 core4_trader/scan.py --interval 1h --write
    python3 core4_trader/scan.py --symbols BTC,ETH,XAU,SOL --json
"""

import argparse
import sys

from common import (
    DEFAULT_SCAN_LIST,
    DataError,
    analyze_bars,
    fetch_usd_inr,
    fmt_inr,
    fmt_usd,
    ist_session,
    load_bars_for_asset,
    load_config,
    resolve_asset,
    write_json,
)


def print_table(results, inr_rate, interval, sess):
    print("Core 4 Day Trader Scanner | TF: %s | %s | %s" % (interval, sess["ist_time"], sess["session"]))
    if sess["weekend"]:
        print("Note: Weekend session - crypto trades 24/7; Gold futures (GC=F) paused (watch PAXG).")
    print("USD/INR: %.2f | %s" % (inr_rate, sess["note"]))
    print("-" * 106)
    hdr = "%-5s %11s %13s %7s %5s %8s %6s %9s %10s %10s  %s" % (
        "ASSET", "PRICE USD", "PRICE INR", "CHG%", "EMA", "vsVWAP", "RSI14", "1.5xATR", "S1", "R1", "BIAS"
    )
    print(hdr)
    print("-" * 106)
    for r in results:
        print("%-5s %11s %13s %+6.2f%% %5s %+7.2f%% %6.1f %9s %10s %10s  %s" % (
            r["symbol"],
            fmt_usd(r["price_usd"]),
            fmt_inr(r["price_usd"], inr_rate),
            r["change_pct"],
            r["ema_cross"],
            r["vs_vwap_pct"],
            r["rsi14"],
            fmt_usd(r["sl_1_5_atr"]),
            fmt_usd(r["support_s1"]),
            fmt_usd(r["resist_r1"]),
            r["bias"],
        ))
    print("-" * 106)
    for r in results:
        print("  %-5s (%s): %s | Pivot %s | Last bar %s" % (
            r["symbol"], r["yahoo"], r["setup_note"], fmt_usd(r["pivot"]), r["last_bar_utc"]
        ))
    print("\nNot financial advice. Verify live quotes on your broker before trading.")


def main(argv=None):
    ap = argparse.ArgumentParser(description="Intraday scanner for BTC, ETH, Gold, and SOL")
    ap.add_argument("--symbols", default=",".join(DEFAULT_SCAN_LIST), help="Comma-separated list (default: BTC,ETH,XAU,PAXG,SOL)")
    ap.add_argument("--interval", default="15m", choices=("5m", "15m", "30m", "1h", "4h", "1d"), help="Candle interval")
    ap.add_argument("--config", default="trader/config.json", help="Config path")
    ap.add_argument("--inr-rate", type=float, default=None, help="Override USD/INR exchange rate")
    ap.add_argument("--write", action="store_true", help="Save results to trader/core4_scan.json")
    ap.add_argument("--out", default="trader/core4_scan.json", help="Output JSON path when --write is set")
    ap.add_argument("--json", action="store_true", help="Output JSON to stdout")
    args = ap.parse_args(argv)

    cfg = load_config(args.config)
    inr_rate = args.inr_rate if args.inr_rate is not None else fetch_usd_inr(cfg.get("inr_rate", 93.51))
    sess = ist_session()

    assets = [resolve_asset(s) for s in args.symbols.split(",") if s.strip()]
    results = []
    errors = []
    for asset in assets:
        try:
            bars, spot, prev_close, _ = load_bars_for_asset(asset, interval=args.interval)
            results.append(analyze_bars(asset, bars, spot, prev_close))
        except DataError as exc:
            errors.append({"symbol": asset["symbol"], "error": str(exc)})

    payload = {
        "generated_at": sess["ist_time"],
        "session": sess,
        "interval": args.interval,
        "inr_rate": inr_rate,
        "results": results,
        "errors": errors,
    }

    if args.write:
        write_json(args.out, payload)

    if args.json:
        import json
        print(json.dumps(payload, indent=2))
    else:
        print_table(results, inr_rate, args.interval, sess)
        for e in errors:
            print("WARN %s: %s" % (e["symbol"], e["error"]), file=sys.stderr)
    return 0 if results else 1


if __name__ == "__main__":
    raise SystemExit(main())
