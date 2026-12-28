import { useCallback, useEffect, useState } from 'react';
import { Calculator, RefreshCw, Shield } from 'lucide-react';
import { api } from '../api';
import type { CoreSymbol, Currency, TrendSignal } from '../api';
import { ASSET_META, fmtMoney } from '../format';

interface Props {
  currency: Currency;
  inrRate: number;
  onOpenChart: (sym: CoreSymbol) => void;
  notify: (msg: string, tone?: 'up' | 'down' | 'warn' | 'info') => void;
}

export function TrendTaxView({ currency, inrRate, onOpenChart, notify }: Props) {
  const [bufferPct, setBufferPct] = useState<string>('1.0');
  const [signals, setSignals] = useState<TrendSignal[]>([]);
  const [loading, setLoading] = useState(false);

  // India VDA Post-Tax Reality Calculator inputs
  const [capital, setCapital] = useState('500000');
  const [riskPct, setRiskPct] = useState('1.0');
  const [grossRR, setGrossRR] = useState('2.0');
  const [winRate, setWinRate] = useState('40');
  const [tradesMo, setTradesMo] = useState('20');
  const [avgNotional, setAvgNotional] = useState('200000');
  const [feeSidePct, setFeeSidePct] = useState('0.10');
  const [taxMode, setTaxMode] = useState<'vda' | 'nonvda'>('vda');

  const loadSignals = useCallback(async (buf = bufferPct) => {
    setLoading(true);
    try {
      const res = await api.trendShield(parseFloat(buf) || 1.0);
      setSignals(res.signals);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not load trend signals', 'down');
    } finally {
      setLoading(false);
    }
  }, [bufferPct, notify]);

  useEffect(() => {
    void loadSignals(bufferPct);
  }, [bufferPct, loadSignals]);

  // Tax math
  const capN = parseFloat(capital) || 0;
  const rPct = (parseFloat(riskPct) || 0) / 100;
  const riskAmt = capN * rPct;
  const rr = parseFloat(grossRR) || 2.0;
  const wr = Math.max(0, Math.min(100, parseFloat(winRate) || 0)) / 100;
  const trCount = Math.max(0, parseInt(tradesMo, 10) || 0);
  const notional = parseFloat(avgNotional) || 0;
  const feeSide = (parseFloat(feeSidePct) || 0) / 100;

  const winsCount = trCount * wr;
  const lossesCount = trCount * (1 - wr);
  const grossWins = winsCount * riskAmt * rr;
  const grossLosses = lossesCount * riskAmt;
  const totalFees = trCount * notional * feeSide * 2;
  const preTaxNet = grossWins - grossLosses - totalFees;

  const taxRate = taxMode === 'vda' ? 0.312 : 0.30; // 30% + 4% cess for VDA
  const taxOwed = taxMode === 'vda' ? grossWins * taxRate : Math.max(0, preTaxNet * taxRate);
  const afterTaxNet = preTaxNet - taxOwed;
  const tdsLocked = taxMode === 'vda' ? trCount * notional * 0.01 : 0;

  // Breakeven win rate formula (in R units)
  const feePerTradeR = riskAmt > 0 ? (notional * feeSide * 2) / riskAmt : 0;
  const rawBE = 1 / (1 + rr);
  const taxOnlyWinR = taxMode === 'vda' ? rr * (1 - taxRate) : rr;
  const afterTaxBE = taxMode === 'vda'
    ? (1 + feePerTradeR) / (taxOnlyWinR + 1)
    : (1 + feePerTradeR) / (rr + 1);

  const fmtInrRaw = (n: number, signed = false) => {
    const abs = Math.abs(n);
    const s = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(abs);
    if (signed) return n > 0.5 ? `+${s}` : n < -0.5 ? `-${s}` : s;
    return n < 0 ? `-${s}` : s;
  };

  return (
    <div className="stack-lg">
      {/* SMA Trend Shield Live Signals */}
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Shield size={16} color="var(--up)" />
              SMA Trend Shield — 5-Year Backtest Winner (Daily)
            </h2>
            <p className="card-sub">
              Checks daily close once per day: LONG above SMA +{bufferPct}%, 100% CASH below SMA -{bufferPct}%. Cuts trades to ~3–6/yr to protect against fees &amp; VDA tax drag.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <div className="seg" role="group" aria-label="Buffer percent">
              {['0.0', '1.0', '2.0'].map((b) => (
                <button key={b} type="button" className={bufferPct === b ? 'active' : ''} onClick={() => setBufferPct(b)}>±{b}%</button>
              ))}
            </div>
            <button type="button" className="btn btn-icon" onClick={() => void loadSignals(bufferPct)} aria-label="Refresh signals">
              <RefreshCw size={13} className={loading ? 'spin' : ''} />
            </button>
          </div>
        </div>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Asset</th>
                <th className="num">Live Price</th>
                <th className="center">Rule</th>
                <th className="num">SMA Level</th>
                <th className="num">LONG Trigger</th>
                <th className="num">Distance</th>
                <th className="center">Signal</th>
                <th className="num">5yr Post-Tax</th>
                <th className="num">Max DD (vs B&amp;H)</th>
              </tr>
            </thead>
            <tbody>
              {signals.length === 0 ? (
                <tr><td colSpan={9} className="empty-state">Loading daily SMA signals from Yahoo Finance…</td></tr>
              ) : signals.map((s) => {
                const meta = ASSET_META[s.symbol];
                const sigCls = s.signal === 'LONG' ? 'pill pill-up' : s.signal === 'BUFFER' ? 'pill pill-warn' : 'pill pill-muted';
                return (
                  <tr key={s.symbol} style={{ cursor: 'pointer' }} onClick={() => onOpenChart(s.symbol)}>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                        <span className="coin-dot" style={{ background: meta?.color || '#64748b', width: 24, height: 24 }}>{meta?.short || s.symbol}</span>
                        <div>
                          <div style={{ fontWeight: 700 }}>{s.symbol}</div>
                          <div style={{ fontSize: 11, color: 'var(--muted)' }}>{s.is_vda ? 'VDA 31.2%' : 'Non-VDA'}</div>
                        </div>
                      </div>
                    </td>
                    <td className="num mono" style={{ fontWeight: 600 }}>{fmtMoney(s.price_usd, currency, inrRate)}</td>
                    <td className="center"><span className="pill pill-info mono">SMA{s.default_sma_period}</span></td>
                    <td className="num mono" style={{ color: 'var(--muted)' }}>{fmtMoney(s.default_sma, currency, inrRate)}</td>
                    <td className="num mono" style={{ fontWeight: 600 }}>{fmtMoney(s.trigger_long, currency, inrRate)}</td>
                    <td className="num mono" style={{ color: s.dist_to_trigger_pct >= 0 ? 'var(--up)' : 'var(--down)' }}>
                      {s.dist_to_trigger_pct >= 0 ? '+' : ''}{s.dist_to_trigger_pct.toFixed(1)}%
                    </td>
                    <td className="center"><span className={sigCls}>{s.signal}</span></td>
                    <td className="num mono" style={{ color: 'var(--up)', fontWeight: 600 }}>{s.backtest.five_yr_post}</td>
                    <td className="num mono" style={{ color: 'var(--muted)' }}>{s.backtest.max_dd} vs {s.backtest.bh_dd}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* India VDA Post-Tax Reality Calculator */}
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Calculator size={16} color="var(--accent)" />
              India Post-Tax Reality Calculator (FY 2026-27)
            </h2>
            <p className="card-sub">
              Compare true after-tax take-home for Crypto/PAXG (VDA: flat 30% + 4% cess on wins only, no loss set-off, 1% TDS) vs. domestic Gold ETF/MCX.
            </p>
          </div>
          <div className="seg" role="group" aria-label="Tax regime">
            <button type="button" className={taxMode === 'vda' ? 'active' : ''} onClick={() => setTaxMode('vda')}>Crypto / PAXG (VDA)</button>
            <button type="button" className={taxMode === 'nonvda' ? 'active' : ''} onClick={() => setTaxMode('nonvda')}>Gold ETF / MCX</button>
          </div>
        </div>

        <div className="card-pad stack-md">
          <div className="form-grid-3">
            <div className="field"><label htmlFor="tx-cap">Account Capital (₹)</label><input id="tx-cap" className="input mono" type="number" value={capital} onChange={(e) => setCapital(e.target.value)} /></div>
            <div className="field"><label htmlFor="tx-rp">Risk per Trade (%)</label><input id="tx-rp" className="input mono" type="number" step="0.1" value={riskPct} onChange={(e) => setRiskPct(e.target.value)} /></div>
            <div className="field"><label htmlFor="tx-rr">Gross Reward:Risk (e.g. 2 = 1:2)</label><input id="tx-rr" className="input mono" type="number" step="0.1" value={grossRR} onChange={(e) => setGrossRR(e.target.value)} /></div>
            <div className="field"><label htmlFor="tx-wr">Win Rate (%)</label><input id="tx-wr" className="input mono" type="number" step="1" value={winRate} onChange={(e) => setWinRate(e.target.value)} /></div>
            <div className="field"><label htmlFor="tx-n">Trades per Month</label><input id="tx-n" className="input mono" type="number" step="1" value={tradesMo} onChange={(e) => setTradesMo(e.target.value)} /></div>
            <div className="field"><label htmlFor="tx-not">Avg Position Notional (₹)</label><input id="tx-not" className="input mono" type="number" step="1000" value={avgNotional} onChange={(e) => setAvgNotional(e.target.value)} /></div>
            <div className="field"><label htmlFor="tx-fee">Fee per Side (% — 0.10 taker / 0.02 maker)</label><input id="tx-fee" className="input mono" type="number" step="0.01" value={feeSidePct} onChange={(e) => setFeeSidePct(e.target.value)} /></div>
          </div>

          <div className={afterTaxNet >= 0 ? 'verdict-banner verdict-pass' : 'verdict-banner verdict-block'}>
            <div>
              <div style={{ fontWeight: 700, fontSize: 15 }}>
                True After-Tax Monthly Result: <span className="mono">{fmtInrRaw(afterTaxNet, true)}</span>
              </div>
              <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>
                Breakeven win rate jumps from <strong className="mono">{(rawBE * 100).toFixed(1)}%</strong> (raw) to <strong className="mono">{(Math.min(99.9, afterTaxBE * 100)).toFixed(1)}%</strong> after fees &amp; tax.
              </div>
            </div>
            {taxMode === 'vda' && (
              <span className="pill pill-warn mono">1% TDS cash lockup: {fmtInrRaw(tdsLocked)}/mo</span>
            )}
          </div>

          <div className="stat-row-4">
            <div className="metric-box">
              <div className="metric-label">Gross Wins / Losses</div>
              <div className="metric-val mono" style={{ fontSize: 14, color: 'var(--up)' }}>{fmtInrRaw(grossWins, true)}</div>
              <div className="metric-sub mono" style={{ color: 'var(--down)' }}>-{fmtInrRaw(grossLosses)} losses</div>
            </div>
            <div className="metric-box">
              <div className="metric-label">Exchange Fees</div>
              <div className="metric-val mono" style={{ fontSize: 14, color: 'var(--down)' }}>-{fmtInrRaw(totalFees)}</div>
              <div className="metric-sub mono">{feePerTradeR.toFixed(2)}R drag / trade</div>
            </div>
            <div className="metric-box">
              <div className="metric-label">Pre-Tax Net</div>
              <div className="metric-val mono" style={{ fontSize: 14, color: preTaxNet >= 0 ? 'var(--up)' : 'var(--down)' }}>{fmtInrRaw(preTaxNet, true)}</div>
              <div className="metric-sub mono">Before income tax</div>
            </div>
            <div className="metric-box">
              <div className="metric-label">{taxMode === 'vda' ? 'VDA Tax (31.2% on wins)' : 'Est. Tax (30% on net)'}</div>
              <div className="metric-val mono" style={{ fontSize: 14, color: 'var(--down)' }}>-{fmtInrRaw(taxOwed)}</div>
              <div className="metric-sub mono">{taxMode === 'vda' ? 'No loss set-off allowed' : 'Losses offset gains'}</div>
            </div>
          </div>

          <p style={{ fontSize: 12, color: 'var(--muted)', margin: 0 }}>
            Educational estimate based on Income-tax Act, 2025 VDA rules (30% flat + 4% cess, no loss set-off, no fee deduction, 1% TDS on applicable transfers). Consult a CA for actual ITR filing.
          </p>
        </div>
      </div>
    </div>
  );
}
