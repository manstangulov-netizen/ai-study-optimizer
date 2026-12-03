import { useState } from 'react';
import { cx } from './ui';

/** Single-series vertical bar chart with hover tooltip and value labels on non-zero bars. */
export function BarChart({ data, height = 160, ariaLabel, format = (v: number) => String(v), highlightLast = true }:
  { data: { label: string; sub?: string; value: number }[]; height?: number; ariaLabel: string; format?: (v: number) => string; highlightLast?: boolean }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...data.map((d) => d.value));
  const W = 100 / data.length;
  const plotH = height - 34;
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1];
  return (
    <div className="chart" style={{ height }} role="img" aria-label={ariaLabel}>
      <svg width="100%" height={height} preserveAspectRatio="none" aria-hidden>
        {ticks.map((tk) => {
          const y = 14 + plotH - (tk / top) * plotH;
          return <line key={tk} x1="0" x2="100%" y1={y} y2={y} className="grid-line" />;
        })}
      </svg>
      <div className="bars" style={{ height: plotH, top: 14 }}>
        {data.map((d, i) => {
          const h = (d.value / top) * plotH;
          return (
            <div key={i} className="bar-col" style={{ width: `${W}%` }} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}
              onFocus={() => setHover(i)} onBlur={() => setHover(null)} tabIndex={0} aria-label={`${d.label}: ${format(d.value)}`}>
              {d.value > 0 && <span className="bar-value" style={{ bottom: h + 4 }}>{format(d.value)}</span>}
              <div className={cx('bar', highlightLast && i === data.length - 1 && 'bar-current', hover === i && 'bar-hover')} style={{ height: Math.max(d.value > 0 ? 3 : 0, h) }} />
              {hover === i && (
                <div className="tooltip" style={{ bottom: h + 26 }}>
                  <b>{format(d.value)}</b>
                  <span>{d.sub || d.label}</span>
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div className="bar-labels">
        {data.map((d, i) => <span key={i} style={{ width: `${W}%` }} className={cx(highlightLast && i === data.length - 1 && 'current')}>{d.label}</span>)}
      </div>
    </div>
  );
}

function niceTicks(max: number) {
  const step = max <= 4 ? 1 : max <= 10 ? 2 : max <= 50 ? 10 : max <= 120 ? 30 : max <= 300 ? 60 : Math.ceil(max / 4 / 60) * 60;
  const out = [0];
  for (let v = step; v < max + step; v += step) out.push(v);
  return out;
}

/** Line chart (single series) with crosshair tooltip. */
export function LineChart({ data, height = 150, ariaLabel, format = (v: number) => String(v) }:
  { data: { label: string; sub?: string; value: number }[]; height?: number; ariaLabel: string; format?: (v: number) => string }) {
  const [hover, setHover] = useState<number | null>(null);
  const top = niceTicks(Math.max(1, ...data.map((d) => d.value))).slice(-1)[0];
  const W = 600, H = height - 26, padX = 14, padY = 12;
  const x = (i: number) => padX + (i * (W - padX * 2)) / Math.max(1, data.length - 1);
  const y = (v: number) => padY + (H - padY * 2) * (1 - v / top);
  const path = data.map((d, i) => `${i ? 'L' : 'M'}${x(i)},${y(d.value)}`).join(' ');
  const area = `${path} L${x(data.length - 1)},${y(0)} L${x(0)},${y(0)} Z`;
  return (
    <div className="chart line-chart" style={{ height }} role="img" aria-label={ariaLabel}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} preserveAspectRatio="none"
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
          const rel = ((e.clientX - r.left) / r.width) * W;
          let best = 0;
          data.forEach((_, i) => { if (Math.abs(x(i) - rel) < Math.abs(x(best) - rel)) best = i; });
          setHover(best);
        }}>
        <defs>
          <linearGradient id="lc-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--accent)" stopOpacity="0.22" />
            <stop offset="1" stopColor="var(--accent)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <line x1={padX} x2={W - padX} y1={y(0)} y2={y(0)} className="grid-line" vectorEffect="non-scaling-stroke" />
        <line x1={padX} x2={W - padX} y1={y(top)} y2={y(top)} className="grid-line" vectorEffect="non-scaling-stroke" />
        <path d={area} fill="url(#lc-fill)" />
        <path d={path} fill="none" stroke="var(--accent)" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
        {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={padY} y2={y(0)} className="crosshair" vectorEffect="non-scaling-stroke" />}
      </svg>
      {data.map((d, i) => (
        <span key={i} className={cx('dot', hover === i && 'dot-active')} style={{ left: `${(x(i) / W) * 100}%`, top: y(d.value) }} aria-hidden />
      ))}
      {hover !== null && (
        <div className="tooltip" style={{ left: `${(x(hover) / W) * 100}%`, top: Math.max(0, y(data[hover].value) - 52) }}>
          <b>{format(data[hover].value)}</b>
          <span>{data[hover].sub || data[hover].label}</span>
        </div>
      )}
      <span className="y-max" aria-hidden>{format(top)}</span>
      <div className="line-labels">
        {data.map((d, i) => <span key={i} style={{ left: `${(x(i) / W) * 100}%` }}>{i % 2 === data.length % 2 ? '' : d.label}</span>)}
      </div>
    </div>
  );
}

export function ProgressRing({ value, size = 92, stroke = 9, label }: { value: number; size?: number; stroke?: number; label?: string }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(100, value));
  return (
    <div className="ring" style={{ width: size, height: size }} role="img" aria-label={label || `${v}%`}>
      <svg width={size} height={size}>
        <defs>
          <linearGradient id="ring-g" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#8B5CF6" />
            <stop offset="1" stopColor="#3B82F6" />
          </linearGradient>
        </defs>
        <circle cx={size / 2} cy={size / 2} r={r} className="ring-track" strokeWidth={stroke} fill="none" />
        <circle cx={size / 2} cy={size / 2} r={r} stroke="url(#ring-g)" strokeWidth={stroke} fill="none" strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c * (1 - v / 100)} transform={`rotate(-90 ${size / 2} ${size / 2})`} style={{ transition: 'stroke-dashoffset .6s ease' }} />
      </svg>
      <span className="ring-value">{v}%</span>
    </div>
  );
}

/** Horizontal part-to-whole bar: completed (accent) + remaining (neutral track), with numbers printed. */
export function SplitBar({ done, total }: { done: number; total: number }) {
  const pct = total ? (done / total) * 100 : 0;
  return (
    <div className="split-bar" aria-hidden>
      <div className="split-done" style={{ width: `${pct}%` }} />
      {pct > 0 && pct < 100 && <div className="split-gap" />}
      <div className="split-rest" style={{ flex: 1 }} />
    </div>
  );
}
