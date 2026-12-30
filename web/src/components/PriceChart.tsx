import { useEffect, useRef, useState } from 'react';
import type { CandlesResponse, Currency } from '../api';
import { fmtBarTime, fmtMoney } from '../format';

export interface IndicatorToggles {
  ema9: boolean;
  ema21: boolean;
  vwap: boolean;
  sma20: boolean;
  vol: boolean;
  rsi: boolean;
  levels: boolean;
}

interface Props {
  data: CandlesResponse | null;
  chartType: 'candles' | 'line';
  indicators: IndicatorToggles;
  currency: Currency;
  inrRate: number;
  theme: 'dark' | 'light';
}

function cssVar(name: string, fallback: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

export function PriceChart({ data, chartType, indicators, currency, inrRate, theme }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const layoutRef = useRef<{ padL: number; stepX: number; n: number } | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number>(-1);

  useEffect(() => {
    setHoverIdx(-1);
  }, [data?.asset.symbol, data?.interval]);

  useEffect(() => {
    const draw = () => {
      const canvas = canvasRef.current;
      const wrap = wrapRef.current;
      if (!canvas || !wrap || !data || data.bars.length === 0) return;

      const rect = wrap.getBoundingClientRect();
      if (rect.width < 20 || rect.height < 20) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.floor(rect.width);
      const h = Math.floor(rect.height);
      if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
        canvas.width = w * dpr;
        canvas.height = h * dpr;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const bars = data.bars;
      const n = bars.length;
      const ind = data.indicators;
      const fx = currency === 'INR' ? inrRate : 1;
      const sym = currency === 'INR' ? '₹' : '$';
      const loc = currency === 'INR' ? 'en-IN' : 'en-US';

      const c = {
        fg: cssVar('--fg', '#e9edf5'),
        muted: cssVar('--muted', '#8b97ae'),
        border: cssVar('--border', '#222b3d'),
        up: cssVar('--up', '#10b981'),
        down: cssVar('--down', '#ef4444'),
        accent: cssVar('--accent', '#d99a26'),
        ema9: cssVar('--c-ema9', '#f59e0b'),
        ema21: cssVar('--c-ema21', '#38bdf8'),
        vwap: cssVar('--c-vwap', '#e879f9'),
        sma20: cssVar('--c-sma20', '#94a3b8'),
        rsi: cssVar('--c-rsi', '#2dd4bf'),
      };

      const padL = 10;
      const padR = w < 500 ? 68 : 84;
      const padT = 16;
      const padB = 26;
      const showRsi = indicators.rsi;
      const rsiH = showRsi ? Math.min(86, Math.floor(h * 0.22)) : 0;
      const gap = showRsi ? 18 : 0;
      const plotW = w - padL - padR;
      const priceH = h - padT - padB - rsiH - gap;
      const priceBottom = padT + priceH;
      const rsiTop = priceBottom + gap;
      const rsiBottom = rsiTop + rsiH;

      const stepX = plotW / n;
      const barW = Math.max(2, Math.min(10, stepX * 0.65));
      layoutRef.current = { padL, stepX, n };

      let pMin = Infinity;
      let pMax = -Infinity;
      for (let i = 0; i < n; i++) {
        pMin = Math.min(pMin, bars[i].l);
        pMax = Math.max(pMax, bars[i].h);
        if (indicators.ema9 && ind.ema9[i] != null) { pMin = Math.min(pMin, ind.ema9[i]!); pMax = Math.max(pMax, ind.ema9[i]!); }
        if (indicators.ema21 && ind.ema21[i] != null) { pMin = Math.min(pMin, ind.ema21[i]!); pMax = Math.max(pMax, ind.ema21[i]!); }
        if (indicators.vwap && ind.vwap[i] != null) { pMin = Math.min(pMin, ind.vwap[i]!); pMax = Math.max(pMax, ind.vwap[i]!); }
        if (indicators.sma20 && ind.sma20[i] != null) { pMin = Math.min(pMin, ind.sma20[i]!); pMax = Math.max(pMax, ind.sma20[i]!); }
      }
      if (indicators.levels) {
        pMin = Math.min(pMin, data.analysis.support_s1);
        pMax = Math.max(pMax, data.analysis.resist_r1);
      }
      const pad = (pMax - pMin) * 0.07 || pMax * 0.02;
      pMin -= pad;
      pMax += pad;

      const yPrice = (v: number) => padT + (1 - (v - pMin) / (pMax - pMin)) * priceH;
      const xAt = (i: number) => padL + (i + 0.5) * stepX;

      ctx.font = '11px "JetBrains Mono", monospace';
      ctx.textBaseline = 'middle';

      // Grid & Right Axis
      for (let i = 0; i <= 5; i++) {
        const val = pMin + (i / 5) * (pMax - pMin);
        const y = Math.round(yPrice(val)) + 0.5;
        ctx.save();
        ctx.strokeStyle = c.border;
        ctx.globalAlpha = 0.7;
        ctx.beginPath();
        ctx.moveTo(padL, y);
        ctx.lineTo(w - padR, y);
        ctx.stroke();
        ctx.restore();

        ctx.fillStyle = c.muted;
        ctx.textAlign = 'left';
        const disp = val * fx;
        const lbl = disp >= 1000 ? disp.toLocaleString(loc, { maximumFractionDigits: 0 }) : disp.toFixed(2);
        ctx.fillText(sym + lbl, w - padR + 7, y);
      }

      // S1 / Pivot / R1 levels
      if (indicators.levels) {
        const lvls: [number, string, string][] = [
          [data.analysis.resist_r1, 'R1', c.down],
          [data.analysis.pivot, 'P', c.accent],
          [data.analysis.support_s1, 'S1', c.up],
        ];
        lvls.forEach(([val, name, col]) => {
          const y = yPrice(val);
          if (y < padT || y > priceBottom) return;
          ctx.save();
          ctx.setLineDash([4, 4]);
          ctx.strokeStyle = col;
          ctx.globalAlpha = 0.5;
          ctx.beginPath();
          ctx.moveTo(padL, y);
          ctx.lineTo(w - padR, y);
          ctx.stroke();
          ctx.fillStyle = col;
          ctx.globalAlpha = 0.85;
          ctx.fillText(name, padL + 4, y - 8);
          ctx.restore();
        });
      }

      // Volume bars
      if (indicators.vol) {
        let vMax = 0;
        for (const b of bars) if (b.v > vMax) vMax = b.v;
        const volH = priceH * 0.22;
        if (vMax > 0) {
          for (let i = 0; i < n; i++) {
            const b = bars[i];
            const bh = (b.v / vMax) * volH;
            ctx.save();
            ctx.fillStyle = b.c >= b.o ? c.up : c.down;
            ctx.globalAlpha = 0.22;
            ctx.fillRect(xAt(i) - barW / 2, priceBottom - bh, barW, bh);
            ctx.restore();
          }
        }
      }

      // Candles or Line
      if (chartType === 'candles') {
        for (let i = 0; i < n; i++) {
          const b = bars[i];
          const cx = xAt(i);
          const col = b.c >= b.o ? c.up : c.down;
          ctx.strokeStyle = col;
          ctx.lineWidth = 1.15;
          ctx.beginPath();
          ctx.moveTo(cx, yPrice(b.h));
          ctx.lineTo(cx, yPrice(b.l));
          ctx.stroke();
          const top = yPrice(Math.max(b.o, b.c));
          const bot = yPrice(Math.min(b.o, b.c));
          ctx.fillStyle = col;
          ctx.fillRect(cx - barW / 2, top, barW, Math.max(1.5, bot - top));
        }
      } else {
        ctx.save();
        ctx.beginPath();
        bars.forEach((b, i) => (i === 0 ? ctx.moveTo(xAt(i), yPrice(b.c)) : ctx.lineTo(xAt(i), yPrice(b.c))));
        ctx.lineTo(xAt(n - 1), priceBottom);
        ctx.lineTo(xAt(0), priceBottom);
        ctx.closePath();
        ctx.fillStyle = c.accent;
        ctx.globalAlpha = 0.14;
        ctx.fill();
        ctx.restore();

        ctx.strokeStyle = c.accent;
        ctx.lineWidth = 2;
        ctx.beginPath();
        bars.forEach((b, i) => (i === 0 ? ctx.moveTo(xAt(i), yPrice(b.c)) : ctx.lineTo(xAt(i), yPrice(b.c))));
        ctx.stroke();
      }

      const drawLine = (arr: (number | null)[], col: string, width = 1.5, dash: number[] = []) => {
        ctx.save();
        ctx.strokeStyle = col;
        ctx.lineWidth = width;
        ctx.setLineDash(dash);
        ctx.beginPath();
        let started = false;
        for (let i = 0; i < n; i++) {
          if (arr[i] == null) continue;
          const x = xAt(i);
          const y = yPrice(arr[i]!);
          if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.restore();
      };

      if (indicators.ema9) drawLine(ind.ema9, c.ema9, 1.5);
      if (indicators.ema21) drawLine(ind.ema21, c.ema21, 1.5);
      if (indicators.vwap) drawLine(ind.vwap, c.vwap, 1.5, [5, 3]);
      if (indicators.sma20) drawLine(ind.sma20, c.sma20, 1.3);

      // Live Price Tag
      const spot = data.analysis.price_usd;
      const lastY = Math.max(padT + 8, Math.min(priceBottom - 8, yPrice(spot)));
      const lastUp = bars[n - 1].c >= bars[n - 1].o;
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = lastUp ? c.up : c.down;
      ctx.globalAlpha = 0.7;
      ctx.beginPath();
      ctx.moveTo(padL, lastY);
      ctx.lineTo(w - padR, lastY);
      ctx.stroke();
      ctx.restore();

      const tagH = 20;
      ctx.fillStyle = lastUp ? c.up : c.down;
      ctx.beginPath();
      ctx.roundRect(w - padR + 2, lastY - tagH / 2, padR - 4, tagH, 4);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'left';
      const dispSpot = spot * fx;
      const spotLbl = dispSpot >= 1000 ? dispSpot.toLocaleString(loc, { maximumFractionDigits: 0 }) : dispSpot.toFixed(2);
      ctx.fillText(sym + spotLbl, w - padR + 6, lastY);

      // RSI Sub-Pane
      if (showRsi) {
        const yRsi = (v: number) => rsiTop + (1 - v / 100) * rsiH;
        ctx.strokeStyle = c.border;
        ctx.beginPath();
        ctx.moveTo(padL, rsiTop - 9);
        ctx.lineTo(w - padR, rsiTop - 9);
        ctx.stroke();

        ctx.save();
        ctx.fillStyle = c.rsi;
        ctx.globalAlpha = 0.08;
        ctx.fillRect(padL, yRsi(70), plotW, yRsi(30) - yRsi(70));
        ctx.restore();

        [30, 70].forEach((lvl) => {
          ctx.save();
          ctx.setLineDash([3, 3]);
          ctx.strokeStyle = c.border;
          ctx.beginPath();
          ctx.moveTo(padL, yRsi(lvl));
          ctx.lineTo(w - padR, yRsi(lvl));
          ctx.stroke();
          ctx.restore();
          ctx.fillStyle = c.muted;
          ctx.textAlign = 'left';
          ctx.fillText(String(lvl), w - padR + 7, yRsi(lvl));
        });

        ctx.fillStyle = c.muted;
        ctx.textAlign = 'left';
        ctx.fillText('RSI 14', padL + 4, rsiTop + 9);

        ctx.strokeStyle = c.rsi;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        let started = false;
        for (let i = 0; i < n; i++) {
          if (ind.rsi14[i] == null) continue;
          const x = xAt(i);
          const y = yRsi(ind.rsi14[i]!);
          if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }

      // X-axis IST times
      const ticks = w < 480 ? 4 : 7;
      ctx.fillStyle = c.muted;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      for (let i = 0; i < ticks; i++) {
        const idx = Math.round((i / (ticks - 1)) * (n - 1));
        const x = Math.max(padL + 24, Math.min(w - padR - 24, xAt(idx)));
        ctx.fillText(fmtBarTime(bars[idx].t, data.interval), x, h - padB + 8);
      }

      // Crosshair
      if (hoverIdx >= 0 && hoverIdx < n) {
        const hx = xAt(hoverIdx);
        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = c.muted;
        ctx.globalAlpha = 0.7;
        ctx.beginPath();
        ctx.moveTo(hx, padT);
        ctx.lineTo(hx, showRsi ? rsiBottom : priceBottom);
        ctx.stroke();
        ctx.restore();

        ctx.fillStyle = c.accent;
        ctx.beginPath();
        ctx.arc(hx, yPrice(bars[hoverIdx].c), 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    draw();
    const ro = new ResizeObserver(draw);
    if (wrapRef.current) ro.observe(wrapRef.current);
    return () => ro.disconnect();
  }, [data, chartType, indicators, currency, inrRate, theme, hoverIdx]);

  const idx = data ? (hoverIdx >= 0 && hoverIdx < data.bars.length ? hoverIdx : data.bars.length - 1) : -1;
  const bar = data && idx >= 0 ? data.bars[idx] : null;
  const ema9Val = data && idx >= 0 ? data.indicators.ema9[idx] : null;
  const ema21Val = data && idx >= 0 ? data.indicators.ema21[idx] : null;
  const vwapVal = data && idx >= 0 ? data.indicators.vwap[idx] : null;
  const rsiVal = data && idx >= 0 ? data.indicators.rsi14[idx] : null;

  return (
    <div>
      <div className="chart-legend mono">
        {bar ? (
          <>
            <span>{fmtBarTime(bar.t, data!.interval)} IST</span>
            <span>O <strong style={{ color: 'var(--fg)' }}>{fmtMoney(bar.o, currency, inrRate)}</strong></span>
            <span>H <strong style={{ color: 'var(--fg)' }}>{fmtMoney(bar.h, currency, inrRate)}</strong></span>
            <span>L <strong style={{ color: 'var(--fg)' }}>{fmtMoney(bar.l, currency, inrRate)}</strong></span>
            <span>C <strong style={{ color: bar.c >= bar.o ? 'var(--up)' : 'var(--down)' }}>{fmtMoney(bar.c, currency, inrRate)}</strong></span>
            {indicators.ema9 && ema9Val != null && <span style={{ color: 'var(--c-ema9)' }}>EMA9 {fmtMoney(ema9Val, currency, inrRate)}</span>}
            {indicators.ema21 && ema21Val != null && <span style={{ color: 'var(--c-ema21)' }}>EMA21 {fmtMoney(ema21Val, currency, inrRate)}</span>}
            {indicators.vwap && vwapVal != null && <span style={{ color: 'var(--c-vwap)' }}>VWAP {fmtMoney(vwapVal, currency, inrRate)}</span>}
            {indicators.rsi && rsiVal != null && <span style={{ color: 'var(--c-rsi)' }}>RSI {rsiVal.toFixed(1)}</span>}
          </>
        ) : (
          <span>Loading live bars from Yahoo Finance…</span>
        )}
      </div>
      <div ref={wrapRef} style={{ width: '100%', height: 420, position: 'relative' }}>
        <canvas
          ref={canvasRef}
          style={{ width: '100%', height: '100%', display: 'block', cursor: 'crosshair' }}
          onPointerMove={(e) => {
            if (!layoutRef.current || !wrapRef.current) return;
            const x = e.clientX - wrapRef.current.getBoundingClientRect().left;
            const i = Math.floor((x - layoutRef.current.padL) / layoutRef.current.stepX);
            setHoverIdx(i >= 0 && i < layoutRef.current.n ? i : -1);
          }}
          onPointerLeave={() => setHoverIdx(-1)}
        />
      </div>
    </div>
  );
}
