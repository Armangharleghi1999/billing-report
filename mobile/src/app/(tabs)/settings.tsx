// Settings: how it looks, the lock, which graphs show, the linked accounts and signing out.

import Constants from "expo-constants";
import * as LocalAuthentication from "expo-local-authentication";
import * as WebBrowser from "expo-web-browser";
import { useState } from "react";
import { Alert, Platform, View } from "react-native";
import { unlock } from "@/Lock";
import { ago, ukTime } from "@/lib/dates";
import { GRAPHS } from "@/lib/figures";
import { pence } from "@/lib/money";
import { setPrefs, showGraph, usePrefs } from "@/lib/prefs";
import { hush, say, signOut, useAnswer, useSession, useStatus } from "@/lib/session";
import type { Account } from "@/lib/types";
import { Icon } from "@/ui/Icon";
import { Page } from "@/ui/Page";
import { Button, Fig, Group, Line, Row, Segments, T, Toggle } from "@/ui/kit";
import { useColours } from "@/ui/theme";

export default function SettingsScreen() {
  const c = useColours();
  const { who } = useSession();
  const { waiting } = useStatus();
  const { appearance, lock, hiddenGraphs } = usePrefs();
  const { data: accounts } = useAnswer<Account[]>("/accounts", 120);
  const [leaving, setLeaving] = useState(false);
  const cards = (accounts ?? []).map((a) => a.wallet_card_names).filter(Boolean).join(", ");
  const web = (path: string) => void WebBrowser.openBrowserAsync(`${who!.url}${path}`).catch(() => say("Your browser couldn't be opened.", { bad: true }));

  const setLock = async (on: boolean) => {
    hush();
    if (on && (await LocalAuthentication.getEnrolledLevelAsync()) === LocalAuthentication.SecurityLevel.NONE) {
      return say("Set a screen lock in your phone's settings first.", { bad: true });
    }
    // Whoever is holding the phone has to be its owner, either way.
    if (await unlock(on ? "Turn on the lock" : "Turn off the lock")) setPrefs({ lock: on });
  };
  const leave = () =>
    Alert.alert(
      "Sign out?",
      waiting
        ? `${waiting === 1 ? "1 change hasn't" : `${waiting} changes haven't`} been sent to the server yet, and will be lost. Your pots stay on the server.`
        : "Your pots are removed from this phone. They stay on the server.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Sign out", style: "destructive", onPress: () => (setLeaving(true), void signOut().finally(() => setLeaving(false))) },
      ]
    );

  return (
    <Page title="Settings" refreshes={false}>
      <Group title="Appearance" note={appearance === "system" ? "Follows your phone’s light or dark setting." : undefined}>
        <View style={{ padding: 12 }}>
          <Segments
            label="Appearance" value={appearance} onChange={(v) => setPrefs({ appearance: v })}
            options={[{ value: "light", label: "Light" }, { value: "night", label: "Night" }, { value: "system", label: "Match phone" }]}
          />
        </View>
      </Group>
      <Group title="Security" note={`Asks when you open Pots, and after a minute away.${Platform.OS === "android" ? " Screenshots are off while it’s on." : ""}`}>
        <Toggle title="Lock with your face, fingerprint or passcode" on={lock} onChange={(on) => void setLock(on)} last />
      </Group>
      <Group title="Dashboard graphs" note="You can also hide a graph from its ••• menu.">
        {GRAPHS.map((g, i) => <Toggle key={g.id} title={g.label} on={!hiddenGraphs.includes(g.id)} onChange={(on) => showGraph(g.id, on)} last={i === GRAPHS.length - 1} />)}
      </Group>
      <Group title="Linked accounts" note={cards ? `Apple Pay taps are matched for cards named: ${cards}` : undefined}>
        {(accounts ?? []).map((a) => <AccountRow key={a.id} account={a} />)}
        {accounts?.length === 0 ? <Row><T c="ink2">No bank linked yet</T></Row> : null}
        <Row last onPress={() => web("/live-setup")} label="Connect a bank. Opens in your browser">
          <Icon name="bank" size={20} color={c.link} />
          <T c="link" style={{ flex: 1 }}>Connect a bank</T>
          <Icon name="web" size={16} color={c.ink3} />
        </Row>
      </Group>
      <Group title="Your account">
        <Line label="Signed in as"><T>{who?.name}</T></Line>
        <Line label="Server"><T numberOfLines={1} style={{ flexShrink: 1 }}>{who?.url.replace(/^https?:\/\//, "")}</T></Line>
        <Row last onPress={() => web("/")} label="Open Pots on the web. Opens in your browser">
          <T c="link" style={{ flex: 1 }}>Open Pots on the web</T>
          <Icon name="web" size={16} color={c.ink3} />
        </Row>
      </Group>
      <Button kind="plain" title="Sign out of this phone" busy={leaving} onPress={leave} />
      <T v="meta" c="ink3" style={{ textAlign: "center" }}>Pots {Constants.expoConfig?.version}</T>
    </Page>
  );
}

function AccountRow({ account: a }: { account: Account }) {
  const c = useColours();
  const synced = ukTime(a.last_synced_at);
  const live = synced !== null && !a.last_sync_error;
  return (
    <Row>
      <View style={{ flex: 1, gap: 2 }}>
        <T>{[a.institution, a.name].filter(Boolean).join(" ")}</T>
        <T v="meta" c="ink2" numberOfLines={2}>{a.last_sync_error ?? (synced !== null ? `Updated ${ago(synced)}` : "Statements uploaded on the web")}</T>
      </View>
      {a.balance === null ? null : <Fig p={pence(a.balance)} />}
      {live ? (
        <View style={{ borderWidth: 1.2, borderColor: c.in, borderRadius: 4, paddingHorizontal: 7, paddingVertical: 1 }}>
          <T v="meta" c="in" style={{ fontWeight: "600" }}>Live</T>
        </View>
      ) : null}
    </Row>
  );
}
