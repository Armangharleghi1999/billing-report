import { Tabs } from "expo-router/js-tabs";
import { tick } from "@/ui/kit";
import { Icon, type IconName } from "@/ui/Icon";
import { useAnswer } from "@/lib/session";
import type { ReviewAnswer } from "@/lib/types";
import { type as fonts, useColours } from "@/ui/theme";

const TABS: { name: string; title: string; icon: IconName }[] = [
  { name: "index", title: "Pots", icon: "pots" },
  { name: "dashboard", title: "Dashboard", icon: "dashboard" },
  { name: "review", title: "To review", icon: "review" },
  { name: "settings", title: "Settings", icon: "settings" },
];

export default function TabsLayout() {
  const c = useColours();
  const { data: review } = useAnswer<ReviewAnswer>("/review");
  const count = review?.live ? review.count : 0;
  return (
    <Tabs
      screenListeners={{ tabPress: tick }}
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: c.link,
        tabBarInactiveTintColor: c.ink2,
        tabBarStyle: { backgroundColor: c.cell, borderTopColor: c.hair, borderTopWidth: 1, elevation: 0 },
        // Four names have to fit side by side, and the bar is short; everything above it grows.
        tabBarAllowFontScaling: false,
        tabBarLabelStyle: { fontFamily: fonts.smallStrong.fontFamily, fontWeight: "600", fontSize: 11 },
        tabBarBadgeStyle: { backgroundColor: c.act, color: c.actInk, fontSize: 11 },
        sceneStyle: { backgroundColor: c.paper },
        tabBarHideOnKeyboard: true,
      }}
    >
      {TABS.map((t) => (
        <Tabs.Screen
          key={t.name} name={t.name}
          options={{
            title: t.title,
            tabBarIcon: ({ color }) => <Icon name={t.icon} color={color as string} size={23} />,
            tabBarBadge: t.name === "review" && count ? (count > 99 ? "99+" : count) : undefined,
          }}
        />
      ))}
    </Tabs>
  );
}
