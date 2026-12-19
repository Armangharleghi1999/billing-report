// The iPhone's widgets: two sizes for the Home Screen and two for the Lock Screen.
// A function marked "widget" is drawn by the phone, not the app, so everything it uses is
// inside it. NOT YET SEEN on an iPhone: see mobile/README.md.

import { Gauge, HStack, ProgressView, Spacer, Text, VStack } from "@expo/ui/swift-ui";
import {
  accessibilityElement, containerBackground, font, foregroundStyle, frame, gaugeStyle, lineLimit, minimumScaleFactor, monospacedDigit, tint,
} from "@expo/ui/swift-ui/modifiers";
import { type WidgetEnvironment, createWidget } from "expo-widgets";
import type { WidgetFigures } from "@/lib/widgets";

const PotsLeft = (p: WidgetFigures, env: WidgetEnvironment) => {
  "widget";
  const night = env.colorScheme === "dark";
  const c = night
    ? { paper: "#0D0B14", ink: "#ECE8F7", ink2: "#B6AFCB", over: "#FF5582", pots: ["#B991FF", "#5EC9FF", "#FFA24D", "#DCF25C", "#C9CFE4"] }
    : { paper: "#F4EEE0", ink: "#221D2E", ink2: "#4D4659", over: "#B0123B", pots: ["#5B3D8A", "#1F6680", "#A4501C", "#7A6A12", "#4F5A6E"] };
  const paper = containerBackground(c.paper, "widget");
  if (!p.ready) {
    return (
      <VStack alignment="leading" modifiers={[paper]}>
        <Text modifiers={[font({ size: 13 }), foregroundStyle(c.ink2)]}>Open Pots to load your budgets</Text>
      </VStack>
    );
  }
  const left = (
    <VStack alignment="leading" spacing={2}>
      <Text modifiers={[font({ size: 12, weight: "semibold" }), foregroundStyle(c.ink2)]}>Left this month</Text>
      <Text modifiers={[font({ size: 32, weight: "semibold", design: "serif" }), monospacedDigit(), foregroundStyle(p.over ? c.over : c.ink), lineLimit(1), minimumScaleFactor(0.6)]}>
        {p.left}
      </Text>
      <Text modifiers={[font({ size: 12 }), foregroundStyle(c.ink2)]}>{p.of}</Text>
      <Spacer minLength={4} />
      <ProgressView value={p.spent} modifiers={[tint(p.over ? c.over : c.pots[0]!)]} />
      <Text modifiers={[font({ size: 11 }), foregroundStyle(c.ink2)]}>{p.day}</Text>
    </VStack>
  );
  if (env.widgetFamily === "systemSmall") return <VStack alignment="leading" modifiers={[paper, accessibilityElement("combine")]}>{left}</VStack>;
  return (
    <HStack alignment="top" spacing={16} modifiers={[paper]}>
      <VStack alignment="leading" modifiers={[frame({ width: 112, alignment: "leading" }), accessibilityElement("combine")]}>{left}</VStack>
      <VStack alignment="leading" spacing={6}>
        {p.pots.map((pot) => (
          <VStack key={pot.name} alignment="leading" spacing={1} modifiers={[accessibilityElement("combine")]}>
            <HStack spacing={5}>
              <Text modifiers={[font({ size: 12 }), foregroundStyle(c.ink), lineLimit(1)]}>{pot.name}</Text>
              <Spacer minLength={4} />
              <Text modifiers={[font({ size: 12, weight: "semibold", design: "serif" }), monospacedDigit(), foregroundStyle(pot.over ? c.over : c.ink)]}>{pot.left}</Text>
            </HStack>
            <ProgressView value={pot.spent} modifiers={[tint(pot.over ? c.over : c.pots[pot.index % 5]!)]} />
          </VStack>
        ))}
      </VStack>
    </HStack>
  );
};

const LeftThisMonth = (p: WidgetFigures, env: WidgetEnvironment) => {
  "widget";
  if (!p.ready) return <Text modifiers={[font({ size: 12 }), containerBackground("#00000000", "widget")]}>Open Pots</Text>;
  if (env.widgetFamily === "accessoryCircular") {
    return (
      <Gauge
        value={1 - p.spent}
        currentValueLabel={<Text modifiers={[font({ size: 12, weight: "semibold", design: "serif" }), minimumScaleFactor(0.5)]}>{p.left}</Text>}
        modifiers={[gaugeStyle("circularCapacity"), containerBackground("#00000000", "widget")]}
      >
        <Text>Left</Text>
      </Gauge>
    );
  }
  return (
    <VStack alignment="leading" spacing={2} modifiers={[frame({ maxWidth: Infinity, alignment: "leading" }), containerBackground("#00000000", "widget"), accessibilityElement("combine")]}>
      <Text modifiers={[font({ size: 11, weight: "semibold" })]}>Left this month</Text>
      <Text modifiers={[font({ size: 20, weight: "semibold", design: "serif" }), monospacedDigit(), lineLimit(1), minimumScaleFactor(0.7)]}>{p.left}</Text>
      <ProgressView value={1 - p.spent} />
    </VStack>
  );
};

export const drawn = [createWidget("PotsLeft", PotsLeft), createWidget("LeftThisMonth", LeftThisMonth)];
