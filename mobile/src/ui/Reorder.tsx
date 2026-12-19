// A list you can drag into a new order: hold a row, then move it up or down.

import * as Haptics from "expo-haptics";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { type AccessibilityActionEvent, View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, { type SharedValue, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from "react-native-reanimated";
import { landing, moved } from "@/lib/order";
import { tick } from "./kit";
import { useColours } from "./theme";

interface Drag {
  from: number;
  to: number;
}

export function Reorder({
  ids, names, render, onOrder, handle,
}: {
  ids: number[];
  names: string[];
  /** Draws a row. With `handle`, put `grip` around the part that's dragged. */
  render: (index: number, grip: (children: ReactNode) => ReactNode) => ReactNode;
  onOrder: (ids: number[]) => void;
  /** Drag by a handle straight away, rather than by holding the row. */
  handle?: boolean;
}) {
  const heights = useRef(new Map<number, number>());
  const [drag, setDrag] = useState<Drag | null>(null);
  // The same thing, for the finger's own events, which can come faster than React draws
  const now = useRef<Drag | null>(null);
  const show = (d: Drag | null) => {
    now.current = d;
    setDrag(d);
  };
  const dy = useSharedValue(0);
  const list = () => ids.map((id) => heights.current.get(id) ?? 0);

  const move = (from: number, y: number) => {
    dy.set(y);
    const to = landing(list(), from, y);
    if (now.current?.to === to) return;
    if (now.current) tick();
    show({ from, to });
  };
  const start = (from: number) => {
    dy.set(0);
    show({ from, to: from });
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
  };
  const drop = () => {
    const d = now.current;
    if (!d) return;
    show(null);
    if (d.to !== d.from) onOrder(moved(ids, d.from, d.to));
  };
  const act = (index: number, e: AccessibilityActionEvent) => {
    const to = index + (e.nativeEvent.actionName === "up" ? -1 : 1);
    if (to >= 0 && to < ids.length) onOrder(moved(ids, index, to));
  };

  return (
    <View>
      {ids.map((id, i) => {
        const h = drag ? (heights.current.get(ids[drag.from]!) ?? 0) : 0;
        const shift = !drag || i === drag.from ? 0 : drag.from < i && i <= drag.to ? -h : drag.to <= i && i < drag.from ? h : 0;
        return (
          <DragRow
            key={id} index={i} name={names[i]!} lifted={drag?.from === i} shift={shift} dy={dy} handle={!!handle} dragging={!!drag}
            onHeight={(v) => heights.current.set(id, v)} onStart={start} onMove={move} onDrop={drop} onAct={act} render={render}
          />
        );
      })}
    </View>
  );
}

function DragRow({
  index, name, lifted, shift, dy, handle, dragging, onHeight, onStart, onMove, onDrop, onAct, render,
}: {
  index: number; name: string; lifted: boolean; shift: number; dy: SharedValue<number>; handle: boolean; dragging: boolean;
  onHeight: (h: number) => void; onStart: (i: number) => void; onMove: (i: number, y: number) => void; onDrop: () => void;
  onAct: (i: number, e: AccessibilityActionEvent) => void; render: (index: number, grip: (children: ReactNode) => ReactNode) => ReactNode;
}) {
  const c = useColours();
  const still = useReducedMotion();
  const aside = useSharedValue(0);
  useEffect(() => {
    // Dropped: the list is already in its new order, so rows don't slide back first.
    aside.set(dragging && !still ? withTiming(shift, { duration: 180 }) : shift);
  }, [shift, dragging, still, aside]);
  const place = useAnimatedStyle(() => ({ transform: [{ translateY: lifted ? dy.get() : aside.get() }] }));
  const pan = usePanGesture({
    disableReanimated: true,
    activeOffsetY: handle ? [-4, 4] : undefined,
    activateAfterLongPress: handle ? undefined : 320,
    onActivate: () => onStart(index),
    onUpdate: (e) => onMove(index, e.translationY),
    onFinalize: () => onDrop(),
  });
  const grip = (children: ReactNode) => <GestureDetector gesture={pan}>{children as React.ReactElement}</GestureDetector>;
  const row = (
    <Animated.View
      onLayout={(e) => onHeight(e.nativeEvent.layout.height)}
      accessibilityActions={[{ name: "up", label: `Move ${name} up` }, { name: "down", label: `Move ${name} down` }]}
      onAccessibilityAction={(e) => onAct(index, e)}
      style={[
        place,
        lifted ? { zIndex: 2, elevation: 6, backgroundColor: c.cell, shadowColor: "#000", shadowOpacity: 0.2, shadowRadius: 10, shadowOffset: { width: 0, height: 4 } } : null,
      ]}
    >
      {render(index, handle ? grip : (x) => x)}
    </Animated.View>
  );
  return handle ? row : grip(row);
}
