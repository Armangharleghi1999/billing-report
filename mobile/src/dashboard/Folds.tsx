// The closer looks, folded away until they're opened: one month's categories as a ring, and
// where the income went.

import { Fragment, type ReactNode, useState } from "react";
import { Pressable, View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import Svg, { Path, Rect } from "react-native-svg";
import { monthLong, monthShort } from "@/lib/dates";
import { type Figures, type GraphId, type Range, categoryVals, linesOf, niceTop } from "@/lib/figures";
import { gbp, pence } from "@/lib/money";
import { useAnswer, useStatus } from "@/lib/session";
import type { DrillRow, Flow } from "@/lib/types";
import { Icon } from "@/ui/Icon";
import { DASHES, GlideLine, Held, HeldDot, Plot } from "@/ui/charts";
import { Busy, Chip, Fig, Link, Segments, T, tick } from "@/ui/kit";
import { potInk, repeats, useColours } from "@/ui/theme";
import { Card, NOT_HERE, Quiet } from "./Card";
import { MODES, type Mode, Ticks } from "./Main";
import { pathsFor } from "./data";

const whole = (p: number) => gbp(p, { whole: true });
const lined = { fontVariant: ["tabular-nums" as const] };
const potIndex = (f: Figures, category: string) => f.series.find((s) => s.categories.includes(category))?.index ?? -1;

export function Fold({ id, title, children }: { id: GraphId; title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Card id={id} title={title} right={<Link title={open ? "Close" : "Open"} icon={open ? "up" : "down"} onPress={() => setOpen(!open)} />}>
      {open ? <Animated.View entering={FadeIn.duration(180)} style={{ gap: 12 }}>{children}</Animated.View> : null}
    </Card>
  );
}

/** What to show while there's no answer: waiting, or that the phone never had one. */
export function NoAnswer() {
  const { connected } = useStatus();
  return connected ? <Busy height={180} /> : <Quiet>{NOT_HERE}</Quiet>;
}

// --- spending by category -----------------------------------------------------------------

const SHADES = [1, 0.72, 0.5, 0.34];

/** A piece of a ring, from one share of the way round to another. */
function slice(r: number, inner: number, from: number, to: number): string {
  const at = (radius: number, share: number) => {
    const a = share * Math.PI * 2 - Math.PI / 2;
    return `${(r + radius * Math.cos(a)).toFixed(2)} ${(r + radius * Math.sin(a)).toFixed(2)}`;
  };
  // A whole circle has no two ends to draw between
  const end = Math.min(to, from + 0.9999);
  const big = end - from > 0.5 ? 1 : 0;
  return `M${at(r, from)}A${r} ${r} 0 ${big} 1 ${at(r, end)}L${at(inner, end)}A${inner} ${inner} 0 ${big} 0 ${at(inner, from)}Z`;
}

/** One of the last three months by category, in each pot's ink. Tap a piece, or its row. */
export function Rings({ f, range }: { f: Figures; range: Range }) {
  const c = useColours();
  const [picked, setPicked] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const spentIn = (m: string) => f.monthly.filter((r) => r.month === m && pence(r.total) > 0);
  const months = f.months.filter((m) => spentIn(m).length > 0).slice(-3);
  const month = picked && months.includes(picked) ? picked : months[months.length - 1];
  if (!month) return <Quiet>No spending in these months.</Quiet>;

  const rows = spentIn(month)
    .map((r) => ({ name: r.category, p: pence(r.total), index: potIndex(f, r.category) }))
    .sort((a, b) => b.p - a.p);
  const total = rows.reduce((s, r) => s + r.p, 0);
  const pieces = rows.map((r, i) => {
    const before = rows.slice(0, i);
    const from = before.reduce((s, b) => s + b.p, 0) / total;
    // Later categories of the same pot are lighter, so they tell apart.
    const shade = SHADES[Math.min(before.filter((b) => b.index === r.index).length, 3)]!;
    return { ...r, from, to: from + r.p / total, opacity: shade * (repeats(r.index) ? 0.6 : 1) };
  });
  const size = 220;
  const r = size / 2;
  const chosen = pieces.find((x) => x.name === open);
  const choose = (name: string) => {
    tick();
    setOpen(open === name ? null : name);
  };
  return (
    <>
      <View style={{ flexDirection: "row", gap: 8 }}>
        {months.map((m) => <Chip key={m} title={monthShort(m)} on={m === month} onPress={() => setPicked(m)} />)}
      </View>
      <Pressable
        accessible={false} style={{ alignSelf: "center", width: size, height: size, alignItems: "center", justifyContent: "center" }}
        onPress={(e) => {
          const x = e.nativeEvent.locationX - r;
          const y = e.nativeEvent.locationY - r;
          const far = Math.hypot(x, y);
          if (far < r * 0.55 || far > r) return;
          const turn = (Math.atan2(y, x) / (Math.PI * 2) + 1.25) % 1;
          const hit = pieces.find((p) => turn >= p.from && turn < p.to);
          if (hit) choose(hit.name);
        }}
      >
        <View pointerEvents="none" style={{ position: "absolute" }}>
          <Svg width={size} height={size}>
            {pieces.map((p) => (
              <Path key={p.name} d={slice(r, r * 0.62, p.from, p.to)} fill={potInk(c, p.index)} fillOpacity={p.opacity * (chosen && chosen.name !== p.name ? 0.3 : 1)} stroke={c.cell} strokeWidth={1.5} />
            ))}
          </Svg>
        </View>
        <View pointerEvents="none" style={{ width: size * 0.52, alignItems: "center" }}>
          <T v="meta" c="ink2" numberOfLines={2} style={{ textAlign: "center" }}>{chosen?.name ?? "Spent"}</T>
          <Fig p={chosen?.p ?? total} whole v="figure" />
        </View>
      </Pressable>
      <View>
        {pieces.map((row, i) => (
          <Fragment key={row.name}>
          <Pressable
            accessibilityRole="button" accessibilityState={{ expanded: row.name === open }} accessibilityLabel={`${row.name}, ${whole(row.p)}`} accessibilityHint="Shows it month by month"
            onPress={() => choose(row.name)}
            style={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 10, borderTopWidth: i ? 1 : 0, borderTopColor: c.hair2, backgroundColor: row.name === open ? c.selected : "transparent" }}
          >
            <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: potInk(c, row.index), opacity: row.opacity }} />
            <T v="small" numberOfLines={1} style={{ flex: 1 }}>{row.name}</T>
            <T v="small" c="ink3" style={lined}>{Math.round((row.p / total) * 100)}%</T>
            <T v="small" style={[lined, { minWidth: 64, textAlign: "right" }]}>{whole(row.p)}</T>
          </Pressable>
          {row.name === open ? <CategoryLines f={f} range={range} category={row.name} ink={potInk(c, row.index)} /> : null}
          </Fragment>
        ))}
      </View>
    </>
  );
}

/** One category month by month: its total, or each description on its own line. */
function CategoryLines({ f, range, category, ink }: { f: Figures; range: Range; category: string; ink: string }) {
  const c = useColours();
  const [mode, setMode] = useState<Mode>("total");
  const [off, setOff] = useState<string[]>([]);
  const { data } = useAnswer<DrillRow[]>(mode === "items" ? pathsFor.drill(range, category) : null, 300);
  const items = mode === "items";
  const lines = items && data ? linesOf(data, f.months, 12, (d) => d) : [];
  const at = (name: string) => lines.findIndex((l) => l.name === name);
  const inkOf = (name: string) => (items ? potInk(c, at(name)) : ink);
  const dashOf = (name: string) => DASHES[at(name) % DASHES.length]!;
  const shown = items ? lines.filter((l) => !off.includes(l.name)) : [{ name: category, vals: categoryVals(f, category), total: 0 }];
  const high = niceTop(Math.max(1, ...shown.flatMap((l) => l.vals)) * 1.08);
  return (
    <View style={{ gap: 10, paddingTop: 6 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <T v="title" numberOfLines={1} style={{ flex: 1 }}>{category}</T>
        <Segments label="Show" value={mode} onChange={setMode} options={MODES} width={162} />
      </View>
      {items && !data ? (
        <NoAnswer />
      ) : (
        <Plot
          months={f.months} high={high} height={200} label={`${category} each month`} values={(i) => shown.map((l) => whole(l.vals[i]!)).join(", ")}
          callout={(i) => <Held title={monthLong(f.months[i]!)} lines={shown.slice(0, 6).map((l) => ({ label: items ? l.name : "Spent", value: whole(l.vals[i]!) }))} />}
          over={(frame, i) => shown.map((l) => <HeldDot key={l.name} f={frame} i={i} v={l.vals[i]!} ink={inkOf(l.name)} />)}
        >
          {(frame) => shown.map((l) => <GlideLine key={l.name} f={frame} vals={l.vals} ink={inkOf(l.name)} dash={items ? dashOf(l.name) : undefined} dots={items ? undefined : c.cell} />)}
        </Plot>
      )}
      {lines.length ? (
        <>
          <View style={{ flexDirection: "row", gap: 18 }}>
            <Link title="Tick all" onPress={() => setOff([])} disabled={!off.length} />
            <Link title="Untick all" onPress={() => setOff(lines.map((l) => l.name))} disabled={off.length === lines.length} />
          </View>
          <Ticks
            rows={lines.map((l) => ({ name: l.name, ink: inkOf(l.name), dash: dashOf(l.name), value: whole(l.total) }))} off={off}
            onToggle={(n) => setOff(off.includes(n) ? off.filter((x) => x !== n) : [...off, n])}
          />
        </>
      ) : null}
    </View>
  );
}

// --- spending flow ------------------------------------------------------------------------

interface FlowRow {
  name: string;
  p: number;
  ink: string;
  opens: boolean;
}

/** Ribbons from income to each category and to what was saved. Tap one for its merchants. */
export function SpendingFlow({ f, range }: { f: Figures; range: Range }) {
  const c = useColours();
  const [w, setW] = useState(0);
  const [focus, setFocus] = useState<string | null>(null);
  const { data: flow } = useAnswer<Flow>(pathsFor.flow(range), 60);
  if (!flow) return <NoAnswer />;
  if (!flow.categories.length && !pence(flow.income)) return <Quiet>No payments in these months.</Quiet>;
  const inkOf = (category: string) => potInk(c, potIndex(f, category));
  const chosen = flow.categories.find((x) => x.name === focus);
  const rows: FlowRow[] = [];
  if (chosen) {
    const ink = inkOf(chosen.name);
    rows.push(...chosen.merchants.map((m) => ({ name: m.name, p: pence(m.total), ink, opens: false })));
    const rest = pence(chosen.total) - rows.reduce((s, r) => s + r.p, 0);
    if (rest > 0) rows.push({ name: `${chosen.name} (other)`, p: rest, ink, opens: false });
  } else {
    rows.push(...flow.categories.map((x) => ({ name: x.name, p: pence(x.total), ink: inkOf(x.name), opens: x.merchants.length > 0 })));
    if (pence(flow.unspent) > 0) rows.push({ name: "Unspent / Savings", p: pence(flow.unspent), ink: c.in, opens: false });
  }
  const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
  const total = Math.max(1, sum(rows.map((r) => r.p)));
  // Each row is tall enough to read and tap; its ribbon is as tall as its money.
  const node = rows.map((r) => Math.max(2, (r.p / total) * 230));
  const tall = node.map((h) => Math.max(44, h + 6));
  const height = sum(tall);
  const left = sum(node);
  const x1 = w * 0.34;
  const mid = (10 + x1) / 2;
  const ribbon = (i: number) => {
    const h = node[i]!;
    const a = (height - left) / 2 + sum(node.slice(0, i));
    const b = sum(tall.slice(0, i)) + (tall[i]! - h) / 2;
    return `M10 ${a}C${mid} ${a} ${mid} ${b} ${x1} ${b}V${b + h}C${mid} ${b + h} ${mid} ${a + h} 10 ${a + h}Z`;
  };
  const source = chosen ? { name: chosen.name, p: pence(chosen.total), ink: inkOf(chosen.name) } : { name: "Income", p: pence(flow.income), ink: c.in };
  return (
    <>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 44 }}>
        {chosen ? <Link title="All spending" icon="chevronL" onPress={() => setFocus(null)} /> : <View />}
        <T v="smallStrong" style={{ color: source.ink }}>{source.name} {whole(source.p)}</T>
      </View>
      <Animated.View key={focus ?? ""} entering={FadeIn.duration(220)} style={{ height }} onLayout={(e) => setW(e.nativeEvent.layout.width)}>
        {w ? (
          <View style={{ position: "absolute" }}>
            <Svg width={x1} height={height}>
              <Rect x={0} y={(height - left) / 2} width={10} height={left} rx={2} fill={source.ink} />
              {rows.map((r, i) => <Path key={r.name} d={ribbon(i)} fill={r.ink} fillOpacity={0.3} />)}
            </Svg>
          </View>
        ) : null}
        <View style={{ marginLeft: x1 }}>
          {rows.map((r, i) => (
            <Pressable
              key={r.name} disabled={!r.opens} accessibilityRole={r.opens ? "button" : "text"} accessibilityLabel={`${r.name}, ${whole(r.p)}`} accessibilityHint={r.opens ? "Shows its merchants" : undefined}
              onPress={() => (tick(), setFocus(r.name))} style={{ height: tall[i], flexDirection: "row", alignItems: "center", gap: 8 }}
            >
              <View style={{ width: 8, height: node[i], borderRadius: 2, backgroundColor: r.ink }} />
              <T v="small" numberOfLines={1} style={{ flex: 1 }}>{r.name}</T>
              <T v="small" c="ink2" style={lined}>{whole(r.p)}</T>
              {r.opens ? <Icon name="chevronR" size={14} color={c.ink3} /> : <View style={{ width: 14 }} />}
            </Pressable>
          ))}
        </View>
      </Animated.View>
    </>
  );
}
