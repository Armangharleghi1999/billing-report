// One pot: what's left, and this month's payments. Tap a payment to move or split it.

import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { MoveSheet } from "@/sheets/MoveSheet";
import { dayShort } from "@/lib/dates";
import { gbp, gbpShort, pence } from "@/lib/money";
import { usePots } from "@/lib/pots";
import { useAnswer } from "@/lib/session";
import { itemsPath } from "@/lib/store";
import type { Item } from "@/lib/types";
import { Page } from "@/ui/Page";
import { Busy, Empty, Fig, Group, Pill, Row, StatusPill, T } from "@/ui/kit";
import { EngravedBar } from "@/ui/marks";
import { potInk, useColours } from "@/ui/theme";

export default function PotScreen() {
  const id = Number(useLocalSearchParams<{ id: string }>().id);
  const c = useColours();
  const { answer, pots, indexOf } = usePots();
  const pot = pots.find((p) => p.id === id);
  const { data: items, problem } = useAnswer<Item[]>(pot ? itemsPath(id, answer!.month) : null);
  const [moving, setMoving] = useState<Item | null>(null);

  if (!pot || !answer) {
    return <Page title="Pot" back>{answer ? <Empty title="This pot has gone">It was removed on another device.</Empty> : <Busy />}</Page>;
  }
  const left = pence(pot.remaining);
  const figures: [string, number, boolean][] = [["Spent", pence(pot.spent), false]];
  if (pence(pot.income)) figures.push(["In", pence(pot.income), true]);
  if (pence(pot.pending)) figures.push(["Pending", pence(pot.pending), false]);
  return (
    <Page title={pot.name} back>
      <View style={{ gap: 2 }}>
        <Fig p={left} v="large" c={left < 0 ? "over" : "ink"} style={{ fontSize: 50, lineHeight: 60 }} />
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <T v="small" c="ink2">left of {gbpShort(pence(pot.budget))}</T>
          <StatusPill status={pot.status} />
        </View>
        <View style={{ marginTop: 16, marginBottom: 10 }}>
          <EngravedBar budget={pence(pot.budget)} net={pence(pot.net_spent)} pending={pence(pot.pending)} upfront={pence(pot.upfront)} today={answer.month_fraction} ink={potInk(c, indexOf(id))} h={16} />
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 22, rowGap: 4 }}>
          {figures.map(([name, p, plus]) => (
            <T key={name} v="small" c="ink2">
              {name} <T v="smallStrong" c={plus ? "in" : "ink"}>{gbp(p, { plus })}</T>
            </T>
          ))}
        </View>
      </View>
      {items ? (
        items.length ? (
          <Group title="Payments" note="Tap a payment to move it to another pot or split it.">
            {items.map((item, i) => (
              <ItemRow key={`${item.kind}-${item.id}`} item={item} last={i === items.length - 1} onPress={() => setMoving(item)} />
            ))}
          </Group>
        ) : (
          <Empty title="Nothing yet this month" />
        )
      ) : problem ? (
        <Empty icon="cloudOff" title="These payments aren't on this phone yet">They'll appear when the server is back.</Empty>
      ) : (
        <Busy />
      )}
      {moving ? <MoveSheet item={moving} from={id} onClose={() => setMoving(null)} /> : null}
    </Page>
  );
}

function ItemRow({ item, last, onPress }: { item: Item; last: boolean; onPress: () => void }) {
  const amount = pence(item.amount);
  const part = item.pot_amount === null ? amount : pence(item.pot_amount);
  const name = item.merchant ?? item.description;
  const meta = [
    dayShort(item.date),
    item.kind === "tap" ? `Apple Pay · ${item.card_name ?? "card"}` : item.status === "pending" ? "Pending" : null,
    item.category,
  ].filter(Boolean);
  const shown = gbp(part, { plus: item.is_credit });
  return (
    <Row last={last} onPress={onPress} label={`${name}, ${shown}, ${meta.join(", ")}`} hint="Move it to another pot or split it">
      <View style={{ flex: 1 }}>
        <T numberOfLines={1} c={item.is_credit ? "in" : "ink"} style={{ fontWeight: "500" }}>{name}</T>
        <T v="meta" c="ink2" numberOfLines={1}>{meta.join(" · ")}</T>
      </View>
      {item.splits.length ? <Pill text="Split" /> : null}
      <View style={{ alignItems: "flex-end" }}>
        <T c={item.is_credit ? "in" : "ink"} style={{ fontVariant: ["tabular-nums"], fontWeight: "500" }}>{shown}</T>
        {part === amount ? null : <T v="meta" c="ink3">of {gbp(amount)}</T>}
      </View>
    </Row>
  );
}
