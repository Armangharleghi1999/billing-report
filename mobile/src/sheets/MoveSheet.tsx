// Choose the pot for a payment or a tap, or split it across pots.

import { useState } from "react";
import { View } from "react-native";
import { subjectOf } from "@/lib/changes";
import { dayShort } from "@/lib/dates";
import { gbp, pence, toMoney, typed } from "@/lib/money";
import { usePots } from "@/lib/pots";
import { useStore } from "@/lib/session";
import type { Item, Pot, ReviewItem } from "@/lib/types";
import { Icon } from "@/ui/Icon";
import { Button, Choice, Fig, Field, Group, IconButton, Link, PotKey, Problem, Row, Segments, T, Toggle } from "@/ui/kit";
import { Menu, Sheet } from "@/ui/over";
import { useColours } from "@/ui/theme";

interface Part {
  key: number;
  pot: number | null;
  text: string;
}

/** The figure at the top of a sheet. */
export function SheetFigure({ p, moneyIn, sub }: { p: number; moneyIn?: boolean; sub: string }) {
  return (
    <View style={{ alignItems: "center", gap: 2 }}>
      <Fig p={p} plus={moneyIn} v="large" c={moneyIn ? "in" : "ink"} style={{ fontSize: 40, lineHeight: 50 }} />
      <T v="small" c="ink2" style={{ textAlign: "center" }}>{sub}</T>
    </View>
  );
}

/** A pot, chosen from a menu. */
export function PotPicker({ pots, value, onChange }: { pots: Pot[]; value: number | null; onChange: (id: number) => void }) {
  const c = useColours();
  const index = pots.findIndex((p) => p.id === value);
  const name = pots[index]?.name ?? "Choose a pot";
  return (
    <Menu label={`Pot, ${name}. Change`} items={pots.map((p) => ({ title: p.name, on: p.id === value, onPress: () => onChange(p.id) }))}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44 }}>
        <PotKey index={index} />
        <T numberOfLines={1} c={index < 0 ? "ink3" : "ink"} style={{ flexShrink: 1 }}>{name}</T>
        <Icon name="chevronD" size={14} color={c.ink3} />
      </View>
    </Menu>
  );
}

export function MoveSheet({ item, from, onClose }: { item: Item | ReviewItem; from: number | null; onClose: () => void }) {
  const store = useStore();
  const { pots, indexOf } = usePots();
  const amount = pence(item.amount);
  const splits = "splits" in item ? item.splits : [];
  const tap = item.kind === "tap";
  const wasIn = from ?? item.pot_id;
  const [mode, setMode] = useState<"pot" | "split">(splits.length ? "split" : "pot");
  const [pot, setPot] = useState<number | null>(splits.length ? null : wasIn);
  const [always, setAlways] = useState(false);
  const [matching, setMatching] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [parts, setParts] = useState<Part[]>(() => {
    if (splits.length) return splits.map((s, key) => ({ key, pot: s.pot_id, text: (pence(s.amount) / 100).toFixed(2) }));
    const first = wasIn ?? pots[0]?.id ?? null;
    return [
      { key: 0, pot: first, text: (amount / 100).toFixed(2) },
      { key: 1, pot: pots.find((p) => p.id !== first)?.id ?? null, text: "" },
    ];
  });

  const values = parts.map((p) => typed(p.text) ?? 0);
  const left = amount - values.reduce((a, b) => a + b, 0);
  const wrong =
    parts.some((p) => p.pot === null) ? "Choose a pot for each part"
    : new Set(parts.map((p) => p.pot)).size !== parts.length ? "Each pot can appear only once"
    : left > 0 ? `${gbp(left)} still to allocate`
    : left < 0 ? `${gbp(-left)} too much`
    : values.some((v) => v <= 0) ? "Give each part an amount, or remove it"
    : null;

  const run = async (change: Parameters<typeof store.change>[0]) => {
    setSaving(true);
    setError(null);
    try {
      await store.change(change);
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  };
  const subject = subjectOf(item, from);
  const save = () =>
    mode === "split"
      ? run({ kind: "split", item: subject, splits: parts.map((p, i) => ({ pot_id: p.pot!, amount: toMoney(values[i]!) })) })
      : run({ kind: "move", item: subject, pot_id: pot!, save_rule: always, match_amount: always && matching });
  const set = (key: number, change: Partial<Part>) => setParts(parts.map((p) => (p.key === key ? { ...p, ...change } : p)));

  return (
    <Sheet
      title={mode === "split" ? "Split payment" : "Move to pot"} onClose={onClose}
      action={{ title: saving ? "Saving…" : "Save", onPress: save, disabled: saving || (mode === "split" ? wrong !== null : pot === null || (pot === from && !always)) }}
    >
      <SheetFigure p={amount} moneyIn={item.is_credit} sub={`${dayShort(item.date)} · ${item.merchant ?? item.description}`} />
      {tap ? null : (
        <Segments label="Where it goes" value={mode} onChange={setMode} options={[{ value: "pot", label: "One pot" }, { value: "split", label: "Split across pots" }]} />
      )}
      {error ? <Problem text={error} /> : null}
      {mode === "pot" ? (
        <>
          <Group title="Pot">
            {pots.map((p, i) => <Choice key={p.id} title={p.name} pot={i} on={pot === p.id} onPress={() => setPot(p.id)} last={i === pots.length - 1} />)}
          </Group>
          {item.is_credit && !tap ? (
            <Group note="Future payments from them go straight to this pot.">
              <Toggle title="Always use this pot for this payer" on={always} onChange={setAlways} last={!always} />
              {always ? <Toggle title={`Only when it's ${gbp(amount)}`} on={matching} onChange={setMatching} last /> : null}
            </Group>
          ) : null}
        </>
      ) : (
        <>
          <Group title={`Split ${gbp(amount)}`} note={<T v="small" c={wrong ? "ink2" : "in"} accessibilityLiveRegion="polite" style={{ paddingHorizontal: 4 }}>{wrong ?? "All allocated"}</T>}>
            {parts.map((part) => (
              <Row key={part.key} style={{ paddingVertical: 4, paddingRight: 2 }}>
                <View style={{ flex: 1 }}>
                  <PotPicker pots={pots} value={part.pot} onChange={(id) => set(part.key, { pot: id })} />
                </View>
                <Field
                  accessibilityLabel={`Amount for ${pots[indexOf(part.pot)]?.name ?? "this part"}`} prefix="£" keyboardType="decimal-pad" placeholder="0.00" selectTextOnFocus style={{ width: 112 }}
                  value={part.text} onChangeText={(text) => set(part.key, { text })}
                />
                <IconButton name="x" size={16} label="Remove this part" disabled={parts.length <= 2} onPress={() => setParts(parts.filter((p) => p !== part))} />
              </Row>
            ))}
            <Row last style={{ paddingVertical: 0 }}>
              <Link
                title="Add a pot" icon="plus" disabled={parts.length >= pots.length}
                onPress={() => {
                  const used = parts.map((p) => p.pot);
                  setParts([...parts, { key: Math.max(...parts.map((p) => p.key)) + 1, pot: pots.find((p) => !used.includes(p.id))?.id ?? null, text: left > 0 ? (left / 100).toFixed(2) : "" }]);
                }}
              />
            </Row>
          </Group>
          {splits.length ? <Button kind="plain" title="Remove split" disabled={saving} onPress={() => run({ kind: "unsplit", item: subject })} /> : null}
        </>
      )}
      {tap ? (
        <View style={{ gap: 8 }}>
          <Button kind="plain" icon="trash" title="Remove this tap" disabled={saving} onPress={() => run({ kind: "removeTap", item: subject })} />
          <T v="meta" c="ink3" style={{ textAlign: "center" }}>Taps go by themselves when the bank's record arrives. Remove one only if it was cancelled.</T>
        </View>
      ) : null}
    </Sheet>
  );
}
