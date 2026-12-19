// Where the browser comes back to: pots://signed-in?code=…
// Usually the sign-in screen is still waiting and finishes first; this is for when the
// phone closed the app in the meantime.

import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { signedIn } from "@/lib/session";
import { finishSignIn } from "@/lib/signIn";
import { Busy, Empty } from "@/ui/kit";
import { useColours } from "@/ui/theme";

export default function SignedInScreen() {
  const c = useColours();
  const { code } = useLocalSearchParams<{ code?: string }>();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!code) return router.replace("/sign-in");
    finishSignIn(code).then(
      (who) => {
        if (!who) return router.replace("/sign-in");
        signedIn(who);
        router.replace("/");
      },
      (e: Error) => setError(e.message)
    );
  }, [code]);
  return (
    <View style={{ flex: 1, justifyContent: "center", backgroundColor: c.paper }}>
      {error ? <Empty icon="lock" title="That didn’t work" action={{ title: "Sign in again", onPress: () => router.replace("/sign-in") }}>{error}</Empty> : <Busy />}
    </View>
  );
}
