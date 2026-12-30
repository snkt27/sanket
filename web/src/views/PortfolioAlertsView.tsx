import { useState } from 'react';
import { Bell, Download, RefreshCw, RotateCcw, Trash2 } from 'lucide-react';
import { api } from '../api';
import type { AlertItem, CoreSymbol, Currency, PaperState } from '../api';
import { ASSET_META, fmtMoney, fmtPct, fmtQty } from '../format';
import { AllocationDonut, EquityCurveChart } from '../components/PortfolioCharts';

interface Props {
  paper: PaperState | null;
  prices: Record<string, number>;
  alerts: AlertItem[];
  currency: Currency;
  inrRate: number;
  theme: 'dark' | 'light';
  onRefresh: () => Promise<void>;
  onSelectTrade: (sym: CoreSymbol, side: 'buy' | 'sell') => void;
  notify: (msg: string, tone?: 'up' | 'down' | 'warn' | 'info') => void;
}

export function PortfolioAlertsView({ paper, prices, alerts, currency, inrRate, theme, onRefresh, onSelectTrade, notify }: Props) {
  const [alertSym, setAlertSym] = useState<CoreSymbol>('BTC');
  const [alertCond, setAlertCond] = useState<'above' | 'below'>('above');
  const [alertTarget, setAlertTarget] = useState('');
  const [alertNote, setAlertNote] = useState('');
  const [checkingAlerts, setCheckingAlerts] = useState(false);

  const cash = paper?.cash_usd ?? 0;
  const holdingsEntries = Object.entries(paper?.holdings || {})
    .filter(([, p]) => p.qty > 0)
    .map(([sym, p]) => {
      const spot = prices[sym] ?? p.avg_cost_usd;
      const mv = p.qty * spot;
      const cb = p.qty * p.avg_cost_usd;
      const pnl = mv - cb;
      const pct = cb > 0 ? (pnl / cb) * 100 : 0;
      return { sym, qty: p.qty, avg: p.avg_cost_usd, spot, mv, pnl, pct };
    })
    .sort((a, b) => b.mv - a.mv);

  const holdVal = holdingsEntries.reduce((s, x) => s + x.mv, 0);
  const totalCost = holdingsEntries.reduce((s, x) => s + x.qty * x.avg, 0);
  const unrPnl = holdVal - totalCost;
  const equity = cash + holdVal;
  const initEq = paper?.initial_equity_usd || equity;
  const totalRet = equity - initEq;
  const totalRetPct = initEq > 0 ? (totalRet / initEq) * 100 : 0;

  const slices = holdingsEntries.map((h) => ({
    label: h.sym,
    value: h.mv,
    color: ASSET_META[h.sym]?.color || '#64748b',
  }));
  if (cash > 0) slices.push({ label: 'Cash', value: cash, color: '#64748b' });

  const handleAddAlert = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = parseFloat(alertTarget);
    if (!raw || raw <= 0) return notify('Enter a positive target price', 'down');
    const targetUsd = raw / (currency === 'INR' ? inrRate : 1);
    try {
      await api.addAlert({ symbol: alertSym, condition: alertCond, target: targetUsd, note: alertNote.trim() });
      setAlertTarget('');
      setAlertNote('');
      await onRefresh();
      notify(`Alert created for ${alertSym}`, 'up');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to create alert', 'down');
    }
  };

  const handleCheckAlerts = async () => {
    setCheckingAlerts(true);
    try {
      const res = await api.checkAlerts();
      await onRefresh();
      if (res.hits.length > 0) {
        res.hits.forEach((h) => notify(`ALERT HIT: ${h.symbol} ${h.condition} ${fmtMoney(h.target, currency, inrRate)}`, 'warn'));
      } else {
        notify('Checked live Yahoo quotes — no new alerts hit.', 'info');
      }
    } catch {
      notify('Alert check failed', 'down');
    } finally {
      setCheckingAlerts(false);
    }
  };

  const handleExportCsv = () => {
    const rows = paper?.history || [];
    if (rows.length === 0) return notify('No trades to export yet', 'info');
    const hdr = 'Timestamp,Symbol,Side,Type,Qty,FillPriceUSD,FeeUSD,RealizedPnlUSD,TotalUSD';
    const body = rows.map((r) => [new Date(r.ts).toISOString(), r.symbol, r.side, r.type, r.qty, r.fill_price_usd, r.fee_usd, r.realized_pnl_usd, r.total_usd].join(','));
    const blob = new Blob([[hdr, ...body].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'core4-trade-history.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="stack-lg">
      {/* KPI Strip */}
      <div className="kpi-grid">
        <div className="card card-pad">
          <div className="metric-label">Total Equity</div>
          <div className="metric-val mono">{fmtMoney(equity, currency, inrRate)}</div>
          <div className="metric-sub mono" style={{ color: totalRet >= 0 ? 'var(--up)' : 'var(--down)' }}>
            {fmtMoney(totalRet, currency, inrRate, { signed: true })} ({fmtPct(totalRetPct)})
          </div>
        </div>
        <div className="card card-pad">
          <div className="metric-label">Holdings Value</div>
          <div className="metric-val mono">{fmtMoney(holdVal, currency, inrRate)}</div>
          <div className="metric-sub mono">{equity > 0 ? `${((holdVal / equity) * 100).toFixed(1)}% deployed` : '0%'}</div>
        </div>
        <div className="card card-pad">
          <div className="metric-label">Paper Cash</div>
          <div className="metric-val mono">{fmtMoney(cash, currency, inrRate)}</div>
          <div className="metric-sub mono">{equity > 0 ? `${((cash / equity) * 100).toFixed(1)}% available` : '0%'}</div>
        </div>
        <div className="card card-pad">
          <div className="metric-label">Unrealized P&amp;L</div>
          <div className="metric-val mono" style={{ color: unrPnl >= 0 ? 'var(--up)' : 'var(--down)' }}>
            {fmtMoney(unrPnl, currency, inrRate, { signed: true })}
          </div>
          <div className="metric-sub mono">{totalCost > 0 ? fmtPct((unrPnl / totalCost) * 100) : '0.00%'}</div>
        </div>
        <div className="card card-pad">
          <div className="metric-label">Realized P&amp;L</div>
          <div className="metric-val mono" style={{ color: (paper?.realized_pnl_usd ?? 0) >= 0 ? 'var(--up)' : 'var(--down)' }}>
            {fmtMoney(paper?.realized_pnl_usd ?? 0, currency, inrRate, { signed: true })}
          </div>
          <div className="metric-sub mono">Fees: {fmtMoney(paper?.total_fees_usd ?? 0, currency, inrRate)}</div>
        </div>
      </div>

      {/* Allocation + Equity Curve */}
      <div className="two-col">
        <div className="card card-pad stack-md">
          <h2 className="card-title">Asset Allocation</h2>
          <AllocationDonut slices={slices} equityUsd={equity} currency={currency} inrRate={inrRate} theme={theme} />
          <div className="stack-sm" style={{ fontSize: 12 }}>
            {slices.map((sl) => (
              <div key={sl.label} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ width: 9, height: 9, borderRadius: 2, background: sl.color }} />
                  {ASSET_META[sl.label]?.label || sl.label}
                </span>
                <span className="mono" style={{ color: 'var(--muted)' }}>
                  {((sl.value / (equity || 1)) * 100).toFixed(1)}% · {fmtMoney(sl.value, currency, inrRate, { decimals: 0 })}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="card card-pad stack-md">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <div>
              <h2 className="card-title">Paper Equity Curve</h2>
              <p className="card-sub">Persisted locally in trader/paper_state.json</p>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="btn"
                onClick={async () => {
                  await api.resetPaper('seeded');
                  await onRefresh();
                  notify('Restored Core 4 demo portfolio', 'info');
                }}
              >
                <RotateCcw size={13} /> Restore Demo
              </button>
              <button
                type="button"
                className="btn"
                onClick={async () => {
                  await api.resetPaper('fresh');
                  await onRefresh();
                  notify('Reset to clean $50,000 cash', 'info');
                }}
              >
                Clean $50k
              </button>
            </div>
          </div>
          <EquityCurveChart points={paper?.equity_curve || []} baselineUsd={initEq} currency={currency} inrRate={inrRate} theme={theme} />
        </div>
      </div>

      {/* Positions Table */}
      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Open Paper Positions</h2>
          <span className="pill pill-muted">{holdingsEntries.length} open</span>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Asset</th>
                <th className="num">Qty</th>
                <th className="num">Avg Entry</th>
                <th className="num">Live Price</th>
                <th className="num">Market Value</th>
                <th className="num">Unrealized P&amp;L</th>
                <th className="num">Trade</th>
              </tr>
            </thead>
            <tbody>
              {holdingsEntries.length === 0 ? (
                <tr><td colSpan={7} className="empty-state">No open positions yet. Place a paper trade from Charts &amp; Trade.</td></tr>
              ) : holdingsEntries.map((h) => {
                const meta = ASSET_META[h.sym] || { label: h.sym, color: '#64748b', short: h.sym };
                return (
                  <tr key={h.sym}>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <span className="coin-dot" style={{ background: meta.color, width: 24, height: 24 }}>{meta.short}</span>
                        <div>
                          <div style={{ fontWeight: 600 }}>{h.sym}</div>
                          <div style={{ fontSize: 11, color: 'var(--muted)' }}>{meta.label}</div>
                        </div>
                      </div>
                    </td>
                    <td className="num mono">{fmtQty(h.qty, h.sym)}</td>
                    <td className="num mono" style={{ color: 'var(--muted)' }}>{fmtMoney(h.avg, currency, inrRate)}</td>
                    <td className="num mono">{fmtMoney(h.spot, currency, inrRate)}</td>
                    <td className="num mono" style={{ fontWeight: 600 }}>{fmtMoney(h.mv, currency, inrRate)}</td>
                    <td className="num mono" style={{ color: h.pnl >= 0 ? 'var(--up)' : 'var(--down)', fontWeight: 600 }}>
                      {fmtMoney(h.pnl, currency, inrRate, { signed: true })} ({fmtPct(h.pct)})
                    </td>
                    <td className="num">
                      <div style={{ display: 'inline-flex', gap: 6 }}>
                        <button type="button" className="btn" style={{ padding: '4px 9px' }} onClick={() => onSelectTrade(h.sym as CoreSymbol, 'buy')}>Buy</button>
                        <button type="button" className="btn" style={{ padding: '4px 9px' }} onClick={() => onSelectTrade(h.sym as CoreSymbol, 'sell')}>Sell</button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Alerts + Open Orders */}
      <div className="equal-two-col">
        <div className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                <Bell size={15} color="var(--accent)" /> Live Price Alerts
              </h2>
              <p className="card-sub">Saved to trader/core4_alerts.json</p>
            </div>
            <button type="button" className="btn" disabled={checkingAlerts} onClick={() => void handleCheckAlerts()}>
              <RefreshCw size={12} className={checkingAlerts ? 'spin' : ''} /> Check Live
            </button>
          </div>
          <div className="card-pad stack-md">
            <form onSubmit={handleAddAlert} className="stack-sm">
              <div className="form-grid-2">
                <select className="select" value={alertSym} onChange={(e) => setAlertSym(e.target.value as CoreSymbol)}>
                  <option value="BTC">BTC</option>
                  <option value="ETH">ETH</option>
                  <option value="XAU">XAU (Gold)</option>
                  <option value="PAXG">PAXG</option>
                  <option value="SOL">SOL</option>
                </select>
                <select className="select" value={alertCond} onChange={(e) => setAlertCond(e.target.value as 'above' | 'below')}>
                  <option value="above">Crosses Above</option>
                  <option value="below">Crosses Below</option>
                </select>
              </div>
              <div className="form-grid-2">
                <input className="input mono" type="number" step="any" placeholder={`Target (${currency})`} value={alertTarget} onChange={(e) => setAlertTarget(e.target.value)} required />
                <input className="input" type="text" placeholder="Note (optional)" value={alertNote} onChange={(e) => setAlertNote(e.target.value)} />
              </div>
              <button type="submit" className="btn btn-primary" style={{ alignSelf: 'flex-start' }}>Create Alert</button>
            </form>

            <div className="stack-sm">
              {alerts.length === 0 ? (
                <div className="empty-state">No price alerts configured.</div>
              ) : alerts.map((a) => (
                <div key={a.id} className="metric-box" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                  <div>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, fontWeight: 600 }}>
                      <span>{a.symbol}</span>
                      <span className={a.triggered ? 'pill pill-warn' : 'pill pill-accent'}>{a.triggered ? 'Triggered' : a.condition}</span>
                      <span className="mono">{fmtMoney(a.target, currency, inrRate)}</span>
                    </div>
                    {a.note && <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 3 }}>{a.note}</div>}
                  </div>
                  <button
                    type="button"
                    className="btn btn-icon"
                    aria-label="Delete alert"
                    onClick={async () => {
                      await api.deleteAlert(a.id);
                      await onRefresh();
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <h2 className="card-title">Open Limit Orders</h2>
            <span className="pill pill-muted">{paper?.open_orders.length ?? 0}</span>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Asset</th>
                  <th>Side</th>
                  <th className="num">Limit</th>
                  <th className="num">Qty</th>
                  <th className="num">Action</th>
                </tr>
              </thead>
              <tbody>
                {(paper?.open_orders || []).length === 0 ? (
                  <tr><td colSpan={5} className="empty-state">No pending limit orders.</td></tr>
                ) : paper!.open_orders.map((o) => (
                  <tr key={o.id}>
                    <td style={{ fontWeight: 600 }}>{o.symbol}</td>
                    <td><span className={o.side === 'buy' ? 'pill pill-up' : 'pill pill-down'}>{o.side.toUpperCase()}</span></td>
                    <td className="num mono">{fmtMoney(o.limit_price_usd, currency, inrRate)}</td>
                    <td className="num mono">{fmtQty(o.qty, o.symbol)}</td>
                    <td className="num">
                      <button
                        type="button"
                        className="btn"
                        style={{ padding: '4px 8px' }}
                        onClick={async () => {
                          await api.cancelPaperOrder(o.id);
                          await onRefresh();
                          notify('Limit order canceled', 'info');
                        }}
                      >
                        Cancel
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Trade History */}
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">Executed Trade History</h2>
            <p className="card-sub">Paper fills with 0.10% simulated fee</p>
          </div>
          <button type="button" className="btn" onClick={handleExportCsv}>
            <Download size={13} /> Export CSV
          </button>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Time (IST)</th>
                <th>Asset</th>
                <th>Side</th>
                <th className="num">Qty</th>
                <th className="num">Fill Price</th>
                <th className="num">Fee</th>
                <th className="num">Realized P&amp;L</th>
                <th className="num">Total</th>
              </tr>
            </thead>
            <tbody>
              {(paper?.history || []).length === 0 ? (
                <tr><td colSpan={8} className="empty-state">No executed trades yet.</td></tr>
              ) : paper!.history.map((t) => (
                <tr key={t.id}>
                  <td className="mono" style={{ color: 'var(--muted)', fontSize: 12 }}>
                    {new Date(t.ts).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}
                  </td>
                  <td style={{ fontWeight: 600 }}>{t.symbol}</td>
                  <td><span className={t.side === 'buy' ? 'pill pill-up' : 'pill pill-down'}>{t.side.toUpperCase()}</span></td>
                  <td className="num mono">{fmtQty(t.qty, t.symbol)}</td>
                  <td className="num mono">{fmtMoney(t.fill_price_usd, currency, inrRate)}</td>
                  <td className="num mono" style={{ color: 'var(--muted)' }}>{fmtMoney(t.fee_usd, currency, inrRate)}</td>
                  <td className="num mono" style={{ color: t.realized_pnl_usd > 0 ? 'var(--up)' : t.realized_pnl_usd < 0 ? 'var(--down)' : 'var(--muted)' }}>
                    {t.side === 'sell' ? fmtMoney(t.realized_pnl_usd, currency, inrRate, { signed: true }) : '—'}
                  </td>
                  <td className="num mono" style={{ fontWeight: 600 }}>{fmtMoney(t.total_usd, currency, inrRate)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
