// SPDX-License-Identifier: AGPL-3.0-or-later
import { Navigate, useLocation, useParams } from "react-router-dom";

/** `/settings` before it had a page per entry: its anchors went to sections now on About, Account › Privacy and Appearance. */
export function SettingsMoved() {
  const { hash } = useLocation();
  const page = hash === "#install" ? "about/kumbu" : hash === "#discreet-vaults" ? "account/privacy" : "general/appearance";
  return <Navigate to={`/settings/${page}${hash}`} replace />;
}

/** Security before it was Account's Sign-in and Keys (spec §11.1): its link to the discreet vaults goes to Privacy. */
export function SecurityMoved() {
  const { hash } = useLocation();
  return <Navigate to={`/settings/account/${hash === "#discreet-vaults" ? "privacy" : "sign-in"}${hash}`} replace />;
}

/** Access and Skills before they were in the settings: `/access/:tab`, `/skills/:tab`, in bookmarks and older links. */
export function Moved({ to }: { to: string }) {
  const { tab } = useParams();
  const { search, hash } = useLocation();
  return <Navigate to={`/settings/${to}/${tab}${search}${hash}`} replace />;
}

/** A page that moved into a window's tab (`/whats-on` → `/me/whats-on`): its query, anchor and state go along. */
export function MovedTo({ to }: { to: string }) {
  const { search, hash, state } = useLocation();
  return <Navigate to={`${to}${search}${hash}`} state={state} replace />;
}

// External's tabs before 1.1.0 split it into Services and Data sources (settings window tidy-up spec §3).
const externalTabs: Record<string, string> = {
  llm: "services/ai-actions",
  "semantic-search": "services/semantic-search",
  voice: "services/voice",
  "web-fetching": "data-sources/web-fetching",
  zotero: "data-sources/zotero",
};

/** External before it was Services and Data sources: a tab to its new place, its query and anchor along (Web fetching's `?add=`). */
export function ExternalMoved() {
  const { tab } = useParams();
  const { search, hash } = useLocation();
  return <Navigate to={`/settings/${externalTabs[tab ?? ""] ?? "services"}${search}${hash}`} replace />;
}
