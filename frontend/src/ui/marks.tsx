// The Banknote marks, ported from design-packs/banknote-kit.js with the same geometry:
// the engraved bar, the month rosette, the engraved band, the mark, smooth lines, the donut
// and the stacked months. Everything draws from CSS variables, so light and night both work.

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { gbp } from "./money";

const f1 = (v: number) => v.toFixed(1);
const f2 = (v: number) => v.toFixed(2);

/** The width of an element, kept up to date (0 until measured). */
export function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth);
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

// ---- the engraved bar ---------------------------------------------------------

export interface EBarProps {
  budget: number;
  net: number; // spent less money in
  pending?: number;
  upfront?: number; // paid upfront: left out of the pace, so the notch sits after it
  ink: string;
  h?: number;
  /** How far through the month (0–1); draws the today notch. */
  today?: number | null;
  /** A fixed width; otherwise the bar fills its container. */
  w?: number;
  label?: string;
}

/**
 * Engraved lines = spent, hatching = pending, blank paper = left. Spending past the budget runs on
 * past the budget mark in crimson. The notch above is today.
 */
export function EBar(props: EBarProps) {
  const [ref, measured] = useWidth<HTMLDivElement>();
  const w = props.w ?? measured;
  return (
    <div ref={ref} className="ebar" style={{ width: props.w ? props.w : "100%", minWidth: 0 }}>
      {w > 0 && <EBarSvg {...props} w={w} />}
    </div>
  );
}

function waves(x0: number, x1: number, top: number, h: number, col: string, key: string) {
  const per = Math.max(7, h * 0.75);
  const amp = h / 2 - 1.2;
  const out = [];
  for (let k = 0; k < 4; k++) {
    let d = "";
    for (let x = x0; x <= x1 + 0.5; x += 1.5) {
      const y = top + h / 2 + amp * Math.sin((x / per) * 2 * Math.PI + (k * Math.PI) / 2);
      d += (d ? "L" : "M") + f1(x) + " " + f2(y);
    }
    out.push(<path key={key + k} d={d} fill="none" stroke={col} strokeWidth={h > 16 ? 1.1 : 0.9} />);
  }
  return out;
}

function EBarSvg({ w = 200, h = 12, budget, net, pending = 0, ink, upfront = 0, today = null, label }: EBarProps) {
  const id = useId().replace(/:/g, "");
  const spent = Math.max(0, net);
  // A pot with no budget and some spending is all over.
  const sp = budget > 0 ? spent / budget : spent > 0 ? 2 : 0;
  const pe = budget > 0 ? (spent + pending) / budget : sp;
  const showToday = today != null;
  const scale = Math.max(1, sp);
  const X = (f: number) => (f / scale) * w;
  const top = showToday ? 8 : 1;
  const s1 = X(Math.min(sp, 1));
  const W = Math.max(w, X(sp) + 1);
  const parts: React.ReactNode[] = [
    <rect key="track" x={0.5} y={top + 0.5} width={Math.max(0, X(1) - 1)} height={h - 1} fill="none" stroke="var(--track)" strokeWidth={1} rx={1.5} />,
  ];
  if (s1 > 0) {
    parts.push(
      <clipPath key="ca" id={`${id}a`}>
        <rect className="ebar-ink" x={0} y={top} style={{ width: s1 }} height={h} rx={1.5} />
      </clipPath>,
      <g key="ga" clipPath={`url(#${id}a)`}>
        <rect x={0} y={top} width={s1} height={h} fill={ink} opacity={0.16} />
        {waves(0, s1, top, h, ink, "w")}
      </g>
    );
  }
  if (pe > sp && sp < 1) {
    const p1 = X(Math.min(pe, 1));
    let hd = "";
    for (let x = s1 - h; x < p1 + h; x += 3.2) hd += `M${f1(x)} ${top + h}L${f1(x + h)} ${top}`;
    parts.push(
      <clipPath key="cb" id={`${id}b`}>
        <rect x={s1} y={top} width={p1 - s1} height={h} />
      </clipPath>,
      <g key="gb" clipPath={`url(#${id}b)`}>
        <path d={hd} stroke={ink} strokeWidth={0.9} opacity={0.75} />
      </g>,
      <rect key="rb" x={s1} y={top + 0.5} width={Math.max(0, p1 - s1 - 0.5)} height={h - 1} fill="none" stroke={ink} strokeWidth={1} strokeDasharray="2.5 2" />
    );
  }
  if (sp > 1) {
    const o0 = X(1);
    const o1 = Math.max(X(sp), o0 + 5);
    parts.push(
      <clipPath key="cc" id={`${id}c`}>
        <rect x={o0} y={top} width={o1 - o0} height={h} />
      </clipPath>,
      <g key="gc" clipPath={`url(#${id}c)`}>
        <rect x={o0} y={top} width={o1 - o0} height={h} fill="var(--over)" opacity={0.2} />
        {waves(o0, o1, top, h, "var(--over)", "o")}
      </g>,
      <line key="lc" x1={o0} x2={o0} y1={top - 3} y2={top + h + 3} stroke="var(--ink)" strokeWidth={1.5} />
    );
  }
  if (showToday) {
    const up = budget > 0 ? Math.min(upfront / budget, 1) : 0;
    const tf = up + (today as number) * (1 - up);
    const tx = X(tf);
    parts.push(
      <path key="tn" d={`M${f1(tx - 4)} 0 H${f1(tx + 4)} L${f1(tx)} 6 Z`} fill="var(--ink)" />,
      <line key="tl" x1={tx} x2={tx} y1={6} y2={top + h} stroke="var(--ink)" strokeWidth={1} opacity={0.55} />
    );
  }
  const aria =
    label ??
    `${gbp(spent)} spent of ${gbp(budget, { whole: true })}${pending ? `, ${gbp(pending)} pending` : ""}`;
  return (
    <svg width={W} height={top + h + 1} viewBox={`0 0 ${W} ${top + h + 1}`} style={{ display: "block", overflow: "visible" }} role="img" aria-label={aria}>
      {parts}
    </svg>
  );
}

// ---- the month rosette -------------------------------------------------------------

const DRAWN_KEY = "pots.rosetteDrawn";

/**
 * The whole month's budget as one engraved guilloche ring. Same marks as the bar: engraved =
 * spent, dashed = pending, blank = left, crimson outer ring = over, notch = today. Draws itself
 * clockwise from twelve once a session (not with Reduce Motion).
 */
export function Rosette({
  size = 260,
  budget,
  net,
  pending = 0,
  upfront = 0,
  ink = "var(--p1)",
  petals = 30,
  center,
  sub,
  fs,
  today = null,
  label,
}: {
  size?: number;
  budget: number;
  net: number;
  pending?: number;
  upfront?: number;
  ink?: string;
  petals?: number;
  center?: React.ReactNode;
  sub?: string;
  fs?: number;
  today?: number | null;
  label?: string;
}) {
  const [draw] = useState(
    () =>
      typeof window !== "undefined" &&
      !sessionStorage.getItem(DRAWN_KEY) &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
  useEffect(() => {
    sessionStorage.setItem(DRAWN_KEY, "1");
  }, []);
  const c = size / 2;
  const R = c - 5;
  const r0 = R * 0.66;
  const mid = (R + r0) / 2;
  const amp = (R - r0) / 2 - 0.6;
  const used = budget > 0 ? Math.max(0, net) / budget : net > 0 ? 2 : 0;
  const pend = budget > 0 ? (Math.max(0, net) + pending) / budget : used;
  const pt = (r: number, a: number): [number, number] => [c + r * Math.cos(a), c + r * Math.sin(a)];
  const A = (f: number) => -Math.PI / 2 + f * 2 * Math.PI;
  const wave = (f0: number, f1v: number, ph: number) => {
    let d = "";
    const n = Math.max(2, Math.ceil((f1v - f0) * 420));
    for (let i = 0; i <= n; i++) {
      const f = f0 + ((f1v - f0) * i) / n;
      const a = A(f);
      const [x, y] = pt(mid + amp * Math.sin(petals * a + ph), a);
      d += (i ? "L" : "M") + f2(x) + " " + f2(y);
    }
    return d;
  };
  const arc = (r: number, f0: number, f1v: number) => {
    const [x0, y0] = pt(r, A(f0));
    const [x1, y1] = pt(r, A(Math.min(f1v, 0.9999)));
    return `M${f2(x0)} ${f2(y0)} A${r} ${r} 0 ${f1v - f0 > 0.5 ? 1 : 0} 1 ${f2(x1)} ${f2(y1)}`;
  };
  const sw = size > 150 ? 1 : 0.8;
  const phases = [0, Math.PI / 2, Math.PI, Math.PI * 1.5];
  const s1 = Math.min(used, 1);
  const drawStyle = (delay = 0): React.CSSProperties | undefined =>
    draw ? { strokeDasharray: 1, strokeDashoffset: 1, animation: `rz-draw-1 600ms var(--ease) ${delay}ms forwards` } : undefined;
  const f = fs || size * 0.15;
  return (
    <svg
      viewBox={`-8 -8 ${size + 16} ${size + 16}`}
      width={size + 16}
      height={size + 16}
      style={{ display: "block", flex: "none", overflow: "visible", maxWidth: "100%", height: "auto" }}
      role="img"
      aria-label={label}
    >
      {draw && <style>{"@keyframes rz-draw-1{to{stroke-dashoffset:0}}"}</style>}
      {phases.map((ph, i) => (
        <path key={"f" + i} d={wave(0, 1, ph)} fill="none" stroke="var(--faint-ring)" strokeWidth={sw} />
      ))}
      {s1 > 0 &&
        phases.map((ph, i) => (
          <path key={"s" + i} d={wave(0, s1, ph)} pathLength={1} fill="none" stroke={ink} strokeWidth={sw * 1.35} style={drawStyle()} />
        ))}
      {pend > used && used < 1 && (
        <>
          <path d={arc(R + 1.5, used, Math.min(pend, 1))} fill="none" stroke={ink} strokeWidth={1.4} strokeDasharray="3 2.5" />
          <path d={arc(r0 - 1.5, used, Math.min(pend, 1))} fill="none" stroke={ink} strokeWidth={1.4} strokeDasharray="3 2.5" />
        </>
      )}
      {used > 1 && <path d={arc(R + 3.2, 0, Math.min(used - 1, 1))} pathLength={1} fill="none" stroke="var(--over)" strokeWidth={3} style={drawStyle(400)} />}
      <circle cx={c} cy={c} r={r0 - 4} fill="none" stroke="var(--faint-ring)" strokeWidth={0.8} />
      {today != null &&
        (() => {
          const up = budget > 0 ? Math.min(upfront / budget, 1) : 0;
          const tf = up + today * (1 - up);
          const [tx0, ty0] = pt(r0 - 3, A(tf));
          const [tx1, ty1] = pt(R + 4.5, A(tf));
          const [nx, ny] = pt(R + 5, A(tf));
          const nl = pt(R + 11, A(tf - 0.012));
          const nr = pt(R + 11, A(tf + 0.012));
          return (
            <>
              <line x1={tx0} y1={ty0} x2={tx1} y2={ty1} stroke="var(--ink)" strokeWidth={1.4} />
              <path d={`M${nx} ${ny} L${nl[0]} ${nl[1]} L${nr[0]} ${nr[1]} Z`} fill="var(--ink)" />
            </>
          );
        })()}
      {center != null && (
        <text className="rz-c" x={c} y={c + (sub ? f * 0.2 : f * 0.36)} textAnchor="middle" style={{ fontSize: f, ...(used > 1 ? { fill: "var(--over)" } : {}) }}>
          {center}
        </text>
      )}
      {sub && (
        <text className="rz-s" x={c} y={c + f * 0.85} textAnchor="middle" style={{ fontSize: Math.max(9, size * 0.045) }}>
          {sub}
        </text>
      )}
    </svg>
  );
}

// ---- the engraved band and the mark -------------------------------------------------

/** Engraved wave band: behind page titles and across the top of each pot's note. */
export function Band({
  w = 1192,
  h = 130,
  col = "var(--p1)",
  n = 9,
  className = "band",
}: {
  w?: number;
  h?: number;
  col?: string;
  n?: number;
  className?: string;
}) {
  const paths = [];
  for (let k = 0; k < n; k++) {
    let d = "";
    for (let x = 0; x <= w; x += 6) {
      const y = h * 0.5 + Math.sin(x / 38 + k * 0.7) * (h * 0.14 + k * h * 0.017) + Math.sin(x / 151 + k) * h * 0.1;
      d += (x ? "L" : "M") + x + " " + f1(y);
    }
    paths.push(<path key={k} d={d} fill="none" stroke={col} strokeWidth={0.7} />);
  }
  return (
    <svg className={className} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
      {paths}
    </svg>
  );
}

/** The Pots mark: a small guilloche rosette. */
export function Mark({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 30 30" aria-hidden="true">
      {[0, 1, 2, 3, 4, 5].map((k) => {
        let d = "";
        for (let i = 0; i <= 120; i++) {
          const a = (i / 120) * Math.PI * 2;
          const r = 10 + 3.2 * Math.sin(8 * a + (k * Math.PI) / 3);
          d += (i ? "L" : "M") + f2(15 + r * Math.cos(a)) + " " + f2(15 + r * Math.sin(a));
        }
        return <path key={k} d={d} fill="none" stroke="currentColor" strokeWidth={0.7} />;
      })}
    </svg>
  );
}

// ---- lines -----------------------------------------------------------------------------

/** Monotone cubic through the points (Fritsch–Carlson): smooth, and never overshoots. */
export function smoothD(P: [number, number][]): string {
  const n = P.length;
  if (n < 3) return "M" + P.map((p) => p.map(f1).join(" ")).join(" L");
  const dx: number[] = [];
  const m: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    dx[i] = P[i + 1][0] - P[i][0];
    m[i] = (P[i + 1][1] - P[i][1]) / dx[i];
  }
  const t = [m[0]];
  for (let i = 1; i < n - 1; i++) t[i] = m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2;
  t[n - 1] = m[n - 2];
  for (let i = 0; i < n - 1; i++) {
    if (m[i] === 0) {
      t[i] = 0;
      t[i + 1] = 0;
      continue;
    }
    const a = t[i] / m[i];
    const b = t[i + 1] / m[i];
    const s = a * a + b * b;
    if (s > 9) {
      const k = 3 / Math.sqrt(s);
      t[i] = k * a * m[i];
      t[i + 1] = k * b * m[i];
    }
  }
  let d = `M${f1(P[0][0])} ${f1(P[0][1])}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    d += ` C${f1(P[i][0] + h)} ${f1(P[i][1] + t[i] * h)} ${f1(P[i + 1][0] - h)} ${f1(P[i + 1][1] - t[i + 1] * h)} ${f1(P[i + 1][0])} ${f1(P[i + 1][1])}`;
  }
  return d;
}

export interface Series {
  vals: number[];
  color: string;
  width?: number;
  dash?: string;
  dots?: boolean;
  straight?: boolean; // budget lines stay straight
  label?: string;
  ly?: number;
  name?: string;
}

/** A round scale for a chart's axis: about four steps. */
export function niceScale(lo: number, hi: number, steps = 4): { min: number; max: number; step: number } {
  if (!(hi > lo)) hi = lo + 1;
  const raw = (hi - lo) / steps;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((s) => s >= raw) ?? 10 * mag;
  return { min: Math.floor(lo / step) * step, max: Math.ceil(hi / step) * step, step };
}

const shortMoney = (v: number): string =>
  v < 0 ? "−" + shortMoney(-v) : v >= 10000 ? `£${Math.round(v / 1000)}k` : "£" + v.toLocaleString("en-GB");

/** Engraved line chart: smooth lines, labels in the right gutter. Hover (or arrow keys) shows a
 * dashed line at the nearest month, a dot on each line and their values there. */
export function Lines({
  w,
  h,
  series,
  ymin,
  ymax,
  ystep,
  labels,
  fmt = shortMoney,
  aria,
  padR = 58,
  every = 1,
}: {
  w: number;
  h: number;
  series: Series[];
  ymin: number;
  ymax: number;
  ystep: number;
  labels: string[];
  fmt?: (v: number) => string;
  aria: string;
  padR?: number;
  every?: number;
}) {
  const padL = 6;
  const padT = 10;
  const padB = 26;
  const iw = w - padL - padR;
  const ih = h - padT - padB;
  const n = labels.length;
  const [at, setAt] = useState<number | null>(null);
  const X = (i: number) => padL + (n > 1 ? (i / (n - 1)) * iw : iw / 2);
  const nearest = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - box.left) / Math.max(box.width, 1)) * w;
    const i = n > 1 ? Math.round(((x - padL) / iw) * (n - 1)) : 0;
    return Math.min(n - 1, Math.max(0, i));
  };
  const onKey = (e: React.KeyboardEvent<SVGSVGElement>) => {
    if (!n || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
    e.preventDefault();
    const step = e.key === "ArrowLeft" ? -1 : 1;
    setAt((a) => Math.min(n - 1, Math.max(0, a == null ? (step < 0 ? n - 1 : 0) : a + step)));
  };
  const Y = (v: number) => padT + (1 - (v - ymin) / (ymax - ymin)) * ih;
  const grid = [];
  for (let v = ymin; v <= ymax + 1e-6; v += ystep) {
    grid.push(
      <g key={v}>
        <line className="grid" x1={padL} x2={w - padR + 6} y1={Y(v)} y2={Y(v)} />
        <text x={w} y={Y(v) + 4} textAnchor="end">
          {fmt(v)}
        </text>
      </g>
    );
  }
  return (
    <svg
      className="chart lines"
      viewBox={`0 0 ${w} ${h}`}
      width="100%"
      style={{ display: "block" }}
      role="img"
      aria-label={aria}
      tabIndex={n ? 0 : undefined}
      onPointerMove={n ? (e) => setAt(nearest(e)) : undefined}
      onPointerDown={n ? (e) => setAt(nearest(e)) : undefined}
      onPointerLeave={() => setAt(null)}
      onKeyDown={onKey}
      onBlur={() => setAt(null)}
    >
      {grid}
      {at != null && at < n && (
        <line className="hover-x" x1={0} x2={0} y1={padT} y2={h - padB} style={{ transform: `translateX(${f1(X(at))}px)` }} />
      )}
      {series.map((s, si) => {
        const P = s.vals.map((v, i) => [X(i), Y(v)] as [number, number]);
        return (
          <g key={si}>
            {P.length > 0 && (
              <path
                d={s.straight ? "M" + P.map((p) => p.map(f1).join(" ")).join(" L") : smoothD(P)}
                fill="none"
                stroke={s.color}
                strokeWidth={s.width || 2}
                strokeLinecap="round"
                strokeDasharray={s.dash || undefined}
              />
            )}
            {s.dots &&
              P.map(([x, y], i) => (
                <circle key={i} cx={x} cy={y} r={3.6} fill="var(--bg)" stroke={s.color} strokeWidth={2}>
                  <title>{`${labels[i]}: ${gbp(s.vals[i])}`}</title>
                </circle>
              ))}
            {s.label && n > 0 && (
              <text x={X(n - 1) + 6} y={Y(s.vals[n - 1]) + (s.ly || 4)} style={{ fill: s.color, fontWeight: 600 }}>
                {s.label}
              </text>
            )}
          </g>
        );
      })}
      {labels.map((l, i) =>
        (i % every === 0 && n - 1 - i >= every) || i === n - 1 ? (
          <text key={i} x={X(i)} y={h - 6} textAnchor={i === 0 ? "start" : i === n - 1 ? "end" : "middle"}>
            {l}
          </text>
        ) : null
      )}
      {at != null && at < n && (
        <LinesTip
          x={X(at)}
          top={padT}
          left={padL}
          right={w - padR}
          title={labels[at]}
          rows={series.map((s, si) => ({
            name: s.name ?? s.label ?? (series.length > 1 ? `Line ${si + 1}` : ""),
            v: s.vals[at] ?? 0,
            color: s.color,
            dash: s.dash,
            y: Y(s.vals[at] ?? 0),
          }))}
        />
      )}
    </svg>
  );
}

/** The hover: a dot on each line at the month, and a paper tag of their values beside the dashed line. */
function LinesTip({
  x,
  top,
  left,
  right,
  title,
  rows,
}: {
  x: number;
  top: number;
  left: number;
  right: number;
  title: string;
  rows: { name: string; v: number; color: string; dash?: string; y: number }[];
}) {
  const lineH = 17;
  const text = rows.map((r) => (r.name ? `${r.name}  ` : "") + gbp(r.v, { whole: true }));
  const boxW = Math.max(title.length * 7.2, ...text.map((t) => t.length * 6.6 + 22)) + 20;
  const boxH = 26 + rows.length * lineH;
  const bx = x + 12 + boxW <= right ? x + 12 : Math.max(left, x - 12 - boxW);
  return (
    <g className="lines-tip" pointerEvents="none">
      {rows.map((r, i) => (
        <circle key={i} cx={f1(x)} cy={f1(r.y)} r={4.2} fill="var(--bg)" stroke={r.color} strokeWidth={2.25} />
      ))}
      <g style={{ transform: `translate(${f1(bx)}px, ${f1(top)}px)` }} className="tip-box">
        <rect width={f1(boxW)} height={boxH} rx={3} />
        <text className="tip-t" x={10} y={17}>
          {title}
        </text>
        {rows.map((r, i) => (
          <g key={i} transform={`translate(10 ${24 + i * lineH})`}>
            <line x1={0} x2={14} y1={8} y2={8} stroke={r.color} strokeWidth={2.25} strokeDasharray={r.dash || undefined} />
            <text className="tip-v" x={20} y={12}>
              {r.name && <tspan className="tip-n">{r.name} </tspan>}
              {gbp(r.v, { whole: true })}
            </text>
          </g>
        ))}
      </g>
    </g>
  );
}

// ---- the donut -------------------------------------------------------------------------

export interface Slice {
  name: string;
  v: number;
  ink: string;
  alt?: boolean; // neighbouring categories in one pot alternate solid and half ink
}

export function Pie({ size = 168, slices, center, label }: { size?: number; slices: Slice[]; center: string; label: string }) {
  const c = size / 2;
  const R = c - 9;
  const r = R * 0.6;
  const shown = slices.filter((s) => s.v > 0);
  const tot = shown.reduce((a, s) => a + s.v, 0);
  const pt = (rr: number, a: number) => `${f2(c + rr * Math.cos(a))} ${f2(c + rr * Math.sin(a))}`;
  const rings = [0, 1].map((k) => {
    let d = "";
    for (let i = 0; i <= 240; i++) {
      const a = (i / 240) * Math.PI * 2;
      const rr = R + 5 + 2.2 * Math.sin(36 * a + k * Math.PI);
      d += (i ? "L" : "M") + pt(rr, a);
    }
    return <path key={k} d={d} fill="none" stroke="var(--faint-ring)" strokeWidth={0.8} />;
  });
  let a0 = -Math.PI / 2;
  const arcs = shown.map((s, i) => {
    const frac = s.v / tot;
    const a1 = a0 + Math.min(frac, 0.99999) * Math.PI * 2;
    const big = a1 - a0 > Math.PI ? 1 : 0;
    const d = `M${pt(R, a0)} A${R} ${R} 0 ${big} 1 ${pt(R, a1)} L${pt(r, a1)} A${r} ${r} 0 ${big} 0 ${pt(r, a0)} Z`;
    a0 = a1;
    return (
      <path key={i} d={d} fill={s.ink} fillOpacity={s.alt ? 0.5 : 1} stroke="var(--bg)" strokeWidth={1.5}>
        <title>{`${s.name}: ${gbp(s.v)}`}</title>
      </path>
    );
  });
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ display: "block", overflow: "visible" }} role="img" aria-label={`${label} ${center}, by category`}>
      {rings}
      {shown.length === 1 ? (
        // one slice is the whole ring: an arc whose ends meet draws nothing
        <circle cx={c} cy={c} r={(R + r) / 2} fill="none" stroke={shown[0].ink} strokeOpacity={shown[0].alt ? 0.5 : 1} strokeWidth={R - r}>
          <title>{`${shown[0].name}: ${gbp(shown[0].v)}`}</title>
        </circle>
      ) : tot > 0 ? (
        arcs
      ) : (
        <circle cx={c} cy={c} r={(R + r) / 2} fill="none" stroke="var(--hair)" strokeWidth={R - r} />
      )}
      <text className="rz-c" x={c} y={c + 2} textAnchor="middle" style={{ fontSize: Math.round(size * 0.125) }}>
        {center}
      </text>
      <text x={c} y={c + size * 0.115} textAnchor="middle" style={{ font: `500 ${Math.max(10, size * 0.07)}px var(--sans)`, fill: "var(--ink-3)" }}>
        {label}
      </text>
    </svg>
  );
}

// ---- each month stacked by pot ----------------------------------------------------------

export interface StackPot {
  name: string;
  ink: string;
  vals: number[]; // one per month
  /** Past the fifth pot: the ink repeats, so the block is lighter with a dashed edge, like its key. */
  rep?: boolean;
}

/** Each month stacked by pot against the budget line. Click a pot's block to choose it. */
export function Stack({
  w = 1080,
  h = 320,
  months,
  pots,
  budgets,
  sel = -1,
  totals = true,
  every = 1,
  onSelect,
}: {
  w?: number;
  h?: number;
  months: string[];
  pots: StackPot[];
  budgets: (number | null)[];
  sel?: number;
  totals?: boolean;
  every?: number;
  onSelect?: (potIndex: number) => void;
}) {
  const n = months.length;
  const padL = 4;
  const padR = totals ? 70 : 52;
  const padT = totals ? 26 : 12;
  const padB = 28;
  const iw = w - padL - padR;
  const ih = h - padT - padB;
  const tot = months.map((_, i) => pots.reduce((a, p) => a + Math.max(0, p.vals[i] ?? 0), 0));
  const top = Math.max(1, ...tot, ...budgets.map((b) => b ?? 0)) * 1.06;
  const scale = niceScale(0, top, 3);
  const ymax = scale.max;
  const cw = iw / Math.max(n, 1);
  const bw = cw * (totals ? 0.58 : 0.62);
  const Y = (v: number) => padT + (1 - v / ymax) * ih;
  const ticks = [];
  for (let v = 0; v <= ymax + 1e-6; v += scale.step) ticks.push(v);
  const budgetPts = budgets.map((b, i) => (b == null ? null : ([padL + i * cw, padL + (i + 1) * cw, Y(b)] as const)));
  const flat = budgets.every((b) => b != null && b === budgets[0]);
  const lastBudget = [...budgets].reverse().find((b) => b != null);
  return (
    <svg className="chart" viewBox={`0 0 ${w} ${h}`} width="100%" style={{ display: "block" }} role="img" aria-label="Spending each month, stacked by pot, against the budget">
      {ticks.map((v) => (
        <g key={v}>
          <line className="grid" x1={padL} x2={w - padR + 8} y1={Y(v)} y2={Y(v)} />
          <text x={w} y={Y(v) + 4} textAnchor="end">
            {v ? (v >= 1000 ? `£${+(v / 1000).toFixed(1)}k` : `£${v}`) : "£0"}
          </text>
        </g>
      ))}
      {months.map((m, i) => {
        const x = padL + i * cw + (cw - bw) / 2;
        let acc = 0;
        return (
          <g key={m + i}>
            {pots.map((p, pi) => {
              const v = Math.max(0, p.vals[i] ?? 0);
              if (v <= 0) return null;
              const y0 = Y(acc);
              const y1 = Y(acc + v);
              acc += v;
              return (
                <g key={pi} onClick={onSelect ? () => onSelect(pi) : undefined} style={onSelect ? { cursor: "pointer" } : undefined}>
                  <rect x={f1(x)} y={f1(y1)} width={f1(bw)} height={f1(y0 - y1)} fill={p.ink} fillOpacity={(p.rep ? 0.42 : 1) * (sel >= 0 && pi !== sel ? 0.7 : 1)} stroke="var(--bg)" strokeWidth={1.5}>
                    <title>{`${m}, ${p.name}: ${gbp(v, { whole: true })}`}</title>
                  </rect>
                  {p.rep && y0 - y1 > 4 && <rect x={f1(x + 1.5)} y={f1(y1 + 1.5)} width={f1(bw - 3)} height={f1(y0 - y1 - 3)} fill="none" stroke={p.ink} strokeWidth={1.25} strokeDasharray="3 2" pointerEvents="none" />}
                  {pi === sel && <rect x={f1(x + 1)} y={f1(y1 + 1)} width={f1(bw - 2)} height={f1(Math.max(0, y0 - y1 - 2))} fill="none" stroke="var(--ink)" strokeWidth={2} pointerEvents="none" />}
                </g>
              );
            })}
          </g>
        );
      })}
      {flat && budgets[0] != null ? (
        <line x1={padL} x2={w - padR + 8} y1={Y(budgets[0])} y2={Y(budgets[0])} stroke="var(--ink)" strokeWidth={1.5} strokeDasharray="6 4" />
      ) : (
        budgetPts.map((b, i) => (b ? <line key={i} x1={b[0]} x2={b[1]} y1={b[2]} y2={b[2]} stroke="var(--ink)" strokeWidth={1.5} strokeDasharray="6 4" /> : null))
      )}
      {lastBudget != null && (
        <text x={w} y={Y(lastBudget) + 4} textAnchor="end" style={{ fill: "var(--ink)", fontWeight: 600 }}>
          Budget
        </text>
      )}
      {months.map((m, i) => {
        const x = padL + i * cw + (cw - bw) / 2;
        const over = budgets[i] != null && tot[i] > (budgets[i] as number);
        return (
          <g key={"l" + i}>
            {totals && tot[i] > 0 && (
              <text className="tot" x={f1(x + bw / 2)} y={f1(Y(tot[i]) - 8)} textAnchor="middle" style={over ? { fill: "var(--over)" } : undefined}>
                {"£" + Math.round(tot[i]).toLocaleString("en-GB")}
              </text>
            )}
            {!totals && over && <circle cx={f1(x + bw / 2)} cy={f1(Y(tot[i]) - 7)} r={2.6} fill="var(--over)" />}
            {i % every === 0 && (
              <text x={f1(x + bw / 2)} y={h - 8} textAnchor="middle">
                {totals ? m : m[0]}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}
