// The owner's page: accounts on this server, and links that let people in. Never anyone's money.

import type { NewLink, OpenLink } from "./account";
import { post, request } from "./request";

export interface OwnerLink extends OpenLink {
  kind: "account" | "passkey";
  note: string | null; // who it's for
}

export interface PersonOnServer {
  id: string;
  name: string;
  is_owner: boolean;
}

export interface AccountOnServer {
  id: string;
  name: string;
  people: PersonOnServer[];
  plan: string;
  created_at: string;
  last_active_at: string | null;
  size: number; // bytes
  is_yours: boolean;
}

export const fetchInvites = () => request<OwnerLink[]>("/owner/invites");
export const makeInvite = (note: string) => post<NewLink>("/owner/invites", { note });
export const cancelInvite = (id: number) => request<void>(`/owner/invites/${id}`, { method: "DELETE" });

export const fetchServerAccounts = () => request<AccountOnServer[]>("/owner/accounts");
export const deleteServerAccount = (id: string, name: string) =>
  request<void>(`/owner/accounts/${id}`, { method: "DELETE", body: JSON.stringify({ confirm: name }) });
export const makePasskeyLink = (personId: string) => post<NewLink>(`/owner/people/${personId}/passkey-link`);
