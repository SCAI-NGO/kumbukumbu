// SPDX-License-Identifier: AGPL-3.0-or-later
import { Fragment, useRef, type KeyboardEvent, type ReactNode } from "react";
import { Link, Navigate, useLocation, useNavigate, useParams } from "react-router-dom";

/** `danger`: the label in the danger colour, selected or not, as the vault menu's Delete vault… (a page's Danger tab). */
export type RouteTab = { id: string; label: string; panel: () => ReactNode; danger?: boolean };

// Selected is raised and neutral (UX package spec §0.9): the accent is for the primary action only.
const tabClass = (on: boolean, danger?: boolean) =>
  `flex min-h-11 flex-1 items-center justify-center rounded-[10px] px-3 text-center text-sm focus-visible:outline-2 focus-visible:outline-accent ${
    on ? `bg-raised font-medium ${danger ? "text-danger" : "text-text"}` : `${danger ? "text-danger" : "text-text-body"} hover:bg-surface-2`
  }`;

/**
 * A settings page's tabs, the tab in the URL (`{base}/{id}`) so it can be linked to and survives a reload, as Access's
 * and Skills' are. An address without a tab, or with one not on offer here, goes to the first, its query and anchor along.
 */
export default function RouteTabs({ label, base, tabs }: { label: string; base: string; tabs: readonly RouteTab[] }) {
  const { tab } = useParams();
  const { search, hash } = useLocation();
  const navigate = useNavigate();
  const refs = useRef<Record<string, HTMLAnchorElement | null>>({});
  const index = tabs.findIndex((t) => t.id === tab);
  if (index < 0) return <Navigate to={`${base}/${tabs[0].id}${search}${hash}`} replace />;
  const current = tabs[index];
  // From the path, not the label: a label in Japanese has no \w characters to make an id of.
  const prefix = base.replace(/\W+/g, "-").replace(/^-|-$/g, "");

  const onKeyDown = (e: KeyboardEvent) => {
    const to = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const next = tabs[(to + tabs.length) % tabs.length];
    // Moving along the tabs is one step, as for any tablist; Back leaves the window rather than walking the tabs.
    navigate(`${base}/${next.id}`, { replace: true });
    refs.current[next.id]?.focus();
  };

  return (
    <>
      {/* Wrapping: on one line, a page's many tabs (a vault's seven) are wider than a phone, and push the page sideways. */}
      <div role="tablist" aria-label={label} onKeyDown={onKeyDown} className="flex flex-wrap gap-1 rounded-[12px] border border-line p-1">
        {tabs.map((t) => (
          <Link
            key={t.id}
            ref={(el) => {
              refs.current[t.id] = el;
            }}
            to={`${base}/${t.id}`}
            replace
            role="tab"
            id={`${prefix}-tab-${t.id}`}
            aria-selected={t.id === current.id}
            aria-controls={t.id === current.id ? `${prefix}-panel` : undefined}
            tabIndex={t.id === current.id ? 0 : -1}
            className={tabClass(t.id === current.id, t.danger)}
          >
            {t.label}
          </Link>
        ))}
      </div>
      <div role="tabpanel" id={`${prefix}-panel`} aria-labelledby={`${prefix}-tab-${current.id}`} className="flex min-w-0 flex-col gap-6">
        {/* Keyed, so a tab's state goes with it. */}
        <Fragment key={current.id}>{current.panel()}</Fragment>
      </div>
    </>
  );
}
