import os
import sys
import unittest

CORE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "core4_trader"))
if CORE_DIR not in sys.path:
    sys.path.insert(0, CORE_DIR)

import common
import plan
import timemachine


def make_bars(closes, spread=0.005, vol=1000.0):
    bars = []
    t = 1766900000
    for i, c in enumerate(closes):
        o = closes[i - 1] if i > 0 else c
        h = max(o, c) * (1.0 + spread)
        l = min(o, c) * (1.0 - spread)
        bars.append({"t": t + i * 900, "o": o, "h": h, "l": l, "c": c, "v": vol})
    return bars


class TestCore4(unittest.TestCase):
    def test_resolve_aliases(self):
        self.assertEqual(common.resolve_asset("bit")["yahoo"], "BTC-USD")
        self.assertEqual(common.resolve_asset("eth")["yahoo"], "ETH-USD")
        self.assertEqual(common.resolve_asset("gold")["yahoo"], "GC=F")
        self.assertEqual(common.resolve_asset("paxg")["yahoo"], "PAXG-USD")
        self.assertEqual(common.resolve_asset("sol")["yahoo"], "SOL-USD")
        with self.assertRaises(ValueError):
            common.resolve_asset("UNKNOWN")

    def test_indicators_and_analysis(self):
        closes = [100 + i * 0.6 for i in range(40)]
        bars = make_bars(closes)
        asset = common.resolve_asset("SOL")
        res = common.analyze_bars(asset, bars, closes[-1], closes[0])
        self.assertEqual(res["ema_cross"], "BULL")
        self.assertGreater(res["vs_vwap_pct"], 0)
        self.assertGreater(res["atr14"], 0)
        self.assertIn(res["bias"], ("BULLISH", "OVERBOUGHT"))

    def test_fractional_plan_long_pass(self):
        cfg = dict(common.DEFAULT_CONFIG, budget=5000, max_risk_pct=1.0, max_loss_per_trade_usd=50, min_reward_risk=2.0)
        asset = common.resolve_asset("BTC")
        p, order = plan.build_plan(asset, "long", entry=48500.0, stop=47500.0, target=50500.0, cfg=cfg, inr_rate=93.51)
        self.assertEqual(p["verdict"], "PASS")
        self.assertAlmostEqual(p["qty"], 0.05, places=4)
        self.assertEqual(order["symbol"], "BTC-USD")
        self.assertEqual(order["order_class"], "bracket")

    def test_plan_short_and_blocks_bad_rr(self):
        cfg = dict(common.DEFAULT_CONFIG, min_reward_risk=2.0, allow_short=True)
        asset = common.resolve_asset("XAU")
        p_ok, _ = plan.build_plan(asset, "short", entry=3600.0, stop=3630.0, target=3540.0, cfg=cfg, inr_rate=93.51)
        self.assertEqual(p_ok["verdict"], "PASS")
        self.assertEqual(p_ok["target_r"], 2.0)

        p_bad, _ = plan.build_plan(asset, "short", entry=3600.0, stop=3630.0, target=3580.0, cfg=cfg, inr_rate=93.51)
        self.assertEqual(p_bad["verdict"], "BLOCK")
        self.assertTrue(any("reward_risk" in b for b in p_bad["blocks"]))

    def test_timemachine_deterministic(self):
        closes = [48000 + (i % 5 - 2) * 120 + i * 15 for i in range(60)]
        bars = make_bars(closes, spread=0.004)
        pool = timemachine.build_ratio_pool(bars)
        r1 = timemachine.simulate_replays(pool, "long", 48800.0, 48000.0, 50400.0, horizon_bars=16, replays=2000, seed=19)
        r2 = timemachine.simulate_replays(pool, "long", 48800.0, 48000.0, 50400.0, horizon_bars=16, replays=2000, seed=19)
        self.assertEqual(r1, r2)
        self.assertAlmostEqual(r1["target_pct"] + r1["stop_pct"] + r1["neither_pct"], 100.0, delta=0.1)


if __name__ == "__main__":
    unittest.main()
