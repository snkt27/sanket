#!/usr/bin/env python3
"""24/7 Time Machine Monte Carlo replay for BTC, ETH, Gold (GC=F/PAXG), and SOL.

Adapts Jakeschincariol/day-trader-skill's Time Machine to continuous crypto & gold markets:
pulls up to 60 days of intraday bars from Yahoo Finance, builds a pool of real OHLC bar
ratios, replays the next N hours 10,000 times (conservative stop-first rule), and reports
honest odds before you risk a dollar. Standard library only.

    python3 core4_trader/timemachine.py run
    python3 core4_trader/timemachine.py run --symbol BTC --side long --entry 48500 --stop 47800 --target 49900
    python3 core4_trader/timemachine.py run --symbol XAU --horizon-hours 8 --replays 10000 --seed 19 --write
"""

import argparse
import json
import random
import sys

from common import (
    DataError,
    fmt_usd,
    load_bars_for_asset,
    resolve_asset,
    write_json,
)


def pct(sorted_vals, q):
    if not sorted_vals:
        return 0.0
    idx = min(len(sorted_vals) - 1, max(0, int(q * len(sorted_vals))))
    return sorted_vals[idx]


def build_ratio_pool(bars):
    """Build bar-to-prev-close OHLC ratio tuples from real historical bars."""
    pool = []
    for i in range(1, len(bars)):
        prev_c = bars[i - 1]["c"]
        if prev_c <= 0:
            continue
        b = bars[i]
        pool.append((b["o"] / prev_c, b["h"] / prev_c, b["l"] / prev_c, b["c"] / prev_c))
    return pool


def simulate_replays(pool, side, entry, stop, target, horizon_bars=32, replays=10000, seed=19):
    """Run reproducible Monte Carlo replays with conservative stop-before-target ordering."""
    if not pool:
        raise ValueError("Need at least 2 historical bars to build replay pool")
    risk = (entry - stop) if side == "long" else (stop - entry)
    reward = (target - entry) if side == "long" else (entry - target)
    if risk <= 0 or reward <= 0:
        raise ValueError("Invalid entry/stop/target for %s replay" % side)

    rng = random.Random(seed)
    target_hits = 0
    stop_hits = 0
    neither = 0
    greens = 0
    total_r = 0.0
    final_prices = []
    n_pool = len(pool)

    target_r = reward / risk
    for _ in range(replays):
        cur = entry
        hit = None
        for _step in range(horizon_bars):
            _o_r, h_r, l_r, c_r = pool[rng.randrange(n_pool)]
            bar_h = cur * h_r
            bar_l = cur * l_r
            bar_c = cur * c_r
            if side == "long":
                # Conservative: stop checked before target inside the same bar
                if bar_l <= stop:
                    hit = "stop"
                    cur = stop
                    break
                if bar_h >= target:
                    hit = "target"
                    cur = target
                    break
            else:
                if bar_h >= stop:
                    hit = "stop"
                    cur = stop
                    break
                if bar_l <= target:
                    hit = "target"
                    cur = target
                    break
            cur = bar_c

        if hit == "target":
            target_hits += 1
            greens += 1
            total_r += target_r
        elif hit == "stop":
            stop_hits += 1
            total_r -= 1.0
        else:
            neither += 1
            move = (cur - entry) if side == "long" else (entry - cur)
            if move > 0:
                greens += 1
            total_r += move / risk
        final_prices.append(cur)

    final_prices.sort()
    decided = target_hits + stop_hits
    win_share = (target_hits / decided) if decided > 0 else 0.0
    breakeven = 1.0 / (1.0 + target_r)
    edge = win_share - breakeven

    if decided == 0:
        verdict = "TOO QUIET: neither stop nor target hit inside horizon"
    elif edge >= 0.08:
        verdict = "FAVORABLE EDGE (+%.1f pp vs %.1f%% breakeven)" % (edge * 100, breakeven * 100)
    elif edge <= -0.05:
        verdict = "NEGATIVE EXPECTANCY (%.1f pp vs %.1f%% breakeven)" % (edge * 100, breakeven * 100)
    else:
        verdict = "CLOSE TO COIN FLIP (%+.1f pp vs %.1f%% breakeven)" % (edge * 100, breakeven * 100)

    return {
        "replays": replays,
        "seed": seed,
        "horizon_bars": horizon_bars,
        "pool_size": n_pool,
        "target_r": round(target_r, 2),
        "target_pct": round(target_hits / replays * 100.0, 2),
        "stop_pct": round(stop_hits / replays * 100.0, 2),
        "neither_pct": round(neither / replays * 100.0, 2),
        "green_pct": round(greens / replays * 100.0, 2),
        "decided_win_pct": round(win_share * 100.0, 2),
        "breakeven_pct": round(breakeven * 100.0, 2),
        "expected_r": round(total_r / replays, 3),
        "price_p05": round(pct(final_prices, 0.05), 4),
        "price_p50": round(pct(final_prices, 0.50), 4),
        "price_p95": round(pct(final_prices, 0.95), 4),
        "verdict": verdict,
    }


def backtest_rule_on_history(bars, side, stop_pct, target_r, horizon_bars=32):
    """Non-overlapping simple historical check using the same stop % and target R."""
    wins = 0
    losses = 0
    opens = 0
    step = max(horizon_bars, 8)
    for start in range(20, len(bars) - horizon_bars, step):
        entry = bars[start]["c"]
        if entry <= 0:
            continue
        dist = entry * stop_pct
        stop = entry - dist if side == "long" else entry + dist
        target = entry + dist * target_r if side == "long" else entry - dist * target_r
        hit = None
        for b in bars[start + 1 : start + 1 + horizon_bars]:
            if side == "long":
                if b["l"] <= stop:
                    hit = "loss"
                    break
                if b["h"] >= target:
                    hit = "win"
                    break
            else:
                if b["h"] >= stop:
                    hit = "loss"
                    break
                if b["l"] <= target:
                    hit = "win"
                    break
        if hit == "win":
            wins += 1
        elif hit == "loss":
            losses += 1
        else:
            opens += 1
    return {"samples": wins + losses + opens, "wins": wins, "losses": losses, "open_at_horizon": opens}


def main(argv=None):
    ap = argparse.ArgumentParser(description="24/7 Monte Carlo Time Machine for BTC, ETH, Gold, and SOL")
    sub = ap.add_subparsers(dest="cmd")
    run_p = sub.add_parser("run", help="Run 10,000 replays for trader/plan.json or explicit levels")
    run_p.add_argument("--plan", default="trader/plan.json")
    run_p.add_argument("--symbol", default=None)
    run_p.add_argument("--side", default=None, choices=("long", "short"))
    run_p.add_argument("--entry", type=float, default=None)
    run_p.add_argument("--stop", type=float, default=None)
    run_p.add_argument("--target", type=float, default=None)
    run_p.add_argument("--interval", default="15m", choices=("5m", "15m", "30m", "1h"))
    run_p.add_argument("--range", dest="rng", default="60d", help="Yahoo history range (default: 60d)")
    run_p.add_argument("--horizon-hours", type=float, default=8.0, help="Replay window in hours (default: 8)")
    run_p.add_argument("--replays", type=int, default=10000)
    run_p.add_argument("--seed", type=int, default=19)
    run_p.add_argument("--offline", default=None)
    run_p.add_argument("--write", action="store_true", help="Save result to trader/timemachine.json")
    run_p.add_argument("--json", action="store_true")

    args = ap.parse_args(argv)
    if args.cmd != "run":
        args = ap.parse_args(["run"] + (argv or []))

    plan = None
    if args.symbol is None:
        with open(args.plan, encoding="utf-8") as fh:
            plan = json.load(fh)
        symbol = plan["symbol"]
        side = args.side or plan["side"]
        entry = args.entry if args.entry is not None else float(plan["entry"])
        stop = args.stop if args.stop is not None else float(plan["stop"])
        target = args.target if args.target is not None else float(plan["target"])
    else:
        symbol = args.symbol
        side = args.side or "long"
        entry, stop, target = args.entry, args.stop, args.target
        if entry is None or stop is None or target is None:
            raise ValueError("When using --symbol, also pass --entry, --stop, and --target")

    asset = resolve_asset(symbol)
    bars, _, _, _ = load_bars_for_asset(asset, interval=args.interval, rng=args.rng, offline_path=args.offline)
    pool = build_ratio_pool(bars)

    mins_per_bar = {"5m": 5, "15m": 15, "30m": 30, "1h": 60}[args.interval]
    horizon_bars = max(1, int(round((args.horizon_hours * 60.0) / mins_per_bar)))
    sim = simulate_replays(pool, side, entry, stop, target, horizon_bars=horizon_bars, replays=args.replays, seed=args.seed)
    stop_pct = abs(entry - stop) / entry
    hist = backtest_rule_on_history(bars, side, stop_pct, sim["target_r"], horizon_bars=horizon_bars)

    out = {
        "symbol": asset["symbol"],
        "yahoo": asset["yahoo"],
        "side": side,
        "interval": args.interval,
        "range": args.rng,
        "horizon_hours": args.horizon_hours,
        "entry": entry,
        "stop": stop,
        "target": target,
        "simulation": sim,
        "history_check": hist,
    }

    if args.write:
        write_json("trader/timemachine.json", out)

    if args.json:
        print(json.dumps(out, indent=2))
    else:
        print("Time Machine | %s (%s) %s | %s replays (seed %d) | %gh horizon (%d x %s bars)" % (
            asset["symbol"], asset["yahoo"], side.upper(), "{:,}".format(sim["replays"]),
            sim["seed"], args.horizon_hours, horizon_bars, args.interval,
        ))
        print("Entry %s | Stop %s | Target %s (1:%.2f R) | Pool: %d real bars (%s)" % (
            fmt_usd(entry), fmt_usd(stop), fmt_usd(target), sim["target_r"], sim["pool_size"], args.rng,
        ))
        print("-" * 74)
        print("  Target first : %5.1f%%" % sim["target_pct"])
        print("  Stop first   : %5.1f%%" % sim["stop_pct"])
        print("  Still open   : %5.1f%%" % sim["neither_pct"])
        print("  Green at end : %5.1f%%  | Expected R: %+.3fR" % (sim["green_pct"], sim["expected_r"]))
        print("  Price band   : p05 %s | p50 %s | p95 %s" % (fmt_usd(sim["price_p05"]), fmt_usd(sim["price_p50"]), fmt_usd(sim["price_p95"])))
        print("  Past windows : %d samples -> %d target, %d stop, %d open" % (
            hist["samples"], hist["wins"], hist["losses"], hist["open_at_horizon"],
        ))
        print("-" * 74)
        print("  VERDICT: %s" % sim["verdict"])
        print("\nSimulation based on past bars, not a prediction or financial advice.")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (ValueError, DataError, FileNotFoundError) as exc:
        print("timemachine.py: %s" % exc, file=sys.stderr)
        raise SystemExit(1)
