// The small parts every screen is made of.

import * as Haptics from "expo-haptics";
import { type ReactNode, useState } from "react";
import {
  ActivityIndicator, Pressable, type StyleProp, Switch, Text as RNText, TextInput, type TextInputProps, type TextProps,
  type TextStyle, View, type ViewStyle,
} from "react-native";
import { gbp } from "@/lib/money";
import { Icon, type IconName } from "./Icon";
import { type Colours, type TypeName, faded, potInk, repeats, type, useColours } from "./theme";

// --- text ---------------------------------------------------------------------------

type Ink = "ink" | "ink2" | "ink3" | "over" | "in" | "link" | "actInk";

export function T({ v = "body", c = "ink", style, ...rest }: TextProps & { v?: TypeName; c?: Ink }) {
  const colours = useColours();
  return <RNText maxFontSizeMultiplier={1.6} {...rest} style={[type[v], { color: colours[c] }, style]} />;
}

/** An amount in the serif. The sign is set in the sans: Bodoni's is a hairline. */
export function Fig({
  p, v = "figureSmall", whole, plus, c, style, label,
}: { p: number; v?: TypeName; whole?: boolean; plus?: boolean; c?: Ink; style?: StyleProp<TextStyle>; label?: string }) {
  const text = gbp(p, { whole, plus });
  const sign = text.startsWith("−") || text.startsWith("+") ? text[0] : "";
  return (
    <T v={v} c={c} style={style} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} accessibilityLabel={label}>
      {sign ? <RNText style={{ fontFamily: type.body.fontFamily }}>{sign}</RNText> : null}
      {sign ? text.slice(1) : text}
    </T>
  );
}

// --- pot keys and pills -------------------------------------------------------------

/** A small filled circle in the pot's ink; dashed past the fifth pot, empty for no pot. */
export function PotKey({ index, size = 10 }: { index: number; size?: number }) {
  const c = useColours();
  const ink = potInk(c, index);
  const dashed = index < 0 || repeats(index);
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: index < 0 ? "transparent" : repeats(index) ? faded(ink, 0.35) : ink,
        borderWidth: dashed ? 1.2 : 0,
        borderStyle: "dashed",
        borderColor: ink,
      }}
    />
  );
}

export function Pill({ text, strong, over }: { text: string; strong?: boolean; over?: boolean }) {
  const c = useColours();
  return (
    <View style={{ borderWidth: strong ? 1.5 : 1, borderColor: over ? c.over : c.ink3, borderRadius: 20, paddingHorizontal: 9, paddingVertical: 2 }}>
      <T v="meta" c={over ? "over" : "ink"} style={strong ? { fontWeight: "600" } : null}>
        {text}
      </T>
    </View>
  );
}

export const STATUS = { over: "Over budget", ahead: "Ahead of the month", ok: "On pace" } as const;

export function StatusPill({ status }: { status: keyof typeof STATUS }) {
  return <Pill text={STATUS[status]} strong={status !== "ok"} over={status === "over"} />;
}

// --- buttons ------------------------------------------------------------------------

const pressed = (on: boolean): ViewStyle => ({ opacity: on ? 0.65 : 1 });

export function Button({
  title, onPress, kind = "main", busy, disabled, icon, style, label, ink: own,
}: {
  title: string; onPress: () => void; kind?: "main" | "plain" | "danger"; busy?: boolean; disabled?: boolean; icon?: IconName;
  style?: StyleProp<ViewStyle>; label?: string; ink?: string;
}) {
  const c = useColours();
  const main = kind === "main";
  const ink = own ?? (main ? c.actInk : kind === "danger" ? c.over : c.ink);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label ?? title}
      accessibilityState={{ disabled: !!(disabled || busy), busy: !!busy }}
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed: p }) => [
        {
          minHeight: 48, paddingHorizontal: 18, borderRadius: 3, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8,
          backgroundColor: main ? c.act : "transparent", borderWidth: main ? 0 : 1, borderColor: kind === "danger" ? c.over : c.ink3,
        },
        disabled ? { opacity: 0.45 } : pressed(p),
        style,
      ]}
    >
      {busy ? <ActivityIndicator color={ink} /> : icon ? <Icon name={icon} size={18} color={ink} /> : null}
      <T v="strong" style={{ color: ink }}>{title}</T>
    </Pressable>
  );
}

/** Words to press: no box, but a full-size target. */
export function Link({ title, onPress, disabled, strong, icon, c = "link" }: { title: string; onPress: () => void; disabled?: boolean; strong?: boolean; icon?: IconName; c?: Ink }) {
  const colours = useColours();
  return (
    <Pressable
      accessibilityRole="button" accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress} hitSlop={6}
      style={({ pressed: p }) => [{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 6 }, disabled ? { opacity: 0.4 } : pressed(p)]}
    >
      {icon ? <Icon name={icon} size={18} color={colours[c]} /> : null}
      <T v={strong ? "strong" : "body"} c={c}>{title}</T>
    </Pressable>
  );
}

export function IconButton({ name, label, onPress, size = 22, c = "ink2", disabled }: { name: IconName; label: string; onPress: () => void; size?: number; c?: Ink; disabled?: boolean }) {
  const colours = useColours();
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress}
      style={({ pressed: p }) => [{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }, disabled ? { opacity: 0.35 } : pressed(p)]}
    >
      <Icon name={name} size={size} color={colours[c]} />
    </Pressable>
  );
}

export const tick = () => void Haptics.selectionAsync().catch(() => {});

/** A choice: filled when it's on. */
export function Chip({ title, on, onPress, pot }: { title: string; on: boolean; onPress: () => void; pot?: number }) {
  const c = useColours();
  return (
    <Pressable
      accessibilityRole="button" accessibilityState={{ selected: on }} hitSlop={{ top: 6, bottom: 6 }}
      onPress={() => (tick(), onPress())}
      style={({ pressed: p }) => [
        {
          flexDirection: "row", alignItems: "center", gap: 6, minHeight: 34, paddingHorizontal: 12, borderRadius: 20, borderWidth: 1,
          backgroundColor: on ? c.act : c.cell, borderColor: on ? c.act : c.hair,
        },
        pressed(p),
      ]}
    >
      {pot === undefined ? null : <PotKey index={pot} />}
      <T v="small" c={on ? "actInk" : "ink"} style={on ? { fontWeight: "600" } : null} maxFontSizeMultiplier={1.3}>{title}</T>
    </Pressable>
  );
}

/** Two or three choices side by side, one always on. */
export function Segments<V extends string>({ options, value, onChange, label, width }: { options: { value: V; label: string }[]; value: V; onChange: (v: V) => void; label: string; width?: number }) {
  const c = useColours();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ width, flexDirection: "row", borderWidth: 1, borderColor: c.ink3, borderRadius: 3, padding: 2 }}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value} accessibilityRole="radio" accessibilityState={{ checked: on }} hitSlop={{ top: 6, bottom: 6 }}
            onPress={() => (on ? undefined : (tick(), onChange(o.value)))}
            style={{ flexGrow: 1, minHeight: 32, paddingHorizontal: 8, alignItems: "center", justifyContent: "center", borderRadius: 2, backgroundColor: on ? c.act : "transparent" }}
          >
            <T v={on ? "smallStrong" : "small"} c={on ? "actInk" : "ink2"} maxFontSizeMultiplier={1.3}>{o.label}</T>
          </Pressable>
        );
      })}
    </View>
  );
}

// --- lists --------------------------------------------------------------------------

/** A boxed group of rows on the paper, with a heading over it and a note under it. */
export function Group({ title, note, children, right }: { title?: string; note?: ReactNode; children: ReactNode; right?: ReactNode }) {
  const c = useColours();
  return (
    <View style={{ gap: 8 }}>
      {title ? (
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 4 }}>
          <T v="label" c="ink2" accessibilityRole="header" style={{ textTransform: "uppercase" }}>{title}</T>
          {right}
        </View>
      ) : null}
      <View style={{ backgroundColor: c.cell, borderWidth: 1, borderColor: c.hair, borderRadius: 4, overflow: "hidden" }}>{children}</View>
      {typeof note === "string" ? <T v="meta" c="ink3" style={{ paddingHorizontal: 4 }}>{note}</T> : note}
    </View>
  );
}

/** One row of a group. Pressable when it does something. */
export function Row({
  children, onPress, last, label, hint, selected, style,
}: { children: ReactNode; onPress?: () => void; last?: boolean; label?: string; hint?: string; selected?: boolean; style?: StyleProp<ViewStyle> }) {
  const c = useColours();
  const base: ViewStyle = {
    minHeight: 50, paddingHorizontal: 14, paddingVertical: 10, flexDirection: "row", alignItems: "center", gap: 10,
    borderBottomWidth: last ? 0 : 1, borderBottomColor: c.hair2,
  };
  if (!onPress) return <View style={[base, style]}>{children}</View>;
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={label} accessibilityHint={hint} accessibilityState={selected === undefined ? undefined : { selected }}
      onPress={onPress} style={({ pressed: p }) => [base, { backgroundColor: p ? c.selected : "transparent" }, style]}
    >
      {children}
    </Pressable>
  );
}

/** A label and its value. */
export function Line({ label, children, last, v = "body" }: { label: string; children: ReactNode; last?: boolean; v?: TypeName }) {
  return (
    <Row last={last}>
      <T v={v} c="ink2" style={{ flex: 1 }}>{label}</T>
      {children}
    </Row>
  );
}

/** A row to choose, ticked when it's the one. */
export function Choice({ title, on, onPress, last, pot, note }: { title: string; on: boolean; onPress: () => void; last?: boolean; pot?: number; note?: string | null }) {
  const c = useColours();
  return (
    <Row onPress={() => (tick(), onPress())} last={last} selected={on}>
      {pot === undefined ? null : <PotKey index={pot} />}
      <View style={{ flex: 1 }}>
        <T style={on ? { fontWeight: "600" } : null}>{title}</T>
        {note ? <T v="meta" c="ink3">{note}</T> : null}
      </View>
      {on ? <Icon name="check" size={18} color={c.link} weight={2.2} /> : null}
    </Row>
  );
}

export function Toggle({ title, on, onChange, last, note }: { title: string; on: boolean; onChange: (on: boolean) => void; last?: boolean; note?: string }) {
  const c = useColours();
  return (
    <Row last={last}>
      <View style={{ flex: 1 }}>
        <T>{title}</T>
        {note ? <T v="meta" c="ink3">{note}</T> : null}
      </View>
      <Switch
        accessibilityLabel={title} value={on} onValueChange={(v) => (tick(), onChange(v))}
        trackColor={{ true: c.act, false: c.hair }} thumbColor="#FFFFFF" ios_backgroundColor={c.hair}
      />
    </Row>
  );
}

export function Field({ bad, style, prefix, suffix, ...props }: TextInputProps & { bad?: boolean; prefix?: string; suffix?: string }) {
  const c = useColours();
  const [on, setOn] = useState(false);
  return (
    <View
      style={[
        { flexDirection: "row", alignItems: "center", backgroundColor: c.selected, borderRadius: 3, borderWidth: 1, paddingHorizontal: 10, minHeight: 42, borderColor: bad ? c.over : on ? c.link : c.hair },
        style,
      ]}
    >
      {prefix ? <T c="ink3">{prefix}</T> : null}
      {/* A fixed height: measured from its text, Android's box collapses while you type, and
          being laid out again makes selectTextOnFocus select everything a second time. */}
      <TextInput
        {...props}
        onFocus={(e) => (setOn(true), props.onFocus?.(e))}
        onBlur={(e) => (setOn(false), props.onBlur?.(e))}
        placeholderTextColor={c.ink3} selectionColor={c.link} maxFontSizeMultiplier={1.4}
        style={[type.body, { flex: 1, color: c.ink, height: 40, paddingVertical: 0, lineHeight: undefined }, prefix || suffix ? { textAlign: "right", fontVariant: ["tabular-nums"] } : null]}
      />
      {suffix ? <T c="ink3"> {suffix}</T> : null}
    </View>
  );
}

// --- empty, loading and broken --------------------------------------------------------

export function Empty({ icon, title, children, action }: { icon?: IconName; title: string; children?: ReactNode; action?: { title: string; onPress: () => void } }) {
  const c = useColours();
  return (
    <View style={{ alignItems: "center", paddingVertical: 48, paddingHorizontal: 24, gap: 8 }}>
      {icon ? <Icon name={icon} size={30} color={c.ink3} /> : null}
      <T v="title" style={{ textAlign: "center" }}>{title}</T>
      {typeof children === "string" ? <T c="ink2" style={{ textAlign: "center" }}>{children}</T> : children}
      {action ? <Button kind="plain" title={action.title} onPress={action.onPress} style={{ marginTop: 10 }} /> : null}
    </View>
  );
}

export function Busy({ height = 160 }: { height?: number }) {
  const c = useColours();
  return (
    <View style={{ height, alignItems: "center", justifyContent: "center" }}>
      <ActivityIndicator color={c.ink3} accessibilityLabel="Loading" />
    </View>
  );
}

/** What went wrong, in crimson-free words: crimson is only for money. */
export function Problem({ text }: { text: string }) {
  const c: Colours = useColours();
  return (
    <View accessibilityRole="alert" style={{ flexDirection: "row", gap: 8, alignItems: "center", padding: 12, borderWidth: 1, borderColor: c.ink3, borderRadius: 4 }}>
      <Icon name="alert" size={18} color={c.ink2} />
      <T v="small" style={{ flex: 1 }}>{text}</T>
    </View>
  );
}
