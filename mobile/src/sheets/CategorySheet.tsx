// Choose a category, and how far it reaches. A merchant's payments can be opened one at a
// time from inside it.

import { useState } from "react";
import { Alert } from "react-native";
import type { Scope } from "@/lib/changes";
import { dayLong, dayShort } from "@/lib/dates";
import { gbp, pence } from "@/lib/money";
import { fits, usePots } from "@/lib/pots";
import { useStore } from "@/lib/session";
import type { ReviewGroup, ReviewItem } from "@/lib/types";
import { Icon } from "@/ui/Icon";
import { Button, Choice, Group, Problem, Row, T } from "@/ui/kit";
import { Sheet } from "@/ui/over";
import { useColours } from "@/ui/theme";
import { SheetFigure } from "./MoveSheet";

export type Choosing = { group: ReviewGroup } | { payment: ReviewItem; inside?: ReviewGroup };

export function CategorySheet({ what: first, onClose }: { what: Choosing; onClose: () => void }) {
  const [what, setWhat] = useState(first);
  const id = "group" in what ? `g${what.group.merchant_id}` : `p${what.payment.id}`;
  return <Form key={id} what={what} onWhat={setWhat} onClose={onClose} />;
}

function Form({ what, onWhat, onClose }: { what: Choosing; onWhat: (w: Choosing) => void; onClose: () => void }) {
  const store = useStore();
  const c = useColours();
  const { categories, indexOf, nameOf, potFor } = usePots();
  const group = "group" in what ? what.group : null;
  const item = "payment" in what ? what.payment : null;
  const inside = "payment" in what ? what.inside : undefined;
  const moneyIn = item?.is_credit ?? false;
  const name = group?.name ?? item!.merchant ?? item!.description;
  const merchant = group?.merchant_id ?? item!.merchant_id;
  const [category, setCategory] = useState((group ?? item!).suggested_category_id);
  const [scope, setScope] = useState<Scope>(moneyIn || inside ? "one" : "future");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A whole merchant is always "from now on". Money in can also be "only when it's £X".
  const scopes: { scope: Scope; label: string }[] = !item
    ? []
    : [
        { scope: "one", label: "Just this one" },
        ...(moneyIn ? [{ scope: "payer_amount" as const, label: `Only when it's ${gbp(pence(item.amount))}` }] : []),
        { scope: "future", label: moneyIn ? "Always for this payer" : "This and future payments" },
      ];

  const run = async (job: () => Promise<void>) => {
    setSaving(true);
    setError(null);
    try {
      await job();
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  };
  const askEveryTime = () =>
    run(async () => {
      await store.change({ kind: "alwaysReview", merchant_id: merchant! });
      onClose();
    });
  const save = () =>
    run(async () => {
      if (group) {
        await store.change({ kind: "confirmGroup", merchant_id: group.merchant_id, category_id: category! });
        return onClose();
      }
      const done = await store.change<{ suggest_always_review?: boolean }>({ kind: "label", id: item!.id, category_id: category!, scope });
      if (!done.sent || !done.answer?.suggest_always_review || merchant === null) return onClose();
      Alert.alert("Ask every time?", `You've given ${name} several different categories. Ask about each payment instead?`, [
        { text: "Not now", style: "cancel", onPress: onClose },
        { text: "Ask every time", onPress: () => void askEveryTime() },
      ]);
    });

  const choices = categories.filter((x) => fits(x, moneyIn));
  return (
    <Sheet
      title={name} cancel={inside ? "Back" : "Cancel"} onClose={inside ? () => onWhat({ group: inside }) : onClose}
      action={{ title: saving ? "Saving…" : "Save", onPress: () => void save(), disabled: saving || category === null }}
    >
      {group ? (
        <SheetFigure p={pence(group.total)} sub={`${group.count} payment${group.count === 1 ? "" : "s"} · its usual category from now on`} />
      ) : (
        <SheetFigure p={pence(item!.amount)} moneyIn={moneyIn} sub={dayLong(item!.date)} />
      )}
      {error ? <Problem text={error} /> : null}
      {scopes.length ? (
        <Group title="How far">
          {scopes.map((s, i) => <Choice key={s.scope} title={s.label} on={scope === s.scope} onPress={() => setScope(s.scope)} last={i === scopes.length - 1} />)}
        </Group>
      ) : null}
      <Group title="Category">
        {choices.map((x, i) => (
          <Choice key={x.id} title={x.name} note={nameOf(potFor(x.id))} pot={indexOf(potFor(x.id))} on={category === x.id} onPress={() => setCategory(x.id)} last={i === choices.length - 1} />
        ))}
      </Group>
      {group && group.items.length > 1 ? (
        <Group title="Payments" note="Open one to give it a different category on its own.">
          {group.items.map((p, i) => (
            <Row key={p.id} last={i === group.items.length - 1} onPress={() => onWhat({ payment: p, inside: group })}>
              <T style={{ flex: 1 }}>{dayShort(p.date)}</T>
              <T c="ink2" style={{ fontVariant: ["tabular-nums"] }}>{gbp(pence(p.amount))}</T>
              <Icon name="chevronR" size={16} color={c.ink3} />
            </Row>
          ))}
        </Group>
      ) : null}
      {!moneyIn && !inside && merchant !== null ? (
        <>
          <Button kind="plain" title={`Ask about every ${name} payment`} disabled={saving} onPress={() => void askEveryTime()} />
          <T v="meta" c="ink3" style={{ marginTop: -12 }}>For shops that sell all sorts: no usual category, each payment waits here.</T>
        </>
      ) : null}
    </Sheet>
  );
}
