// Signing up with an invite link, signing in with a passkey, and signing out.

import { startAuthentication, startRegistration, type PublicKeyCredentialCreationOptionsJSON, type PublicKeyCredentialRequestOptionsJSON } from "@simplewebauthn/browser";
import { post, request } from "./request";

export interface Person {
  id: string;
  name: string;
  is_owner: boolean;
  can_connect_bank: boolean;
}

export interface Me {
  person: Person | null;
  address: string; // the only address passkeys work at
  dev_people: { id: string; name: string }[] | null;
}

export type InviteKind = "account" | "join" | "passkey" | "owner";

export interface Invite {
  kind: InviteKind;
  invited_by: string | null;
  name: string | null; // who a new-passkey link is for
}

export const fetchMe = () => request<Me>("/auth/me");

export const lookAtInvite = (code: string) => post<Invite>("/auth/invite", { code });

/** Makes a passkey on this device and uses the link with it. */
export async function signUp(code: string, name?: string): Promise<{ person: Person; kind: InviteKind }> {
  const optionsJSON = await post<PublicKeyCredentialCreationOptionsJSON>("/auth/sign-up/options", { code, ...(name ? { name } : {}) });
  const credential = await startRegistration({ optionsJSON });
  return post("/auth/sign-up", { code, credential });
}

export async function signIn(): Promise<Person> {
  const optionsJSON = await post<PublicKeyCredentialRequestOptionsJSON>("/auth/sign-in/options");
  const credential = await startAuthentication({ optionsJSON });
  return post("/auth/sign-in", { credential });
}

/** The sandbox only: no passkey needed. */
export const devSignIn = (personId: string) => post<Person>("/auth/dev-sign-in", { person_id: personId });

export const signOut = () => post<void>("/auth/sign-out");
export const signOutEverywhere = () => post<void>("/auth/sign-out-everywhere");
