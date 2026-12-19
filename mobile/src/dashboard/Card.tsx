// A Dashboard card: its title, its ••• menu, and a chart that draws in the first time the
// card scrolls into view.

import { type ComponentRef, createContext, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { View, useWindowDimensions } from "react-native";
import { GRAPHS, type GraphId } from "@/lib/figures";
import { showGraph } from "@/lib/prefs";
import { say } from "@/lib/session";
import { SeenContext } from "@/ui/charts";
import { PotKey, T } from "@/ui/kit";
import { Menu } from "@/ui/over";
import { useColours } from "@/ui/theme";

/** Told whenever the page has scrolled, so cards can see whether they're on screen yet. */
export class Scrolled {
  private listeners = new Set<() => void>();
  listen = (l: () => void) => {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  };
  tell = () => {
    for (const l of [...this.listeners]) l();
  };
}
export const ScrolledContext = createContext(new Scrolled());

export function Card({ id, title, pot, right, children }: { id: GraphId; title: string; pot?: number; right?: ReactNode; children?: ReactNode }) {
  const c = useColours();
  const { height } = useWindowDimensions();
  const scrolled = useContext(ScrolledContext);
  const box = useRef<ComponentRef<typeof View>>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (seen) return;
    const look = () =>
      box.current?.measureInWindow((_x, y, _w, h) => {
        if (h > 0 && y + Math.min(h * 0.3, 120) < height) setSeen(true);
      });
    const first = requestAnimationFrame(look);
    const stop = scrolled.listen(look);
    return () => {
      cancelAnimationFrame(first);
      stop();
    };
  }, [seen, height, scrolled]);
  const hide = () => {
    showGraph(id, false);
    say(`${GRAPHS.find((g) => g.id === id)!.label} is hidden. You can show it again in Settings.`, { undo: () => showGraph(id, true) });
  };
  return (
    <View
      ref={box} collapsable={false}
      style={{ marginHorizontal: 16, padding: 14, paddingTop: 6, paddingBottom: children ? 14 : 6, gap: 10, backgroundColor: c.cell, borderWidth: 1, borderColor: c.hair, borderRadius: 4 }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44, marginRight: -10 }}>
        {pot === undefined || pot < 0 ? null : <PotKey index={pot} size={12} />}
        <T v="title" accessibilityRole="header" numberOfLines={2} style={{ flex: 1 }}>{title}</T>
        {right}
        <Menu label={`${title}: more`} size={20} items={[{ title: "Hide this graph", onPress: hide }]} />
      </View>
      <SeenContext value={seen}>{children}</SeenContext>
    </View>
  );
}

/** Quiet words where a chart would be. */
export function Quiet({ children }: { children: ReactNode }) {
  return <T v="small" c="ink3" style={{ paddingVertical: 8 }}>{children}</T>;
}

/** For figures the phone hasn't got: the server is away and they were never opened. */
export const NOT_HERE = "These figures aren’t on this phone yet. They’ll appear when the server is back.";
