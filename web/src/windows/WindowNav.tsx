// SPDX-License-Identifier: AGPL-3.0-or-later
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router-dom";
import { useDesktop } from "../hooks/useDesktop";
import { useWindows } from "./store";

export type NavEntry = {
  to: string;
  label: string;
  /** The path prefix that marks the entry as the current one. */
  match: string;
  /** `admin`: the entry is admin territory, in the warning colour. */
  tone?: "admin";
  /** A count after the label, muted: the trash's entries; or its words, Callouts' "5 · ✦2". */
  count?: number | string;
  /** Before it, a divider: what follows is of another kind (the History hub's Fetch log, an audit). */
  divided?: boolean;
  /** Before it, a small heading: the first entry of a group (the settings' Personal, Agents, …). */
  heading?: string;
};

/**
 * A window's navigation: a 220 px column on the desktop; on a phone a slim tab at the left edge that slides a pane in
 * over the dimmed content. Moves replace the window's history entry. While the window is locked the entries stay put,
 * dimmed, under the reason.
 */
export default function WindowNav({ label, entries }: { label: string; entries: NavEntry[] }) {
  const { t } = useTranslation();
  const desktop = useDesktop();
  const lock = useWindows((s) => s.lock);
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const tab = useRef<HTMLButtonElement>(null);

  const fold = () => {
    setOpen(false);
    tab.current?.focus();
  };

  // Esc folds the pane only: caught before `useDialog` would close the window.
  useEffect(() => {
    if (desktop || !open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      e.preventDefault();
      fold();
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [desktop, open]);

  useEffect(() => {
    if (lock !== null) setOpen(false);
  }, [lock]);

  const shown = !desktop && open;
  useEffect(() => {
    useWindows.setState({ navOpen: shown });
    return () => useWindows.setState({ navOpen: false });
  }, [shown]);

  const list = (
    <nav aria-label={label} className={desktop ? "flex h-full w-[13.75rem] flex-none flex-col overflow-y-auto border-r border-line bg-surface-2 p-2" : "flex h-full w-full flex-col overflow-y-auto border-r border-line bg-surface-2 p-2"}>
      {lock !== null && <p className="px-3 py-2 text-sm text-muted">{lock}</p>}
      {/* Link, not NavLink: NavLink would set aria-current by `to` alone, and an entry is current on every page under `match`. */}
      {entries.map((e, i) => {
        const current = pathname.startsWith(e.match);
        const look = e.tone === "admin" ? `text-warning ${current ? "bg-warning/15 font-bold" : ""}` : `text-text ${current ? "bg-surface font-bold" : ""}`;
        return (
        <div key={e.to} className="contents">
        {e.divided && <hr className="my-2 border-line" />}
        {e.heading && <p className={`px-3 pb-1 font-mono text-[0.6875rem] font-medium tracking-[0.08em] text-muted uppercase ${i === 0 ? "pt-1" : "pt-4"}`}>{e.heading}</p>}
        <Link
          to={e.to}
          replace
          aria-current={current ? "page" : undefined}
          aria-disabled={lock !== null ? "true" : undefined}
          data-autofocus={current ? "" : undefined}
          onClick={(ev) => {
            if (lock !== null) ev.preventDefault();
            else if (!desktop) fold();
          }}
          className={`flex min-h-12 items-center rounded-lg px-3 focus-visible:outline-2 focus-visible:outline-accent ${look} ${lock !== null ? "opacity-50" : ""}`}
        >
          {e.label}
          {e.count ? " " : null}
          {e.count ? <span className="ml-auto pl-2 text-sm font-normal text-muted">{e.count}</span> : null}
        </Link>
        </div>
        );
      })}
    </nav>
  );

  if (desktop) return list;
  const Chevron = open ? ChevronLeft : ChevronRight;
  return (
    <>
      {open && (
        <>
          <div data-testid="nav-scrim" aria-hidden className="absolute inset-0 z-10 bg-black/40" onClick={fold} />
          <div className="absolute inset-y-0 left-0 z-20 w-3/4 motion-safe:animate-[k-slide-right_200ms_ease-out]">{list}</div>
        </>
      )}
      <button
        ref={tab}
        type="button"
        aria-label={t("windows.nav.show")}
        aria-expanded={open}
        data-autofocus={open ? undefined : ""}
        disabled={lock !== null}
        onClick={() => setOpen(!open)}
        className={`absolute top-1/2 z-30 flex h-[4.5rem] w-12 -translate-y-1/2 items-center justify-center rounded-r-lg border border-l-0 border-line bg-surface-2 text-text focus-visible:outline-2 focus-visible:outline-accent disabled:text-muted disabled:opacity-50 ${open ? "left-[75%]" : "left-0"}`}
      >
        <Chevron size={20} aria-hidden />
      </button>
    </>
  );
}
