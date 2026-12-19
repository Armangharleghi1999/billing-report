// Appearance: Light, Night or Match system, kept in this browser. Sets <html data-theme>.

import { useEffect, useState } from "react";

export type Appearance = "light" | "night" | "system";
const KEY = "pots.appearance";
const CHANGED = "pots:appearance";
const media = () => window.matchMedia("(prefers-color-scheme: dark)");

export function getAppearance(): Appearance {
  const v = localStorage.getItem(KEY);
  return v === "light" || v === "night" ? v : "system";
}

function resolve(a: Appearance): "light" | "night" {
  return a === "system" ? (media().matches ? "night" : "light") : a;
}

export function applyTheme(): void {
  const theme = resolve(getAppearance());
  document.documentElement.dataset.theme = theme;
  // The bar a phone draws around the installed app matches the top bar (--side).
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "night" ? "#08070d" : "#2e2744");
}

export function setAppearance(a: Appearance): void {
  if (a === "system") localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, a);
  applyTheme();
  window.dispatchEvent(new Event(CHANGED));
}

/** Call once at start-up: applies the theme and follows the system when set to match it. */
export function startTheme(): void {
  applyTheme();
  media().addEventListener("change", applyTheme);
}

export function useAppearance(): [Appearance, (a: Appearance) => void] {
  const [a, setA] = useState(getAppearance);
  useEffect(() => {
    const on = () => setA(getAppearance());
    window.addEventListener(CHANGED, on);
    return () => window.removeEventListener(CHANGED, on);
  }, []);
  return [a, setAppearance];
}
