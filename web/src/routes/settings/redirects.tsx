// SPDX-License-Identifier: AGPL-3.0-or-later
import { Navigate, useLocation, useParams } from "react-router-dom";

/** `/settings` before it had a page per entry: its anchors went to sections now on Appearance and Security. */
export function SettingsMoved() {
  const { hash } = useLocation();
  return <Navigate to={`/settings/${hash === "#discreet-vaults" ? "security" : "appearance"}${hash}`} replace />;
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
