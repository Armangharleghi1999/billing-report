// The lock: Face ID, a fingerprint or the phone's own passcode, when the app opens and
// after a minute away.

import * as LocalAuthentication from "expo-local-authentication";
import { allowScreenCaptureAsync, preventScreenCaptureAsync } from "expo-screen-capture";
import { StatusBar } from "expo-status-bar";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { AppState, Platform, View, useWindowDimensions } from "react-native";
import { usePrefs } from "@/lib/prefs";
import { useSession } from "@/lib/session";
import { Button, T } from "@/ui/kit";
import { Band, Mark } from "@/ui/marks";
import { SIDE } from "@/ui/theme";

const AWAY = 60_000;

/** The phone asks who it is. True if it's them. */
export async function unlock(why: string): Promise<boolean> {
  const answer = await LocalAuthentication.authenticateAsync({ promptMessage: why, cancelLabel: "Cancel", fallbackLabel: "Use passcode" });
  return answer.success;
}

export function Lock({ children }: { children: ReactNode }) {
  const { lock } = usePrefs();
  const signedIn = useSession().who !== null;
  const on = lock && signedIn;
  const [locked, setLocked] = useState(on);
  const [hidden, setHidden] = useState(false);
  const left = useRef<number | null>(null);

  useEffect(() => {
    const changed = AppState.addEventListener("change", (s) => {
      // Covered as it goes away, so the app switcher doesn't show the figures.
      setHidden(s !== "active");
      if (s === "background") left.current = Date.now();
      if (s === "active") {
        if (left.current !== null && Date.now() - left.current > AWAY) setLocked(true);
        left.current = null;
      }
    });
    return () => changed.remove();
  }, []);

  // Android takes the app switcher's picture before the cover is drawn, so it's told not to
  // take one. That stops screenshots as well, which the iPhone doesn't need.
  useEffect(() => {
    if (Platform.OS !== "android" || !on) return;
    void preventScreenCaptureAsync("lock").catch(() => {});
    return () => void allowScreenCaptureAsync("lock").catch(() => {});
  }, [on]);

  // Taken off the screen altogether while locked, sheets and all.
  if (on && locked) return <Locked onOpen={() => setLocked(false)} />;
  return (
    <>
      {children}
      {on && hidden ? <Cover /> : null}
    </>
  );
}

function Cover({ children }: { children?: ReactNode }) {
  const { width } = useWindowDimensions();
  return (
    <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: SIDE.bg, alignItems: "center", justifyContent: "center", gap: 18 }}>
      <StatusBar style="light" />
      <View style={{ position: "absolute", top: "12%" }}><Band w={width} h={150} ink={SIDE.line} /></View>
      <Mark size={84} ink={SIDE.ink} />
      {children}
    </View>
  );
}

function Locked({ onOpen }: { onOpen: () => void }) {
  const ask = async () => {
    if (await unlock("Unlock Pots")) onOpen();
  };
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    void ask();
  });
  return (
    <Cover>
      <T v="title" accessibilityRole="header" style={{ color: SIDE.ink, fontSize: 28, lineHeight: 36 }}>Pots is locked</T>
      <Button title="Unlock" icon="lock" onPress={() => void ask()} style={{ backgroundColor: SIDE.line, minWidth: 180 }} ink={SIDE.ink} />
    </Cover>
  );
}
