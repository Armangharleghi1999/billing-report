// The words and rules of the pages in front of the app: Sign Up, Sign in and the gate.

import type { Invite, InviteKind } from "../api/auth";

/** Where to go when nobody is signed in: Sign in, then back to this page. */
export function signInPath(here: { pathname: string; search: string }): string {
  const next = here.pathname + here.search;
  return next === "/" || next === "/pots" ? "/sign-in" : `/sign-in?next=${encodeURIComponent(next)}`;
}

/** The page to open after signing in: only ever one of Pots' own. */
export function pageAfterSignIn(search: string): string {
  const next = new URLSearchParams(search).get("next");
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return "/pots";
  return next;
}

/** A new account starts in Getting started; everyone else goes straight to their pots. */
export function pageAfterSignUp(kind: InviteKind): string {
  return kind === "account" || kind === "owner" ? "/welcome" : "/pots";
}

/** The code sits after the #, so browsers never send it in an address. */
export function inviteCode(hash: string): string {
  return decodeURIComponent(hash.replace(/^#/, "")).trim();
}

export interface JoinWords {
  title: string;
  intro: string;
  asksName: boolean;
  button: string;
}

export function joinWords(invite: Invite): JoinWords {
  const who = invite.invited_by ?? "Someone";
  switch (invite.kind) {
    case "join":
      return { title: "Join Pots", intro: `${who} invited you to share their pots.`, asksName: true, button: "Join" };
    case "passkey":
      return { title: "Welcome back", intro: `Add a passkey for ${invite.name ?? "you"}.`, asksName: false, button: "Add passkey" };
    case "owner":
      return { title: "Set up Pots", intro: "This Pots is yours. You'll be able to invite other people later.", asksName: true, button: "Create account" };
    default:
      return { title: "Join Pots", intro: `${who} invited you.`, asksName: true, button: "Create account" };
  }
}

/** The button waits for a name, when there is one to give. */
export function canSignUp(words: JoinWords, name: string): boolean {
  return !words.asksName || name.trim().length > 0;
}

/** What to say when a passkey wasn't made or used. The browser's own words are no help. */
export function passkeyProblem(error: unknown, doing: "making" | "using"): string {
  const name = error instanceof Error ? error.name : "";
  if (name === "NotAllowedError" || name === "AbortError") {
    return doing === "making" ? "No passkey was made. Try again." : "You weren't signed in. Try again.";
  }
  if (name === "InvalidStateError") return "This device already has a passkey for Pots.";
  if (name === "SecurityError") return "Passkeys don't work at this address.";
  return error instanceof Error && error.message ? error.message : "That didn't work. Try again.";
}

/** What the phone app put in the address when it opened this page; null if it didn't. */
export function phoneAsking(search: string): { challenge: string; name: string } | null {
  const asked = new URLSearchParams(search);
  const challenge = asked.get("challenge") ?? "";
  if (!/^[A-Za-z0-9_-]{43}$/.test(challenge)) return null;
  return { challenge, name: (asked.get("name") ?? "").trim().slice(0, 40) || "Your phone" };
}

/** Opens the app again. Always the app's own address, never one from the link. */
export function phoneReturn(code: string): string {
  return `pots://signed-in?code=${encodeURIComponent(code)}`;
}
