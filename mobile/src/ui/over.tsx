// Things that open over a screen: sheets, the ••• menu, and the bar that says what happened.

import { type ComponentRef, type ReactNode, useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { hush, useSession } from "@/lib/session";
import { Icon, type IconName } from "./Icon";
import { IconButton, Link, T } from "./kit";
import { useColours } from "./theme";

// --- sheets ----------------------------------------------------------------------------

/** Comes up from the bottom for one job: Cancel on the left, the job's button on the right. */
export function Sheet({
  title, onClose, action, children, cancel = "Cancel",
}: {
  title: string;
  onClose: () => void;
  action?: { title: string; onPress: () => void; disabled?: boolean };
  children: ReactNode;
  cancel?: string;
}) {
  const c = useColours();
  const inset = useSafeAreaInsets();
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <KeyboardAvoidingView behavior="padding" style={{ flex: 1, justifyContent: "flex-end" }}>
          <Pressable accessibilityLabel="Close" onPress={onClose} style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0, backgroundColor: c.scrim }} />
          <View
            accessibilityViewIsModal
            style={{ maxHeight: "92%", flexShrink: 1, marginTop: inset.top + 12, backgroundColor: c.paper, borderTopLeftRadius: 10, borderTopRightRadius: 10, overflow: "hidden" }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: c.hair }}>
              <View style={{ flex: 1, alignItems: "flex-start" }}>
                <Link title={cancel} onPress={onClose} />
              </View>
              <T v="title" numberOfLines={1} accessibilityRole="header" style={{ flexShrink: 1, maxWidth: "56%", textAlign: "center" }}>{title}</T>
              <View style={{ flex: 1, alignItems: "flex-end" }}>
                {action ? <Link title={action.title} onPress={action.onPress} disabled={action.disabled} strong /> : null}
              </View>
            </View>
            <ScrollView
              keyboardShouldPersistTaps="handled" keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
              contentContainerStyle={{ padding: 16, paddingBottom: inset.bottom + 28, gap: 20 }}
            >
              {children}
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </GestureHandlerRootView>
    </Modal>
  );
}

// --- the menu --------------------------------------------------------------------------

export interface MenuItem {
  title: string;
  onPress: () => void;
  icon?: IconName;
  on?: boolean;
  disabled?: boolean;
}

/** A button that opens a short list just under it. */
export function Menu({ label, icon = "more", items, size, children }: { label: string; icon?: IconName; items: MenuItem[]; size?: number; children?: ReactNode }) {
  const c = useColours();
  const button = useRef<ComponentRef<typeof View>>(null);
  const [at, setAt] = useState<{ top: number; right: number } | null>(null);
  const open = () =>
    button.current?.measureInWindow((x, y, w, h) => {
      // From the right edge of the button, whatever the width of the window.
      setAt({ top: y + h + 4, right: x + w });
    });
  const choose = (item: MenuItem) => {
    setAt(null);
    item.onPress();
  };
  return (
    <>
      <View ref={button} collapsable={false}>
        {children ? (
          <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={open} style={({ pressed }) => ({ opacity: pressed ? 0.65 : 1 })}>
            {children}
          </Pressable>
        ) : (
          <IconButton name={icon} label={label} onPress={open} size={size} />
        )}
      </View>
      {at ? (
        <Modal visible transparent animationType="fade" onRequestClose={() => setAt(null)} statusBarTranslucent navigationBarTranslucent>
          <MenuList at={at} items={items} onClose={() => setAt(null)} onChoose={choose} c={c} />
        </Modal>
      ) : null}
    </>
  );
}

const ITEM = 49;

function MenuList({ at, items, onClose, onChoose, c }: { at: { top: number; right: number }; items: MenuItem[]; onClose: () => void; onChoose: (i: MenuItem) => void; c: ReturnType<typeof useColours> }) {
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [list, setList] = useState({ w: 0, h: 0 });
  const ready = box.w > 0 && list.w > 0;
  const inset = useSafeAreaInsets();
  // A long list scrolls, starting near what's chosen now.
  const most = Math.min(8.5 * ITEM, box.h * 0.6);
  const first = items.findIndex((i) => i.on);
  const top = Math.max(inset.top + 8, Math.min(at.top, box.h - list.h - inset.bottom - 12));
  const left = Math.max(8, Math.min(at.right - list.w, box.w - list.w - 8));
  return (
    <Pressable accessibilityLabel="Close the menu" onPress={onClose} style={{ flex: 1 }} onLayout={(e) => setBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
      <View
        accessibilityViewIsModal accessibilityRole="menu" onLayout={(e) => setList({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
        style={{
          position: "absolute", top, left, opacity: ready ? 1 : 0, minWidth: 190, maxWidth: 300, backgroundColor: c.cell, borderRadius: 4, borderWidth: 1, borderColor: c.hair,
          elevation: 10, shadowColor: "#000", shadowOpacity: c.night ? 0.7 : 0.18, shadowRadius: 17, shadowOffset: { width: 0, height: 10 },
        }}
      >
        <ScrollView style={{ maxHeight: box.h ? most : undefined, flexGrow: 0 }} contentOffset={{ x: 0, y: Math.max(0, (first - 3) * ITEM) }}>
        {items.map((item, i) => (
          <Pressable
            key={item.title} accessibilityRole="menuitem" accessibilityState={{ disabled: !!item.disabled, selected: item.on }} disabled={item.disabled} onPress={() => onChoose(item)}
            style={({ pressed }) => ({
              minHeight: 48, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, borderTopWidth: i ? 1 : 0, borderTopColor: c.hair2,
              backgroundColor: pressed ? c.selected : "transparent", opacity: item.disabled ? 0.45 : 1,
            })}
          >
            {item.icon ? <Icon name={item.icon} size={18} color={c.ink2} /> : null}
            <T style={{ flexShrink: 1, flexGrow: 1, fontWeight: item.on ? "600" : "400" }}>{item.title}</T>
            {item.on ? <Icon name="check" size={18} color={c.link} weight={2.2} /> : null}
          </Pressable>
        ))}
        </ScrollView>
      </View>
    </Pressable>
  );
}

// --- what happened -----------------------------------------------------------------------

/** One line over the bottom of the screen: something was hidden, or couldn't be saved. */
export function NoticeBar() {
  const c = useColours();
  const { notice } = useSession();
  useEffect(() => {
    // What went wrong stays until it's read.
    if (!notice || notice.bad) return;
    const timer = setTimeout(hush, 8000);
    return () => clearTimeout(timer);
  }, [notice]);
  if (!notice) return null;
  return (
    <View
      accessibilityRole="alert" accessibilityLiveRegion="polite"
      style={{
        position: "absolute", left: 12, right: 12, bottom: 12, flexDirection: "row", alignItems: "center", gap: 10, paddingLeft: 14, paddingRight: 2, minHeight: 52,
        backgroundColor: c.cell, borderWidth: 1, borderColor: c.ink3, borderRadius: 4, elevation: 8, shadowColor: "#000", shadowOpacity: 0.18, shadowRadius: 14, shadowOffset: { width: 0, height: 8 },
      }}
    >
      {notice.bad ? <Icon name="alert" size={18} color={c.ink2} /> : null}
      <T v="small" style={{ flex: 1, paddingVertical: 8 }}>{notice.text}</T>
      {notice.undo ? (
        <Link
          title="Undo" strong
          onPress={() => {
            notice.undo?.();
            hush();
          }}
        />
      ) : null}
      <IconButton name="x" label="Dismiss" size={18} onPress={hush} />
    </View>
  );
}
