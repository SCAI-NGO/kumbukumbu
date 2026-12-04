// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQuery } from "@tanstack/react-query";
import { Fragment, useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Link, Navigate, useLocation, useNavigate, useParams } from "react-router-dom";
import { api, call } from "../api/client";
import Connections, { isOver as connectionIsOver } from "./Connections";
import ConnectorReveal from "./ConnectorReveal";
import DavConnect from "./DavConnect";
import DavShares from "./DavShares";
import { isOver } from "./dates";
import KeyReveal from "./KeyReveal";
import Keys from "./Keys";
import NewAccessDialog, { type AccessKind, type Created } from "./NewAccessDialog";

const tabs = [
  { id: "keys", label: "API keys" },
  { id: "apps", label: "Apps" },
  { id: "dav", label: "WebDAV" },
] as const;

type Tab = (typeof tabs)[number]["id"];

/** Each tab's content; its New button opens the new-access dialog at the tab's kind. */
const panels: Record<Tab, (onNew: () => void) => ReactNode> = {
  keys: (onNew) => <Keys onNew={onNew} />,
  apps: (onNew) => <Connections onNew={onNew} />,
  dav: (onNew) => <DavShares onNew={onNew} />,
};

/** The tab that lists a kind, and the kind a tab's New button makes. */
const tabOf: Record<AccessKind, Tab> = { key: "keys", app: "apps", share: "dav" };
const kindOf: Record<Tab, AccessKind> = { keys: "key", apps: "app", dav: "share" };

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

/**
 * What the new-access dialog made, shown once with the page to itself, without the tabs, until done. Leaving its tab
 * in the middle ends it too, so the page shows its tabs again on the way back.
 */
function Reveal({ created, onDone }: { created: Created; onDone(): void }) {
  useEffect(() => onDone, [onDone]);
  if (created.kind === "key") return <KeyReveal name={created.name} value={created.key} onDone={onDone} />;
  if (created.kind === "app") return <ConnectorReveal connection={created.connection} onDone={onDone} />;
  return <DavConnect share={created.share} password={created.password} onDone={onDone} />;
}

/**
 * The ways into the user's vaults, a tab each, the tab in the URL so it can be linked to and survives a reload. A
 * location whose state names a vault (`agentAccess`) opens the new-access dialog for it.
 */
export default function Access() {
  const { tab } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const refs = useRef<Partial<Record<Tab, HTMLAnchorElement | null>>>({});
  const [asked, setAsked] = useState<{ kind: AccessKind; vault?: string } | null>(null);
  // The secret just made lives here, in component state only, until its reveal is done.
  const [created, setCreated] = useState<Created | null>(null);
  const done = useCallback(() => setCreated(null), []);
  const counts = useLiveCounts();

  // Asked for once: the state goes from the entry, so neither Back and Forward nor a reload opens the dialog again.
  const forVault = (location.state as { agentAccess?: unknown } | null)?.agentAccess;
  const { pathname, search, hash } = location;
  useEffect(() => {
    if (typeof forVault !== "string") return;
    setAsked({ kind: "app", vault: forVault });
    navigate({ pathname, search, hash }, { replace: true, state: null });
  }, [forVault, pathname, search, hash, navigate]);

  const index = tabs.findIndex((t) => t.id === tab);
  if (index < 0) return <Navigate to="/settings/access/keys" replace state={location.state} />;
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

  // Made with another kind than the tab's, it is shown on its own tab.
  const alone = created !== null && tabOf[created.kind] === current.id;
  const onCreated = (made: Created) => {
    setAsked(null);
    setCreated(made);
    if (tabOf[made.kind] !== current.id) navigate(`/settings/access/${tabOf[made.kind]}`, { replace: true });
  };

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
        {alone ? (
          <Reveal created={created} onDone={done} />
        ) : (
          // Keyed, so a tab's state goes with it.
          <Fragment key={current.id}>{panels[current.id](() => setAsked({ kind: kindOf[current.id] }))}</Fragment>
        )}
      </div>
      {asked && <NewAccessDialog kind={asked.kind} vault={asked.vault} onClose={() => setAsked(null)} onCreated={onCreated} />}
    </>
  );
}
