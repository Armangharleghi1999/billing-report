// The whole app: signed in or not, locked or not, and kept up to date while it's open.

import { Stack, usePathname } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import * as SystemUI from "expo-system-ui";
import { useEffect } from "react";
import { AppState, Appearance } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { Lock } from "@/Lock";
import { keepDashboard } from "@/dashboard/data";
import { refreshInBackground } from "@/lib/background";
import { usePrefs } from "@/lib/prefs";
import { openSession, useSession } from "@/lib/session";
import { useColours } from "@/ui/theme";

void SplashScreen.preventAutoHideAsync();

/** Coming back after this long asks for new figures. */
const FRESH = 60_000;

async function catchUp(opening = false): Promise<void> {
  const { store } = openSession();
  if (!store) return;
  const { freshAt, waiting, connected } = store.status;
  if (opening || waiting || !connected || Date.now() - (freshAt ?? 0) > FRESH) await store.tryAgain();
  await keepDashboard(store);
}

export default function Root() {
  const { who } = useSession();
  const { appearance } = usePrefs();
  const c = useColours();
  const violet = usePathname() === "/sign-in";

  useEffect(() => {
    Appearance.setColorScheme(appearance === "system" ? "unspecified" : appearance === "night" ? "dark" : "light");
  }, [appearance]);
  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(c.paper);
  }, [c.paper]);
  const signedIn = who !== null;
  useEffect(() => {
    void refreshInBackground(signedIn);
    if (!signedIn) return;
    void catchUp(true);
    const back = AppState.addEventListener("change", (s) => {
      if (s === "active") void catchUp();
    });
    return () => back.remove();
  }, [signedIn]);
  useEffect(() => void SplashScreen.hideAsync(), []);

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: c.paper }}>
      <SafeAreaProvider>
        <StatusBar style={c.night || violet ? "light" : "dark"} />
        <Lock>
          <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.paper } }}>
            <Stack.Protected guard={signedIn}>
              <Stack.Screen name="(tabs)" />
              <Stack.Screen name="pot/[id]" />
            </Stack.Protected>
            <Stack.Screen name="sign-in" />
            <Stack.Screen name="signed-in" options={{ animation: "none" }} />
          </Stack>
        </Lock>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
