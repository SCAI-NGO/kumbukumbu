// SPDX-License-Identifier: AGPL-3.0-or-later
import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import AdminOnly from "../admin/AdminOnly";
import Invitations from "../admin/Invitations";
import Users from "../admin/Users";

const tabs = [
  { id: "users", label: "Users" },
  { id: "invitations", label: "Invitations" },
] as const;

type Tab = (typeof tabs)[number]["id"];

const panels: Record<Tab, () => ReactNode> = { users: () => <Users />, invitations: () => <Invitations /> };

// Access's tabs, in the warning colour of the Admin entry.
const tabClass = (on: boolean) =>
  `flex min-h-11 flex-1 items-center justify-center rounded-[10px] px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-accent ${on ? "bg-warning text-bg" : "text-warning"}`;

/** Settings → Admin: the server's users and invitations, a tab each, the tab in the URL as for Access. Admins only. */
export default function Admin() {
  return (
    <AdminOnly>
      <AdminTabs />
    </AdminOnly>
  );
}

function AdminTabs() {
  const { tab } = useParams();
  const navigate = useNavigate();
  const refs = useRef<Partial<Record<Tab, HTMLAnchorElement | null>>>({});
  const index = tabs.findIndex((t) => t.id === tab);
  if (index < 0) return <Navigate to="/settings/admin/users" replace />;
  const current = tabs[index];

  const onKeyDown = (e: KeyboardEvent) => {
    const to = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const next = tabs[(to + tabs.length) % tabs.length];
    navigate(`/settings/admin/${next.id}`, { replace: true });
    refs.current[next.id]?.focus();
  };

  return (
    <>
      <div role="tablist" aria-label="Admin" onKeyDown={onKeyDown} className="flex gap-1 rounded-[12px] border border-line p-1">
        {tabs.map((t) => (
          <Link
            key={t.id}
            ref={(el) => {
              refs.current[t.id] = el;
            }}
            to={`/settings/admin/${t.id}`}
            replace
            role="tab"
            id={`admin-tab-${t.id}`}
            aria-selected={t.id === current.id}
            aria-controls={t.id === current.id ? "admin-panel" : undefined}
            tabIndex={t.id === current.id ? 0 : -1}
            className={tabClass(t.id === current.id)}
          >
            {t.label}
          </Link>
        ))}
      </div>
      <div role="tabpanel" id="admin-panel" aria-labelledby={`admin-tab-${current.id}`} className="flex min-w-0 flex-col gap-6">
        {panels[current.id]()}
      </div>
    </>
  );
}
