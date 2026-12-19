// To review: payments the app isn't sure of, from every month. Out is grouped by merchant
// with one Confirm each; shops that sell all sorts come one payment at a time; then money
// in, and Apple Pay taps that need a pot.

import { useState } from "react";
import { Pressable, View } from "react-native";
import Animated, { FadeOut, LinearTransition } from "react-native-reanimated";
import { CategorySheet, type Choosing } from "@/sheets/CategorySheet";
import { EveryTimeSheet } from "@/sheets/EveryTimeSheet";
import { MoveSheet } from "@/sheets/MoveSheet";
import type { Change } from "@/lib/changes";
import { dayShort } from "@/lib/dates";
import { gbp, pence } from "@/lib/money";
import { usePots } from "@/lib/pots";
import { say, useAnswer, useStore } from "@/lib/session";
import type { ReviewAnswer, ReviewItem } from "@/lib/types";
import { Page } from "@/ui/Page";
import { Button, Busy, Empty, Fig, Group, Link, PotKey, T } from "@/ui/kit";
import { useColours } from "@/ui/theme";

const payments = (n: number) => `${n} payment${n === 1 ? "" : "s"}`;

/** Where it came from, when that isn't obvious. */
function metaOf(i: ReviewItem): string {
  const tap = i.kind === "tap";
  return [dayShort(i.date), tap ? "Apple Pay" : i.status === "pending" ? "Pending" : null, !tap && i.origin && i.origin !== "bank" ? i.origin : null].filter(Boolean).join(" · ");
}

export default function ReviewScreen() {
  const store = useStore();
  const { data: review, problem } = useAnswer<ReviewAnswer>("/review");
  const { indexOf, nameOf, potFor } = usePots();
  const [choosing, setChoosing] = useState<Choosing | null>(null);
  const [asking, setAsking] = useState<ReviewItem | null>(null);
  const [moving, setMoving] = useState<ReviewItem | null>(null);

  if (!review) {
    return (
      <Page title="To review">
        {problem ? (
          <Empty icon="cloudOff" title="Nothing is on this phone yet" action={{ title: "Try again", onPress: () => void store.load("/review") }}>Payments to review appear here once the server answers.</Empty>
        ) : <Busy height={320} />}
      </Page>
    );
  }
  if (!review.live) {
    return <Page title="To review"><Empty icon="settings" title="Not switched on yet">The server still uses the old rules. Restart it to switch.</Empty></Page>;
  }
  if (!review.count) {
    return <Page title="To review"><Empty icon="check" title="All reviewed">Every payment has a confirmed category.</Empty></Page>;
  }

  const send = (change: Change) => void store.change(change).catch((e: Error) => say(`That couldn't be confirmed. ${e.message}`, { bad: true }));
  const ready = review.groups.filter((g) => g.suggested_category_id !== null);
  const confirmAll = () => {
    for (const g of ready) send({ kind: "confirmGroup", merchant_id: g.merchant_id, category_id: g.suggested_category_id! });
    say(`Confirmed ${payments(ready.reduce((s, g) => s + g.count, 0))}.`);
  };
  const tagOf = (id: number | null, name: string | null): Tag => ({ name: name ?? "Choose a category", index: indexOf(potFor(id)), chosen: name !== null });
  const confirm = (i: ReviewItem) => (i.suggested_category_id === null ? undefined : () => send({ kind: "confirmPayment", id: i.id }));
  const asked = review.each.filter((i) => i.kind !== "tap");
  const taps = review.each.filter((i) => i.kind === "tap");
  const nameFor = (i: ReviewItem) => i.merchant ?? i.description;

  return (
    <Page title="To review" right={ready.length > 1 ? <View style={{ paddingRight: 10 }}><Link title="Confirm all" onPress={confirmAll} /></View> : null}>
      <View style={{ gap: 2 }}>
        <T v="strong">{gbp(pence(review.unconfirmed_spend))} of spending is unconfirmed</T>
        <T v="small" c="ink2">{payments(review.count)}. Budgets count them as To review until you confirm them.</T>
      </View>
      {review.groups.length ? (
        <Group title="Out">
          {review.groups.map((g, n) => (
            <ReviewRow
              key={g.merchant_id} last={n === review.groups.length - 1} name={g.name} amount={pence(g.total)} meta={`${payments(g.count)} · ${dayShort(g.latest)}`} why={g.why}
              tag={tagOf(g.suggested_category_id, g.suggested_category)} onOpen={() => setChoosing({ group: g })}
              onConfirm={g.suggested_category_id === null ? undefined : () => send({ kind: "confirmGroup", merchant_id: g.merchant_id, category_id: g.suggested_category_id! })}
            />
          ))}
        </Group>
      ) : null}
      {asked.length ? (
        <Group title="Asked every time" note="These sell all sorts, so each payment is asked about. Tap one to split it across pots.">
          {asked.map((i, n) => (
            <ReviewRow
              key={i.id} last={n === asked.length - 1} name={nameFor(i)} amount={pence(i.amount)} meta={metaOf(i)}
              tag={tagOf(i.suggested_category_id, i.suggested_category)} onOpen={() => setAsking(i)} onConfirm={confirm(i)}
            />
          ))}
        </Group>
      ) : null}
      {review.money_in.length ? (
        <Group title="In">
          {review.money_in.map((i, n) => (
            <ReviewRow
              key={i.id} last={n === review.money_in.length - 1} moneyIn name={nameFor(i)} amount={pence(i.amount)} meta={[dayShort(i.date), i.why].filter(Boolean).join(" · ")}
              tag={tagOf(i.suggested_category_id, i.suggested_category)} onOpen={() => setChoosing({ payment: i })} onConfirm={confirm(i)}
            />
          ))}
        </Group>
      ) : null}
      {taps.length ? (
        <Group title="Apple Pay" note="A tap waits here until the bank's record of it arrives.">
          {taps.map((i, n) => (
            <ReviewRow
              key={i.id} last={n === taps.length - 1} name={nameFor(i)} amount={pence(i.amount)} meta={metaOf(i)} what="Pot"
              tag={{ name: nameOf(i.pot_id) ?? "Choose a pot", index: indexOf(i.pot_id), chosen: i.pot_id !== null }} onOpen={() => setMoving(i)}
            />
          ))}
        </Group>
      ) : null}
      {choosing ? <CategorySheet what={choosing} onClose={() => setChoosing(null)} /> : null}
      {asking ? <EveryTimeSheet item={asking} onClose={() => setAsking(null)} onMove={() => (setMoving(asking), setAsking(null))} /> : null}
      {moving ? <MoveSheet item={moving} from={moving.pot_id} onClose={() => setMoving(null)} /> : null}
    </Page>
  );
}

interface Tag {
  name: string;
  index: number;
  chosen: boolean;
}

function ReviewRow({
  name, amount, meta, why, tag, what = "Category", moneyIn, last, onOpen, onConfirm,
}: { name: string; amount: number; meta: string; why?: string; tag: Tag; what?: string; moneyIn?: boolean; last: boolean; onOpen: () => void; onConfirm?: () => void }) {
  const c = useColours();
  return (
    <Animated.View exiting={FadeOut.duration(140)} layout={LinearTransition.duration(200)} style={{ borderBottomWidth: last ? 0 : 1, borderBottomColor: c.hair2 }}>
      <Pressable
        accessibilityRole="button" accessibilityLabel={`${name}, ${gbp(amount, { plus: moneyIn })}, ${meta}${why ? `. ${why}` : ""}`} accessibilityHint="Opens the choices"
        onPress={onOpen} style={({ pressed }) => ({ paddingHorizontal: 14, paddingTop: 12, gap: 2, backgroundColor: pressed ? c.selected : "transparent" })}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <T v="title" numberOfLines={1} style={{ flex: 1, fontSize: 17 }}>{name}</T>
          <Fig p={amount} plus={moneyIn} c={moneyIn ? "in" : "ink"} />
        </View>
        <T v="meta" c="ink2" numberOfLines={1}>{meta}</T>
        {why ? <T v="meta" c="ink3" numberOfLines={2}>{why}</T> : null}
      </Pressable>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingLeft: 14, paddingRight: 12, paddingBottom: 10, paddingTop: 4 }}>
        <Pressable accessibilityRole="button" accessibilityLabel={`${what}: ${tag.name}. Change`} onPress={onOpen} style={{ flex: 1, minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8 }}>
          <PotKey index={tag.chosen ? tag.index : -1} />
          <T numberOfLines={1} c={tag.chosen ? "ink" : "ink3"} style={{ flexShrink: 1, fontWeight: tag.chosen ? "600" : "400", fontSize: 15 }}>{tag.name}</T>
        </Pressable>
        {onConfirm ? <Button title="Confirm" label={`Confirm ${tag.name} for ${name}`} onPress={onConfirm} style={{ minHeight: 44, paddingHorizontal: 16 }} /> : null}
      </View>
    </Animated.View>
  );
}
