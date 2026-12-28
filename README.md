# Core 4 Day Trader (BTC, ETH, Gold, SOL)

Adapted from **[Jakeschincariol/day-trader-skill](https://github.com/Jakeschincariol/day-trader-skill)** (MIT License) for intraday day trading of **Bitcoin (`BTC-USD`)**, **Ethereum (`ETH-USD`)**, **Gold (`GC=F` COMEX futures & `PAXG-USD` 24/7 gold)**, and **Solana (`SOL-USD`)** using free public Yahoo Finance v8 data, Python standard library only, no API keys, and paper trading by default.

## Web App (Full-Stack Website)

Build the React + Vite frontend (`web/`) and serve both the UI and the live Python API from one command (zero `pip install` dependencies):

```bash
npm --prefix web install
npm --prefix web run build
python3 core4_trader/server.py --port 8000
```

Then open `http://localhost:8000`. It serves:
- **Charts & Trade**: live Yahoo Finance OHLCV candles/line chart (`EMA 9`, `EMA 21`, `VWAP`, `SMA 20`, `S1/P/R1`, `Vol`, `RSI 14`), USD/INR toggle, dark/light theme, and persisted paper order ticket.
- **Day Trader Desk**: IST session clock, Core 4 live scanner, fractional exit planner & `PASS`/`BLOCK` risk gate (`/api/plan`), and pre-trade checklist.
- **Time Machine**: real 10,000-replay Monte Carlo simulator on 60 days of Yahoo Finance bars with percentile fan chart and outcome histogram (`/api/timemachine`).
- **Portfolio & Alerts**: KPIs, allocation donut, equity curve, open limit orders, trade history CSV export, and live Yahoo price alerts.
- **Risk Settings**: edit `trader/config.json` guardrails live (paper mode locked).

## Quickstart (Core 4 CLI)

All commands run with Python 3.8+ and zero `pip install` dependencies:

```bash
# 1. Live intraday scanner (EMA 9/21, VWAP, RSI 14, ATR 14, S1/Pivot/R1, USD & INR)
python3 core4_trader/scan.py --interval 15m --write

# 2. Plan, fractionally size & risk-check a trade (Long or Short)
python3 core4_trader/plan.py BTC --side long --stop atr:1.5 --target 2R --write
python3 core4_trader/plan.py XAU --side short --stop pct:0.8 --target 2R
python3 core4_trader/plan.py SOL --side long --stop atr:1.5 --target 2R

# 3. Run 10,000-replay 24/7 Monte Carlo Time Machine on real 60d Yahoo bars
python3 core4_trader/timemachine.py run --horizon-hours 8 --replays 10000 --seed 19 --write

# 4. Price alerts (create from plan or custom level, then check live)
python3 core4_trader/alerts.py add --from-plan
python3 core4_trader/alerts.py add XAU below 3570 --note "Key Gold floor"
python3 core4_trader/alerts.py check
```

## What Was Adapted from `Jakeschincariol/day-trader-skill`

- **`core4_trader/`** adds 24/7 continuous-market support for `BTC-USD`, `ETH-USD`, `GC=F`, `PAXG-USD`, and `SOL-USD`, IST session windows, USD + INR (`INR=X`) display, fractional sizing, Long & Short setups, and 10,000-run Monte Carlo replays.
- **`trader-risk/check.py`** now supports opt-in config flags (`"allow_crypto": true`, `"allow_futures": true`, `"fractional": true`) while keeping strict US-stock defaults when unset.
- **`trader/config.json`** ships pre-configured for **paper trading** (`"paper": true`, `1%` max risk per trade, `min_reward_risk: 2.0`).
- All 11 upstream skills (`trader-scanner`, `trader-news`, `trader-entry`, `trader-exit`, `trader-timemachine`, `trader-risk`, `trader-budget`, `trader-broker`, `trader-alerts`, `trader-analyst`, `trader-pelosi`) remain included for US stocks / ETF proxies (`IBIT`, `ETHA`, `GLD`).

## Tests

```bash
python3 -m unittest tests/test_core4.py -v
```

## Fine Print

- **Not financial advice.** These tools read public data and do arithmetic; they never auto-execute trades.
- **Paper first.** `"paper": true` is enabled by default in `trader/config.json`.
- **India note.** Crypto and tokenized gold (`PAXG`) are treated as VDAs in India (flat 30% tax on gains + applicable 1% TDS, no loss set-off).
- Upstream credit: MIT License, originally created by Jake Schincariol ([`Jakeschincariol/day-trader-skill`](https://github.com/Jakeschincariol/day-trader-skill)).