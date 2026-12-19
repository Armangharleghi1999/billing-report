// What every Dashboard chart is drawn with: the months along the bottom, pounds up the side,
// lines and bars that glide to new figures, and one set of gestures. A swipe that starts on
// a chart scrolls the page. Pressing and holding, then sliding, reads each month.

import { createContext, memo, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { type LayoutChangeEvent, View } from "react-native";
import { GestureDetector, useExclusiveGestures, usePanGesture, useTapGesture } from "react-native-gesture-handler";
import Animated, { type SharedValue, useAnimatedProps, useReducedMotion, useSharedValue, withSpring } from "react-native-reanimated";
import Svg, { Circle, Line, Path, Text as SvgText } from "react-native-svg";
import { scheduleOnUI } from "react-native-worklets";
import { monthLong, monthShort } from "@/lib/dates";
import { monthTicks, ticks } from "@/lib/figures";
import { gbp } from "@/lib/money";
import { T, tick } from "./kit";
import { chartFont, motion, useColours } from "./theme";

const AnimatedPath = Animated.createAnimatedComponent(Path);

// --- drawing in the first time it's seen ------------------------------------------------

/** Whether a card has scrolled into view yet. Charts wait for it before they draw in. */
export const SeenContext = createContext(true);

// --- gliding to new figures ------------------------------------------------------------

interface Glide {
  from: number[];
  to: number[];
}

/**
 * Numbers that move to new places with a spring: from `rest` the first time, then from
 * wherever they are. With Reduce Motion they're simply there.
 */
function useGlide(target: number[], rest: number[]): { at: SharedValue<Glide>; p: SharedValue<number> } {
  const seen = useContext(SeenContext);
  const still = useReducedMotion();
  const at = useSharedValue<Glide>({ from: rest, to: rest });
  const p = useSharedValue(1);
  const key = target.map(Math.round).join();
  const latest = useRef({ target, rest });
  useEffect(() => {
    latest.current = { target, rest };
  });
  useEffect(() => {
    if (!seen && !still) return;
    scheduleOnUI(
      (to: number[], start: number[], jump: boolean, spring: typeof motion.chart) => {
        "worklet";
        const was = at.get();
        const k = p.get();
        // A different number of months starts again from rest.
        const from = was.to.length === to.length ? was.to.map((v, i) => was.from[i]! + (v - was.from[i]!) * k) : start;
        at.set({ from, to });
        p.set(jump ? 1 : 0);
        if (!jump) p.set(withSpring(1, spring));
      },
      latest.current.target,
      latest.current.rest,
      still,
      motion.chart
    );
  }, [key, seen, still, at, p]);
  return { at, p };
}

function now(at: Glide, p: number): number[] {
  "worklet";
  return at.to.map((v, i) => at.from[i]! + (v - at.from[i]!) * p);
}

/** A smooth line through the points that never overshoots them (Fritsch–Carlson). */
export function smooth(xs: number[], ys: number[]): string {
  "worklet";
  const n = xs.length;
  if (!n) return "";
  let d = `M${xs[0]!.toFixed(1)} ${ys[0]!.toFixed(1)}`;
  if (n < 3) {
    for (let i = 1; i < n; i++) d += `L${xs[i]!.toFixed(1)} ${ys[i]!.toFixed(1)}`;
    return d;
  }
  const slope: number[] = [];
  for (let i = 0; i < n - 1; i++) slope.push((ys[i + 1]! - ys[i]!) / (xs[i + 1]! - xs[i]!));
  const m = [slope[0]!];
  for (let i = 1; i < n - 1; i++) m.push(slope[i - 1]! * slope[i]! <= 0 ? 0 : (slope[i - 1]! + slope[i]!) / 2);
  m.push(slope[n - 2]!);
  for (let i = 0; i < n - 1; i++) {
    if (slope[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i]! / slope[i]!;
    const b = m[i + 1]! / slope[i]!;
    const s = a * a + b * b;
    if (s > 9) {
      const t = 3 / Math.sqrt(s);
      m[i] = t * a * slope[i]!;
      m[i + 1] = t * b * slope[i]!;
    }
  }
  for (let i = 0; i < n - 1; i++) {
    const h = (xs[i + 1]! - xs[i]!) / 3;
    d += `C${(xs[i]! + h).toFixed(1)} ${(ys[i]! + m[i]! * h).toFixed(1)} ${(xs[i + 1]! - h).toFixed(1)} ${(ys[i + 1]! - m[i + 1]! * h).toFixed(1)} ${xs[i + 1]!.toFixed(1)} ${ys[i + 1]!.toFixed(1)}`;
  }
  return d;
}

/** A line through one value a month, with a dot on each if there's room. */
export const GlideLine = memo(function GlideLine({ f, vals, ink, width = 2.25, dash, dots, rest }: { f: Frame; vals: number[]; ink: string; width?: number; dash?: string; dots?: string; rest?: number }) {
  const xs = vals.map((_, i) => f.x(i));
  const { at, p } = useGlide(vals.map(f.y), vals.map(() => f.y(rest ?? Math.max(0, f.low))));
  const line = useAnimatedProps(() => {
    const ys = now(at.get(), p.get());
    return { d: ys.length === xs.length ? smooth(xs, ys) : "" };
  });
  const r = 3.2;
  const marks = useAnimatedProps(() => {
    const ys = now(at.get(), p.get());
    if (!dots || ys.length !== xs.length) return { d: "" };
    return { d: ys.map((y, i) => `M${xs[i]! - r} ${y.toFixed(1)}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`).join("") };
  });
  return (
    <>
      <AnimatedPath animatedProps={line} fill="none" stroke={ink} strokeWidth={width} strokeDasharray={dash} strokeLinecap="round" strokeLinejoin="round" />
      {dots ? <AnimatedPath animatedProps={marks} fill={dots} stroke={ink} strokeWidth={1.8} /> : null}
    </>
  );
});

/** One bar a month, from a base value to a top value. One path, so many bars stay quick. */
export const GlideBars = memo(function GlideBars({ f, base, top, ink, opacity = 1, share = 0.62 }: { f: Frame; base: number[]; top: number[]; ink: string; opacity?: number; share?: number }) {
  const n = base.length;
  const w = Math.min(f.step * share, 44);
  const xs = base.map((_, i) => f.x(i) - w / 2);
  const floor = f.y(Math.max(0, f.low));
  const { at, p } = useGlide([...base.map(f.y), ...top.map(f.y)], Array.from({ length: n * 2 }, () => floor));
  const bars = useAnimatedProps(() => {
    const v = now(at.get(), p.get());
    if (v.length !== n * 2) return { d: "" };
    let d = "";
    for (let i = 0; i < n; i++) {
      const y0 = v[i]!;
      const y1 = v[i + n]!;
      if (Math.abs(y0 - y1) > 0.3) d += `M${xs[i]!.toFixed(1)} ${y0.toFixed(1)}V${y1.toFixed(1)}h${w.toFixed(1)}V${y0.toFixed(1)}Z`;
    }
    return { d };
  });
  return <AnimatedPath animatedProps={bars} fill={ink} fillOpacity={opacity} />;
});

// --- the plot --------------------------------------------------------------------------

/** Where things go: a month's place across, and an amount's height. */
export interface Frame {
  w: number;
  h: number;
  step: number;
  low: number;
  x: (i: number) => number;
  y: (v: number) => number;
}

const RIGHT = 46;
const TOP = 10;
const BOTTOM = 22;

export function Plot({
  months, low = 0, high, height = 230, label, values, callout, onTap, children, axis = true, over,
}: {
  months: string[];
  low?: number;
  high: number;
  height?: number;
  /** What the chart is, for a screen reader; `values` says each month's figures. */
  label: string;
  values: (i: number) => string;
  /** The figures for a held month, in a box over the chart. */
  callout?: (i: number) => ReactNode;
  onTap?: (i: number, value: number) => void;
  children: (f: Frame) => ReactNode;
  /** Pounds up the side. */
  axis?: boolean;
  /** Drawn over the held month's line: its dots. */
  over?: (f: Frame, held: number) => ReactNode;
}) {
  const c = useColours();
  const [w, setW] = useState(0);
  const [held, setHeld] = useState<number | null>(null);
  const right = axis ? RIGHT : 0;
  const inner = Math.max(1, w - right);
  const step = inner / Math.max(1, months.length);
  const span = Math.max(1, high - low);
  const f: Frame = {
    w: inner,
    h: height,
    step,
    low,
    x: (i) => step * (i + 0.5),
    y: (v) => TOP + (1 - (v - low) / span) * (height - TOP - BOTTOM),
  };
  const at = (x: number) => Math.min(months.length - 1, Math.max(0, Math.floor(x / step)));
  const hold = (x: number) => {
    const i = at(x);
    setHeld((was) => {
      if (was !== i) tick();
      return i;
    });
  };

  // The finger has to rest before the chart takes it; moving first is a scroll.
  const read = usePanGesture({
    enabled: !!callout,
    activateAfterLongPress: 180,
    disableReanimated: true,
    onActivate: (e) => hold(e.x),
    onUpdate: (e) => hold(e.x),
    onFinalize: () => setHeld(null),
  });
  const tap = useTapGesture({
    enabled: !!onTap,
    maxDuration: 300,
    disableReanimated: true,
    onActivate: (e) => onTap?.(at(e.x), low + (1 - (e.y - TOP) / (height - TOP - BOTTOM)) * span),
  });
  const gesture = useExclusiveGestures(read, tap);

  const said = `${label}. ${months.map((m, i) => `${monthLong(m)}, ${values(i)}`).join(". ")}`;
  return (
    <GestureDetector gesture={gesture}>
      <View
        style={{ height }} accessible accessibilityRole="image" accessibilityLabel={said} testID={`chart-${label}`}
        onLayout={(e: LayoutChangeEvent) => setW(e.nativeEvent.layout.width)}
      >
        {w > 0 && months.length ? (
          <Svg width={w} height={height}>
            {axis
              ? ticks(low, high).map((v) => (
                  <Line key={v} x1={0} x2={inner} y1={f.y(v)} y2={f.y(v)} stroke={c.hair} strokeWidth={1} />
                ))
              : null}
            {axis
              ? ticks(low, high).map((v) => (
                  <SvgText key={v} x={w} y={f.y(v) + 4} textAnchor="end" fill={c.ink3} {...chartFont}>
                    {gbp(v, { whole: true })}
                  </SvgText>
                ))
              : null}
            {monthTicks(months.length, inner).map((i) => (
              <SvgText key={i} x={f.x(i)} y={height - 4} textAnchor="middle" fill={c.ink3} {...chartFont}>
                {monthShort(months[i]!)}
              </SvgText>
            ))}
            {children(f)}
            {held !== null && held < months.length ? (
              <>
                <Line x1={f.x(held)} x2={f.x(held)} y1={TOP} y2={height - BOTTOM} stroke={c.ink2} strokeWidth={1.25} strokeDasharray="4 4" />
                {over?.(f, held)}
              </>
            ) : null}
          </Svg>
        ) : null}
        {held !== null && held < months.length && callout ? <Over x={f.x(held)} w={w}>{callout(held)}</Over> : null}
      </View>
    </GestureDetector>
  );
}

/** The held month's box: beside the finger, never off the edge. */
function Over({ x, w, children }: { x: number; w: number; children: ReactNode }) {
  const c = useColours();
  const width = 172;
  const left = x > w / 2 ? Math.max(0, x - width - 14) : Math.min(w - width, x + 14);
  return (
    <View
      pointerEvents="none"
      style={{
        position: "absolute", top: 0, left, width, gap: 3, padding: 9, borderRadius: 4, borderWidth: 1, borderColor: c.hair, backgroundColor: c.cell,
        elevation: 4, shadowColor: "#000", shadowOpacity: c.night ? 0.5 : 0.1, shadowRadius: 6, shadowOffset: { width: 0, height: 2 },
      }}
    >
      {children}
    </View>
  );
}

export function Held({ title, lines }: { title: string; lines: { label: string; value: string; c?: "ink" | "ink2" | "in" | "over" }[] }) {
  return (
    <>
      <T v="meta" style={{ fontWeight: "600" }} maxFontSizeMultiplier={1.2}>{title}</T>
      {lines.map((l) => (
        <View key={l.label} style={{ flexDirection: "row", gap: 8 }}>
          <T v="meta" c="ink2" numberOfLines={1} style={{ flex: 1 }} maxFontSizeMultiplier={1.2}>{l.label}</T>
          <T v="meta" c={l.c} style={{ fontVariant: ["tabular-nums"] }} maxFontSizeMultiplier={1.2}>{l.value}</T>
        </View>
      ))}
    </>
  );
}

/** A ringed dot where a line crosses the held month. */
export function HeldDot({ f, i, v, ink }: { f: Frame; i: number; v: number; ink: string }) {
  const c = useColours();
  return <Circle cx={f.x(i)} cy={f.y(v)} r={5} fill={c.cell} stroke={ink} strokeWidth={2.25} />;
}

/** A dashed line at the budget, named where it starts. */
export function BudgetLine({ f, v, label }: { f: Frame; v: number; label: string }) {
  const c = useColours();
  return (
    <>
      <Line x1={0} x2={f.w} y1={f.y(v)} y2={f.y(v)} stroke={c.ink2} strokeWidth={1.5} strokeDasharray="6 4" />
      <SvgText x={2} y={f.y(v) - 5} fill={c.ink2} {...chartFont}>{label}</SvgText>
    </>
  );
}

export const DASHES = ["", "6 4", "2 3", "9 3 2 3", "1 4"];

/** A short line in a series' ink and dash, for keys. */
export function Swatch({ ink, dash, width = 2.25 }: { ink: string; dash?: string; width?: number }) {
  return (
    <Svg width={24} height={8}>
      <Line x1={1} x2={23} y1={4} y2={4} stroke={ink} strokeWidth={width} strokeDasharray={dash || undefined} />
    </Svg>
  );
}
