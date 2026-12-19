// A screen: its title, what's wrong with the connection if anything is, and the page
// itself, which pulls down to refresh.

import { type ReactNode, type Ref, useState } from "react";
import { Platform, RefreshControl, type ScrollViewProps, View } from "react-native";
import { ScrollView } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { router } from "expo-router";
import { ago } from "@/lib/dates";
import { say, useStatus, useStore } from "@/lib/session";
import { Icon } from "./Icon";
import { IconButton, Link, T } from "./kit";
import { NoticeBar } from "./over";
import { useColours } from "./theme";

/**
 * The server has stopped answering. The pots are still here and still work: this says how
 * old they are, and that changes are being kept.
 */
export function Connection() {
  const c = useColours();
  const store = useStore();
  const { connected, freshAt, waiting, signedOut } = useStatus();
  const [trying, setTrying] = useState(false);
  if (connected && !signedOut) return null;
  const kept = waiting ? ` ${waiting === 1 ? "1 change is" : `${waiting} changes are`} waiting to be sent.` : "";
  const tryAgain = async () => {
    setTrying(true);
    await store.tryAgain();
    setTrying(false);
  };
  return (
    <View
      accessibilityRole="alert" testID="connection"
      style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingLeft: 16, paddingRight: 14, paddingVertical: 6, backgroundColor: c.selected, borderTopWidth: 1, borderBottomWidth: 1, borderColor: c.hair }}
    >
      <Icon name={signedOut ? "lock" : "cloudOff"} size={20} color={c.ink2} />
      <View style={{ flex: 1 }}>
        <T v="smallStrong">{signedOut ? "This phone has been signed out" : "The connection to the server has dropped"}</T>
        <T v="meta" c="ink2">
          {signedOut ? `Sign in again to see anything new.${kept}` : `${freshAt ? `These figures are from ${ago(freshAt)}, so they may be out of date.` : "Nothing is saved on this phone yet."}${kept}`}
        </T>
      </View>
      {signedOut ? <Link title="Sign in" strong onPress={() => router.push("/sign-in")} /> : <Link title={trying ? "Trying…" : "Try again"} strong disabled={trying} onPress={tryAgain} />}
    </View>
  );
}

export interface PageProps {
  title: string;
  /** Beside the title. */
  right?: ReactNode;
  /** Goes back to the screen before. */
  back?: boolean;
  children: ReactNode;
  scroll?: Partial<ScrollViewProps> & { ref?: Ref<any> };
  /** What a pull does besides asking the bank. */
  onRefresh?: () => Promise<unknown>;
  /** Stays put above the page as it scrolls. */
  pinned?: ReactNode;
  refreshes?: boolean;
}

export function Page({ title, right, back, children, scroll, onRefresh, pinned, refreshes = true }: PageProps) {
  const c = useColours();
  const inset = useSafeAreaInsets();
  const store = useStore();
  const [busy, setBusy] = useState(false);
  const refresh = async () => {
    setBusy(true);
    try {
      const [said] = await Promise.all([store.refresh(), onRefresh?.()]);
      if (said) say(said);
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={{ flex: 1, backgroundColor: c.paper, paddingTop: inset.top }}>
      <View style={{ flexDirection: "row", alignItems: "center", minHeight: 56, paddingLeft: back ? 4 : 16, paddingRight: 6 }}>
        {back ? <IconButton name="chevronL" label="Back" onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} c="ink" /> : null}
        <T v="large" accessibilityRole="header" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} maxFontSizeMultiplier={1.2} style={{ flex: 1, fontSize: back ? 24 : 32, lineHeight: back ? 30 : 40 }}>
          {title}
        </T>
        {right}
      </View>
      <Connection />
      {pinned}
      <ScrollView
        keyboardShouldPersistTaps="handled" keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"} automaticallyAdjustKeyboardInsets
        {...scroll}
        contentContainerStyle={[{ padding: 16, paddingTop: 8, paddingBottom: 40, gap: 18 }, scroll?.contentContainerStyle]}
        refreshControl={refreshes ? <RefreshControl refreshing={busy} onRefresh={refresh} tintColor={c.ink3} colors={[c.act]} progressBackgroundColor={c.cell} /> : undefined}
      >
        {children}
      </ScrollView>
      <NoticeBar />
    </View>
  );
}
