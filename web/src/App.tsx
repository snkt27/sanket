import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  Clock,
  Crosshair,
  History,
  Moon,
  Newspaper,
  RefreshCw,
  Shield,
  ShieldCheck,
  Sun,
  TrendingUp,
  Wallet,
  X,
} from 'lucide-react';
import { api } from './api';
import type {
  AlertItem,
  CandlesResponse,
  ConfigData,
  CoreSymbol,
  Currency,
  EntryCheckResponse,
  PaperState,
  ScanResponse,
  TradePlan,
} from './api';
import { ASSET_META, biasPillClass, fmtMoney, fmtPct, fmtQty } from './format';
import { PriceChart } from './components/PriceChart';
import type { IndicatorToggles } from './components/PriceChart';
import { Sparkline } from './components/Sparkline';
import { TimeMachineView } from './views/TimeMachineView';
import { PortfolioAlertsView } from './views/PortfolioAlertsView';
import { SettingsView } from './views/SettingsView';
import { NewsView } from './views/NewsView';
import { TrendTaxView } from './views/TrendTaxView';

type TabKey = 'markets' | 'desk' | 'trend' | 'news' | 'timemachine' | 'portfolio' | 'settings';

const CHECKLIST_ITEMS = [
  { id: 'htf', label: 'Higher-TF (1h/4h) trend aligns with entry bias' },
  { id: 'news', label: 'No FOMC, CPI, PCE, or NFP release within 30 min' },
  { id: 'sl', label: 'Stop-loss placed at invalidation (≥ 1× ATR buffer)' },
  { id: 'rr', label: 'Net Reward:Risk ≥ 1:2.0 after fees & spread' },
  { id: 'corr', label: 'Combined correlated crypto risk (BTC+ETH+SOL) ≤ 1.5%' },
];

export default function App() {
  const [tab, setTab] = useState<TabKey>('markets');
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [currency, setCurrency] = useState<Currency>('USD');
  const [activeSymbol, setActiveSymbol] = useState<CoreSymbol>('BTC');
  const [interval, setInterval] = useState<string>('15m');
  const [chartType, setChartType] = useState<'candles' | 'line'>('candles');
  const [indicators, setIndicators] = useState<IndicatorToggles>({
    ema9: true,
    ema21: true,
    vwap: true,
    sma20: false,
    vol: true,
    rsi: true,
    levels: true,
  });

  // Live backend state
  const [scanData, setScanData] = useState<ScanResponse | null>(null);
  const [candlesData, setCandlesData] = useState<CandlesResponse | null>(null);
  const [paper, setPaper] = useState<PaperState | null>(null);
  const [prices, setPrices] = useState<Record<string, number>>({});
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [config, setConfig] = useState<ConfigData | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  // Order ticket state
  const [orderSide, setOrderSide] = useState<'buy' | 'sell'>('buy');
  const [orderType, setOrderType] = useState<'market' | 'limit'>('market');
  const [orderAmountUsd, setOrderAmountUsd] = useState<string>('1000');
  const [orderLimitPrice, setOrderLimitPrice] = useState<string>('');
  const [orderBusy, setOrderBusy] = useState(false);

  // Planner state (Day Trader Desk)
  const [planSym, setPlanSym] = useState<CoreSymbol>('BTC');
  const [planSide, setPlanSide] = useState<'long' | 'short'>('long');
  const [planStop, setPlanStop] = useState<string>('atr:1.5');
  const [planTarget, setPlanTarget] = useState<string>('2R');
  const [planRiskPct, setPlanRiskPct] = useState<string>('1');
  const [planResult, setPlanResult] = useState<TradePlan | null>(null);
  const [tmSeedPlan, setTmSeedPlan] = useState<TradePlan | null>(null);
  const [planLoading, setPlanLoading] = useState(false);
  const [checklist, setChecklist] = useState<Record<string, boolean>>({});
  const [istTime, setIstTime] = useState<string>('');

  // 24/7 Entry Timer state
  const [entrySym, setEntrySym] = useState<CoreSymbol>('BTC');
  const [entrySetup, setEntrySetup] = useState<'breakout' | 'breakdown'>('breakout');
  const [entryLevel, setEntryLevel] = useState<string>('');
  const [entryResult, setEntryResult] = useState<EntryCheckResponse | null>(null);
  const [entryLoading, setEntryLoading] = useState(false);

  // Toasts
  const [toasts, setToasts] = useState<{ id: number; msg: string; tone: 'up' | 'down' | 'warn' | 'info' }[]>([]);

  const notify = useCallback((msg: string, tone: 'up' | 'down' | 'warn' | 'info' = 'info') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.slice(-3), { id, msg, tone }]);
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 4500);
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  useEffect(() => {
    const updateClock = () => {
      setIstTime(new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true }));
    };
    updateClock();
    const id = window.setInterval(updateClock, 1000);
    return () => window.clearInterval(id);
  }, []);

  const inrRate = scanData?.inr_rate || candlesData?.inr_rate || config?.live_inr_rate || 93.48;

  const refreshCore = useCallback(async (tf = interval, sym = activeSymbol) => {
    setRefreshing(true);
    try {
      const [sc, cd] = await Promise.all([api.scan(tf), api.candles(sym, tf)]);
      setScanData(sc);
      setCandlesData(cd);
      const liveMap: Record<string, number> = {};
      sc.results.forEach((r) => { liveMap[r.symbol] = r.price_usd; });
      setPrices((prev) => ({ ...prev, ...liveMap }));
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Live data refresh failed', 'down');
    } finally {
      setRefreshing(false);
    }
  }, [interval, activeSymbol, notify]);

  const refreshPortfolioAndAlerts = useCallback(async () => {
    try {
      const [pf, al, cfg] = await Promise.all([api.portfolio(), api.alerts(), api.config()]);
      setPaper(pf.state);
      setPrices((prev) => ({ ...prev, ...pf.prices }));
      setAlerts(al.alerts);
      setConfig(cfg);
    } catch {
      // Soft fail on background load
    }
  }, []);

  useEffect(() => {
    void refreshCore(interval, activeSymbol);
    void refreshPortfolioAndAlerts();
    const id = window.setInterval(() => void refreshCore(interval, activeSymbol), 15000);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interval, activeSymbol]);

  const runPlan = async (sym = planSym, side = planSide, stop = planStop, target = planTarget, risk = planRiskPct) => {
    setPlanLoading(true);
    try {
      const res = await api.plan({
        symbol: sym,
        side,
        interval,
        stop,
        target,
        risk_pct: parseFloat(risk) || 1.0,
      });
      setPlanResult(res.plan);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not build plan', 'down');
    } finally {
      setPlanLoading(false);
    }
  };

  const runEntryCheck = async (sym = entrySym, setup = entrySetup, level = entryLevel) => {
    setEntryLoading(true);
    try {
      const res = await api.entryCheck({
        symbol: sym,
        interval,
        setup,
        level: level.trim() || undefined,
      });
      setEntryResult(res);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Entry check failed', 'down');
    } finally {
      setEntryLoading(false);
    }
  };

  useEffect(() => {
    if (tab === 'desk' && !planResult) {
      void runPlan();
    }
    if (tab === 'desk' && !entryResult) {
      void runEntryCheck();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  const handlePaperSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const spot = candlesData?.analysis.price_usd || prices[activeSymbol] || 0;
    const limUsd = orderType === 'limit' ? (parseFloat(orderLimitPrice) || 0) / (currency === 'INR' ? inrRate : 1) : spot;
    const notionalUsd = (parseFloat(orderAmountUsd) || 0) / (currency === 'INR' ? inrRate : 1);
    if (notionalUsd <= 0 || limUsd <= 0) return notify('Enter a valid amount and price', 'down');
    const qty = notionalUsd / limUsd;
    setOrderBusy(true);
    try {
      const res = await api.paperOrder({
        symbol: activeSymbol,
        side: orderSide,
        type: orderType,
        qty,
        limit_price: orderType === 'limit' ? limUsd : undefined,
      });
      setPaper(res.state);
      setPrices((prev) => ({ ...prev, ...res.prices }));
      notify(
        `${orderType === 'limit' ? 'Placed limit' : 'Filled'} ${orderSide.toUpperCase()} ${fmtQty(qty, activeSymbol)} ${activeSymbol}`,
        orderSide === 'buy' ? 'up' : 'info'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Order rejected', 'down');
    } finally {
      setOrderBusy(false);
    }
  };

  const activeScan = scanData?.results.find((r) => r.symbol === activeSymbol) || candlesData?.analysis;
  const activeHolding = paper?.holdings[activeSymbol];
  const activeAlertsCount = alerts.filter((a) => !a.triggered).length;

  return (
    <div className="app-shell">
      {/* Sticky Top Header */}
      <header className="topbar">
        <div className="container topbar-inner">
          <div className="brand">
            <div className="brand-mark" aria-hidden="true">
              <TrendingUp size={17} strokeWidth={2.4} />
            </div>
            <div style={{ minWidth: 0 }}>
              <div className="brand-title">PulseTrade</div>
              <div className="brand-sub">Core 4 Day Trader · public-apis (507k+ ★) · Binance Vision · Gold-API · Frankfurter</div>
            </div>
          </div>

          <div className="header-actions">
            {paper && (
              <div className="pill pill-muted mono" style={{ padding: '5px 10px', fontSize: 12 }}>
                Cash {fmtMoney(paper.cash_usd, currency, inrRate, { decimals: 0 })}
              </div>
            )}
            <div className="seg" role="group" aria-label="Currency toggle">
              <button type="button" className={currency === 'USD' ? 'active' : ''} onClick={() => setCurrency('USD')}>USD $</button>
              <button type="button" className={currency === 'INR' ? 'active' : ''} onClick={() => setCurrency('INR')} title={`1 USD = ₹${inrRate.toFixed(2)}`}>INR ₹</button>
            </div>
            <button type="button" className="btn btn-icon" onClick={() => void refreshCore(interval, activeSymbol)} title="Refresh live Yahoo quotes" aria-label="Refresh quotes">
              <RefreshCw size={14} className={refreshing ? 'spin' : ''} />
            </button>
            <button type="button" className="btn btn-icon" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} title="Toggle light/dark theme" aria-label="Toggle theme">
              {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
            </button>
          </div>
        </div>

        {/* Live Ticker Ribbon */}
        <div className="ticker-bar">
          <div className="container">
            <div className="ticker-scroll">
              {(scanData?.results || []).map((item) => {
                const up = item.change_pct >= 0;
                const isActive = item.symbol === activeSymbol;
                return (
                  <button
                    key={item.symbol}
                    type="button"
                    className={`ticker-chip ${isActive ? 'active' : ''}`}
                    onClick={() => { setActiveSymbol(item.symbol); if (tab !== 'markets') setTab('markets'); }}
                  >
                    <span style={{ fontWeight: 700 }}>{item.symbol === 'XAU' ? 'GOLD' : item.symbol}</span>
                    <span className="mono">{fmtMoney(item.price_usd, currency, inrRate)}</span>
                    <span className="mono" style={{ color: up ? 'var(--up)' : 'var(--down)', fontWeight: 600 }}>{fmtPct(item.change_pct)}</span>
                  </button>
                );
              })}
              {scanData && (
                <span className="pill pill-info mono" style={{ marginLeft: 'auto', flex: 'none' }}>
                  <Clock size={11} /> {istTime || scanData.session.ist_time} · {scanData.session.session}
                </span>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Navigation Tabs */}
      <nav className="nav-tabs-bar" aria-label="Primary sections">
        <div className="container nav-tabs">
          <button type="button" className={`nav-tab ${tab === 'markets' ? 'active' : ''}`} onClick={() => setTab('markets')}>
            <BarChart3 size={15} /> Charts &amp; Trade
          </button>
          <button type="button" className={`nav-tab ${tab === 'desk' ? 'active' : ''}`} onClick={() => setTab('desk')}>
            <Activity size={15} /> Day Trader Desk
          </button>
          <button type="button" className={`nav-tab ${tab === 'trend' ? 'active' : ''}`} onClick={() => setTab('trend')}>
            <Shield size={15} /> Trend &amp; Tax
          </button>
          <button type="button" className={`nav-tab ${tab === 'news' ? 'active' : ''}`} onClick={() => setTab('news')}>
            <Newspaper size={15} /> News
          </button>
          <button type="button" className={`nav-tab ${tab === 'timemachine' ? 'active' : ''}`} onClick={() => setTab('timemachine')}>
            <History size={15} /> Time Machine
          </button>
          <button type="button" className={`nav-tab ${tab === 'portfolio' ? 'active' : ''}`} onClick={() => setTab('portfolio')}>
            <Wallet size={15} /> Portfolio &amp; Alerts
            {activeAlertsCount > 0 && <span className="pill pill-accent mono">{activeAlertsCount}</span>}
          </button>
          <button type="button" className={`nav-tab ${tab === 'settings' ? 'active' : ''}`} onClick={() => setTab('settings')}>
            <ShieldCheck size={15} /> Risk Settings
          </button>
        </div>
      </nav>

      {/* Main Content */}
      <main className="main-content">
        <div className="container">
          {tab === 'markets' && (
            <div className="stack-lg">
              <div className="desk-grid">
                {/* Main Live Chart Card */}
                <div className="card">
                  <div className="card-header">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      <span className="coin-dot" style={{ background: ASSET_META[activeSymbol]?.color || '#d99a26' }}>
                        {ASSET_META[activeSymbol]?.short || activeSymbol}
                      </span>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <h1 style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>{activeSymbol} / {currency}</h1>
                          <span style={{ fontSize: 12, color: 'var(--muted)' }}>{ASSET_META[activeSymbol]?.label}</span>
                          {activeScan && <span className={biasPillClass(activeScan.bias)}>{activeScan.bias}</span>}
                          {activeScan && typeof activeScan.lag_minutes === 'number' && interval !== '1d' && (
                            <span className={activeScan.lag_minutes >= 5 ? 'pill pill-warn mono' : 'pill pill-up mono'} title={`Last Yahoo Finance bar: ${activeScan.last_bar_utc}`}>
                              {activeScan.lag_minutes >= 5 ? `~${Math.round(activeScan.lag_minutes)}m delayed` : 'Live'}
                            </span>
                          )}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginTop: 2 }}>
                          <span className="mono" style={{ fontSize: 22, fontWeight: 700 }}>
                            {activeScan ? fmtMoney(activeScan.price_usd, currency, inrRate) : '—'}
                          </span>
                          {activeScan && (
                            <span className={`mono ${activeScan.change_pct >= 0 ? 'pill pill-up' : 'pill pill-down'}`}>
                              {fmtPct(activeScan.change_pct)} (24h)
                            </span>
                          )}
                          {currency === 'INR' && activeScan && (
                            <span className="mono" style={{ fontSize: 12, color: 'var(--muted)' }}>
                              ≈ {fmtMoney(activeScan.price_usd, 'USD', inrRate)}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {activeScan && (
                      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 12 }}>
                        <div><div style={{ color: 'var(--muted)' }}>ATR (14)</div><div className="mono" style={{ fontWeight: 600 }}>{fmtMoney(activeScan.atr14, currency, inrRate)}</div></div>
                        <div><div style={{ color: 'var(--muted)' }}>1.5× ATR</div><div className="mono" style={{ fontWeight: 600 }}>{fmtMoney(activeScan.sl_1_5_atr, currency, inrRate)}</div></div>
                        <div><div style={{ color: 'var(--muted)' }}>RSI (14)</div><div className="mono" style={{ fontWeight: 600 }}>{activeScan.rsi14.toFixed(1)}</div></div>
                        <div><div style={{ color: 'var(--muted)' }}>vs VWAP</div><div className="mono" style={{ fontWeight: 600, color: activeScan.vs_vwap_pct >= 0 ? 'var(--up)' : 'var(--down)' }}>{fmtPct(activeScan.vs_vwap_pct)}</div></div>
                      </div>
                    )}
                  </div>

                  {/* Chart Toolbar */}
                  <div className="chart-toolbar">
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                      <div className="seg" role="group" aria-label="Timeframe">
                        {['5m', '15m', '30m', '1h', '4h', '1d'].map((tf) => (
                          <button key={tf} type="button" className={interval === tf ? 'active' : ''} onClick={() => setInterval(tf)}>{tf}</button>
                        ))}
                      </div>
                      <div className="seg" role="group" aria-label="Chart type">
                        <button type="button" className={chartType === 'candles' ? 'active' : ''} onClick={() => setChartType('candles')}>Candles</button>
                        <button type="button" className={chartType === 'line' ? 'active' : ''} onClick={() => setChartType('line')}>Line</button>
                      </div>
                    </div>

                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {([
                        ['ema9', 'EMA 9'],
                        ['ema21', 'EMA 21'],
                        ['vwap', 'VWAP'],
                        ['sma20', 'SMA 20'],
                        ['levels', 'S1/P/R1'],
                        ['vol', 'Vol'],
                        ['rsi', 'RSI 14'],
                      ] as [keyof IndicatorToggles, string][]).map(([k, lbl]) => (
                        <button
                          key={k}
                          type="button"
                          className={`btn ${indicators[k] ? 'active' : ''}`}
                          style={{ padding: '4px 9px', fontSize: 11 }}
                          onClick={() => setIndicators((p) => ({ ...p, [k]: !p[k] }))}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>

                  <PriceChart
                    data={candlesData}
                    chartType={chartType}
                    indicators={indicators}
                    currency={currency}
                    inrRate={inrRate}
                    theme={theme}
                  />
                </div>

                {/* Paper Trade Ticket */}
                <aside className="card card-pad stack-md">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <h2 className="card-title">Paper Order Ticket</h2>
                    <span className="pill pill-accent">Paper Only</span>
                  </div>

                  <div className="seg" style={{ width: '100%' }}>
                    <button type="button" style={{ flex: 1, padding: '8px 0' }} className={orderSide === 'buy' ? 'active-up' : ''} onClick={() => setOrderSide('buy')}>Buy</button>
                    <button type="button" style={{ flex: 1, padding: '8px 0' }} className={orderSide === 'sell' ? 'active-down' : ''} onClick={() => setOrderSide('sell')}>Sell</button>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
                    <span style={{ color: 'var(--muted)' }}>Order Type</span>
                    <div className="seg">
                      <button type="button" className={orderType === 'market' ? 'active' : ''} onClick={() => setOrderType('market')}>Market</button>
                      <button
                        type="button"
                        className={orderType === 'limit' ? 'active' : ''}
                        onClick={() => {
                          setOrderType('limit');
                          if (!orderLimitPrice && activeScan) {
                            setOrderLimitPrice((activeScan.price_usd * (currency === 'INR' ? inrRate : 1)).toFixed(2));
                          }
                        }}
                      >
                        Limit
                      </button>
                    </div>
                  </div>

                  <form onSubmit={handlePaperSubmit} className="stack-sm">
                    {orderType === 'limit' && (
                      <div className="field">
                        <label htmlFor="ord-lim">Limit Price ({currency})</label>
                        <input id="ord-lim" className="input mono" type="number" step="any" value={orderLimitPrice} onChange={(e) => setOrderLimitPrice(e.target.value)} />
                      </div>
                    )}

                    <div className="field">
                      <label htmlFor="ord-amt">Order Value ({currency})</label>
                      <input id="ord-amt" className="input mono" type="number" step="any" value={orderAmountUsd} onChange={(e) => setOrderAmountUsd(e.target.value)} />
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 }}>
                      {[0.25, 0.5, 0.75, 1].map((pct) => (
                        <button
                          key={pct}
                          type="button"
                          className="btn"
                          style={{ padding: '5px 0', fontSize: 11 }}
                          onClick={() => {
                            const fx = currency === 'INR' ? inrRate : 1;
                            if (orderSide === 'buy') {
                              const avail = ((paper?.cash_usd || 0) / 1.001) * pct;
                              setOrderAmountUsd((avail * fx).toFixed(2));
                            } else {
                              const val = (activeHolding?.qty || 0) * (activeScan?.price_usd || 0) * pct;
                              setOrderAmountUsd((val * fx).toFixed(2));
                            }
                          }}
                        >
                          {pct === 1 ? 'Max' : `${pct * 100}%`}
                        </button>
                      ))}
                    </div>

                    <div className="metric-box stack-sm" style={{ fontSize: 12 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span style={{ color: 'var(--muted)' }}>Available</span>
                        <span className="mono">
                          {orderSide === 'buy'
                            ? fmtMoney(paper?.cash_usd || 0, currency, inrRate)
                            : `${fmtQty(activeHolding?.qty || 0, activeSymbol)} ${activeSymbol}`}
                        </span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span style={{ color: 'var(--muted)' }}>Est. Qty</span>
                        <span className="mono">
                          {activeScan
                            ? `${fmtQty(((parseFloat(orderAmountUsd) || 0) / (currency === 'INR' ? inrRate : 1)) / activeScan.price_usd, activeSymbol)} ${activeSymbol}`
                            : '—'}
                        </span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span style={{ color: 'var(--muted)' }}>Est. Fee (0.10%)</span>
                        <span className="mono">
                          {fmtMoney(((parseFloat(orderAmountUsd) || 0) / (currency === 'INR' ? inrRate : 1)) * 0.001, currency, inrRate)}
                        </span>
                      </div>
                    </div>

                    <button type="submit" disabled={orderBusy} className={`btn ${orderSide === 'buy' ? 'btn-up' : 'btn-down'}`} style={{ width: '100%', padding: '10px 0', fontSize: 13 }}>
                      {orderBusy ? 'Executing…' : `${orderType === 'limit' ? 'Place Limit ' : ''}${orderSide === 'buy' ? 'Buy' : 'Sell'} ${activeSymbol}`}
                    </button>
                  </form>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, paddingTop: 6, borderTop: '1px solid var(--border)' }}>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => { setPlanSym(activeSymbol); setTab('desk'); void runPlan(activeSymbol); }}
                    >
                      Plan &amp; Size
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => {
                        if (activeScan) {
                          setTmSeedPlan({
                            created_at: String(Date.now()), paper: true, symbol: activeSymbol, yahoo: activeScan.yahoo,
                            name: activeScan.name, unit: activeScan.unit, side: 'long', interval,
                            entry: activeScan.price_usd, stop: activeScan.price_usd - activeScan.sl_1_5_atr,
                            target: activeScan.price_usd + activeScan.sl_1_5_atr * 2,
                            risk_per_unit: activeScan.sl_1_5_atr, stop_pct: 0, atr14: activeScan.atr14,
                            target_r: 2, net_rr: 1, qty: 0, limiter: 'max_loss', notional_usd: 0,
                            est_roundtrip_fee_usd: 0, max_loss_usd: 0, target_gain_usd: 0,
                            inr_rate: inrRate, verdict: 'PASS', blocks: [], warnings: [],
                          });
                        }
                        setTab('timemachine');
                      }}
                    >
                      Time Machine
                    </button>
                  </div>
                </aside>
              </div>

              {/* Core 4 Market Overview Table */}
              <div className="card">
                <div className="card-header">
                  <div>
                    <h2 className="card-title">Core 4 Live Market Overview</h2>
                    <p className="card-sub">Keyless feeds from public-apis/public-apis (Binance Vision, Gold-API, Frankfurter) + Yahoo fallback · TF {interval} · 1 USD = ₹{inrRate.toFixed(2)}</p>
                  </div>
                </div>
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Asset</th>
                        <th className="num">Live Price</th>
                        <th className="num">Change %</th>
                        <th className="center">EMA 9/21</th>
                        <th className="num">vs VWAP</th>
                        <th className="num">RSI 14</th>
                        <th className="num">1.5× ATR</th>
                        <th className="center">Bias</th>
                        <th className="center">Trend</th>
                        <th className="num">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(scanData?.results || []).map((item) => {
                        const meta = ASSET_META[item.symbol] || { label: item.name, color: '#64748b', short: item.symbol };
                        return (
                          <tr
                            key={item.symbol}
                            className={item.symbol === activeSymbol ? 'row-active' : ''}
                            style={{ cursor: 'pointer' }}
                            onClick={() => setActiveSymbol(item.symbol)}
                          >
                            <td>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                <span className="coin-dot" style={{ background: meta.color, width: 24, height: 24 }}>{meta.short}</span>
                                <div>
                                  <div style={{ fontWeight: 700 }}>{item.symbol}</div>
                                  <div style={{ fontSize: 11, color: 'var(--muted)' }}>{item.yahoo}</div>
                                </div>
                              </div>
                            </td>
                            <td className="num mono" style={{ fontWeight: 600 }}>{fmtMoney(item.price_usd, currency, inrRate)}</td>
                            <td className="num mono" style={{ color: item.change_pct >= 0 ? 'var(--up)' : 'var(--down)', fontWeight: 600 }}>{fmtPct(item.change_pct)}</td>
                            <td className="center"><span className={item.ema_cross === 'BULL' ? 'pill pill-up' : 'pill pill-down'}>{item.ema_cross}</span></td>
                            <td className="num mono" style={{ color: item.vs_vwap_pct >= 0 ? 'var(--up)' : 'var(--down)' }}>{fmtPct(item.vs_vwap_pct)}</td>
                            <td className="num mono">{item.rsi14.toFixed(1)}</td>
                            <td className="num mono">{fmtMoney(item.sl_1_5_atr, currency, inrRate)}</td>
                            <td className="center"><span className={biasPillClass(item.bias)}>{item.bias}</span></td>
                            <td className="center"><Sparkline points={item.spark} positive={item.change_pct >= 0} /></td>
                            <td className="num">
                              <button
                                type="button"
                                className="btn"
                                style={{ padding: '4px 10px' }}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setPlanSym(item.symbol);
                                  setTab('desk');
                                  void runPlan(item.symbol);
                                }}
                              >
                                Plan
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {tab === 'desk' && (
            <div className="stack-lg">
              {/* Session Header */}
              {scanData && (
                <div className="card card-pad" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <h2 className="card-title">IST Trading Session</h2>
                      <span className="pill pill-accent">{scanData.session.session}</span>
                      {scanData.session.weekend && <span className="pill pill-warn">Weekend (Crypto 24/7 · GC=F paused)</span>}
                    </div>
                    <p className="card-sub">{scanData.session.note}</p>
                  </div>
                  <div className="mono" style={{ fontWeight: 700, fontSize: 16 }}>{istTime || scanData.session.ist_time}</div>
                </div>
              )}

              {/* Scanner Cards */}
              <div className="scanner-grid">
                {(scanData?.results || []).map((item) => {
                  const meta = ASSET_META[item.symbol] || { label: item.name, color: '#64748b', short: item.symbol };
                  return (
                    <div key={item.symbol} className="card card-pad stack-sm" style={{ height: '100%' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                          <span className="coin-dot" style={{ background: meta.color }}>{meta.short}</span>
                          <div>
                            <div style={{ fontWeight: 700 }}>{item.symbol}</div>
                            <div className="mono" style={{ fontSize: 12, color: 'var(--muted)' }}>{fmtMoney(item.price_usd, currency, inrRate)}</div>
                          </div>
                        </div>
                        <span className={biasPillClass(item.bias)}>{item.bias}</span>
                      </div>

                      <div className="form-grid-2" style={{ fontSize: 12, paddingTop: 6, borderTop: '1px solid var(--border)' }}>
                        <div><div style={{ color: 'var(--muted)' }}>EMA 9/21</div><strong style={{ color: item.ema_cross === 'BULL' ? 'var(--up)' : 'var(--down)' }}>{item.ema_cross}</strong></div>
                        <div><div style={{ color: 'var(--muted)' }}>vs VWAP</div><strong className="mono" style={{ color: item.vs_vwap_pct >= 0 ? 'var(--up)' : 'var(--down)' }}>{fmtPct(item.vs_vwap_pct)}</strong></div>
                        <div><div style={{ color: 'var(--muted)' }}>S1 / R1</div><div className="mono">{fmtMoney(item.support_s1, currency, inrRate, { decimals: 0 })} / {fmtMoney(item.resist_r1, currency, inrRate, { decimals: 0 })}</div></div>
                        <div><div style={{ color: 'var(--muted)' }}>RSI / 1.5×ATR</div><div className="mono">{item.rsi14.toFixed(0)} · {fmtMoney(item.sl_1_5_atr, currency, inrRate)}</div></div>
                      </div>

                      <p style={{ fontSize: 12, color: 'var(--muted)', margin: 0 }}>{item.setup_note}</p>

                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, paddingTop: 6, marginTop: 'auto' }}>
                        <button type="button" className="btn" onClick={() => { setActiveSymbol(item.symbol); setTab('markets'); }}>Chart</button>
                        <button
                          type="button"
                          className="btn btn-primary"
                          onClick={() => {
                            const s = item.bias === 'BEARISH' ? 'short' : 'long';
                            setPlanSym(item.symbol);
                            setPlanSide(s);
                            void runPlan(item.symbol, s, planStop, planTarget, planRiskPct);
                          }}
                        >
                          Build Plan
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Planner + Pre-Trade Checklist */}
              <div className="planner-grid">
                <div className="card">
                  <div className="card-header">
                    <div>
                      <h2 className="card-title">Exit Planner, Fractional Sizer &amp; Risk Gate</h2>
                      <p className="card-sub">Powered by <span className="mono">core4_trader/plan.py</span> via <span className="mono">/api/plan</span></p>
                    </div>
                    <button type="button" className="btn btn-primary" disabled={planLoading} onClick={() => void runPlan()}>
                      {planLoading ? 'Calculating…' : 'Calculate & Check'}
                    </button>
                  </div>
                  <div className="card-pad stack-md">
                    <div className="form-grid-3">
                      <div className="field">
                        <label htmlFor="pl-sym">Asset</label>
                        <select id="pl-sym" className="select" value={planSym} onChange={(e) => setPlanSym(e.target.value as CoreSymbol)}>
                          <option value="BTC">BTC</option>
                          <option value="ETH">ETH</option>
                          <option value="XAU">XAU (Gold)</option>
                          <option value="PAXG">PAXG (24/7 Gold)</option>
                          <option value="SOL">SOL</option>
                        </select>
                      </div>
                      <div className="field">
                        <label>Direction</label>
                        <div className="seg" style={{ width: '100%' }}>
                          <button type="button" style={{ flex: 1 }} className={planSide === 'long' ? 'active-up' : ''} onClick={() => setPlanSide('long')}>Long</button>
                          <button type="button" style={{ flex: 1 }} className={planSide === 'short' ? 'active-down' : ''} onClick={() => setPlanSide('short')}>Short</button>
                        </div>
                      </div>
                      <div className="field">
                        <label htmlFor="pl-risk">Risk % per Trade</label>
                        <input id="pl-risk" className="input mono" type="number" step="0.1" value={planRiskPct} onChange={(e) => setPlanRiskPct(e.target.value)} />
                      </div>
                      <div className="field">
                        <label htmlFor="pl-stop">Stop Spec (atr:1.5, pct:1, price:X)</label>
                        <input id="pl-stop" className="input mono" value={planStop} onChange={(e) => setPlanStop(e.target.value)} />
                      </div>
                      <div className="field">
                        <label htmlFor="pl-tgt">Target Spec (2R, 1.5R, price:X)</label>
                        <input id="pl-tgt" className="input mono" value={planTarget} onChange={(e) => setPlanTarget(e.target.value)} />
                      </div>
                      <div className="field" style={{ justifyContent: 'flex-end' }}>
                        <button type="button" className="btn" onClick={() => { setPlanStop('atr:2.5'); setPlanTarget('2R'); void runPlan(planSym, planSide, 'atr:2.5', '2R', planRiskPct); }}>
                          Wider 2.5× ATR Stop
                        </button>
                      </div>
                    </div>

                    {planResult && (
                      <div className="stack-md">
                        <div className={planResult.verdict === 'PASS' ? 'verdict-banner verdict-pass' : 'verdict-banner verdict-block'}>
                          <div>
                            <div style={{ fontWeight: 700 }}>
                              {planResult.verdict} — {planResult.side.toUpperCase()} {fmtQty(planResult.qty, planResult.symbol)} {planResult.unit}
                            </div>
                            <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                              Limited by <span className="mono">{planResult.limiter}</span> · Notional {fmtMoney(planResult.notional_usd, currency, inrRate)}
                            </div>
                          </div>
                          <button
                            type="button"
                            className="btn btn-primary"
                            onClick={() => {
                              setTmSeedPlan(planResult);
                              setTab('timemachine');
                            }}
                          >
                            Replay in Time Machine →
                          </button>
                        </div>

                        <div className="stat-row-4">
                          <div className="metric-box">
                            <div className="metric-label">Entry / Stop</div>
                            <div className="metric-val mono" style={{ fontSize: 14 }}>{fmtMoney(planResult.entry, currency, inrRate)}</div>
                            <div className="metric-sub mono">SL {fmtMoney(planResult.stop, currency, inrRate)} ({planResult.stop_pct}%)</div>
                          </div>
                          <div className="metric-box">
                            <div className="metric-label">Take-Profit</div>
                            <div className="metric-val mono" style={{ fontSize: 14, color: 'var(--up)' }}>{fmtMoney(planResult.target, currency, inrRate)}</div>
                            <div className="metric-sub mono">1:{planResult.target_r} gross · 1:{planResult.net_rr} net</div>
                          </div>
                          <div className="metric-box">
                            <div className="metric-label">Max Loss (incl. fees)</div>
                            <div className="metric-val mono" style={{ fontSize: 14, color: 'var(--down)' }}>-{fmtMoney(planResult.max_loss_usd, currency, inrRate)}</div>
                            <div className="metric-sub mono">Est. fees: {fmtMoney(planResult.est_roundtrip_fee_usd, currency, inrRate)}</div>
                          </div>
                          <div className="metric-box">
                            <div className="metric-label">Target Gain (net)</div>
                            <div className="metric-val mono" style={{ fontSize: 14, color: 'var(--up)' }}>+{fmtMoney(planResult.target_gain_usd, currency, inrRate)}</div>
                            <div className="metric-sub mono">Paper simulation</div>
                          </div>
                        </div>

                        {(planResult.blocks.length > 0 || planResult.warnings.length > 0) && (
                          <div className="stack-sm" style={{ fontSize: 12 }}>
                            {planResult.blocks.map((b, i) => <div key={i} className="pill pill-down" style={{ borderRadius: 8, padding: '6px 10px' }}>BLOCK: {b}</div>)}
                            {planResult.warnings.map((w, i) => <div key={i} className="pill pill-warn" style={{ borderRadius: 8, padding: '6px 10px' }}>WARN: {w}</div>)}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Pre-Trade Checklist */}
                <div className="card card-pad stack-md">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <h2 className="card-title">Pre-Trade Checklist</h2>
                    <span className="pill pill-accent mono">
                      {CHECKLIST_ITEMS.filter((c) => checklist[c.id]).length}/{CHECKLIST_ITEMS.length}
                    </span>
                  </div>
                  <div className="stack-sm">
                    {CHECKLIST_ITEMS.map((c) => (
                      <label key={c.id} className="metric-box" style={{ display: 'flex', gap: 10, alignItems: 'flex-start', cursor: 'pointer', fontSize: 12 }}>
                        <input
                          type="checkbox"
                          checked={!!checklist[c.id]}
                          onChange={(e) => setChecklist((p) => ({ ...p, [c.id]: e.target.checked }))}
                          style={{ marginTop: 2 }}
                        />
                        <span style={{ textDecoration: checklist[c.id] ? 'line-through' : 'none', color: checklist[c.id] ? 'var(--muted)' : 'var(--fg)' }}>
                          {c.label}
                        </span>
                      </label>
                    ))}
                  </div>
                  <button type="button" className="btn" onClick={() => setChecklist({})}>Reset Checklist</button>
                </div>
              </div>

              {/* 24/7 Entry Timer */}
              <div className="card">
                <div className="card-header">
                  <div>
                    <h2 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <Crosshair size={16} color="var(--accent)" />
                      24/7 Entry Timer (Closed-Candle Trigger)
                    </h2>
                    <p className="card-sub">
                      Checks the latest <strong>completed</strong> {interval} bar (<span className="mono">bars[-2]</span>) — ignores intrabar wicks via <span className="mono">/api/entry-check</span>
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={entryLoading}
                    onClick={() => void runEntryCheck()}
                  >
                    {entryLoading ? 'Checking…' : 'Check Closed Candle'}
                  </button>
                </div>
                <div className="card-pad stack-md">
                  <div className="form-grid-3">
                    <div className="field">
                      <label htmlFor="et-sym">Asset</label>
                      <select
                        id="et-sym"
                        className="select"
                        value={entrySym}
                        onChange={(e) => {
                          const s = e.target.value as CoreSymbol;
                          setEntrySym(s);
                          void runEntryCheck(s, entrySetup, entryLevel);
                        }}
                      >
                        <option value="BTC">BTC</option>
                        <option value="ETH">ETH</option>
                        <option value="XAU">XAU (Gold)</option>
                        <option value="PAXG">PAXG (24/7 Gold)</option>
                        <option value="SOL">SOL</option>
                      </select>
                    </div>
                    <div className="field">
                      <label htmlFor="et-setup">Setup</label>
                      <select
                        id="et-setup"
                        className="select"
                        value={entrySetup}
                        onChange={(e) => {
                          const st = e.target.value as 'breakout' | 'breakdown';
                          setEntrySetup(st);
                          void runEntryCheck(entrySym, st, entryLevel);
                        }}
                      >
                        <option value="breakout">Breakout (Long above range high)</option>
                        <option value="breakdown">Breakdown (Short below range low)</option>
                      </select>
                    </div>
                    <div className="field">
                      <label htmlFor="et-level">Custom Level USD (optional)</label>
                      <input
                        id="et-level"
                        className="input mono"
                        type="number"
                        step="any"
                        placeholder="Auto (20-bar high/low)"
                        value={entryLevel}
                        onChange={(e) => setEntryLevel(e.target.value)}
                      />
                    </div>
                  </div>

                  {entryResult && (
                    <div className="stack-sm">
                      <div className={entryResult.status === 'TRIGGERED' ? 'verdict-banner verdict-pass' : 'metric-box'} style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                          <span className={entryResult.status === 'TRIGGERED' ? 'pill pill-up mono' : 'pill pill-muted mono'}>
                            {entryResult.status}
                          </span>
                          <span style={{ fontWeight: 600, fontSize: 13 }}>{entryResult.reason}</span>
                          {entryResult.wick_only && (
                            <span className="pill pill-warn">Wick Only — No Close Beyond Level</span>
                          )}
                        </div>
                        <span className="mono" style={{ fontSize: 12, color: 'var(--muted)' }}>
                          Closed {entryResult.last_closed_ist}
                        </span>
                      </div>

                      <div className="stat-row-4">
                        <div className="metric-box">
                          <div className="metric-label">Trigger Level</div>
                          <div className="metric-val mono" style={{ fontSize: 14 }}>{fmtMoney(entryResult.level, currency, inrRate)}</div>
                          <div className="metric-sub mono">Range {fmtMoney(entryResult.range_low, currency, inrRate, { decimals: 0 })} – {fmtMoney(entryResult.range_high, currency, inrRate, { decimals: 0 })}</div>
                        </div>
                        <div className="metric-box">
                          <div className="metric-label">Last Closed Close</div>
                          <div className="metric-val mono" style={{ fontSize: 14 }}>{fmtMoney(entryResult.last_closed_price, currency, inrRate)}</div>
                          <div className="metric-sub mono">H {fmtMoney(entryResult.last_closed_high, currency, inrRate, { decimals: 0 })} · L {fmtMoney(entryResult.last_closed_low, currency, inrRate, { decimals: 0 })}</div>
                        </div>
                        <div className="metric-box">
                          <div className="metric-label">Live Forming Spot</div>
                          <div className="metric-val mono" style={{ fontSize: 14 }}>{fmtMoney(entryResult.live_spot, currency, inrRate)}</div>
                          <div className="metric-sub">{entryResult.side.toUpperCase()} · {entryResult.interval}</div>
                        </div>
                        <div className="metric-box">
                          <div className="metric-label">Volume Ratio</div>
                          <div className="metric-val mono" style={{ fontSize: 14, color: entryResult.vol_ratio >= 1.2 ? 'var(--up)' : 'var(--fg)' }}>
                            {entryResult.vol_ratio.toFixed(2)}×
                          </div>
                          <div className="metric-sub">vs 20-bar avg volume</div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {tab === 'trend' && (
            <TrendTaxView
              currency={currency}
              inrRate={inrRate}
              onOpenChart={(s) => {
                setActiveSymbol(s);
                setTab('markets');
              }}
              notify={notify}
            />
          )}

          {tab === 'news' && <NewsView notify={notify} />}

          {tab === 'timemachine' && (
            <TimeMachineView
              activeSymbol={activeSymbol}
              currency={currency}
              inrRate={inrRate}
              theme={theme}
              seedPlan={tmSeedPlan}
              notify={notify}
            />
          )}

          {tab === 'portfolio' && (
            <PortfolioAlertsView
              paper={paper}
              prices={prices}
              alerts={alerts}
              currency={currency}
              inrRate={inrRate}
              theme={theme}
              onRefresh={refreshPortfolioAndAlerts}
              onSelectTrade={(sym, side) => {
                setActiveSymbol(sym);
                setOrderSide(side);
                setTab('markets');
              }}
              notify={notify}
            />
          )}

          {tab === 'settings' && (
            <SettingsView config={config} onSaved={setConfig} notify={notify} />
          )}
        </div>
      </main>

      <footer className="footer">
        <div className="container" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 }}>
          <span>Live keyless data via public-apis/public-apis (507k+ ★): Binance Vision, CoinGecko, Gold-API, Frankfurter, PipAtlas, Mempool.space &amp; Alternative.me (+ Yahoo fallback). Paper mode only — not financial advice.</span>
          <span>Adapted from Jakeschincariol/day-trader-skill (MIT)</span>
        </div>
      </footer>

      {/* Toasts */}
      <div className="toast-stack" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className="toast">
            <span style={{ color: t.tone === 'up' ? 'var(--up)' : t.tone === 'down' ? 'var(--down)' : t.tone === 'warn' ? 'var(--warn)' : 'var(--fg)' }}>
              {t.msg}
            </span>
            <button
              type="button"
              style={{ border: 0, background: 'transparent', color: 'var(--muted)', cursor: 'pointer', padding: 0 }}
              onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
              aria-label="Dismiss"
            >
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
