// The Dashboard: the web's graphs in the same order, one under another. The box above the
// first two chooses a pot and a category for both, and stays put while they scroll by.

import DatePicker, { DateTimePickerAndroid } from "@react-native-community/datetimepicker";
import { router } from "expo-router";
import { type ReactElement, useState } from "react";
import { Platform, View } from "react-native";
import { ScrollView } from "react-native-gesture-handler";
import { NOT_HERE, Scrolled, ScrolledContext } from "@/dashboard/Card";
import { Fold, Rings, SpendingFlow } from "@/dashboard/Folds";
import { EachMonth, InAndOut, PotLines, SavedEach, TopMerchants, WhereItWent, Year } from "@/dashboard/Main";
import { Table } from "@/dashboard/Table";
import { reloadDash, useDash } from "@/dashboard/data";
import { dayLong, isoDay, isoMonth, shiftMonth } from "@/lib/dates";
import { EVERYTHING, type Figures, type Focus, type GraphId, PRESETS, type Preset, type Range, fit, focusCategories, focusPot, focused, rangeLabel } from "@/lib/figures";
import { usePrefs } from "@/lib/prefs";
import { say, useStore } from "@/lib/session";
import { Page } from "@/ui/Page";
import { Busy, Chip, Empty, Group, Line, Link, T } from "@/ui/kit";
import { Menu, Sheet } from "@/ui/over";
import { useColours } from "@/ui/theme";

export default function DashboardScreen() {
  const store = useStore();
  const { hiddenGraphs } = usePrefs();
  const [chosen, setChosen] = useState<Preset | null>(null);
  const [custom, setCustom] = useState<Range>(() => ({ start: `${shiftMonth(isoMonth(new Date()), -11)}-01`, end: isoDay(new Date()) }));
  const [dating, setDating] = useState(false);
  const [wanted, setFocus] = useState(EVERYTHING);
  const [labelling, setLabelling] = useState(false);
  const [scrolled] = useState(() => new Scrolled());
  const { figures: f, range, preset, statements, categories, problem } = useDash(chosen, custom);

  const recategorise = async () => {
    setLabelling(true);
    try {
      await store.ask("POST", "/dashboard/recategorise");
      await Promise.all([reloadDash(store, range), store.sync()]);
      say("Labelled every payment again.");
    } catch (e) {
      say(`The payments couldn’t be labelled again. ${(e as Error).message}.`, { bad: true });
    }
    setLabelling(false);
  };
  const right = (
    <View style={{ flexDirection: "row" }}>
      <Menu
        label="Months shown" icon="calendar"
        items={PRESETS.filter((p) => p.id !== "statements" || statements).map((p) => ({
          title: p.label, on: p.id === preset, onPress: () => (p.id === "custom" ? setDating(true) : setChosen(p.id)),
        }))}
      />
      <Menu label="More" items={[{ title: labelling ? "Recategorising…" : "Recategorise", icon: "refresh", disabled: labelling, onPress: () => void recategorise() }]} />
    </View>
  );

  // One flat list, so the box can be a heading that stays put.
  const parts: ReactElement[] = [];
  const stuck: number[] = [];
  const shows = (id: GraphId) => !hiddenGraphs.includes(id);
  if (!f) {
    parts.push(
      problem ? (
        <Empty key="none" icon="cloudOff" title="The Dashboard isn’t on this phone yet" action={{ title: "Try again", onPress: () => void reloadDash(store, range) }}>{NOT_HERE}</Empty>
      ) : (
        <Busy key="none" height={320} />
      )
    );
  } else if (!f.months.length) {
    parts.push(<Empty key="empty" icon="dashboard" title="Nothing to show yet">Once payments come in from a bank or a statement, each month appears here.</Empty>);
  } else {
    const focus = fit(f, wanted);
    parts.push(<T key="range" v="small" c="ink2" style={{ paddingHorizontal: 16 }}>{rangeLabel(f.months)}</T>);
    if (shows("monthly_spend") || shows("pot_drilldown")) {
      stuck.push(parts.length);
      parts.push(<FocusBox key="box" f={f} focus={focus} onFocus={setFocus} />);
      if (shows("monthly_spend")) {
        parts.push(<EachMonth key="each" f={f} focus={focus} onPick={(pot) => setFocus(focusPot(f, focus)?.name === pot ? EVERYTHING : { pot, category: null })} />);
      }
      if (shows("pot_drilldown")) parts.push(<PotLines key="lines" f={f} focus={focus} range={range} />);
      // An empty heading pushes the box away once its two graphs have gone by.
      stuck.push(parts.length);
      parts.push(<View key="end" style={{ height: 1, marginBottom: -19 }} />);
    }
    if (shows("year_summary")) parts.push(<Year key="year" f={f} />);
    if (shows("income_vs_expenses")) parts.push(<InAndOut key="in" f={f} />);
    if (shows("spending_by_category")) parts.push(<WhereItWent key="where" f={f} />);
    if (shows("top_merchants")) parts.push(<TopMerchants key="top" f={f} />);
    if (shows("unspent_money")) parts.push(<SavedEach key="saved" f={f} />);
    if (shows("category_rings")) parts.push(<Fold key="rings" id="category_rings" title="Spending by category"><Rings f={f} range={range} /></Fold>);
    if (shows("spending_flow")) parts.push(<Fold key="flow" id="spending_flow" title="Spending flow"><SpendingFlow f={f} range={range} /></Fold>);
    if (shows("category_month_table")) parts.push(<Fold key="table" id="category_month_table" title="Categories by month"><Table range={range} categories={categories} /></Fold>);
    if (parts.length === 1) {
      parts.push(
        <Empty key="hidden" icon="dashboard" title="Every graph is hidden" action={{ title: "Open Settings", onPress: () => router.navigate("/settings") }}>Choose which to show in Settings.</Empty>
      );
    }
  }
  return (
    <ScrolledContext value={scrolled}>
      <Page
        title="Dashboard" right={right} onRefresh={() => reloadDash(store, range)}
        scroll={{ stickyHeaderIndices: stuck, onScroll: scrolled.tell, scrollEventThrottle: 100, contentContainerStyle: { paddingHorizontal: 0 }, testID: "dashboard" }}
      >
        {parts}
      </Page>
      {dating ? (
        <DatesSheet
          range={custom} onClose={() => setDating(false)}
          onChoose={(r) => {
            setCustom(r);
            setChosen("custom");
            setDating(false);
          }}
        />
      ) : null}
    </ScrolledContext>
  );
}

// --- the box ------------------------------------------------------------------------------

function Chips({ label, children }: { label: string; children: ReactElement[] }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityLabel={label} contentContainerStyle={{ gap: 8, paddingHorizontal: 16, paddingVertical: 4 }}>
      {children}
    </ScrollView>
  );
}

function FocusBox({ f, focus, onFocus }: { f: Figures; focus: Focus; onFocus: (f: Focus) => void }) {
  const c = useColours();
  const chosen = focusPot(f, focus);
  const all = !focus.pot && !focus.category;
  return (
    <View style={{ backgroundColor: c.paper, paddingVertical: 6, gap: 2, borderBottomWidth: 1, borderBottomColor: c.hair }}>
      <T v="meta" c="ink2" numberOfLines={1} style={{ paddingHorizontal: 16 }}>
        {all ? "All pots · tap a pot to look closer" : `${focused(f, focus).title} · tap it again for every ${focus.category ? "category" : "pot"}`}
      </T>
      <Chips label="Pots">
        {f.series.map((s) => (
          <Chip key={s.name} title={s.name} pot={s.index} on={chosen === s} onPress={() => onFocus(chosen === s ? EVERYTHING : { pot: s.name, category: null })} />
        ))}
      </Chips>
      <Chips label="Categories">
        {[
          <Chip key="" title="All" on={!focus.category} onPress={() => onFocus({ pot: focus.pot, category: null })} />,
          ...focusCategories(f, focus).map((x) => (
            <Chip key={x} title={x} on={focus.category === x} onPress={() => onFocus({ pot: focus.pot, category: focus.category === x ? null : x })} />
          )),
        ]}
      </Chips>
    </View>
  );
}

// --- choosing dates -----------------------------------------------------------------------

const dateOf = (iso: string) => new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));

function DatesSheet({ range, onClose, onChoose }: { range: Range; onClose: () => void; onChoose: (r: Range) => void }) {
  const [r, setR] = useState(range);
  const c = useColours();
  const row = (which: "start" | "end") => {
    const value = dateOf(r[which]);
    const limits = which === "start" ? { maximumDate: dateOf(r.end) } : { minimumDate: dateOf(r.start), maximumDate: new Date() };
    const set = (d: Date | undefined) => {
      if (d) setR({ ...r, [which]: isoDay(d) });
    };
    return (
      <Line label={which === "start" ? "From" : "To"} last={which === "end"}>
        {Platform.OS === "ios" ? (
          <DatePicker value={value} mode="date" display="compact" themeVariant={c.night ? "dark" : "light"} {...limits} onChange={(_, d) => set(d)} />
        ) : (
          <Link title={dayLong(r[which])} onPress={() => DateTimePickerAndroid.open({ value, mode: "date", ...limits, onChange: (e, d) => (e.type === "set" ? set(d) : undefined) })} />
        )}
      </Line>
    );
  };
  return (
    <Sheet title="Choose dates" onClose={onClose} action={{ title: "Show", onPress: () => onChoose(r) }}>
      <Group>
        {row("start")}
        {row("end")}
      </Group>
    </Sheet>
  );
}
