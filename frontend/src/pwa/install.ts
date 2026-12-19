// Putting Pots on the Home Screen: each kind of device has its own way.

export type Device = "iphone" | "android" | "computer";

export function deviceFrom(userAgent: string, touchPoints: number): Device {
  if (/iPhone|iPad|iPod/.test(userAgent)) return "iphone";
  // An iPad says it's a Mac, but no Mac has a touch screen.
  if (/Macintosh/.test(userAgent) && touchPoints > 1) return "iphone";
  return /Android/.test(userAgent) ? "android" : "computer";
}

/** True when this is the installed app rather than a browser tab. */
export function isInstalled(): boolean {
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
}

interface InstallPrompt extends Event {
  prompt: () => Promise<{ outcome: "accepted" | "dismissed" }>;
}

// Chrome and Edge offer to install soon after the page opens, so listen from the start.
let offered: InstallPrompt | null = null;
const CHANGED = "pots:can-install";
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    offered = e as InstallPrompt;
    window.dispatchEvent(new Event(CHANGED));
  });
}

/** Calls back whenever Pots can, or can no longer, be installed with a button. */
export function watchInstall(onChange: (can: boolean) => void): () => void {
  const tell = () => onChange(offered !== null);
  tell();
  window.addEventListener(CHANGED, tell);
  return () => window.removeEventListener(CHANGED, tell);
}

export async function install(): Promise<boolean> {
  const prompt = offered;
  if (!prompt) return false;
  offered = null; // a browser lets it be used once
  const { outcome } = await prompt.prompt();
  window.dispatchEvent(new Event(CHANGED));
  return outcome === "accepted";
}
