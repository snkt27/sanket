export type Currency = 'USD' | 'INR';
export type CoreSymbol = 'BTC' | 'ETH' | 'XAU' | 'PAXG' | 'SOL';

export interface ScanItem {
  symbol: CoreSymbol;
  yahoo: string;
  name: string;
  kind: string;
  unit: string;
  price_usd: number;
  prev_close_usd: number;
  change_pct: number;
  ema9: number;
  ema21: number;
  ema_cross: 'BULL' | 'BEAR';
  vwap: number;
  vs_vwap_pct: number;
  rsi14: number;
  atr14: number;
  sl_1_5_atr: number;
  range_high: number;
  range_low: number;
  support_s1: number;
  pivot: number;
  resist_r1: number;
  bias: 'BULLISH' | 'BEARISH' | 'OVERBOUGHT' | 'OVERSOLD' | 'RANGE';
  setup_note: string;
  bars_count: number;
  lag_minutes?: number;
  last_bar_utc: string;
  spark: number[];
}

export interface SessionInfo {
  ist_time: string;
  session: string;
  note: string;
  weekend: boolean;
}

export interface ScanResponse {
  generated_at: string;
  session: SessionInfo;
  interval: string;
  inr_rate: number;
  results: ScanItem[];
  errors: { symbol: string; error: string }[];
}

export interface Bar {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export interface CandlesResponse {
  asset: {
    symbol: CoreSymbol;
    yahoo: string;
    name: string;
    kind: string;
    unit: string;
    decimals: number;
    qty_decimals: number;
  };
  interval: string;
  inr_rate: number;
  analysis: ScanItem;
  bars: Bar[];
  indicators: {
    ema9: (number | null)[];
    ema21: (number | null)[];
    sma20: (number | null)[];
    vwap: (number | null)[];
    rsi14: (number | null)[];
  };
}

export interface TradePlan {
  created_at: string;
  paper: boolean;
  symbol: CoreSymbol;
  yahoo: string;
  name: string;
  unit: string;
  side: 'long' | 'short';
  interval: string;
  entry: number;
  stop: number;
  target: number;
  risk_per_unit: number;
  stop_pct: number;
  atr14: number;
  target_r: number;
  net_rr: number;
  qty: number;
  limiter: string;
  notional_usd: number;
  est_roundtrip_fee_usd: number;
  max_loss_usd: number;
  target_gain_usd: number;
  inr_rate: number;
  verdict: 'PASS' | 'BLOCK';
  blocks: string[];
  warnings: string[];
}

export interface TimeMachineResult {
  symbol: CoreSymbol;
  yahoo: string;
  side: 'long' | 'short';
  interval: string;
  range: string;
  horizon_hours: number;
  entry: number;
  stop: number;
  target: number;
  simulation: {
    replays: number;
    seed: number;
    horizon_bars: number;
    pool_size: number;
    target_r: number;
    target_pct: number;
    stop_pct: number;
    neither_pct: number;
    green_pct: number;
    decided_win_pct: number;
    breakeven_pct: number;
    expected_r: number;
    price_p05: number;
    price_p50: number;
    price_p95: number;
    verdict: string;
  };
  history_check: {
    samples: number;
    wins: number;
    losses: number;
    open_at_horizon: number;
  };
  fan: { step: number; p05: number; p25: number; p50: number; p75: number; p95: number }[];
  histogram: { low: number; high: number; count: number }[];
}

export interface AlertItem {
  id: string;
  symbol: string;
  condition: 'above' | 'below';
  target: number;
  note: string;
  triggered: boolean;
  created_at: string;
  triggered_at?: string;
  triggered_price?: number;
}

export interface PaperState {
  cash_usd: number;
  initial_equity_usd: number;
  realized_pnl_usd: number;
  total_fees_usd: number;
  holdings: Record<string, { qty: number; avg_cost_usd: number }>;
  open_orders: { id: string; symbol: string; side: 'buy' | 'sell'; limit_price_usd: number; qty: number; created_at: number }[];
  history: {
    id: string; ts: number; symbol: string; side: 'buy' | 'sell'; type: string;
    qty: number; fill_price_usd: number; fee_usd: number; realized_pnl_usd: number; total_usd: number;
  }[];
  equity_curve: { ts: number; value_usd: number }[];
}

export interface ConfigData {
  budget: number;
  cash_buffer_pct: number;
  max_position_pct: number;
  max_order_usd: number;
  min_order_usd: number;
  max_loss_per_trade_usd: number;
  max_daily_loss_usd: number;
  max_risk_pct: number;
  min_reward_risk: number;
  fee_rate: number;
  inr_rate: number;
  inr_rate_override?: number | null;
  live_inr_rate?: number;
  allow_short: boolean;
  allow_crypto: boolean;
  allow_futures: boolean;
  fractional: boolean;
  market_24h: boolean;
  paper: boolean;
}

async function req<T>(url: string, opts?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: opts?.body ? { 'Content-Type': 'application/json' } : undefined,
    ...opts,
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    throw new Error(`HTTP ${res.status}: ${text.slice(0, 120) || res.statusText}`);
  }
  if (!res.ok) {
    const errMsg = (data && typeof data === 'object' && 'error' in data) ? String((data as { error: unknown }).error) : `HTTP ${res.status}`;
    throw new Error(errMsg);
  }
  return data as T;
}

function toQuery(params: Record<string, unknown>): string {
  const sp = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') sp.set(k, String(v));
  });
  return sp.toString();
}

export const api = {
  scan: (interval: string) => req<ScanResponse>(`/api/scan?interval=${encodeURIComponent(interval)}`),
  candles: (symbol: string, interval: string) => req<CandlesResponse>(`/api/candles?symbol=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(interval)}`),
  plan: (body: Record<string, unknown>) => req<{ plan: TradePlan; order: Record<string, unknown> }>(`/api/plan?${toQuery(body)}`),
  timeMachine: (body: Record<string, unknown>) => req<TimeMachineResult>(`/api/timemachine?${toQuery(body)}`),
  alerts: () => req<{ alerts: AlertItem[] }>('/api/alerts'),
  addAlert: (body: { symbol: string; condition: 'above' | 'below'; target: number; note: string }) => req<{ alert: AlertItem; alerts: AlertItem[] }>('/api/alerts', { method: 'POST', body: JSON.stringify(body) }),
  deleteAlert: (id: string) => req<{ alerts: AlertItem[] }>(`/api/alerts/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  checkAlerts: () => req<{ hits: AlertItem[]; alerts: AlertItem[]; prices: Record<string, number> }>('/api/alerts/check', { method: 'POST', body: '{}' }),
  portfolio: () => req<{ state: PaperState; prices: Record<string, number>; inr_rate: number }>('/api/portfolio'),
  paperOrder: (body: { symbol: string; side: 'buy' | 'sell'; type: 'market' | 'limit'; qty: number; limit_price?: number }) => req<{ state: PaperState; prices: Record<string, number> }>('/api/paper-order', { method: 'POST', body: JSON.stringify(body) }),
  cancelPaperOrder: (id: string) => req<{ state: PaperState }>(`/api/paper-orders/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  resetPaper: (mode: 'seeded' | 'fresh') => req<{ state: PaperState; prices: Record<string, number> }>('/api/paper-reset', { method: 'POST', body: JSON.stringify({ mode }) }),
  config: () => req<ConfigData>('/api/config'),
  saveConfig: (body: Partial<ConfigData>) => req<ConfigData>('/api/config', { method: 'POST', body: JSON.stringify(body) }),
  news: (symbol = 'ALL') => req<NewsResponse>(`/api/news?symbol=${encodeURIComponent(symbol)}`),
  publicPulse: () => req<PublicPulseResponse>('/api/public-pulse'),
  trendShield: (bufferPct = 1.0) => req<TrendShieldResponse>(`/api/trend-shield?buffer_pct=${encodeURIComponent(String(bufferPct))}`),
  entryCheck: (params: { symbol: string; interval: string; setup: string; level?: string }) => req<EntryCheckResponse>(`/api/entry-check?${toQuery(params)}`),
};

export interface CalendarEvent {
  name: string;
  currency: string;
  impact: string;
  date_ist: string;
  mins_away: number | null;
  forecast: string;
  previous: string;
  url: string;
}

export interface PublicPulseResponse {
  catalog_repo: string;
  catalog_stars: number;
  updated_ist: string;
  fear_greed: { value: number; label: string } | null;
  mempool_fees: { fastest: number; half_hour: number; economy: number } | null;
  gold_spot: { price_usd: number; updated_at: string } | null;
  fx_frankfurter: { rate: number; date: string } | null;
  coingecko: Record<string, { usd: number; inr: number; change_24h: number }>;
  calendar: CalendarEvent[];
  sources: string[];
}

export interface NewsItem {
  symbol: string;
  yahoo: string;
  title: string;
  link: string;
  ts: number;
  pub_ist: string;
  tags: string[];
  source: string;
}

export interface NewsResponse {
  symbol: string;
  count: number;
  items: NewsItem[];
}

export interface TrendSignal {
  symbol: CoreSymbol;
  yahoo: string;
  name: string;
  price_usd: number;
  default_sma_period: number;
  default_sma: number;
  sma50: number | null;
  sma100: number | null;
  sma200: number | null;
  buffer_pct: number;
  trigger_long: number;
  trigger_cash: number;
  dist_to_trigger_pct: number;
  signal: 'LONG' | 'CASH' | 'BUFFER';
  is_vda: boolean;
  backtest: {
    five_yr_pre: string;
    five_yr_post: string;
    max_dd: string;
    bh_dd: string;
  };
}

export interface TrendShieldResponse {
  buffer_pct: number;
  inr_rate: number;
  signals: TrendSignal[];
}

export interface EntryCheckResponse {
  symbol: CoreSymbol;
  yahoo: string;
  interval: string;
  setup: string;
  side: 'long' | 'short';
  status: 'TRIGGERED' | 'WAITING';
  wick_only: boolean;
  level: number;
  range_high: number;
  range_low: number;
  last_closed_price: number;
  last_closed_high: number;
  last_closed_low: number;
  last_closed_ist: string;
  live_spot: number;
  vol_ratio: number;
  reason: string;
}
