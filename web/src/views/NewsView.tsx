import { useCallback, useEffect, useState } from 'react';
import { Calendar, ExternalLink, Globe, Newspaper, RefreshCw } from 'lucide-react';
import { api } from '../api';
import type { NewsItem, PublicPulseResponse } from '../api';
import { ASSET_META, fmtPct } from '../format';

const SYMBOLS = ['ALL', 'BTC', 'ETH', 'XAU', 'PAXG', 'SOL'];
const TAGS = ['all', 'macro', 'capital', 'risk', 'mining'];

export function NewsView({ notify }: { notify: (msg: string, tone?: 'up' | 'down' | 'warn' | 'info') => void }) {
  const [sym, setSym] = useState('ALL');
  const [tag, setTag] = useState('all');
  const [items, setItems] = useState<NewsItem[]>([]);
  const [pulse, setPulse] = useState<PublicPulseResponse | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async (s = sym) => {
    setLoading(true);
    try {
      const [res, pl] = await Promise.all([api.news(s), api.publicPulse()]);
      setItems(res.items);
      setPulse(pl);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Failed to load news', 'down');
    } finally {
      setLoading(false);
    }
  }, [sym, notify]);

  useEffect(() => {
    void load(sym);
  }, [sym, load]);

  const filtered = tag === 'all' ? items : items.filter((it) => it.tags.includes(tag));

  return (
    <div className="stack-lg">
      {/* Public APIs Pulse (public-apis/public-apis · 507k+ stars) */}
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Globe size={16} color="var(--accent)" />
              Public APIs Pulse &amp; Macro Calendar
              <span className="pill pill-accent mono">public-apis · 507k+ ★</span>
            </h2>
            <p className="card-sub">
              Keyless live feeds from <a href="https://github.com/public-apis/public-apis" target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent)' }}>public-apis/public-apis</a>:
              {' '}{pulse?.sources.join(' · ') || 'Alternative.me · Mempool.space · Gold-API · Frankfurter · CoinGecko · PipAtlas'}
            </p>
          </div>
          <span className="mono" style={{ fontSize: 11, color: 'var(--muted)' }}>{pulse?.updated_ist || 'Loading…'}</span>
        </div>
        <div className="card-pad stack-md">
          <div className="stat-row-4">
            <div className="metric-box">
              <div className="metric-label">Crypto Fear &amp; Greed</div>
              <div className="metric-val mono" style={{ color: pulse?.fear_greed && pulse.fear_greed.value <= 25 ? 'var(--down)' : pulse?.fear_greed && pulse.fear_greed.value >= 75 ? 'var(--up)' : 'var(--fg)' }}>
                {pulse?.fear_greed ? `${pulse.fear_greed.value} / 100` : '—'}
              </div>
              <div className="metric-sub">{pulse?.fear_greed?.label || 'Alternative.me'}</div>
            </div>
            <div className="metric-box">
              <div className="metric-label">BTC Mempool Fee</div>
              <div className="metric-val mono">
                {pulse?.mempool_fees ? `${pulse.mempool_fees.fastest} sat/vB` : '—'}
              </div>
              <div className="metric-sub">
                {pulse?.mempool_fees ? `30m: ${pulse.mempool_fees.half_hour} · Econ: ${pulse.mempool_fees.economy}` : 'Mempool.space'}
              </div>
            </div>
            <div className="metric-box">
              <div className="metric-label">Spot Gold XAU (Live)</div>
              <div className="metric-val mono">
                {pulse?.gold_spot ? `$${pulse.gold_spot.price_usd.toLocaleString('en-US', { minimumFractionDigits: 2 })}` : '—'}
              </div>
              <div className="metric-sub">Gold-API · 0-lag spot</div>
            </div>
            <div className="metric-box">
              <div className="metric-label">USD / INR (ECB Ref)</div>
              <div className="metric-val mono">
                {pulse?.fx_frankfurter ? `₹${pulse.fx_frankfurter.rate.toFixed(2)}` : '—'}
              </div>
              <div className="metric-sub">Frankfurter · {pulse?.fx_frankfurter?.date || 'ECB'}</div>
            </div>
          </div>

          {pulse && Object.keys(pulse.coingecko).length > 0 && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', fontSize: 12 }}>
              <span style={{ color: 'var(--muted)', fontWeight: 600 }}>CoinGecko INR Cross-Check:</span>
              {(['BTC', 'ETH', 'PAXG', 'SOL'] as const).map((s) => {
                const row = pulse.coingecko[s];
                if (!row) return null;
                return (
                  <span key={s} className="pill pill-muted mono">
                    {s} ₹{Math.round(row.inr).toLocaleString('en-IN')} ({fmtPct(row.change_24h)})
                  </span>
                );
              })}
            </div>
          )}

          {pulse && pulse.calendar.length > 0 && (
            <div className="stack-sm">
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600, color: 'var(--muted)' }}>
                <Calendar size={13} /> Upcoming Macro Calendar (PipAtlas / ForexFactory)
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 8 }}>
                {pulse.calendar.slice(0, 6).map((ev, i) => (
                  <a
                    key={`${ev.name}-${i}`}
                    href={ev.url || '#'}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="metric-box"
                    style={{ textDecoration: 'none', color: 'var(--fg)', display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                      <span className={`pill ${ev.impact === 'High' ? 'pill-down' : ev.impact === 'Medium' ? 'pill-warn' : 'pill-muted'}`}>
                        {ev.currency} · {ev.impact}
                      </span>
                      <span className="mono" style={{ fontSize: 11, color: 'var(--muted)' }}>{ev.date_ist}</span>
                    </div>
                    <div style={{ fontWeight: 600 }}>{ev.name}</div>
                    {(ev.forecast || ev.previous) && (
                      <div className="mono" style={{ fontSize: 11, color: 'var(--muted)' }}>
                        Fcst {ev.forecast || '—'} · Prev {ev.previous || '—'}
                      </div>
                    )}
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Newspaper size={16} color="var(--accent)" />
              News Monitor (Yahoo Finance RSS)
            </h2>
            <p className="card-sub">Live breaking headlines tagged for macro, capital flows, risk events, and mining — verify stories before trading.</p>
          </div>
          <button type="button" className="btn" disabled={loading} onClick={() => void load(sym)}>
            <RefreshCw size={13} className={loading ? 'spin' : ''} /> Refresh
          </button>
        </div>

        <div className="chart-toolbar">
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {SYMBOLS.map((s) => (
              <button key={s} type="button" className={`btn ${sym === s ? 'active' : ''}`} style={{ padding: '4px 10px' }} onClick={() => setSym(s)}>
                {s === 'ALL' ? 'All Core 4' : s}
              </button>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {TAGS.map((t) => (
              <button key={t} type="button" className={`btn ${tag === t ? 'active' : ''}`} style={{ padding: '4px 9px', fontSize: 11, textTransform: 'capitalize' }} onClick={() => setTag(t)}>
                {t}
              </button>
            ))}
          </div>
        </div>

        <div className="card-pad stack-sm">
          {loading && items.length === 0 ? (
            <div className="empty-state">Fetching breaking headlines…</div>
          ) : filtered.length === 0 ? (
            <div className="empty-state">No headlines match this filter.</div>
          ) : filtered.map((it, idx) => {
            const meta = ASSET_META[it.symbol];
            return (
              <a
                key={`${it.link}-${idx}`}
                href={it.link}
                target="_blank"
                rel="noopener noreferrer"
                className="metric-box"
                style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, textDecoration: 'none', color: 'var(--fg)' }}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontWeight: 600, fontSize: 13, lineHeight: 1.35 }}>{it.title}</div>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginTop: 6 }}>
                    <span className="pill" style={{ background: meta ? `${meta.color}26` : 'var(--accent-soft)', color: meta?.color || 'var(--accent)' }}>
                      {it.symbol}
                    </span>
                    <span className="mono" style={{ fontSize: 11, color: 'var(--muted)' }}>{it.pub_ist}</span>
                    {it.tags.map((tg) => (
                      <span key={tg} className={`pill ${tg === 'risk' ? 'pill-down' : tg === 'macro' ? 'pill-info' : tg === 'capital' ? 'pill-up' : 'pill-muted'}`}>
                        {tg}
                      </span>
                    ))}
                  </div>
                </div>
                <ExternalLink size={14} color="var(--muted)" style={{ flex: 'none', marginTop: 3 }} />
              </a>
            );
          })}
        </div>
      </div>
    </div>
  );
}
