// The Account page, and the phones and names on Setup.

import { startRegistration, type PublicKeyCredentialCreationOptionsJSON } from "@simplewebauthn/browser";
import type { Person } from "./auth";
import { post, request } from "./request";

export interface AccountInfo {
  plan: string;
  created_at: string;
}

export interface PasskeyInfo {
  id: number;
  label: string;
  created_at: string;
  last_used_at: string | null;
}

export interface Member extends Person {
  is_you: boolean;
  joined_at: string;
}

export interface OpenLink {
  id: number;
  created_at: string;
  expires_at: string;
}

export interface NewLink {
  id: number;
  url: string; // shown once
  expires_at: string;
}

export interface Phone {
  id: number;
  name: string;
  created_at: string;
  last_seen_at: string | null;
}

const send = <T>(method: string, path: string, body?: unknown) =>
  request<T>(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

export const fetchAccount = () => request<AccountInfo>("/account");
export const EXPORT_URL = "/api/account/export";
export const deleteAccount = () => send<void>("DELETE", "/account", { confirm: "delete" });
export const renameMe = (name: string) => send<Person>("PATCH", "/account/me", { name });

export const fetchPasskeys = () => request<PasskeyInfo[]>("/account/passkeys");
export const renamePasskey = (id: number, label: string) => send<PasskeyInfo>("PATCH", `/account/passkeys/${id}`, { label });
export const removePasskey = (id: number) => send<void>("DELETE", `/account/passkeys/${id}`);
export async function addPasskey(): Promise<PasskeyInfo> {
  const optionsJSON = await post<PublicKeyCredentialCreationOptionsJSON>("/account/passkeys/options");
  return post("/account/passkeys", { credential: await startRegistration({ optionsJSON }) });
}

export const fetchPeople = () => request<Member[]>("/account/people");
export const removePerson = (id: string) => send<void>("DELETE", `/account/people/${id}`);
export const fetchLinks = () => request<OpenLink[]>("/account/invites");
export const inviteToShare = () => post<NewLink>("/account/invites");
export const cancelLink = (id: number) => send<void>("DELETE", `/account/invites/${id}`);

export const fetchPhones = () => request<Phone[]>("/account/phones");
export const addPhone = (name: string) => post<Phone & { token: string }>("/account/phones", { name });
export const letPhoneIn = (challenge: string, name: string) => post<{ code: string }>("/account/phone-codes", { challenge, name });
export const removePhone = (id: number) => send<void>("DELETE", `/account/phones/${id}`);

export const fetchOwnerNames = () => request<{ names: string[] }>("/account/owner-names");
export const saveOwnerNames = (names: string[]) => send<{ names: string[] }>("PUT", "/account/owner-names", { names });

export interface BankConnectionInfo {
  allowed: boolean; // may you connect or disconnect one
  can_save: boolean; // the server has a secret to lock the key with
  connected: boolean;
  connected_at: string | null;
  problem: string | null;
}
export const fetchBankConnection = () => request<BankConnectionInfo>("/account/bank-connection");
export const connectBank = (key: string) => send<BankConnectionInfo & { accounts: string[] }>("PUT", "/account/bank-connection", { key });
export const disconnectBank = () => send<BankConnectionInfo>("DELETE", "/account/bank-connection");
