import { useEffect, useState } from 'react';
import { History, Play, RefreshCw } from 'lucide-react';
import { api } from '../api';
import type { CoreSymbol, Currency, TimeMachineResult, TradePlan } from '../api';
import { fmtMoney } from '../format';
import { FanChart, HistogramChart } from '../components/FanChart';

interface Props {
  activeSymbol: CoreSymbol;
  currency: Currency;
  inrRate: number;
  theme: 'dark' | 'light';
  seedPlan: TradePlan | null;
  notify: (msg: string, tone?: 'up' | 'down' | 'warn' | 'info') => void;
}

export function TimeMachineView({ activeSymbol, currency, inrRate, theme, seedPlan, notify }: Props) {
  const [symbol, setSymbol] = useState<CoreSymbol>(seedPlan?.symbol || activeSymbol);
  const [side, setSide] = useState<'long' | 'short'>(seedPlan?.side || 'long');
  const [interval, setInterval] = useState<string>('15m');
  const [horizonHours, setHorizonHours] = useState<string>('8');
  const [replays, setReplays] = useState<string>('10000');
  const [seed, setSeed] = useState<string>('19');
  const [entry, setEntry] = useState<string>(seedPlan ? String(seedPlan.entry) : '');
  const [stop, setStop] = useState<string>(seedPlan ? String(seedPlan.stop) : '');
  const [target, setTarget] = useState<string>(seedPlan ? String(seedPlan.target) : '');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<TimeMachineResult | null>(null);
  const [error, setError] = useState<string>('');

  const runSim = async (overrides?: Record<string, unknown>) => {
    setLoading(true);
    setError('');
    try {
      const payload = {
        symbol,
        side,
        interval,
        range: '60d',
        horizon_hours: parseFloat(horizonHours) || 8,
        replays: parseInt(replays, 10) || 10000,
        seed: parseInt(seed, 10) || 19,
        entry: entry ? parseFloat(entry) : undefined,
        stop: stop ? parseFloat(stop) : undefined,
        target: target ? parseFloat(target) : undefined,
        ...overrides,
      };
      const res = await api.timeMachine(payload);
      setResult(res);
      setEntry(String(res.entry));
      setStop(String(res.stop));
      setTarget(String(res.target));
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Simulation failed';
      setError(msg);
      notify(msg, 'down');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (seedPlan) {
      setSymbol(seedPlan.symbol);
      setSide(seedPlan.side);
      setEntry(String(seedPlan.entry));
      setStop(String(seedPlan.stop));
      setTarget(String(seedPlan.target));
      void runSim({ symbol: seedPlan.symbol, side: seedPlan.side, entry: seedPlan.entry, stop: seedPlan.stop, target: seedPlan.target });
    } else if (!result) {
      void runSim({ symbol: activeSymbol });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seedPlan?.created_at]);

  const verdictTone = result
    ? result.simulation.verdict.startsWith('FAVORABLE')
      ? 'verdict-banner verdict-pass'
      : result.simulation.verdict.startsWith('NEGATIVE')
      ? 'verdict-banner verdict-block'
      : 'verdict-banner verdict-warn'
    : 'verdict-banner';

  return (
    <div className="stack-lg">
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <History size={16} color="var(--accent)" />
              Time Machine — 10,000-Replay Monte Carlo Simulator
            </h2>
            <p className="card-sub">
              Replays real 60-day Yahoo Finance OHLC bar ratios with conservative stop-before-target checking before you risk a dollar.
            </p>
          </div>
          <button type="button" className="btn btn-primary" disabled={loading} onClick={() => void runSim()}>
            {loading ? <RefreshCw size={13} className="spin" /> : <Play size={13} />}
            {loading ? 'Running…' : 'Run 10,000 Replays'}
          </button>
        </div>

        <div className="card-pad stack-md">
          <div className="form-grid-3">
            <div className="field">
              <label htmlFor="tm-sym">Asset</label>
              <select
                id="tm-sym"
                className="select"
                value={symbol}
                onChange={(e) => {
                  const s = e.target.value as CoreSymbol;
                  setSymbol(s);
                  setEntry('');
                  setStop('');
                  setTarget('');
                }}
              >
                <option value="BTC">BTC — Bitcoin (BTC-USD)</option>
                <option value="ETH">ETH — Ethereum (ETH-USD)</option>
                <option value="XAU">XAU — Gold Futures (GC=F)</option>
                <option value="PAXG">PAXG — Gold 24/7 (PAXG-USD)</option>
                <option value="SOL">SOL — Solana (SOL-USD)</option>
              </select>
            </div>

            <div className="field">
              <label>Direction</label>
              <div className="seg" style={{ width: '100%' }}>
                <button type="button" style={{ flex: 1 }} className={side === 'long' ? 'active-up' : ''} onClick={() => setSide('long')}>Long</button>
                <button type="button" style={{ flex: 1 }} className={side === 'short' ? 'active-down' : ''} onClick={() => setSide('short')}>Short</button>
              </div>
            </div>

            <div className="field">
              <label htmlFor="tm-int">Bar Interval / Horizon</label>
              <div style={{ display: 'flex', gap: 6 }}>
                <select id="tm-int" className="select" value={interval} onChange={(e) => setInterval(e.target.value)}>
                  <option value="5m">5m</option>
                  <option value="15m">15m</option>
                  <option value="30m">30m</option>
                  <option value="1h">1h</option>
                </select>
                <select aria-label="Horizon hours" className="select" value={horizonHours} onChange={(e) => setHorizonHours(e.target.value)}>
                  <option value="4">4h</option>
                  <option value="8">8h</option>
                  <option value="12">12h</option>
                  <option value="24">24h</option>
                </select>
              </div>
            </div>

            <div className="field">
              <label htmlFor="tm-entry">Entry Price (USD — blank = live)</label>
              <input id="tm-entry" className="input mono" type="number" step="any" value={entry} onChange={(e) => setEntry(e.target.value)} placeholder="Auto live spot" />
            </div>

            <div className="field">
              <label htmlFor="tm-stop">Stop-Loss (USD — blank = 1.5× ATR)</label>
              <input id="tm-stop" className="input mono" type="number" step="any" value={stop} onChange={(e) => setStop(e.target.value)} placeholder="Auto 1.5× ATR" />
            </div>

            <div className="field">
              <label htmlFor="tm-target">Take-Profit (USD — blank = 2R)</label>
              <input id="tm-target" className="input mono" type="number" step="any" value={target} onChange={(e) => setTarget(e.target.value)} placeholder="Auto 2R" />
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', fontSize: 12, color: 'var(--muted)' }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                Replays
                <select className="select" style={{ width: 96, padding: '5px 8px' }} value={replays} onChange={(e) => setReplays(e.target.value)}>
                  <option value="2000">2,000</option>
                  <option value="10000">10,000</option>
                  <option value="20000">20,000</option>
                </select>
              </label>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                Seed
                <input className="input mono" style={{ width: 70, padding: '5px 8px' }} value={seed} onChange={(e) => setSeed(e.target.value)} />
              </label>
            </div>
            <button
              type="button"
              className="btn"
              onClick={() => {
                setEntry('');
                setStop('');
                setTarget('');
                void runSim({ entry: undefined, stop: undefined, target: undefined });
              }}
            >
              Reset to Live 1.5× ATR · 2R
            </button>
          </div>

          {error && <div className="verdict-banner verdict-block" style={{ fontSize: 12 }}>{error}</div>}
        </div>
      </div>

      {result && (
        <>
          <div className={verdictTone}>
            <div>
              <div style={{ fontWeight: 700, fontSize: 14 }}>
                {result.symbol} ({result.yahoo}) {result.side.toUpperCase()} — {result.simulation.verdict}
              </div>
              <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2 }} className="mono">
                {result.simulation.replays.toLocaleString()} replays · {result.simulation.pool_size.toLocaleString()} real {result.interval} bars ({result.range}) · seed {result.simulation.seed}
              </div>
            </div>
            <div className="mono" style={{ fontWeight: 700, fontSize: 18 }}>
              E[R] = {result.simulation.expected_r >= 0 ? '+' : ''}{result.simulation.expected_r.toFixed(3)}R
            </div>
          </div>

          <div className="stat-row-4">
            <div className="card card-pad">
              <div className="metric-label">Target First</div>
              <div className="metric-val mono" style={{ color: 'var(--up)' }}>{result.simulation.target_pct.toFixed(1)}%</div>
              <div className="metric-sub mono">Breakeven: {result.simulation.breakeven_pct.toFixed(1)}%</div>
            </div>
            <div className="card card-pad">
              <div className="metric-label">Stop First</div>
              <div className="metric-val mono" style={{ color: 'var(--down)' }}>{result.simulation.stop_pct.toFixed(1)}%</div>
              <div className="metric-sub mono">1:{result.simulation.target_r.toFixed(2)} R:R</div>
            </div>
            <div className="card card-pad">
              <div className="metric-label">Still Open at +{result.horizon_hours}h</div>
              <div className="metric-val mono">{result.simulation.neither_pct.toFixed(1)}%</div>
              <div className="metric-sub mono">Green at end: {result.simulation.green_pct.toFixed(1)}%</div>
            </div>
            <div className="card card-pad">
              <div className="metric-label">Real Historical Windows</div>
              <div className="metric-val mono">{result.history_check.wins}W / {result.history_check.losses}L</div>
              <div className="metric-sub mono">{result.history_check.samples} samples ({result.history_check.open_at_horizon} open)</div>
            </div>
          </div>

          <div className="card card-pad stack-sm">
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
              <span style={{ color: 'var(--up)', fontWeight: 600 }}>Target {result.simulation.target_pct.toFixed(1)}%</span>
              <span style={{ color: 'var(--muted)' }}>Open {result.simulation.neither_pct.toFixed(1)}%</span>
              <span style={{ color: 'var(--down)', fontWeight: 600 }}>Stop {result.simulation.stop_pct.toFixed(1)}%</span>
            </div>
            <div className="dist-bar">
              <div style={{ width: `${result.simulation.target_pct}%`, background: 'var(--up)' }} />
              <div style={{ width: `${result.simulation.neither_pct}%`, background: 'var(--muted)' }} />
              <div style={{ width: `${result.simulation.stop_pct}%`, background: 'var(--down)' }} />
            </div>
          </div>

          <div className="equal-two-col">
            <div className="card">
              <div className="card-header">
                <div>
                  <h3 className="card-title">Percentile Fan Chart (p05 · p25 · p50 · p75 · p95)</h3>
                  <p className="card-sub">
                    End median p50: <span className="mono">{fmtMoney(result.simulation.price_p50, currency, inrRate)}</span> · Range: <span className="mono">{fmtMoney(result.simulation.price_p05, currency, inrRate)}</span> – <span className="mono">{fmtMoney(result.simulation.price_p95, currency, inrRate)}</span>
                  </p>
                </div>
              </div>
              <div className="card-pad">
                <FanChart result={result} currency={currency} inrRate={inrRate} theme={theme} />
              </div>
            </div>

            <div className="card">
              <div className="card-header">
                <div>
                  <h3 className="card-title">Exit Price Distribution</h3>
                  <p className="card-sub">Sampled from 2,000 paths ending at target, stop, or +{result.horizon_hours}h horizon</p>
                </div>
              </div>
              <div className="card-pad stack-md">
                <HistogramChart result={result} currency={currency} inrRate={inrRate} theme={theme} />
                <p style={{ fontSize: 12, color: 'var(--muted)', margin: 0 }}>
                  Monte Carlo replays draw real past candles from the last 60 days. It is a statistical reality check on stop noise and R:R, not a prediction or financial advice.
                </p>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
