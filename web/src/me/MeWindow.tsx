// SPDX-License-Identifier: AGPL-3.0-or-later
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router-dom";
import { usePublishEnabled } from "../api/publications";
import { useCallouts } from "../callouts/api";
import { useSeen } from "../callouts/choice";
import { waiting } from "../callouts/rows";
import { useOffline } from "../offline/mode";
import { useProposalCount } from "../proposals/api";
import TabbedWindow from "../windows/TabbedWindow";
import type { NavEntry } from "../windows/WindowNav";

const entries = (t: TFunction): NavEntry[] => [
  { to: "/me/whats-on", label: t("me.window.whatsOn"), match: "/me/whats-on" },
  { to: "/me/tasks", label: t("me.window.tasks"), match: "/me/tasks" },
  { to: "/me/published", label: t("me.window.published"), match: "/me/published" },
  { to: "/me/callouts", label: t("me.window.callouts"), match: "/me/callouts" },
  { to: "/me/proposals", label: t("me.window.proposals"), match: "/me/proposals" },
  { to: "/me/access-history", label: t("me.window.accessHistory"), match: "/me/access-history" },
  { to: "/me/activity", label: t("me.window.activity"), match: "/me/activity" },
  { to: "/me/jobs", label: t("me.window.jobs"), match: "/me/jobs" },
];

/** Callouts' count: what needs the person ("5"), and the discoveries she hasn't opened ("· ✦2"); nothing when neither. */
function useCalloutsCount(): string | undefined {
  const callouts = useCallouts(true, !useOffline()).data?.callouts;
  const seen = useSeen((s) => s.seen);
  if (!callouts) return undefined;
  const { needs, discoveries } = waiting(callouts, seen);
  return [needs > 0 ? String(needs) : null, discoveries > 0 ? `✦${discoveries}` : null].filter(Boolean).join(" · ") || undefined;
}

/**
 * What is the person's own across her vaults: what's on, her tasks, what she published, the callouts of her notes, the
 * agent changes waiting for her approval (ADR 0171), who came into or left her shared vaults (Access history, UX package
 * spec §11.6), how much was written (Activity, activity chart design §4),
 * and what the server is still working on (Background jobs). The menu's What's on is a shortcut to its
 * tab, not a second home. Published goes while the server doesn't publish, as it did from the menu, but not from under the
 * person reading it: what is out can still be withdrawn there.
 */
export default function MeWindow() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const publishing = usePublishEnabled() !== false || pathname.startsWith("/me/published");
  const count = useCalloutsCount();
  const proposals = useProposalCount(!useOffline()).data;
  const counts: Record<string, string | number | undefined> = { "/me/callouts": count, "/me/proposals": proposals };
  const shown = (publishing ? entries(t) : entries(t).filter((e) => e.match !== "/me/published")).map((e) => (e.match in counts ? { ...e, count: counts[e.match] } : e));
  return <TabbedWindow title={t("me.window.title")} entries={shown} />;
}
