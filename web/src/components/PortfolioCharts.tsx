import { useEffect, useRef } from 'react';
import type { Currency } from '../api';
import { fmtCompact } from '../format';

function cssVar(name: string, fallback: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

export function AllocationDonut({ slices, equityUsd, currency, inrRate, theme }: {
  slices: { label: string; value: number; color: string }[];
  equityUsd: number;
  currency: Currency;
  inrRate: number;
  theme: 'dark' | 'light';
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const draw = () => {
      const wrap = wrapRef.current;
      const canvas = canvasRef.current;
      if (!wrap || !canvas) return;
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

      const cx = w / 2, cy = h / 2;
      const rOuter = Math.min(w, h) * 0.44;
      const rInner = rOuter * 0.65;
      const total = slices.reduce((s, x) => s + x.value, 0) || 1;
      let start = -Math.PI / 2;
      slices.forEach((sl) => {
        const ang = (sl.value / total) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.arc(cx, cy, rOuter, start, start + ang);
        ctx.closePath();
        ctx.fillStyle = sl.color;
        ctx.fill();
        start += ang;
      });
      ctx.beginPath();
      ctx.arc(cx, cy, rInner, 0, Math.PI * 2);
      ctx.fillStyle = cssVar('--card', '#131926');
      ctx.fill();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = cssVar('--muted', '#8b97ae');
      ctx.font = '11px Inter, sans-serif';
      ctx.fillText('Total Equity', cx, cy - 10);
      ctx.fillStyle = cssVar('--fg', '#e9edf5');
      ctx.font = '700 14px "JetBrains Mono", monospace';
      ctx.fillText(fmtCompact(equityUsd, currency, inrRate), cx, cy + 10);
    };
    draw();
    const ro = new ResizeObserver(draw);
    if (wrapRef.current) ro.observe(wrapRef.current);
    return () => ro.disconnect();
  }, [slices, equityUsd, currency, inrRate, theme]);

  return (
    <div ref={wrapRef} style={{ width: '100%', height: 200 }}>
      <canvas ref={canvasRef} style={{ width: '100%', height: '100%', display: 'block' }} />
    </div>
  );
}

export function EquityCurveChart({ points, baselineUsd, currency, inrRate, theme }: {
  points: { ts: number; value_usd: number }[];
  baselineUsd: number;
  currency: Currency;
  inrRate: number;
  theme: 'dark' | 'light';
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const draw = () => {
      const wrap = wrapRef.current;
      const canvas = canvasRef.current;
      if (!wrap || !canvas || points.length < 2) return;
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

      const vals = points.map((p) => p.value_usd);
      let vMin = Math.min(...vals, baselineUsd);
      let vMax = Math.max(...vals, baselineUsd);
      const spread = (vMax - vMin) * 0.16 || vMax * 0.02;
      vMin -= spread;
      vMax += spread;

      const padL = 10, padR = 76, padT = 16, padB = 20;
      const plotW = w - padL - padR;
      const plotH = h - padT - padB;
      const xAt = (i: number) => padL + (i / (points.length - 1)) * plotW;
      const yAt = (v: number) => padT + (1 - (v - vMin) / (vMax - vMin)) * plotH;

      const lineCol = vals[vals.length - 1] >= baselineUsd ? cssVar('--up', '#10b981') : cssVar('--down', '#ef4444');
      const borderCol = cssVar('--border', '#222b3d');
      const mutedCol = cssVar('--muted', '#8b97ae');

      ctx.font = '11px "JetBrains Mono", monospace';
      ctx.textBaseline = 'middle';
      for (let i = 0; i <= 4; i++) {
        const val = vMin + (i / 4) * (vMax - vMin);
        const y = Math.round(yAt(val)) + 0.5;
        ctx.save();
        ctx.strokeStyle = borderCol;
        ctx.globalAlpha = 0.7;
        ctx.beginPath();
        ctx.moveTo(padL, y);
        ctx.lineTo(w - padR, y);
        ctx.stroke();
        ctx.restore();
        ctx.fillStyle = mutedCol;
        ctx.textAlign = 'left';
        ctx.fillText(fmtCompact(val, currency, inrRate), w - padR + 7, y);
      }

      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = mutedCol;
      ctx.globalAlpha = 0.6;
      ctx.beginPath();
      ctx.moveTo(padL, yAt(baselineUsd));
      ctx.lineTo(w - padR, yAt(baselineUsd));
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.beginPath();
      points.forEach((p, i) => (i === 0 ? ctx.moveTo(xAt(i), yAt(p.value_usd)) : ctx.lineTo(xAt(i), yAt(p.value_usd))));
      ctx.lineTo(xAt(points.length - 1), padT + plotH);
      ctx.lineTo(xAt(0), padT + plotH);
      ctx.closePath();
      ctx.fillStyle = lineCol;
      ctx.globalAlpha = 0.14;
      ctx.fill();
      ctx.restore();

      ctx.strokeStyle = lineCol;
      ctx.lineWidth = 2;
      ctx.beginPath();
      points.forEach((p, i) => (i === 0 ? ctx.moveTo(xAt(i), yAt(p.value_usd)) : ctx.lineTo(xAt(i), yAt(p.value_usd))));
      ctx.stroke();
    };
    draw();
    const ro = new ResizeObserver(draw);
    if (wrapRef.current) ro.observe(wrapRef.current);
    return () => ro.disconnect();
  }, [points, baselineUsd, currency, inrRate, theme]);

  return (
    <div ref={wrapRef} style={{ width: '100%', height: 220 }}>
      <canvas ref={canvasRef} style={{ width: '100%', height: '100%', display: 'block' }} />
    </div>
  );
}
