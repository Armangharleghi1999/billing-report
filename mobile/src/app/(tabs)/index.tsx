// Pots: what's left this month, as one ring and then pot by pot.

import { router } from "expo-router";
import { useState } from "react";
import { View, useWindowDimensions } from "react-native";
import { withBudgets } from "@/lib/changes";
import { ago, monthName, ukTime } from "@/lib/dates";
import { gbp, gbpShort, pence, toMoney, typed } from "@/lib/money";
import { usePots } from "@/lib/pots";
import { say, useAnswer, useStore } from "@/lib/session";
import type { Pot, PotsAnswer } from "@/lib/types";
import { Icon } from "@/ui/Icon";
import { Page } from "@/ui/Page";
import { Reorder } from "@/ui/Reorder";
import { Busy, Empty, Fig, Field, Group, Line, Link, Pill, PotKey, Problem, Row, STATUS, StatusPill, T } from "@/ui/kit";
import { EngravedBar, Rosette } from "@/ui/marks";
import { potInk, useColours } from "@/ui/theme";

export default function PotsScreen() {
  const store = useStore();
  const { answer } = usePots();
  const { problem } = useAnswer("/pots");
  /** Edit pots: what's typed for each pot; null when not editing. */
  const [drafts, setDrafts] = useState<Record<number, string> | null>(null);

  if (!answer) {
    return (
      <Page title="Pots">
        {problem ? (
          <Empty icon="cloudOff" title="Your pots aren't on this phone yet" action={{ title: "Try again", onPress: () => void store.refresh() }}>
            They'll appear here the first time the server answers, and stay here from then on.
          </Empty>
        ) : (
          <Busy height={320} />
        )}
      </Page>
    );
  }
  if (drafts) return <EditPots saved={answer} drafts={drafts} setDrafts={setDrafts} />;
  const edit = () => setDrafts(Object.fromEntries(answer.pots.map((p) => [p.id, (pence(p.budget) / 100).toString()])));
  const synced = ukTime(answer.last_synced_at);
  return (
    <Page title={monthName(answer.month)} right={answer.pots.length ? <View style={{ paddingRight: 10 }}><Link title="Edit" onPress={edit} /></View> : null}>
      <Overview answer={answer} />
      {answer.pots.length ? (
        <Group title="Pots" note={`${synced ? `Bank data from ${ago(synced)}. ` : ""}Hold a pot and drag to reorder.`}>
          <Reorder
            ids={answer.pots.map((p) => p.id)}
            names={answer.pots.map((p) => p.name)}
            onOrder={(pot_ids) => void store.change({ kind: "order", pot_ids }).catch((e: Error) => say(`The new order couldn't be saved. ${e.message}`, { bad: true }))}
            render={(i) => <PotRow pot={answer.pots[i]!} index={i} today={answer.month_fraction} last={i === answer.pots.length - 1} />}
          />
        </Group>
      ) : (
        <Empty icon="pots" title="No pots yet">Set up your pots on the web, and they'll appear here.</Empty>
      )}
    </Page>
  );
}

function Overview({ answer }: { answer: PotsAnswer }) {
  const c = useColours();
  const { width } = useWindowDimensions();
  const size = Math.min(260, width - 110);
  const sum = (of: (p: Pot) => string) => answer.pots.reduce((s, p) => s + pence(of(p)), 0);
  const budget = pence(answer.total_budget);
  const left = pence(answer.total_remaining);
  const unconfirmed = pence(answer.unconfirmed_spend);
  return (
    <View style={{ gap: 14 }}>
      <T v="small" c="ink2">Day {answer.day_of_month} of {answer.days_in_month}</T>
      <View accessible accessibilityRole="image" accessibilityLabel={`${gbp(left)} left of ${gbpShort(budget)} this month`} style={{ alignItems: "center", marginTop: -12 }}>
        <Rosette
          size={size} budget={budget} net={budget - left} pending={sum((p) => p.pending)} upfront={sum((p) => p.upfront)} today={answer.month_fraction} ink={potInk(c, 0)}
        >
          <View style={{ width: size * 0.58, alignItems: "center" }}>
            <Fig p={left} v="large" c={left < 0 ? "over" : "ink"} />
            <T v="label" c="ink2" maxFontSizeMultiplier={1.1}>LEFT OF {gbpShort(budget)}</T>
          </View>
        </Rosette>
      </View>
      <Group>
        <Line label="Spent"><Fig p={pence(answer.total_spent)} /></Line>
        <Line label="In" last={!unconfirmed && !answer.unallocated_count && !pence(answer.unpotted_spend)}><Fig p={pence(answer.total_income)} plus c="in" /></Line>
        {pence(answer.unpotted_spend) ? <Line label="Not in a pot" last={!unconfirmed && !answer.unallocated_count}><Fig p={pence(answer.unpotted_spend)} /></Line> : null}
        {answer.unallocated_count ? (
          <Row last={!unconfirmed} onPress={() => router.navigate("/review")} label={`${gbp(pence(answer.unallocated_income))} in, waiting for a category`}>
            <T c="ink2" style={{ flex: 1 }}>In, waiting for a category</T>
            <Fig p={pence(answer.unallocated_income)} plus c="in" />
            <Icon name="chevronR" size={16} color={c.ink3} />
          </Row>
        ) : null}
        {unconfirmed ? (
          <Row last onPress={() => router.navigate("/review")} label={`${gbp(unconfirmed)} to review`}>
            <T c="ink2" style={{ flex: 1 }}>To review</T>
            <Fig p={unconfirmed} />
            <Icon name="chevronR" size={16} color={c.ink3} />
          </Row>
        ) : null}
      </Group>
    </View>
  );
}

function PotRow({ pot, index, today, last }: { pot: Pot; index: number; today: number; last: boolean }) {
  const c = useColours();
  const left = pence(pot.remaining);
  const bits = [pence(pot.pending) ? `${gbp(pence(pot.pending))} pending` : "", pence(pot.income) ? `${gbp(pence(pot.income))} paid back` : ""].filter(Boolean);
  const said = `${pot.name}: ${gbp(Math.abs(left))} ${left < 0 ? "over" : "left"} of ${gbpShort(pence(pot.budget))}. ${STATUS[pot.status]}`;
  return (
    <Row last={last} onPress={() => router.push(`/pot/${pot.id}`)} label={said} hint="Hold and drag to reorder" style={{ flexDirection: "column", alignItems: "stretch", gap: 0, paddingVertical: 14 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <PotKey index={index} />
        <T v="title" numberOfLines={1} style={{ flex: 1, fontWeight: "500" }}>{pot.name}</T>
        <Fig p={left} v="figure" c={left < 0 ? "over" : "ink"} />
      </View>
      <View style={{ marginTop: 8, marginBottom: 10 }}>
        <EngravedBar budget={pence(pot.budget)} net={pence(pot.net_spent)} pending={pence(pot.pending)} upfront={pence(pot.upfront)} today={today} ink={potInk(c, index)} spoken={false} />
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <StatusPill status={pot.status} />
        {pot.is_default ? <Pill text="Default" /> : null}
        <T v="small" c="ink2" style={{ flex: 1, textAlign: "right" }}>of {gbpShort(pence(pot.budget))}</T>
      </View>
      {bits.length ? <T v="meta" c="ink3" style={{ marginTop: 6 }}>{bits.join(" · ")}</T> : null}
    </Row>
  );
}

// --- Edit pots ------------------------------------------------------------------------

/** Budgets become boxes; the bars and what's left follow as they're typed. */
function EditPots({ saved, drafts, setDrafts }: { saved: PotsAnswer; drafts: Record<number, string>; setDrafts: (d: Record<number, string> | null) => void }) {
  const store = useStore();
  const c = useColours();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const values = new Map<number, number>();
  const bad = new Set<number>();
  for (const p of saved.pots) {
    const v = typed(drafts[p.id] ?? "");
    if (v === null) bad.add(p.id);
    else values.set(p.id, v);
  }
  const shown = withBudgets(saved, values);
  const save = async () => {
    const changed = saved.pots.filter((p) => values.get(p.id) !== pence(p.budget));
    if (!changed.length) return setDrafts(null);
    setSaving(true);
    setError(null);
    try {
      await store.change({ kind: "budgets", budgets: changed.map((p) => ({ pot_id: p.id, monthly_budget: toMoney(values.get(p.id)!) })) });
      setDrafts(null);
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  };
  return (
    <Page
      title="Edit pots" refreshes={false}
      right={
        <View style={{ flexDirection: "row", gap: 18, paddingRight: 10 }}>
          <Link title="Cancel" onPress={() => setDrafts(null)} disabled={saving} />
          <Link title={saving ? "Saving…" : "Save"} strong onPress={save} disabled={saving || bad.size > 0} />
        </View>
      }
    >
      <Group>
        <Line label="Total budget" last>
          {shown.total_budget === saved.total_budget ? null : <T c="ink3" style={{ textDecorationLine: "line-through" }}>{gbpShort(pence(saved.total_budget))}</T>}
          <Fig p={pence(shown.total_budget)} whole={pence(shown.total_budget) % 100 === 0} />
        </Line>
      </Group>
      {bad.size ? <Problem text="Enter an amount of £0 or more for every pot." /> : null}
      {error ? <Problem text={error} /> : null}
      <Group note="Budgets apply from this month on. Drag a pot by its handle to reorder.">
        <Reorder
          handle
          ids={shown.pots.map((p) => p.id)}
          names={shown.pots.map((p) => p.name)}
          onOrder={(pot_ids) => void store.change({ kind: "order", pot_ids }).catch((e: Error) => setError(e.message))}
          render={(i, grip) => {
            const pot = shown.pots[i]!;
            const left = pence(pot.remaining);
            return (
              <Row last={i === shown.pots.length - 1} style={{ paddingLeft: 2 }}>
                {grip(
                  <View accessibilityLabel={`Move ${pot.name}`} style={{ width: 40, height: 56, alignItems: "center", justifyContent: "center" }}>
                    <Icon name="grip" size={20} color={c.ink3} />
                  </View>
                )}
                <View style={{ flex: 1, gap: 8 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    <PotKey index={i} />
                    <T v="title" numberOfLines={1} style={{ flex: 1, fontWeight: "500" }}>{pot.name}</T>
                    <Field
                      accessibilityLabel={`${pot.name} monthly budget`} prefix="£" keyboardType="decimal-pad" selectTextOnFocus bad={bad.has(pot.id)} style={{ width: 118 }}
                      value={drafts[pot.id] ?? ""} onChangeText={(t) => setDrafts({ ...drafts, [pot.id]: t })}
                    />
                  </View>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                    <View style={{ flex: 1 }}>
                      <EngravedBar budget={pence(pot.budget)} net={pence(pot.net_spent)} pending={pence(pot.pending)} ink={potInk(c, i)} h={9} spoken={false} grows={false} />
                    </View>
                    <T v="small" c={left < 0 ? "over" : "ink2"}>{gbp(Math.abs(left))} {left < 0 ? "over" : "left"}</T>
                  </View>
                </View>
              </Row>
            );
          }}
        />
      </Group>
    </Page>
  );
}
