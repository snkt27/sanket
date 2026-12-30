import { useEffect, useRef } from 'react';
import type { Currency, TimeMachineResult } from '../api';

function cssVar(name: string, fallback: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

export function FanChart({ result, currency, inrRate, theme }: { result: TimeMachineResult; currency: Currency; inrRate: number; theme: 'dark' | 'light' }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const draw = () => {
      const wrap = wrapRef.current;
      const canvas = canvasRef.current;
      if (!wrap || !canvas || result.fan.length < 2) return;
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

      const fx = currency === 'INR' ? inrRate : 1;
      const sym = currency === 'INR' ? '₹' : '$';
      const loc = currency === 'INR' ? 'en-IN' : 'en-US';
      const c = {
        muted: cssVar('--muted', '#8b97ae'),
        border: cssVar('--border', '#222b3d'),
        accent: cssVar('--accent', '#d99a26'),
        up: cssVar('--up', '#10b981'),
        down: cssVar('--down', '#ef4444'),
        info: cssVar('--info', '#38bdf8'),
      };

      const padL = 12;
      const padR = w < 480 ? 68 : 82;
      const padT = 18;
      const padB = 26;
      const plotW = w - padL - padR;
      const plotH = h - padT - padB;

      const fan = result.fan;
      let yMin = Math.min(result.stop, result.target, ...fan.map((p) => p.p05));
      let yMax = Math.max(result.stop, result.target, ...fan.map((p) => p.p95));
      const pad = (yMax - yMin) * 0.1 || yMax * 0.01;
      yMin -= pad;
      yMax += pad;

      const xAt = (i: number) => padL + (i / (fan.length - 1)) * plotW;
      const yAt = (v: number) => padT + (1 - (v - yMin) / (yMax - yMin)) * plotH;

      ctx.font = '11px "JetBrains Mono", monospace';
      ctx.textBaseline = 'middle';

      for (let i = 0; i <= 4; i++) {
        const val = yMin + (i / 4) * (yMax - yMin);
        const y = Math.round(yAt(val)) + 0.5;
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
        ctx.fillText(sym + (disp >= 1000 ? disp.toLocaleString(loc, { maximumFractionDigits: 0 }) : disp.toFixed(2)), w - padR + 7, y);
      }

      // p05 - p95 band
      ctx.save();
      ctx.beginPath();
      fan.forEach((p, i) => (i === 0 ? ctx.moveTo(xAt(i), yAt(p.p95)) : ctx.lineTo(xAt(i), yAt(p.p95))));
      for (let i = fan.length - 1; i >= 0; i--) ctx.lineTo(xAt(i), yAt(fan[i].p05));
      ctx.closePath();
      ctx.fillStyle = c.info;
      ctx.globalAlpha = 0.13;
      ctx.fill();
      ctx.restore();

      // p25 - p75 band
      ctx.save();
      ctx.beginPath();
      fan.forEach((p, i) => (i === 0 ? ctx.moveTo(xAt(i), yAt(p.p75)) : ctx.lineTo(xAt(i), yAt(p.p75))));
      for (let i = fan.length - 1; i >= 0; i--) ctx.lineTo(xAt(i), yAt(fan[i].p25));
      ctx.closePath();
      ctx.fillStyle = c.info;
      ctx.globalAlpha = 0.24;
      ctx.fill();
      ctx.restore();

      // Horizontal Target / Entry / Stop lines
      const lines: [number, string, string][] = [
        [result.target, 'TARGET', c.up],
        [result.entry, 'ENTRY', c.accent],
        [result.stop, 'STOP', c.down],
      ];
      lines.forEach(([val, lbl, col]) => {
        const y = yAt(val);
        ctx.save();
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = col;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(padL, y);
        ctx.lineTo(w - padR, y);
        ctx.stroke();
        ctx.fillStyle = col;
        ctx.textAlign = 'left';
        ctx.fillText(lbl, padL + 4, y - 9);
        ctx.restore();
      });

      // Median p50 line
      ctx.strokeStyle = c.info;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      fan.forEach((p, i) => (i === 0 ? ctx.moveTo(xAt(i), yAt(p.p50)) : ctx.lineTo(xAt(i), yAt(p.p50))));
      ctx.stroke();

      // X axis
      ctx.fillStyle = c.muted;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText('Now', padL + 16, h - padB + 8);
      ctx.fillText(`${(result.horizon_hours / 2).toFixed(1)}h`, padL + plotW / 2, h - padB + 8);
      ctx.fillText(`+${result.horizon_hours}h`, w - padR - 18, h - padB + 8);
    };

    draw();
    const ro = new ResizeObserver(draw);
    if (wrapRef.current) ro.observe(wrapRef.current);
    return () => ro.disconnect();
  }, [result, currency, inrRate, theme]);

  return (
    <div ref={wrapRef} style={{ width: '100%', height: 290 }}>
      <canvas ref={canvasRef} style={{ width: '100%', height: '100%', display: 'block' }} />
    </div>
  );
}

export function HistogramChart({ result, currency, inrRate, theme }: { result: TimeMachineResult; currency: Currency; inrRate: number; theme: 'dark' | 'light' }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const draw = () => {
      const wrap = wrapRef.current;
      const canvas = canvasRef.current;
      if (!wrap || !canvas || result.histogram.length === 0) return;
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

      const bins = result.histogram;
      const maxCount = Math.max(...bins.map((b) => b.count), 1);
      const padL = 10, padR = 10, padT = 14, padB = 26;
      const plotW = w - padL - padR;
      const plotH = h - padT - padB;
      const bw = plotW / bins.length;
      const fx = currency === 'INR' ? inrRate : 1;
      const sym = currency === 'INR' ? '₹' : '$';
      const up = cssVar('--up', '#10b981');
      const down = cssVar('--down', '#ef4444');
      const muted = cssVar('--muted', '#8b97ae');

      bins.forEach((b, i) => {
        const mid = (b.low + b.high) / 2;
        const isWin = result.side === 'long' ? mid >= result.entry : mid <= result.entry;
        const bh = (b.count / maxCount) * plotH;
        ctx.fillStyle = isWin ? up : down;
        ctx.globalAlpha = 0.78;
        ctx.fillRect(padL + i * bw + 2, padT + plotH - bh, Math.max(2, bw - 4), bh);
      });
      ctx.globalAlpha = 1;
      ctx.font = '11px "JetBrains Mono", monospace';
      ctx.fillStyle = muted;
      ctx.textBaseline = 'top';
      ctx.textAlign = 'left';
      ctx.fillText(sym + Math.round(bins[0].low * fx).toLocaleString(), padL, h - padB + 8);
      ctx.textAlign = 'right';
      ctx.fillText(sym + Math.round(bins[bins.length - 1].high * fx).toLocaleString(), w - padR, h - padB + 8);
    };

    draw();
    const ro = new ResizeObserver(draw);
    if (wrapRef.current) ro.observe(wrapRef.current);
    return () => ro.disconnect();
  }, [result, currency, inrRate, theme]);

  return (
    <div ref={wrapRef} style={{ width: '100%', height: 170 }}>
      <canvas ref={canvasRef} style={{ width: '100%', height: '100%', display: 'block' }} />
    </div>
  );
}
