import { useCallback, useEffect, useState } from 'react';
import { ExternalLink, Newspaper, RefreshCw } from 'lucide-react';
import { api } from '../api';
import type { NewsItem } from '../api';
import { ASSET_META } from '../format';

const SYMBOLS = ['ALL', 'BTC', 'ETH', 'XAU', 'PAXG', 'SOL'];
const TAGS = ['all', 'macro', 'capital', 'risk', 'mining'];

export function NewsView({ notify }: { notify: (msg: string, tone?: 'up' | 'down' | 'warn' | 'info') => void }) {
  const [sym, setSym] = useState('ALL');
  const [tag, setTag] = useState('all');
  const [items, setItems] = useState<NewsItem[]>([]);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async (s = sym) => {
    setLoading(true);
    try {
      const res = await api.news(s);
      setItems(res.items);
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
