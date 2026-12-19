// A payment from a shop that's asked about every time: pick its category, or split it
// across pots by percentage, and keep the split for next time.

import { useState } from "react";
import { View } from "react-native";
import { subjectOf } from "@/lib/changes";
import { dayShort } from "@/lib/dates";
import { gbp, pence, shares, toMoney } from "@/lib/money";
import { fits, usePots } from "@/lib/pots";
import { useStore } from "@/lib/session";
import type { ReviewItem } from "@/lib/types";
import { Button, Chip, Field, Group, IconButton, Link, Pill, Problem, Row, T, Toggle } from "@/ui/kit";
import { Menu, Sheet } from "@/ui/over";
import { PotPicker, SheetFigure } from "./MoveSheet";

interface Part {
  key: number;
  pot: number | null;
  percent: string;
}

export function EveryTimeSheet({ item, onClose, onMove }: { item: ReviewItem; onClose: () => void; onMove: () => void }) {
  const store = useStore();
  const { pots, categories, potFor, nameOf } = usePots();
  const amount = pence(item.amount);
  const name = item.merchant ?? item.description;
  const [category, setCategory] = useState(item.suggested_category_id);
  const [splitting, setSplitting] = useState(false);
  const [keep, setKeep] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [parts, setParts] = useState<Part[]>(() => {
    const first = potFor(item.suggested_category_id) ?? item.pot_id ?? pots[0]?.id ?? null;
    return [
      { key: 0, pot: first, percent: "50" },
      { key: 1, pot: pots.find((p) => p.id !== first)?.id ?? null, percent: "50" },
    ];
  });

  // The suggestion, the choice, then the first few: the rest are under More.
  const choices = categories.filter((x) => fits(x, false));
  const chips = [...new Set([item.suggested_category_id, category, ...choices.slice(0, 3).map((x) => x.id)])]
    .map((id) => choices.find((x) => x.id === id))
    .filter((x) => x !== undefined)
    .slice(0, 4);

  const percents = parts.map((p) => (/^\d{1,3}$/.test(p.percent.trim()) ? Number(p.percent) : 0));
  const total = percents.reduce((a, b) => a + b, 0);
  const amounts = shares(amount, percents);
  const wrong = parts.some((p) => p.pot === null)
    ? "Choose a pot for every part"
    : new Set(parts.map((p) => p.pot)).size !== parts.length
      ? "Each pot can appear only once"
      : percents.some((p) => p <= 0)
        ? "Every part needs a percentage"
        : total < 100
          ? `${100 - total}% left to allocate`
          : total > 100
            ? `${total - 100}% too much`
            : null;

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      if (category !== null) await store.change({ kind: "label", id: item.id, category_id: category, scope: "one" });
      if (splitting) {
        // Labelled just now: it's confirmed, and in that category's pot
        const subject = category === null ? subjectOf(item, item.pot_id) : { ...subjectOf(item, potFor(category)), unconfirmed: false };
        await store.change({ kind: "split", item: subject, splits: parts.map((p, i) => ({ pot_id: p.pot!, amount: toMoney(amounts[i]!) })) });
        if (keep && item.merchant_id !== null) {
          await store.change({ kind: "splitRule", merchant_id: item.merchant_id, parts: parts.map((p, i) => ({ pot_id: p.pot!, percent: percents[i]! })) });
        }
      }
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  };
  const set = (key: number, change: Partial<Part>) => setParts(parts.map((p) => (p.key === key ? { ...p, ...change } : p)));

  return (
    <Sheet title={name} onClose={onClose} action={{ title: saving ? "Saving…" : "Save", onPress: () => void save(), disabled: saving || (splitting ? wrong !== null : category === null) }}>
      <SheetFigure p={amount} sub={[dayShort(item.date), item.origin && item.origin !== "bank" ? item.origin : null].filter(Boolean).join(" · ")} />
      {error ? <Problem text={error} /> : null}
      <View style={{ gap: 8 }}>
        <T v="label" c="ink2" accessibilityRole="header" style={{ paddingHorizontal: 4 }}>CATEGORY</T>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {chips.map((x) => <Chip key={x.id} title={x.name} on={category === x.id} onPress={() => setCategory(x.id)} />)}
          <Menu label="More categories" items={choices.map((x) => ({ title: x.name, on: x.id === category, onPress: () => setCategory(x.id) }))}>
            <View pointerEvents="none"><Chip title="More…" on={false} onPress={() => {}} /></View>
          </Menu>
        </View>
      </View>
      <Group note={splitting ? "Amounts are worked out from the percentages; the last part takes any odd penny." : undefined}>
        <Toggle title="Split across pots" on={splitting} onChange={setSplitting} last={!splitting} />
        {splitting ? (
          <>
            {parts.map((part, i) => (
              <Row key={part.key} style={{ paddingVertical: 4, paddingRight: 2 }}>
                <View style={{ flex: 1 }}>
                  <PotPicker pots={pots} value={part.pot} onChange={(id) => set(part.key, { pot: id })} />
                  <T v="meta" c="ink3" style={{ marginTop: -8, marginBottom: 4 }}>{gbp(amounts[i]!)}</T>
                </View>
                <Field
                  accessibilityLabel={`Percent for ${nameOf(part.pot) ?? "this part"}`} suffix="%" keyboardType="number-pad" maxLength={3} selectTextOnFocus style={{ width: 84 }}
                  value={part.percent} onChangeText={(percent) => set(part.key, { percent })}
                />
                <IconButton name="x" size={16} label="Remove this part" disabled={parts.length <= 2} onPress={() => setParts(parts.filter((p) => p !== part))} />
              </Row>
            ))}
            <Row last style={{ paddingVertical: 0, justifyContent: "space-between" }}>
              <Link
                title="Add a part" icon="plus" disabled={parts.length >= pots.length}
                onPress={() => {
                  const used = parts.map((p) => p.pot);
                  setParts([...parts, { key: Math.max(...parts.map((p) => p.key)) + 1, pot: pots.find((p) => !used.includes(p.id))?.id ?? null, percent: total < 100 ? String(100 - total) : "" }]);
                }}
              />
              {wrong ? <T v="small" c="ink2" accessibilityLiveRegion="polite" style={{ flexShrink: 1, textAlign: "right" }}>{wrong}</T> : <Pill text="100%" />}
            </Row>
          </>
        ) : null}
      </Group>
      {splitting && item.merchant_id !== null ? (
        <Group note={`Stops asking for ${name}.`}>
          <Toggle title={`Always split ${name} this way`} on={keep} onChange={setKeep} last />
        </Group>
      ) : null}
      {splitting ? null : <Button kind="plain" title="Put it in a different pot" disabled={saving} onPress={onMove} />}
    </Sheet>
  );
}
