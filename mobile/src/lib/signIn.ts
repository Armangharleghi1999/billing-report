// Signing in happens in the phone's own browser, with the passkey the person already has
// for Pots. The app makes a secret and sends only its hash; the browser hands back a code
// that works once, and only together with the secret. See backend/app/accounts/phone_codes.py.

import Constants from "expo-constants";
import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import * as WebBrowser from "expo-web-browser";
import { Platform } from "react-native";
import { NoConnection, Refused, call } from "./api";
import { KEPT } from "./db";

export interface SignedIn {
  url: string;
  token: string;
  name: string;
  account: string;
}

const BACK = "pots://signed-in";
const STARTED = "pots.signingIn";

function base64url(bytes: Uint8Array): string {
  const abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i]! << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += abc[(n >> 18) & 63]! + abc[(n >> 12) & 63]! + (i + 1 < bytes.length ? abc[(n >> 6) & 63]! : "") + (i + 2 < bytes.length ? abc[n & 63]! : "");
  }
  return out;
}

async function challengeOf(verifier: string): Promise<string> {
  const hash = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, verifier, { encoding: Crypto.CryptoEncoding.BASE64 });
  return hash.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Opens the browser. Null if the person closed it without saying yes. */
export async function signIn(url: string): Promise<SignedIn | null> {
  try {
    await call(`${url}/api/health`);
  } catch (e) {
    throw new Error(
      e instanceof NoConnection ? "There's no Pots at that address, or it isn't running." : "That address isn't a Pots server."
    );
  }
  const verifier = base64url(Crypto.getRandomBytes(32));
  // Kept, in case the phone closes the app while the browser is open.
  SecureStore.setItem(STARTED, JSON.stringify({ url, verifier }), KEPT);
  const name = Constants.deviceName ?? (Platform.OS === "ios" ? "iPhone" : "Android phone");
  const page = `${url}/phone-sign-in?challenge=${await challengeOf(verifier)}&name=${encodeURIComponent(name.slice(0, 40))}`;
  const result = await WebBrowser.openAuthSessionAsync(page, BACK, { showInRecents: true });
  const code = result.type === "success" ? /[?&]code=([^&#]+)/.exec(result.url)?.[1] : undefined;
  // On Android the link can reach the signed-in screen instead; it may already be done.
  return code ? finishSignIn(decodeURIComponent(code)) : (finishing?.result ?? null);
}

let finishing: { code: string; result: Promise<SignedIn | null> } | null = null;

/** Swaps the code for a token. The link can arrive twice, here and at signed-in; it only counts once. */
export function finishSignIn(code: string): Promise<SignedIn | null> {
  if (finishing?.code !== code) finishing = { code, result: swap(code) };
  return finishing.result;
}

async function swap(code: string): Promise<SignedIn | null> {
  const started = SecureStore.getItem(STARTED, KEPT);
  if (!started) return null;
  const { url, verifier } = JSON.parse(started) as { url: string; verifier: string };
  await SecureStore.deleteItemAsync(STARTED, KEPT);
  try {
    const answer = await call<{ token: string; name: string; account: string }>(`${url}/api/auth/phone`, {
      method: "POST",
      body: { code, verifier },
    });
    return { url, ...answer };
  } catch (e) {
    throw new Error(e instanceof Refused ? e.message : "The connection dropped. Try signing in again.");
  }
}
