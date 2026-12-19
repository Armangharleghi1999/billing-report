// Signing in: the phone's browser opens, the person says yes with their passkey, and it
// comes straight back here.

import Constants from "expo-constants";
import { router } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, ScrollView, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { serverAddress } from "@/lib/api";
import { signedIn, useSession } from "@/lib/session";
import { signIn } from "@/lib/signIn";
import { Button, Field, Link, T } from "@/ui/kit";
import { Band, Mark } from "@/ui/marks";
import { SIDE, useColours } from "@/ui/theme";

const BUILT_IN = serverAddress((Constants.expoConfig?.extra?.server as string | undefined) ?? "");

export default function SignInScreen() {
  const c = useColours();
  const inset = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { who } = useSession();
  const [address, setAddress] = useState(who?.url ?? BUILT_IN ?? "");
  const [choosing, setChoosing] = useState(!BUILT_IN);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const go = async () => {
    const url = serverAddress(address);
    if (!url) return setError("Type the address you open Pots at, such as pots.example.com.");
    setBusy(true);
    setError(null);
    try {
      const person = await signIn(url);
      if (person) {
        signedIn(person);
        router.replace("/");
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: SIDE.bg }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1, justifyContent: "space-between" }}>
        <View style={{ paddingTop: inset.top + 56, paddingBottom: 36, alignItems: "center", gap: 14 }}>
          <View style={{ position: "absolute", top: inset.top + 10 }}><Band w={width} h={170} ink={SIDE.line} /></View>
          <Mark size={88} ink={SIDE.ink} />
          <T accessibilityRole="header" v="large" style={{ color: SIDE.ink, fontSize: 44, lineHeight: 54 }}>Pots</T>
          <T style={{ color: SIDE.ink2, textAlign: "center", paddingHorizontal: 32 }}>See what’s left this month, pot by pot.</T>
        </View>
        <View style={{ backgroundColor: c.paper, borderTopLeftRadius: 10, borderTopRightRadius: 10, padding: 20, paddingBottom: inset.bottom + 24, gap: 14 }}>
          {choosing ? (
            <View style={{ gap: 6 }}>
              <T v="smallStrong">Your Pots address</T>
              <Field
                accessibilityLabel="Your Pots address" value={address} onChangeText={setAddress} placeholder="pots.example.com" autoCapitalize="none" autoCorrect={false}
                keyboardType="url" textContentType="URL" returnKeyType="go" onSubmitEditing={() => void go()} style={{ minHeight: 48 }}
              />
              <T v="meta" c="ink3">The same address you use in a browser.</T>
            </View>
          ) : null}
          {error ? <T v="small" accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</T> : null}
          <Button title={busy ? "Waiting for your browser…" : "Sign in"} busy={busy} disabled={choosing && !address.trim()} onPress={() => void go()} />
          <T v="small" c="ink2" style={{ textAlign: "center" }}>Your browser opens so you can use your passkey. New here? You need an invite link first.</T>
          {choosing ? null : <View style={{ alignItems: "center" }}><Link title="Use a different address" onPress={() => setChoosing(true)} /></View>}
          {who ? <View style={{ alignItems: "center" }}><Link title="Not now" onPress={() => router.replace("/")} /></View> : null}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
