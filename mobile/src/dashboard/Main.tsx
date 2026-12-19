// The Dashboard's main cards. The figures behind them are in src/lib/figures.ts.

import { type ReactNode, useContext, useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withTiming } from "react-native-reanimated";
import Svg, { Line, Path, Rect, Text as SvgText } from "react-native-svg";
import { isoMonth, monthLong, monthName, monthShort } from "@/lib/dates";
import { type Figures, type Focus, type Line as Merchant, type Range, type Series, THE_REST, categoryVals, focusPot, focused, linesOf, niceTop } from "@/lib/figures";
import { gbp, pence } from "@/lib/money";
import { useAnswers, useStatus } from "@/lib/session";
import type { DrillRow } from "@/lib/types";
import { Icon } from "@/ui/Icon";
import { BudgetLine, DASHES, type Frame, GlideBars, GlideLine, Held, HeldDot, Plot, SeenContext, Swatch } from "@/ui/charts";
import { Busy, Line as Fact, Fig, PotKey, Row, Segments, T, tick } from "@/ui/kit";
import { chartFont, potInk, repeats, useColours } from "@/ui/theme";
import { Card, NOT_HERE, Quiet } from "./Card";
import { pathsFor } from "./data";

const whole = (p: number) => gbp(p, { whole: true });
const lined = { fontVariant: ["tabular-nums" as const] };

type HeldLine = Parameters<typeof Held>[0]["lines"][number];

/** "Under budget £40", or over it, for a held month. */
function against(budget: number | null, spent: number): HeldLine[] {
  if (!budget) return [];
  const left = budget - spent;
  return [{ label: left >= 0 ? "Under budget" : "Over budget", value: whole(Math.abs(left)), c: left >= 0 ? "ink" : "over" }];
}

// --- each month ---------------------------------------------------------------------------

interface Band {
  id: string;
  pot: string;
  ink: string;
  opacity: number;
  vals: number[];
}

/**
 * Each month's spending stacked by pot, against the budget. The pot in focus drops to the
 * bottom of each bar in full ink and the others fade back; a category sits under the rest
 * of its pot.
 */
export function EachMonth({ f, focus, onPick }: { f: Figures; focus: Focus; onPick: (pot: string) => void }) {
  const c = useColours();
  const chosen = focusPot(f, focus);
  const plain = (s: Series, opacity: number): Band => ({ id: s.name, pot: s.name, ink: potInk(c, s.index), opacity, vals: s.vals });
  const bands: Band[] = [];
  if (!chosen) {
    bands.push(...f.series.map((s) => plain(s, repeats(s.index) ? 0.42 : 1)));
  } else {
    if (focus.category) {
      const part = categoryVals(f, focus.category);
      const ink = potInk(c, chosen.index);
      bands.push({ id: "category", pot: chosen.name, ink, opacity: 1, vals: part });
      bands.push({ id: chosen.name, pot: chosen.name, ink, opacity: 0.34, vals: chosen.vals.map((v, i) => v - part[i]!) });
    } else {
      bands.push(plain(chosen, repeats(chosen.index) ? 0.62 : 1));
    }
    bands.push(...f.series.filter((s) => s !== chosen).map((s) => plain(s, 0.16)));
  }
  const stacked: (Band & { base: number[]; top: number[] })[] = [];
  let floor = f.months.map(() => 0);
  for (const b of bands) {
    const top = floor.map((v, i) => v + Math.max(0, b.vals[i]!));
    stacked.push({ ...b, base: floor, top });
    floor = top;
  }
  // The same scale whatever is in focus, so bars glide rather than stretch.
  const high = niceTop(Math.max(...f.totals, f.budget ?? 0, 1) * 1.08);
  const { title, vals, budget } = focused(f, focus);
  return (
    <Card id="monthly_spend" title="Each month">
      <Plot
        months={f.months} high={high} height={240} label={`Each month, ${title}`} values={(i) => whole(vals[i]!)}
        onTap={(i, v) => {
          const band = stacked.find((b) => b.top[i]! > b.base[i]! && v > 0 && v <= b.top[i]!);
          if (!band) return;
          tick();
          onPick(band.pot);
        }}
        callout={(i) => (
          <Held
            title={monthLong(f.months[i]!)}
            lines={[
              { label: chosen ? title : "Spent", value: whole(vals[i]!) },
              ...against(budget, vals[i]!),
              ...(chosen ? [{ label: "All pots", value: whole(f.totals[i]!), c: "ink2" as const }] : []),
            ]}
          />
        )}
      >
        {(frame) => (
          <>
            {stacked.map((b) => <GlideBars key={b.id} f={frame} base={b.base} top={b.top} ink={b.ink} opacity={b.opacity} />)}
            {budget ? <BudgetLine f={frame} v={budget} label={`${chosen ? `${title} budget` : "Budget"} ${whole(budget)}`} /> : null}
          </>
        )}
      </Plot>
    </Card>
  );
}

// --- the line below it --------------------------------------------------------------------

export type Mode = "total" | "items";
export const MODES: { value: Mode; label: string }[] = [{ value: "total", label: "Total" }, { value: "items", label: "Itemised" }];

/** The same choice as a line against its budget, or itemised by merchant. */
export function PotLines({ f, focus, range }: { f: Figures; focus: Focus; range: Range }) {
  const c = useColours();
  const { connected } = useStatus();
  const [mode, setMode] = useState<Mode>("total");
  const [off, setOff] = useState<string[]>([THE_REST]);
  const { title, vals, budget, series } = focused(f, focus);
  const ink = series ? potInk(c, series.index) : c.ink;
  const wanted = focus.category ? [focus.category] : (series?.categories ?? f.series.flatMap((s) => s.categories));
  const answers = useAnswers<DrillRow[]>(mode === "items" ? wanted.map((x) => pathsFor.drill(range, x)) : [], 300);
  const waiting = mode === "items" && (answers.length < wanted.length || answers.some((a) => !a));
  const lines = mode === "items" && !waiting ? linesOf(answers.flatMap((a) => a ?? []), f.months) : [];
  const inkOf = (l: Merchant) => (l.name === THE_REST ? c.ink3 : potInk(c, lines.indexOf(l)));
  const dashOf = (l: Merchant) => DASHES[lines.indexOf(l) % DASHES.length]!;
  const shown = lines.filter((l) => !off.includes(l.name));
  const values = mode === "total" ? [...vals, budget ?? 0] : shown.flatMap((l) => l.vals);
  const low = Math.min(0, ...values);
  const high = niceTop(Math.max(1, ...values) * 1.08);
  return (
    <Card id="pot_drilldown" title={title} pot={series?.index} right={<Segments label="Show" value={mode} onChange={setMode} options={MODES} width={162} />}>
      {waiting ? (
        connected ? <Busy height={210} /> : <Quiet>{NOT_HERE}</Quiet>
      ) : (
        <Plot
          months={f.months} low={low < 0 ? -niceTop(-low * 1.08) : 0} high={high} height={210} label={`${title} each month${mode === "items" ? ", by merchant" : ""}`}
          values={(i) => (mode === "total" ? whole(vals[i]!) : shown.map((l) => `${l.name} ${whole(l.vals[i]!)}`).join(", "))}
          callout={(i) => (
            <Held
              title={monthLong(f.months[i]!)}
              lines={
                mode === "items"
                  ? shown.map((l) => ({ label: l.name, value: whole(l.vals[i]!) }))
                  : [{ label: "Spent", value: whole(vals[i]!), c: vals[i]! < 0 ? "in" : "ink" }, ...against(budget, vals[i]!)]
              }
            />
          )}
          over={(frame, i) =>
            mode === "total" ? <HeldDot f={frame} i={i} v={vals[i]!} ink={ink} /> : shown.map((l) => <HeldDot key={l.name} f={frame} i={i} v={l.vals[i]!} ink={inkOf(l)} />)
          }
        >
          {(frame) => (
            <>
              {low < 0 ? <Line x1={0} x2={frame.w} y1={frame.y(0)} y2={frame.y(0)} stroke={c.ink3} strokeWidth={1} /> : null}
              {mode === "total" && budget ? <BudgetLine f={frame} v={budget} label={`Budget ${whole(budget)}`} /> : null}
              {mode === "total" ? <GlideLine key="total" f={frame} vals={vals} ink={ink} width={2.5} dots={c.cell} /> : null}
              {shown.map((l) => <GlideLine key={l.name} f={frame} vals={l.vals} ink={inkOf(l)} dash={dashOf(l)} />)}
            </>
          )}
        </Plot>
      )}
      {mode === "items" && !waiting ? (
        lines.length ? (
          <Ticks
            rows={lines.map((l) => ({ name: l.name, ink: inkOf(l), dash: dashOf(l), value: whole(l.total) }))} off={off}
            onToggle={(name) => setOff(off.includes(name) ? off.filter((n) => n !== name) : [...off, name])}
          />
        ) : (
          <Quiet>No payments in these months.</Quiet>
        )
      ) : null}
    </Card>
  );
}

/** A key whose lines tick on and off. */
export function Ticks({ rows, off, onToggle }: { rows: { name: string; ink: string; dash: string; value: string }[]; off: string[]; onToggle: (name: string) => void }) {
  const c = useColours();
  return (
    <View>
      {rows.map((r, i) => {
        const on = !off.includes(r.name);
        return (
          <Pressable
            key={r.name} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={`${r.name}, ${r.value}`} onPress={() => (tick(), onToggle(r.name))}
            style={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 10, borderTopWidth: i ? 1 : 0, borderTopColor: c.hair2 }}
          >
            <View style={{ width: 20, height: 20, borderRadius: 3, borderWidth: 1.5, borderColor: on ? c.act : c.ink3, backgroundColor: on ? c.act : "transparent", alignItems: "center", justifyContent: "center" }}>
              {on ? <Icon name="check" size={14} color={c.actInk} weight={3} /> : null}
            </View>
            <Swatch ink={r.ink} dash={r.dash} />
            <T v="small" numberOfLines={1} style={{ flex: 1 }}>{r.name}</T>
            <T v="small" c="ink2" style={lined}>{r.value}</T>
          </Pressable>
        );
      })}
    </View>
  );
}

// --- the year so far ----------------------------------------------------------------------

/** Rows that run to the edges of a card. */
function Edge({ children }: { children: ReactNode }) {
  return <View style={{ marginHorizontal: -14, marginBottom: -14 }}>{children}</View>;
}

export function Year({ f }: { f: Figures }) {
  const rows = f.inOut;
  const n = rows.length;
  if (!n) return null;
  const sum = (of: (r: (typeof rows)[number]) => number) => rows.reduce((s, r) => s + of(r), 0);
  const saved = sum((r) => r.saved);
  const first = rows[0]!.month;
  const last = rows[n - 1]!.month;
  const highest = rows.reduce((a, b) => (b.out > a.out ? b : a));
  const lowest = rows.reduce((a, b) => (b.out < a.out ? b : a));
  const facts: { name: string; value: string; bad?: boolean }[] = [
    { name: "Average month out", value: whole(Math.round(sum((r) => r.out) / n)) },
    { name: "Average month in", value: whole(Math.round(sum((r) => r.in) / n)) },
  ];
  if (f.budget) {
    const over = f.months.filter((m, i) => rows.some((r) => r.month === m) && f.totals[i]! > f.budget!).length;
    facts.push({ name: "Months over budget", value: `${over} of ${n}`, bad: over > 0 });
  }
  facts.push({ name: "Highest month", value: `${monthShort(highest.month)} · ${whole(highest.out)}` }, { name: "Lowest month", value: `${monthShort(lowest.month)} · ${whole(lowest.out)}` });
  const big = (name: string, p: number) => (
    <View accessible style={{ flex: 1 }}>
      <T v="small" c="ink2">{name}</T>
      <Fig p={p} whole v="large" c={p >= 0 ? "in" : "over"} />
    </View>
  );
  return (
    <Card id="year_summary" title={first.endsWith("-01") && first.slice(0, 4) === last.slice(0, 4) ? "The year so far" : "These months"}>
      <View style={{ flexDirection: "row", gap: 16 }}>
        {big("Saved", saved)}
        {big("A month", Math.round(saved / n))}
      </View>
      <Edge>
        {facts.map((x, i) => (
          <Fact key={x.name} label={x.name} v="small" last={i === facts.length - 1}>
            <T v="small" c={x.bad ? "over" : "ink"} style={lined}>{x.value}</T>
          </Fact>
        ))}
      </Edge>
    </Card>
  );
}

// --- in and out ---------------------------------------------------------------------------

function Dot({ name, ink }: { name: string; ink: string }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: ink }} />
      <T v="small" c="ink2">{name}</T>
    </View>
  );
}

export function InAndOut({ f }: { f: Figures }) {
  const c = useColours();
  const rows = f.inOut;
  if (!rows.length) return null;
  const ins = rows.map((r) => r.in);
  const outs = rows.map((r) => r.out);
  const some = [...ins, ...outs].filter((v) => v > 0);
  const low = some.length ? Math.max(0, Math.min(...some) * 0.9) : 0;
  const high = Math.max(niceTop(Math.max(1, ...some) * 1.05), low + 1);
  return (
    <Card id="income_vs_expenses" title="In and out" right={<View style={{ flexDirection: "row", gap: 12 }}><Dot name="In" ink={c.in} /><Dot name="Out" ink={c.ink} /></View>}>
      <Plot
        months={rows.map((r) => r.month)} low={low} high={high} label="Money in against money out" values={(i) => `in ${whole(ins[i]!)}, out ${whole(outs[i]!)}`}
        callout={(i) => {
          const { month, saved } = rows[i]!;
          return (
            <Held
              title={monthLong(month)}
              lines={[
                { label: "In", value: whole(ins[i]!), c: "in" },
                { label: "Out", value: whole(outs[i]!) },
                { label: saved >= 0 ? "Saved" : "Overspent", value: whole(Math.abs(saved)), c: saved >= 0 ? "in" : "over" },
              ]}
            />
          );
        }}
        over={(frame, i) => (
          <>
            <HeldDot f={frame} i={i} v={ins[i]!} ink={c.in} />
            <HeldDot f={frame} i={i} v={outs[i]!} ink={c.ink} />
          </>
        )}
      >
        {(frame) => (
          <>
            <GlideLine f={frame} vals={ins} ink={c.in} dots={c.cell} rest={low} />
            <GlideLine f={frame} vals={outs} ink={c.ink} dots={c.cell} rest={low} />
          </>
        )}
      </Plot>
    </Card>
  );
}

// --- where the money went -----------------------------------------------------------------

/** Unrolls from the left the first time it's seen, `after` a beat if it follows another. */
function Unroll({ to, children, after = 0 }: { to: number; children: ReactNode; after?: number }) {
  const seen = useContext(SeenContext);
  const still = useReducedMotion();
  const w = useSharedValue(still ? to : 0);
  useEffect(() => {
    if (still) w.set(to);
    else if (seen) w.set(withDelay(after, withTiming(to, { duration: 420, easing: Easing.out(Easing.cubic) })));
  }, [seen, still, to, after, w]);
  const style = useAnimatedStyle(() => ({ width: w.get() }));
  return <Animated.View style={[{ overflow: "hidden" }, style]}>{children}</Animated.View>;
}

/** The last whole month: each pot's share, and what was saved. */
export function WhereItWent({ f }: { f: Figures }) {
  const c = useColours();
  const [w, setW] = useState(0);
  const now = isoMonth(new Date());
  const month = [...f.months].reverse().find((m) => m < now) ?? f.months[f.months.length - 1];
  if (!month) return null;
  const at = f.months.indexOf(month);
  const spent = f.series.map((s) => ({ name: s.name, index: s.index, value: s.vals[at]! })).filter((s) => s.value > 0);
  const out = spent.reduce((s, p) => s + p.value, 0);
  const saved = Math.max(0, (f.inOut.find((r) => r.month === month)?.in ?? 0) - out);
  const pieces = spent.length + (saved ? 1 : 0);
  const wide = (v: number) => Math.max(2, ((w - (pieces - 1) * 2) * v) / Math.max(1, out + saved));
  return (
    <Card id="spending_by_category" title={`Where ${monthName(month)}’s money went`}>
      <View
        accessible accessibilityRole="image" onLayout={(e) => setW(e.nativeEvent.layout.width)} style={{ height: 26 }}
        accessibilityLabel={[...spent.map((p) => `${p.name} ${whole(p.value)}`), ...(saved ? [`saved ${whole(saved)}`] : [])].join(", ")}
      >
        {w ? (
          <Unroll to={w}>
            <View style={{ width: w, flexDirection: "row", gap: 2, height: 26 }}>
              {spent.map((p) => <View key={p.name} style={{ width: wide(p.value), backgroundColor: potInk(c, p.index), opacity: repeats(p.index) ? 0.42 : 1, borderRadius: 1 }} />)}
              {saved ? (
                <Svg width={wide(saved)} height={26}>
                  <Rect x={0.5} y={0.5} width={Math.max(1, wide(saved) - 1)} height={25} fill={c.in} fillOpacity={0.18} stroke={c.in} strokeDasharray="3 2" />
                </Svg>
              ) : null}
            </View>
          </Unroll>
        ) : null}
      </View>
      <Edge>
        {spent.map((p, i) => (
          <Row key={p.name} last={!saved && i === spent.length - 1} style={{ minHeight: 42 }}>
            <PotKey index={p.index} />
            <T v="small" style={{ flex: 1 }}>{p.name}</T>
            <T v="small" style={lined}>{whole(p.value)}</T>
          </Row>
        ))}
        {saved ? (
          <Row last style={{ minHeight: 42 }}>
            <T v="small" c="in" style={{ flex: 1 }}>Saved</T>
            <T v="small" c="in" style={lined}>{whole(saved)}</T>
          </Row>
        ) : null}
      </Edge>
    </Card>
  );
}

// --- top merchants ------------------------------------------------------------------------

export function TopMerchants({ f }: { f: Figures }) {
  const c = useColours();
  const [w, setW] = useState(0);
  const most = Math.max(1, ...f.merchants.map((m) => pence(m.total)));
  return (
    <Card id="top_merchants" title="Top merchants">
      {f.merchants.length ? (
        <View style={{ gap: 12 }} onLayout={(e) => setW(e.nativeEvent.layout.width)}>
          {f.merchants.map((m, i) => {
            const p = pence(m.total);
            return (
              <View key={m.merchant} accessible accessibilityLabel={`${m.merchant}, ${whole(p)}, ${m.count} payment${m.count === 1 ? "" : "s"}`} style={{ gap: 5 }}>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <T v="small" numberOfLines={1} style={{ flex: 1 }}>{m.merchant}</T>
                  <T v="small" c="ink3">{m.count}×</T>
                  <T v="smallStrong" style={lined}>{whole(p)}</T>
                </View>
                <View style={{ height: 5, borderRadius: 3, backgroundColor: c.hair2 }}>
                  {w ? <Unroll to={(w * Math.max(0, p)) / most} after={i * 45}><View style={{ height: 5, borderRadius: 3, backgroundColor: c.act }} /></Unroll> : null}
                </View>
              </View>
            );
          })}
        </View>
      ) : (
        <Quiet>No merchants in these months.</Quiet>
      )}
    </Card>
  );
}

// --- saved each month ---------------------------------------------------------------------

const SHARE = 0.58;

function Bar({ f, i, v, ink }: { f: Frame; i: number; v: number; ink: string }) {
  const w = Math.min(f.step * SHARE, 44);
  return <Path d={`M${f.x(i) - w / 2} ${f.y(0)}V${f.y(v)}h${w}V${f.y(0)}Z`} fill={ink} />;
}

/** Above the line saved, below it overspent. Tap a month to read it. */
export function SavedEach({ f }: { f: Figures }) {
  const c = useColours();
  const [picked, setPicked] = useState<string | null>(null);
  const rows = f.inOut.slice(-14);
  if (!rows.length) return null;
  const reach = (sign: 1 | -1) => Math.max(0, ...rows.map((r) => r.saved * sign));
  const high = niceTop(Math.max(1, reach(1)) * 1.15);
  // Room under the line only if a month went there
  const low = reach(-1) ? -niceTop(reach(-1) * 1.25) : 0;
  const on = rows.findIndex((r) => r.month === picked);
  const zero = rows.map(() => 0);
  const inkFor = (v: number) => (v < 0 ? c.over : c.in);
  const faint = on < 0 ? 1 : 0.35;
  return (
    <Card id="unspent_money" title="Saved each month">
      <Plot
        months={rows.map((r) => r.month)} low={low} high={high} height={210} axis={false} label="Saved each month"
        values={(i) => `${rows[i]!.saved < 0 ? "overspent" : "saved"} ${whole(Math.abs(rows[i]!.saved))}`}
        onTap={(i) => (tick(), setPicked(picked === rows[i]!.month ? null : rows[i]!.month))}
      >
        {(frame) => (
          <>
            <GlideBars f={frame} share={SHARE} base={zero} top={rows.map((r) => Math.max(0, r.saved))} ink={c.in} opacity={faint} />
            <GlideBars f={frame} share={SHARE} base={zero} top={rows.map((r) => Math.min(0, r.saved))} ink={c.over} opacity={faint} />
            {on < 0 ? null : <Bar f={frame} i={on} v={rows[on]!.saved} ink={inkFor(rows[on]!.saved)} />}
            <Line x1={0} x2={frame.w} y1={frame.y(0)} y2={frame.y(0)} stroke={c.ink3} strokeWidth={1} />
            {rows.map((r, i) =>
              rows.length <= 6 || i === on ? (
                <SvgText
                  key={r.month} x={Math.min(frame.w - 22, Math.max(22, frame.x(i)))} y={frame.y(r.saved) + (r.saved < 0 ? 14 : -5)} textAnchor="middle"
                  fill={inkFor(r.saved)} {...chartFont} fontWeight={i === on ? "600" : "400"}
                >
                  {whole(r.saved)}
                </SvgText>
              ) : null
            )}
          </>
        )}
      </Plot>
    </Card>
  );
}
