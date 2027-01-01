import type { Currency } from './api';

export const ASSET_META: Record<string, { label: string; color: string; short: string }> = {
  BTC:  { label: 'Bitcoin',       color: '#d97706', short: 'BTC' },
  ETH:  { label: 'Ethereum',      color: '#4f46e5', short: 'ETH' },
  XAU:  { label: 'Gold (GC=F)',   color: '#b7791f', short: 'Au'  },
  PAXG: { label: 'PAX Gold 24/7', color: '#ca8a04', short: 'PG'  },
  SOL:  { label: 'Solana',        color: '#0d9488', short: 'SOL' },
};

export function fmtMoney(usd: number, currency: Currency, inrRate: number, opts?: { signed?: boolean; decimals?: number }): string {
  const val = usd * (currency === 'INR' ? inrRate : 1);
  const abs = Math.abs(val);
  const dec = opts?.decimals ?? 2;
  const formatted = new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: dec,
    maximumFractionDigits: dec,
  }).format(abs);
  if (opts?.signed) {
    if (val > 0.004) return `+${formatted}`;
    if (val < -0.004) return `-${formatted}`;
    return formatted;
  }
  return val < 0 ? `-${formatted}` : formatted;
}

export function fmtCompact(usd: number, currency: Currency, inrRate: number): string {
  const val = usd * (currency === 'INR' ? inrRate : 1);
  if (currency === 'INR') {
    if (val >= 1e7) return `₹${(val / 1e7).toFixed(2)} Cr`;
    if (val >= 1e5) return `₹${(val / 1e5).toFixed(2)} L`;
    return fmtMoney(usd, currency, inrRate, { decimals: 0 });
  }
  if (val >= 1e9) return `$${(val / 1e9).toFixed(2)}B`;
  if (val >= 1e6) return `$${(val / 1e6).toFixed(2)}M`;
  return fmtMoney(usd, currency, inrRate, { decimals: 0 });
}

export function fmtPct(p: number): string {
  return `${p >= 0 ? '+' : ''}${p.toFixed(2)}%`;
}

export function fmtQty(q: number, symbol: string): string {
  const max = symbol === 'BTC' ? 6 : symbol === 'ETH' ? 5 : symbol === 'SOL' ? 3 : 4;
  return new Intl.NumberFormat('en-US', { minimumFractionDigits: 0, maximumFractionDigits: max }).format(q);
}

export function biasPillClass(bias: string): string {
  if (bias === 'BULLISH') return 'pill pill-up';
  if (bias === 'BEARISH') return 'pill pill-down';
  if (bias === 'OVERBOUGHT' || bias === 'OVERSOLD') return 'pill pill-warn';
  return 'pill pill-muted';
}

export function fmtBarTime(tsSec: number, interval: string): string {
  const d = new Date(tsSec * 1000);
  if (interval === '1d' || interval === '1D') {
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }
  return d.toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}
