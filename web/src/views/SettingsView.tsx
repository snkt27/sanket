import { useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { api } from '../api';
import type { ConfigData } from '../api';

interface Props {
  config: ConfigData | null;
  onSaved: (cfg: ConfigData) => void;
  notify: (msg: string, tone?: 'up' | 'down' | 'warn' | 'info') => void;
}

export function SettingsView({ config, onSaved, notify }: Props) {
  const [form, setForm] = useState<ConfigData | null>(config);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setForm(config);
  }, [config]);

  if (!form) return <div className="card card-pad empty-state">Loading risk configuration…</div>;

  const setNum = (k: keyof ConfigData, val: string) => {
    setForm((prev) => (prev ? { ...prev, [k]: parseFloat(val) || 0 } : prev));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const updated = await api.saveConfig(form);
      onSaved(updated);
      notify('Saved risk guardrails to trader/config.json', 'up');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Save failed', 'down');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSave} className="stack-lg" style={{ maxWidth: 820 }}>
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <ShieldCheck size={16} color="var(--up)" /> Risk Guardrails &amp; Config
            </h2>
            <p className="card-sub">Changes write directly to <span className="mono">trader/config.json</span> and apply to both the web UI and Python CLI.</p>
          </div>
          <span className="pill pill-up">Paper Mode Locked</span>
        </div>

        <div className="card-pad stack-md">
          <div className="form-grid-3">
            <div className="field">
              <label htmlFor="cfg-budget">Trading Budget (USD)</label>
              <input id="cfg-budget" className="input mono" type="number" value={form.budget} onChange={(e) => setNum('budget', e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="cfg-riskpct">Max Risk per Trade (%)</label>
              <input id="cfg-riskpct" className="input mono" type="number" step="0.1" value={form.max_risk_pct} onChange={(e) => setNum('max_risk_pct', e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="cfg-maxloss">Max Loss per Trade (USD)</label>
              <input id="cfg-maxloss" className="input mono" type="number" value={form.max_loss_per_trade_usd} onChange={(e) => setNum('max_loss_per_trade_usd', e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="cfg-daily">Max Daily Loss (USD)</label>
              <input id="cfg-daily" className="input mono" type="number" value={form.max_daily_loss_usd} onChange={(e) => setNum('max_daily_loss_usd', e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="cfg-minrr">Minimum Reward:Risk</label>
              <input id="cfg-minrr" className="input mono" type="number" step="0.1" value={form.min_reward_risk} onChange={(e) => setNum('min_reward_risk', e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="cfg-fee">Spot Fee Rate (0.001 = 0.10%)</label>
              <input id="cfg-fee" className="input mono" type="number" step="0.0001" value={form.fee_rate} onChange={(e) => setNum('fee_rate', e.target.value)} />
            </div>
          </div>

          <div className="form-grid-2" style={{ paddingTop: 6, borderTop: '1px solid var(--border)' }}>
            {[
              ['allow_crypto', 'Allow Crypto (BTC, ETH, SOL, PAXG)'],
              ['allow_futures', 'Allow Gold Futures (GC=F)'],
              ['allow_short', 'Allow Short Setups in Planner'],
              ['fractional', 'Enable Fractional Sizing'],
              ['market_24h', '24/7 Continuous Session Check'],
            ].map(([key, label]) => (
              <label key={key} style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13, cursor: 'pointer', padding: '6px 0' }}>
                <input
                  type="checkbox"
                  checked={Boolean(form[key as keyof ConfigData])}
                  onChange={(e) => setForm((prev) => (prev ? { ...prev, [key]: e.target.checked } : prev))}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, paddingTop: 10, borderTop: '1px solid var(--border)' }}>
            <span style={{ fontSize: 12, color: 'var(--muted)' }}>
              India Tax Note: Crypto &amp; tokenized gold (PAXG) gains are taxed as VDAs (flat 30% + applicable 1% TDS, no loss set-off).
            </span>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saving…' : 'Save Risk Guardrails'}
            </button>
          </div>
        </div>
      </div>
    </form>
  );
}
