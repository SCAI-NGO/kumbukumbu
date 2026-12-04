// SPDX-License-Identifier: AGPL-3.0-or-later
import { useLocation } from "react-router-dom";
import { usePublishEnabled } from "../api/publications";
import TabbedWindow from "../windows/TabbedWindow";
import type { NavEntry } from "../windows/WindowNav";

const entries: NavEntry[] = [
  { to: "/me/whats-on", label: "What's on", match: "/me/whats-on" },
  { to: "/me/published", label: "Published", match: "/me/published" },
  { to: "/me/callouts", label: "Callouts", match: "/me/callouts" },
  { to: "/me/access-history", label: "Access history", match: "/me/access-history" },
];

/**
 * What is the person's own across her vaults: what's on, what she published, the callouts of her notes, and who came
 * into or left her shared vaults (Access history, UX package spec §11.6). The menu's What's on is a shortcut to its tab,
 * not a second home. Published goes while the server doesn't publish, as it did from the menu, but not from under the
 * person reading it: what is out can still be withdrawn there.
 */
export default function MeWindow() {
  const { pathname } = useLocation();
  const publishing = usePublishEnabled() !== false || pathname.startsWith("/me/published");
  return <TabbedWindow title="Me" entries={publishing ? entries : entries.filter((e) => e.match !== "/me/published")} />;
}
