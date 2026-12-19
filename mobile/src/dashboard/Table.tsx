// Categories by month: the last three months in a table. Tap a figure for its payments, to
// change a payment's category or add a note to its merchant, then save them together.

import { useState } from "react";
import { Alert, Pressable, View } from "react-native";
import { dayShort, monthDays, monthLong, monthShort } from "@/lib/dates";
import type { Range } from "@/lib/figures";
import { gbp, pence } from "@/lib/money";
import { fits } from "@/lib/pots";
import { useAnswer, useStore } from "@/lib/session";
import type { Category, MonthlySpend, Payment } from "@/lib/types";
import { Icon } from "@/ui/Icon";
import { Busy, Button, Empty, Field, Group, Problem, T } from "@/ui/kit";
import { Menu, Sheet } from "@/ui/over";
import { useColours } from "@/ui/theme";
import { Quiet } from "./Card";
import { NoAnswer } from "./Folds";
import { pathsFor, reloadDash } from "./data";

const whole = (p: number) => gbp(p, { whole: true });
const sum = (rows: MonthlySpend[]) => rows.reduce((s, r) => s + pence(r.total), 0);

/** Changes waiting for Save: payments' new categories, and merchants' new notes. */
interface Edits {
  categories: Record<string, string>;
  notes: Record<string, string>;
}
const NONE: Edits = { categories: {}, notes: {} };

const without = (all: Record<string, string>, key: string) => Object.fromEntries(Object.entries(all).filter(([k]) => k !== key));

const CELL = 62;
const cell = { width: CELL, textAlign: "right" as const, fontVariant: ["tabular-nums" as const] };

export function Table({ range, categories }: { range: Range; categories: Category[] }) {
  const c = useColours();
  const store = useStore();
  const { data: table } = useAnswer<MonthlySpend[]>(pathsFor.table(range), 60);
  const { data: notes } = useAnswer<Record<string, string>>("/merchant-notes", 600);
  const [edits, setEdits] = useState(NONE);
  const [open, setOpen] = useState<{ category: string; month: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!table) return <NoAnswer />;
  if (!table.length) return <Quiet>No payments in these months.</Quiet>;

  const months = [...new Set(table.map((r) => r.month))].sort();
  const names = [...new Set(table.map((r) => r.category))]
    .map((name) => ({ name, rows: table.filter((r) => r.category === name) }))
    .sort((a, b) => sum(b.rows) - sum(a.rows));
  const changes = Object.keys(edits.categories).length + Object.keys(edits.notes).length;

  const save = async (kept: Record<string, string>) => {
    setSaving(true);
    setError(null);
    try {
      const moved = Object.entries(edits.categories).map(([id, category]) => ({ id: Number(id), category }));
      if (moved.length) await store.change({ kind: "categories", changes: moved });
      const written = Object.entries(kept).map(([merchant, note]) => ({ merchant, note }));
      if (written.length) await store.change({ kind: "notes", notes: written });
      setEdits(NONE);
      if (store.status.connected) void reloadDash(store, range);
    } catch (e) {
      setError((e as Error).message);
    }
    setSaving(false);
  };
  /** Notes typed over one already saved are asked about first. */
  const ask = () => {
    const typed = Object.entries(edits.notes);
    const clash = typed.filter(([m]) => notes?.[m]);
    if (!clash.length) return void save(edits.notes);
    Alert.alert("Replace saved notes?", clash.map(([m, note]) => `${m}: “${notes![m]}” → “${note}”`).join("\n"), [
      { text: "Cancel", style: "cancel" },
      { text: "Keep the saved notes", onPress: () => void save(Object.fromEntries(typed.filter(([m]) => !notes?.[m]))) },
      { text: "Use the new notes", onPress: () => void save(edits.notes) },
    ]);
  };

  return (
    <>
      {changes ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10, padding: 8, paddingLeft: 12, borderWidth: 1, borderColor: c.ink3, borderRadius: 4 }}>
          <T v="small" style={{ flex: 1 }}>{changes} unsaved change{changes === 1 ? "" : "s"}</T>
          <Button title="Save" busy={saving} onPress={ask} style={{ minHeight: 44 }} />
        </View>
      ) : null}
      {error ? <Problem text={error} /> : null}
      <View>
        <View style={{ flexDirection: "row", paddingBottom: 6, borderBottomWidth: 1, borderBottomColor: c.hair }}>
          <T v="meta" c="ink3" style={{ flex: 1 }}>Category</T>
          {months.map((m) => <T key={m} v="meta" c="ink3" style={cell}>{monthShort(m)}</T>)}
          <T v="meta" c="ink3" style={cell}>Total</T>
        </View>
        {names.map(({ name, rows }) => (
          <View key={name} style={{ flexDirection: "row", alignItems: "center", minHeight: 44, borderBottomWidth: 1, borderBottomColor: c.hair2 }}>
            <T v="small" numberOfLines={2} style={{ flex: 1 }}>{name}</T>
            {months.map((m) => {
              const p = sum(rows.filter((r) => r.month === m));
              if (!p) return <T key={m} v="small" c="ink3" style={cell}>–</T>;
              return (
                <Pressable
                  key={m} accessibilityRole="button" accessibilityLabel={`${name}, ${monthLong(m)}, ${whole(p)}`} accessibilityHint="Shows the payments"
                  onPress={() => setOpen({ category: name, month: m })} style={{ width: CELL, minHeight: 44, justifyContent: "center" }}
                >
                  <T v="small" c="link" style={cell}>{whole(p)}</T>
                </Pressable>
              );
            })}
            <T v="smallStrong" style={cell}>{whole(sum(rows))}</T>
          </View>
        ))}
        <View style={{ flexDirection: "row", paddingTop: 10 }}>
          <T v="smallStrong" style={{ flex: 1 }}>Total</T>
          {months.map((m) => <T key={m} v="smallStrong" style={cell}>{whole(sum(table.filter((r) => r.month === m)))}</T>)}
          <T v="smallStrong" style={cell}>{whole(sum(table))}</T>
        </View>
      </View>
      {open ? <CellSheet {...open} categories={categories} notes={notes ?? {}} edits={edits} setEdits={setEdits} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

/** One figure's payments. Nothing is saved until Save, above the table. */
function CellSheet({
  category, month, categories, notes, edits, setEdits, onClose,
}: { category: string; month: string; categories: Category[]; notes: Record<string, string>; edits: Edits; setEdits: (e: Edits) => void; onClose: () => void }) {
  const c = useColours();
  const { data: payments, problem } = useAnswer<Payment[]>(pathsFor.payments(monthDays(month), category), 60);
  const setCategory = (p: Payment, name: string) =>
    setEdits({ ...edits, categories: name === p.category ? without(edits.categories, String(p.id)) : { ...edits.categories, [p.id]: name } });
  const setNote = (merchant: string, note: string) =>
    setEdits({ ...edits, notes: note === (notes[merchant] ?? "") ? without(edits.notes, merchant) : { ...edits.notes, [merchant]: note } });
  return (
    <Sheet title={`${category}, ${monthShort(month)}`} cancel="" onClose={onClose} action={{ title: "Done", onPress: onClose }}>
      {payments?.length ? (
        <Group note="A new category is for that payment only. Save is above the table.">
          {payments.map((p, i) => {
            const was = p.category ?? category;
            const now = edits.categories[p.id] ?? was;
            const merchant = p.merchant;
            const choices = categories.filter((x) => fits(x, p.is_credit)).map((x) => x.name).sort();
            return (
              <View key={p.id} style={{ padding: 14, gap: 4, borderTopWidth: i ? 1 : 0, borderTopColor: c.hair2 }}>
                <View style={{ flexDirection: "row", gap: 10 }}>
                  <View style={{ flex: 1 }}>
                    <T numberOfLines={1}>{p.merchant_name ?? p.description}</T>
                    <T v="meta" c="ink3" numberOfLines={1}>{dayShort(p.date)} · {p.description}</T>
                  </View>
                  <T c={p.is_credit ? "in" : "ink"} style={{ fontVariant: ["tabular-nums"] }}>{gbp(pence(p.amount), { plus: p.is_credit })}</T>
                </View>
                <Menu label={`Category, ${now}. Change`} items={choices.map((name) => ({ title: name, on: name === now, onPress: () => setCategory(p, name) }))}>
                  <View style={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <T v={now === was ? "small" : "smallStrong"} c="link">{now}</T>
                    <Icon name="chevronD" size={14} color={c.ink3} />
                  </View>
                </Menu>
                {merchant ? (
                  <Field accessibilityLabel={`Note for ${merchant}`} placeholder={`Note for ${merchant}`} value={edits.notes[merchant] ?? notes[merchant] ?? ""} onChangeText={(t) => setNote(merchant, t)} />
                ) : null}
              </View>
            );
          })}
        </Group>
      ) : payments ? (
        <Empty title="No payments" />
      ) : problem ? (
        <Empty icon="cloudOff" title="These payments aren’t on this phone yet">They’ll appear when the server is back.</Empty>
      ) : (
        <Busy />
      )}
    </Sheet>
  );
}
