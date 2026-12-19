// Android's Home Screen widgets. A function marked "widget" is drawn by the phone, not the
// app, so everything it uses is inside it.

import { Box, Column, LinearProgressIndicator, Row, Spacer, Text } from "@expo/ui/jetpack-compose";
import { background, cornerRadius, fillMaxSize, fillMaxWidth, height, paddingAll, width } from "@expo/ui/jetpack-compose/modifiers";
import { type WidgetEnvironment, createWidget } from "expo-widgets";
import type { WidgetFigures } from "@/lib/widgets";

const PotsLeft = (p: WidgetFigures, env: WidgetEnvironment) => {
  "widget";
  const night = env.colorScheme === "dark";
  const c = night
    ? { paper: "#0D0B14", ink: "#ECE8F7", ink2: "#B6AFCB", hair: "#2B2640", over: "#FF5582", pots: ["#B991FF", "#5EC9FF", "#FFA24D", "#DCF25C", "#C9CFE4"] }
    : { paper: "#F4EEE0", ink: "#221D2E", ink2: "#4D4659", hair: "#D6CCB6", over: "#B0123B", pots: ["#5B3D8A", "#1F6680", "#A4501C", "#7A6A12", "#4F5A6E"] };
  if (!p.ready) {
    return (
      <Box contentAlignment="center" modifiers={[fillMaxSize(), background(c.paper), cornerRadius(16), paddingAll(14)]}>
        <Text color={c.ink2} style={{ fontSize: 14 }}>Open Pots to load your budgets</Text>
      </Box>
    );
  }
  return (
    <Row modifiers={[fillMaxSize(), background(c.paper), cornerRadius(16), paddingAll(14)]} verticalAlignment="center">
      <Column modifiers={[width(112)]}>
        <Text color={c.ink2} maxLines={1} style={{ fontSize: 12, fontWeight: "500" }}>Left this month</Text>
        <Text color={p.over ? c.over : c.ink} maxLines={1} style={{ fontSize: 28, fontWeight: "500", fontFamily: "serif" }}>{p.left}</Text>
        <Text color={c.ink2} maxLines={1} style={{ fontSize: 12 }}>{p.of}</Text>
        <Text color={c.ink2} maxLines={1} style={{ fontSize: 12 }}>{p.day}</Text>
      </Column>
      <Spacer modifiers={[width(12)]} />
      <Column modifiers={[fillMaxWidth()]}>
        {p.pots.map((pot) => (
          <Column key={pot.name} modifiers={[fillMaxWidth()]}>
            {/* One over the other: a widget can't share out a row's width */}
            <Box modifiers={[fillMaxWidth()]}>
              <Text color={c.ink} maxLines={1} style={{ fontSize: 12 }}>{pot.name.length > 17 ? `${pot.name.slice(0, 16)}…` : pot.name}</Text>
              <Text color={pot.over ? c.over : c.ink} maxLines={1} style={{ fontSize: 12, textAlign: "right" }} modifiers={[fillMaxWidth()]}>{pot.left}</Text>
            </Box>
            <LinearProgressIndicator progress={pot.spent} color={pot.over ? c.over : c.pots[pot.index % 5]!} trackColor={c.hair} modifiers={[fillMaxWidth(), height(4)]} />
            <Spacer modifiers={[height(5)]} />
          </Column>
        ))}
      </Column>
    </Row>
  );
};

const LeftThisMonth = (p: WidgetFigures, env: WidgetEnvironment) => {
  "widget";
  const night = env.colorScheme === "dark";
  const c = night
    ? { paper: "#0D0B14", ink: "#ECE8F7", ink2: "#B6AFCB", hair: "#2B2640", over: "#FF5582", pot: "#B991FF" }
    : { paper: "#F4EEE0", ink: "#221D2E", ink2: "#4D4659", hair: "#D6CCB6", over: "#B0123B", pot: "#5B3D8A" };
  return (
    <Column modifiers={[fillMaxSize(), background(c.paper), cornerRadius(16), paddingAll(14)]} verticalAlignment="center">
      <Text color={c.ink2} maxLines={2} style={{ fontSize: 12, fontWeight: "500" }}>{p.ready ? "Left this month" : "Open Pots to load your budgets"}</Text>
      {p.ready ? <Text color={p.over ? c.over : c.ink} maxLines={1} style={{ fontSize: 26, fontWeight: "500", fontFamily: "serif" }}>{p.left}</Text> : null}
      {p.ready ? <Text color={c.ink2} maxLines={1} style={{ fontSize: 12 }}>{p.of}</Text> : null}
      {p.ready ? <Spacer modifiers={[height(6)]} /> : null}
      {p.ready ? <LinearProgressIndicator progress={p.spent} color={p.over ? c.over : c.pot} trackColor={c.hair} modifiers={[fillMaxWidth(), height(5)]} /> : null}
    </Column>
  );
};

export const drawn = [createWidget("PotsLeft", PotsLeft), createWidget("LeftThisMonth", LeftThisMonth)];
