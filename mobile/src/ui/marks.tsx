// The Banknote marks, with the web's geometry (frontend/src/ui/marks.tsx): engraved lines
// are spent, hatching is pending, blank paper is left, crimson past the budget mark is
// over, and the notch above is today.

import { memo, useEffect, useId, useMemo, useState } from "react";
import { View } from "react-native";
import Animated, { Easing, type SharedValue, useAnimatedProps, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from "react-native-reanimated";
import Svg, { ClipPath, Defs, G, Line, Path, Rect } from "react-native-svg";
import { gbp, gbpShort } from "@/lib/money";
import { motion, useColours } from "./theme";

const TAU = Math.PI * 2;
const clamp = (v: number) => Math.min(1, Math.max(0, v));
const n1 = (v: number) => v.toFixed(1);

/** Four sine lines a quarter-turn apart: the engraving. */
function waves(x0: number, x1: number, top: number, h: number): string {
  const per = Math.max(7, h * 0.75);
  const amp = h / 2 - 1.2;
  let d = "";
  for (let k = 0; k < 4; k++) {
    for (let x = x0, first = true; x <= x1 + 0.5; x += 2, first = false) {
      d += `${first ? "M" : "L"}${n1(x)} ${n1(top + h / 2 + amp * Math.sin((x / per) * TAU + (k * Math.PI) / 2))}`;
    }
  }
  return d;
}

// --- the engraved bar ------------------------------------------------------------------

export interface BarProps {
  /** Every amount in pence. */
  budget: number;
  /** Spent less money paid back, with what's pending in it. */
  net: number;
  pending?: number;
  /** Paid upfront (rent, a trip): left out of the pace, so the notch sits after it. */
  upfront?: number;
  /** How far through the month (0–1); null draws no notch. */
  today?: number | null;
  ink: string;
  h?: number;
  /** False where a label beside it already says the figures. */
  spoken?: boolean;
  /** Draws itself in the first time; off while a budget is being typed. */
  grows?: boolean;
}

export const EngravedBar = memo(function EngravedBar({ grows = true, ...p }: BarProps) {
  const [w, setW] = useState(0);
  const still = useReducedMotion() || !grows;
  const drawn = useSharedValue(still ? 1 : 0);
  useEffect(() => {
    if (!still && w > 0) drawn.set(withTiming(1, { duration: motion.bar, easing: Easing.out(Easing.cubic) }));
  }, [still, w, drawn]);
  const unroll = useAnimatedStyle(() => ({ width: w * drawn.get() }));
  const { budget, net, pending = 0, today = null, h = 11, spoken = true } = p;
  const top = today === null ? 1 : 8;
  const label = `${gbp(Math.max(0, net))} spent of ${gbpShort(budget)}${pending ? `, ${gbp(pending)} of it pending` : ""}`;
  return (
    <View
      style={{ height: top + h + 1 }} onLayout={(e) => setW(e.nativeEvent.layout.width)} accessible={spoken}
      accessibilityRole={spoken ? "image" : undefined} accessibilityLabel={spoken ? label : undefined} importantForAccessibility={spoken ? "auto" : "no-hide-descendants"}
    >
      {w > 0 ? (
        <>
          <Frame {...p} w={w} top={top} h={h} />
          <Animated.View style={[{ position: "absolute", left: 0, top: 0, bottom: 0, overflow: "hidden" }, unroll]}>
            <Ink {...p} w={w} top={top} h={h} />
          </Animated.View>
        </>
      ) : null}
    </View>
  );
});

function scaleOf({ budget, net }: BarProps, w: number) {
  const spent = Math.max(0, net);
  // A pot with no budget and some spending is all over.
  const share = budget > 0 ? spent / budget : spent > 0 ? 2 : 0;
  return { share, x: (f: number) => (f / Math.max(1, share)) * w };
}

/** The empty bar and today's notch. */
function Frame(p: BarProps & { w: number; top: number; h: number }) {
  const c = useColours();
  const { w, top, h, budget, upfront = 0, today = null } = p;
  const { x } = scaleOf(p, w);
  const up = budget > 0 ? Math.min(upfront / budget, 1) : 0;
  const tx = x(up + clamp(today ?? 0) * (1 - up));
  return (
    <Svg width={w} height={top + h + 1}>
      <Rect x={0.5} y={top + 0.5} width={Math.max(0, x(1) - 1)} height={h - 1} rx={1.5} fill="none" stroke={c.track} strokeWidth={1} />
      {today === null ? null : (
        <>
          <Path d={`M${n1(tx - 4)} 0H${n1(tx + 4)}L${n1(tx)} 6Z`} fill={c.ink} />
          <Line x1={tx} x2={tx} y1={6} y2={top + h} stroke={c.ink} strokeOpacity={0.55} strokeWidth={1} />
        </>
      )}
    </Svg>
  );
}

const Ink = memo(function Ink(p: BarProps & { w: number; top: number; h: number }) {
  const c = useColours();
  const id = useId().replace(/[^a-z0-9]/gi, "");
  const { w, top, h, ink, net, pending = 0 } = p;
  const { share, x } = scaleOf(p, w);
  const thick = h > 16 ? 1.1 : 0.9;
  // Pending is part of what's spent: hatch the end of it.
  const settled = net > 0 ? share * clamp((net - pending) / net) : 0;
  const s0 = x(Math.min(settled, 1));
  const s1 = x(Math.min(share, 1));
  const over0 = x(1);
  const over1 = Math.max(x(share), over0 + 5);
  let hatch = "";
  if (s1 > s0) for (let hx = s0 - h; hx < s1 + h; hx += 3.2) hatch += `M${n1(hx)} ${top + h}L${n1(hx + h)} ${top}`;
  return (
    <Svg width={w} height={top + h + 1}>
      <Defs>
        <ClipPath id={`${id}a`}><Rect x={0} y={top} width={s0} height={h} rx={1.5} /></ClipPath>
        <ClipPath id={`${id}b`}><Rect x={s0} y={top} width={Math.max(0, s1 - s0)} height={h} /></ClipPath>
        <ClipPath id={`${id}c`}><Rect x={over0} y={top} width={over1 - over0} height={h} /></ClipPath>
      </Defs>
      {s0 > 0 ? (
        <G clipPath={`url(#${id}a)`}>
          <Rect x={0} y={top} width={s0} height={h} fill={ink} fillOpacity={0.16} />
          <Path d={waves(0, s0, top, h)} fill="none" stroke={ink} strokeWidth={thick} />
        </G>
      ) : null}
      {s1 > s0 ? (
        <>
          <G clipPath={`url(#${id}b)`}><Path d={hatch} stroke={ink} strokeWidth={0.9} strokeOpacity={0.75} /></G>
          <Rect x={s0 + 0.5} y={top + 0.5} width={Math.max(0, s1 - s0 - 1)} height={h - 1} fill="none" stroke={ink} strokeWidth={1} strokeDasharray="2.5 2" />
        </>
      ) : null}
      {share > 1 ? (
        <>
          <G clipPath={`url(#${id}c)`}>
            <Rect x={over0} y={top} width={over1 - over0} height={h} fill={c.over} fillOpacity={0.2} />
            <Path d={waves(over0, over1, top, h)} fill="none" stroke={c.over} strokeWidth={thick} />
          </G>
          <Line x1={over0} x2={over0} y1={Math.max(0, top - 3)} y2={top + h + 1} stroke={c.ink} strokeWidth={1.5} />
        </>
      ) : null}
    </Svg>
  );
});

// --- the month rosette -------------------------------------------------------------------

const AnimatedPath = Animated.createAnimatedComponent(Path);
const angle = (f: number) => -Math.PI / 2 + f * TAU;

/** A line round the ring from f0 to f1 of the way, starting at twelve, and how long it is. */
function ringLine(c: number, radius: (a: number) => number, f0: number, f1: number, steps: number): { d: string; length: number } {
  const n = Math.max(2, Math.ceil((f1 - f0) * steps));
  let d = "";
  let length = 0;
  let px = 0;
  let py = 0;
  for (let i = 0; i <= n; i++) {
    const a = angle(f0 + ((f1 - f0) * i) / n);
    const r = radius(a);
    const x = c + r * Math.cos(a);
    const y = c + r * Math.sin(a);
    if (i) length += Math.hypot(x - px, y - py);
    d += `${i ? "L" : "M"}${x.toFixed(2)} ${y.toFixed(2)}`;
    px = x;
    py = y;
  }
  return { d, length };
}

function Drawn({ d, length, by, ...line }: { d: string; length: number; by: SharedValue<number>; stroke: string; strokeWidth: number }) {
  const props = useAnimatedProps(() => ({ strokeDashoffset: length * (1 - by.get()) }));
  return <AnimatedPath d={d} fill="none" strokeDasharray={[length, length]} animatedProps={props} {...line} />;
}

/** It draws itself once each time the app opens, not every time Pots comes back. */
let rosetteDrawn = false;

/** The whole month's budget as one engraved ring. Only ever on Pots. */
export const Rosette = memo(function Rosette({
  size, budget, net, pending = 0, upfront = 0, today, ink, children,
}: { size: number; budget: number; net: number; pending?: number; upfront?: number; today: number; ink: string; children?: React.ReactNode }) {
  const col = useColours();
  const still = useReducedMotion() || rosetteDrawn;
  const drawn = useSharedValue(still ? 1 : 0);
  useEffect(() => {
    rosetteDrawn = true;
    if (!still) drawn.set(withTiming(1, { duration: motion.rosette, easing: Easing.out(Easing.cubic) }));
  }, [still, drawn]);

  const pad = 8;
  const c = size / 2 + pad;
  const R = size / 2 - 5;
  const r0 = R * 0.66;
  const used = budget > 0 ? Math.max(0, net) / budget : net > 0 ? 2 : 0;
  const settled = net > 0 ? used * clamp((net - pending) / net) : 0;
  const { blank, inked, dashes, over, rim } = useMemo(() => {
    const wave = (phase: number) => (a: number) => (R + r0) / 2 + ((R - r0) / 2 - 0.6) * Math.sin(30 * a + phase);
    const phases = [0, Math.PI / 2, Math.PI, Math.PI * 1.5];
    const end = Math.min(used, 1);
    const from = Math.min(settled, 1);
    return {
      blank: phases.map((p) => ringLine(c, wave(p), 0, 1, 420).d).join(""),
      inked: from > 0 ? phases.map((p) => ringLine(c, wave(p), 0, from, 420)) : [],
      dashes: end > from ? [R + 1.5, r0 - 1.5].map((r) => ringLine(c, () => r, from, end, 240).d).join("") : "",
      over: used > 1 ? ringLine(c, () => R + 3.2, 0, Math.min(used - 1, 1), 240) : null,
      rim: ringLine(c, () => r0 - 4, 0, 1, 240).d,
    };
  }, [c, R, r0, used, settled]);

  const up = budget > 0 ? Math.min(upfront / budget, 1) : 0;
  const tf = up + clamp(today) * (1 - up);
  const at = (r: number, f: number) => `${(c + r * Math.cos(angle(f))).toFixed(2)} ${(c + r * Math.sin(angle(f))).toFixed(2)}`;
  return (
    <View style={{ width: c * 2, height: c * 2, alignItems: "center", justifyContent: "center" }}>
      <Svg width={c * 2} height={c * 2} style={{ position: "absolute" }}>
        <Path d={blank} fill="none" stroke={col.ring} strokeWidth={1} />
        {inked.map((w, i) => <Drawn key={i} {...w} by={drawn} stroke={ink} strokeWidth={1.35} />)}
        {dashes ? <Path d={dashes} fill="none" stroke={ink} strokeWidth={1.4} strokeDasharray="3 2.5" /> : null}
        {over ? <Drawn {...over} by={drawn} stroke={col.over} strokeWidth={3} /> : null}
        <Path d={rim} fill="none" stroke={col.ring} strokeWidth={0.8} />
        <Path d={`M${at(r0 - 3, tf)}L${at(R + 4.5, tf)}`} stroke={col.ink} strokeWidth={1.4} />
        <Path d={`M${at(R + 5, tf)}L${at(R + 11, tf - 0.012)}L${at(R + 11, tf + 0.012)}Z`} fill={col.ink} />
      </Svg>
      {children}
    </View>
  );
});

// --- the band and the mark ---------------------------------------------------------------

/** Engraved waves across a width: behind the sign-in and lock screens. */
export const Band = memo(function Band({ w, h, ink, lines = 9, opacity = 1 }: { w: number; h: number; ink: string; lines?: number; opacity?: number }) {
  const d = useMemo(() => {
    let out = "";
    for (let k = 0; k < lines; k++)
      for (let x = 0; x <= w + 6; x += 6)
        out += `${x ? "L" : "M"}${x} ${n1(h * 0.5 + Math.sin(x / 38 + k * 0.7) * (h * 0.14 + k * h * 0.017) + Math.sin(x / 151 + k) * h * 0.1)}`;
    return out;
  }, [w, h, lines]);
  return (
    <Svg width={w} height={h} opacity={opacity}>
      <Path d={d} fill="none" stroke={ink} strokeWidth={0.8} />
    </Svg>
  );
});

const MARK = [0, 1, 2, 3, 4, 5]
  .map((k) =>
    Array.from({ length: 121 }, (_, i) => {
      const a = (i / 120) * TAU;
      const r = 10 + 3.2 * Math.sin(8 * a + (k * Math.PI) / 3);
      return `${i ? "L" : "M"}${(15 + r * Math.cos(a)).toFixed(2)} ${(15 + r * Math.sin(a)).toFixed(2)}`;
    }).join("")
  )
  .join("");

/** The Pots mark: a small guilloche rosette. */
export function Mark({ size = 30, ink }: { size?: number; ink: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 30 30">
      <Path d={MARK} fill="none" stroke={ink} strokeWidth={0.7} />
    </Svg>
  );
}
