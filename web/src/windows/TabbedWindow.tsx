// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ReactNode } from "react";
import { Outlet, useLocation } from "react-router-dom";
import WindowFrame from "./WindowFrame";
import WindowNav, { type NavEntry } from "./WindowNav";

/**
 * A window with a page per entry, each with its own address, the entries in a column on its left: Settings and Me. The
 * address is the tab, so a link opens the window on the tab it names (`/me/whats-on`). `children` stands in for the
 * tab's page where the window wraps it (Settings, offline); without, the page itself.
 */
export default function TabbedWindow({ title, entries, children }: { title: string; entries: NavEntry[]; children?: ReactNode }) {
  const { pathname } = useLocation();
  return (
    <WindowFrame kind="navigated" title={title} heading={entries.find((e) => pathname.startsWith(e.match))?.label} nav={<WindowNav label={title} entries={entries} />}>
      <div className="mx-auto flex w-full max-w-xl flex-col gap-6 p-4">
        {children ?? <Outlet />}
      </div>
    </WindowFrame>
  );
}
