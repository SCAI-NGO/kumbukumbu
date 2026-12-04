// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQuery } from "@tanstack/react-query";
import { Fragment, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { api, call } from "../api/client";
import Connections, { isOver as connectionIsOver } from "./Connections";
import DavShares from "./DavShares";
import { isOver } from "./dates";
import Keys from "./Keys";

const tabs = [
  { id: "keys", label: "API keys" },
  { id: "apps", label: "Apps" },
  { id: "dav", label: "WebDAV" },
] as const;

type Tab = (typeof tabs)[number]["id"];

/** Each tab's content; one that shows a secret calls `onReveal` (see `useReveal`) so the tabs make way for it. */
const panels: Record<Tab, (onReveal: (revealing: boolean) => void) => ReactNode> = {
  keys: (onReveal) => <Keys onRevealChange={onReveal} />,
  apps: (onReveal) => <Connections onRevealChange={onReveal} />,
  dav: (onReveal) => <DavShares onRevealChange={onReveal} />,
};

// The neutral raised state, not the accent, which is for the primary action only (UX package spec §0.9).
const tabClass = (on: boolean) =>
  `flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-[10px] px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-accent ${on ? "bg-raised text-text" : "text-text-body hover:bg-surface-2"}`;

/** What each tab lists that still opens something: neither revoked nor expired. Unknown until its list is in. */
function useLiveCounts(): Record<Tab, number | undefined> {
  const keys = useQuery({ queryKey: ["keys"], queryFn: () => call(api.GET("/api/keys")) });
  const connections = useQuery({ queryKey: ["connections"], queryFn: () => call(api.GET("/api/connections")) });
  const shares = useQuery({ queryKey: ["dav-shares"], queryFn: () => call(api.GET("/api/dav-shares")) });
  return {
    keys: keys.data?.filter((k) => !isOver(k)).length,
    apps: connections.data?.filter((c) => !connectionIsOver(c)).length,
    dav: shares.data?.shares.filter((s) => !isOver(s)).length,
  };
}

/** The ways into the user's vaults, a tab each, the tab in the URL so it can be linked to and survives a reload. */
export default function Access() {
  const { tab } = useParams();
  const navigate = useNavigate();
  const refs = useRef<Partial<Record<Tab, HTMLAnchorElement | null>>>({});
  // The tab whose secret is on show: it has the page to itself until done, so no other tab drops it unseen.
  const [revealing, setRevealing] = useState<Tab | null>(null);
  const counts = useLiveCounts();

  const index = tabs.findIndex((t) => t.id === tab);
  if (index < 0) return <Navigate to="/settings/access/keys" replace />;
  const current = tabs[index];

  const onKeyDown = (e: KeyboardEvent) => {
    const to = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const next = tabs[(to + tabs.length) % tabs.length];
    // Moving along the tabs is one step, as for any tablist; Back leaves the window rather than walking the tabs.
    navigate(`/settings/access/${next.id}`, { replace: true });
    refs.current[next.id]?.focus();
  };

  const onReveal = (revealed: boolean) => setRevealing(revealed ? current.id : null);
  const alone = revealing === current.id;

  return (
    <>
      {!alone && (
        <>
          <p className="text-text-body">Everything that opens your vaults without you signing in: agents, apps and drives.</p>
          <div role="tablist" aria-label="Access" onKeyDown={onKeyDown} className="flex gap-1 rounded-[12px] border border-line p-1">
            {tabs.map((t) => (
              <Link
                key={t.id}
                ref={(el) => {
                  refs.current[t.id] = el;
                }}
                to={`/settings/access/${t.id}`}
                replace
                role="tab"
                id={`access-tab-${t.id}`}
                aria-selected={t.id === current.id}
                aria-controls={t.id === current.id ? "access-panel" : undefined}
                tabIndex={t.id === current.id ? 0 : -1}
                className={tabClass(t.id === current.id)}
              >
                {t.label}
                {counts[t.id] !== undefined && (
                  <>
                    {" "}
                    <span className="text-muted">{counts[t.id]}</span>
                  </>
                )}
              </Link>
            ))}
          </div>
        </>
      )}
      {/* A panel of no tab while the tabs are away for a reveal. */}
      <div
        role={alone ? undefined : "tabpanel"}
        id="access-panel"
        aria-labelledby={alone ? undefined : `access-tab-${current.id}`}
        className="flex min-w-0 flex-col gap-4"
      >
        {/* Keyed, so a tab's state goes with it. */}
        <Fragment key={current.id}>{panels[current.id](onReveal)}</Fragment>
      </div>
    </>
  );
}
