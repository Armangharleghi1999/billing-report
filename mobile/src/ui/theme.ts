// Banknote on the phone: the same tokens as the web (frontend/src/styles/tokens.css).
// Light paper by day, ink-dark by night.

import { Platform, type TextStyle, useColorScheme } from "react-native";
import { usePrefs } from "@/lib/prefs";

const light = {
  night: false,
  paper: "#F4EEE0",
  cell: "#FBF7EE",
  ink: "#221D2E",
  ink2: "#4D4659",
  ink3: "#645D6E",
  hair: "#D6CCB6",
  hair2: "#E4DCC9",
  selected: "#ECE2CC",
  ring: "rgba(34,29,46,0.16)",
  track: "rgba(34,29,46,0.4)",
  // Meaning: over is only too much spent; in is only money arriving
  over: "#B0123B",
  in: "#13735C",
  // Intaglio: main buttons and switches
  act: "#2E2744",
  actInk: "#F4EEE0",
  link: "#3B2F86",
  scrim: "rgba(13,11,20,0.42)",
  pots: ["#5B3D8A", "#1F6680", "#A4501C", "#7A6A12", "#4F5A6E"],
};

export type Colours = typeof light;

const night: Colours = {
  night: true,
  paper: "#0D0B14",
  cell: "#17141F",
  ink: "#ECE8F7",
  ink2: "#B6AFCB",
  ink3: "#958EAD",
  hair: "#2B2640",
  hair2: "#1C1929",
  selected: "#1A1628",
  ring: "rgba(236,232,247,0.14)",
  track: "rgba(236,232,247,0.36)",
  over: "#FF5582",
  in: "#52F5B0",
  act: "#B991FF",
  actInk: "#0D0B14",
  link: "#C3A6FF",
  scrim: "rgba(0,0,0,0.6)",
  pots: ["#B991FF", "#5EC9FF", "#FFA24D", "#DCF25C", "#C9CFE4"],
};

/** The web sidebar's violet: the sign-in and lock screens. */
export const SIDE = { bg: "#2E2744", ink: "#EFE8D8", ink2: "#BDB3D6", line: "#453B66" };

export function useColours(): Colours {
  const system = useColorScheme();
  const { appearance } = usePrefs();
  return (appearance === "system" ? system === "dark" : appearance === "night") ? night : light;
}

/** The ink of the pot at this place in the order; -1 (no pot) is the faint ink. */
export function potInk(c: Colours, index: number): string {
  return index < 0 ? c.ink3 : c.pots[index % c.pots.length]!;
}

/** Pots after the fifth reuse the inks; their key is dashed so they still tell apart. */
export const repeats = (index: number) => index >= light.pots.length;

/** A hex colour, part see-through. */
export function faded(hex: string, opacity: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${opacity})`;
}

// --- type ---------------------------------------------------------------------------

const ios = Platform.OS === "ios";
const serif = ios ? "ui-serif" : "Bodoni";
const sans = ios ? undefined : "Instrument";
/** Figures that line up, and never old-style. */
const figures: TextStyle["fontVariant"] = ["lining-nums", "tabular-nums"];

export const type = {
  large: { fontFamily: serif, fontWeight: "600", fontSize: 34, lineHeight: 41, fontVariant: figures },
  title: { fontFamily: serif, fontWeight: "600", fontSize: 19, lineHeight: 25, fontVariant: figures },
  figure: { fontFamily: serif, fontWeight: "600", fontSize: 22, lineHeight: 28, fontVariant: figures },
  figureSmall: { fontFamily: serif, fontWeight: "600", fontSize: 18, lineHeight: 23, fontVariant: figures },
  body: { fontFamily: sans, fontWeight: "400", fontSize: 16, lineHeight: 22 },
  strong: { fontFamily: sans, fontWeight: "600", fontSize: 16, lineHeight: 22 },
  small: { fontFamily: sans, fontWeight: "400", fontSize: 14, lineHeight: 19 },
  smallStrong: { fontFamily: sans, fontWeight: "600", fontSize: 14, lineHeight: 19 },
  meta: { fontFamily: sans, fontWeight: "400", fontSize: 13, lineHeight: 18 },
  label: { fontFamily: sans, fontWeight: "600", fontSize: 12, lineHeight: 16, letterSpacing: 0.7 },
} satisfies Record<string, TextStyle>;

export type TypeName = keyof typeof type;

/** Text drawn inside a chart takes a size and family, not a style. */
export const chartFont = { fontFamily: sans ?? "System", fontSize: 11 } as const;

// --- motion -------------------------------------------------------------------------

/** Bars 320 ms, the rosette 600 ms, charts settle with a spring; nothing with Reduce Motion. */
export const motion = {
  bar: 320,
  rosette: 600,
  chart: { mass: 1, stiffness: 120, damping: 17 },
} as const;
