// SPDX-License-Identifier: AGPL-3.0-or-later
import { CalendarDays, Columns2, SquareKanban, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { crumbOf, titleOf } from "../api/paths";
import { useVaultIcons } from "../api/vaultIcons";
import { notesOf, vaultOfUrl, type Tab } from "./model";
import { useTabs } from "./store";
import { useTabActions } from "./useTabs";

/** A tab's name and its longer description (vault and folder), from its address. */
function useLabel() {
  const { t } = useTranslation();
  return (tab: Tab) => {
    const { left, right } = notesOf(tab.url);
    const vault = vaultOfUrl(tab.url);
    if (left) {
      const shown = tab.side === "right" && right ? right : left;
      const both = right ? `${titleOf(left)} · ${titleOf(right)}` : titleOf(left);
      return { name: titleOf(shown), title: `${both}\n${crumbOf(shown)}`, split: !!right, view: null };
    }
    if (vault && tab.url.startsWith("/calendar/")) return { name: t("commands.vault.calendar"), title: `${t("commands.vault.calendar")} · ${vault}`, split: false, view: "calendar" as const };
    if (vault && tab.url.startsWith("/board/")) return { name: t("commands.vault.board"), title: `${t("commands.vault.board")} · ${vault}`, split: false, view: "board" as const };
    return { name: t("palette.heading.vaults"), title: t("palette.heading.vaults"), split: false, view: null };
  };
}

/**
 * The open tabs above the editor area, from two on (ADR 0138): each a button that brings it to the front, and its ✕
 * (always on the active one, else on hover and focus); a middle-click closes one. Tabs from more than one vault show
 * the vault's icon, or its initial. The row scrolls sideways and keeps the active tab in view.
 */
export default function TabRow() {
  const { t } = useTranslation();
  const tabs = useTabs((s) => s.tabs);
  const active = useTabs((s) => s.active);
  const { switchTo, closeTab } = useTabActions();
  const label = useLabel();
  const icons = useVaultIcons();
  const row = useRef<HTMLUListElement>(null);
  const vaults = new Set(tabs.map((tab) => vaultOfUrl(tab.url)).filter((v) => v !== null));

  useEffect(() => {
    row.current?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [active, tabs.length]);

  if (tabs.length < 2) return null;
  return (
    <nav aria-label={t("tabs.label")} className="flex-none border-b border-line bg-bg">
      <ul ref={row} className="flex overflow-x-auto [scrollbar-width:thin]">
        {tabs.map((tab) => {
          const current = tab.id === active;
          const { name, title, split, view } = label(tab);
          const vault = vaultOfUrl(tab.url);
          const Icon = view === "calendar" ? CalendarDays : view === "board" ? SquareKanban : split ? Columns2 : null;
          return (
            <li
              key={tab.id}
              className={`group flex max-w-[13rem] min-w-[7.5rem] flex-none items-center border-r border-line ${current ? "bg-surface text-text" : "text-muted hover:bg-surface-2"}`}
              onAuxClick={(e) => {
                if (e.button !== 1) return;
                e.preventDefault();
                closeTab(tab);
              }}
              // Middle-click's autoscroll would start first on some systems.
              onMouseDown={(e) => e.button === 1 && e.preventDefault()}
            >
              <button
                type="button"
                aria-current={current ? "page" : undefined}
                title={title}
                onClick={() => switchTo(tab)}
                className={`flex h-9 min-w-0 flex-1 items-center gap-1.5 pr-1 pl-3 text-left text-sm focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${current ? "font-medium" : ""}`}
              >
                {vaults.size > 1 && vault && (
                  <span aria-hidden className="flex-none font-mono text-[0.75rem] text-dim">
                    {icons[vault] ?? vault.slice(0, 1).toUpperCase()}
                  </span>
                )}
                {Icon && <Icon size={14} strokeWidth={1.8} aria-hidden className="flex-none" />}
                <span className="min-w-0 truncate">{name}</span>
                {vaults.size > 1 && vault && <span className="sr-only">{` · ${vault}`}</span>}
              </button>
              <button
                type="button"
                aria-label={t("tabs.close", { title: name })}
                onClick={() => closeTab(tab)}
                className={`mr-1 flex size-6 flex-none items-center justify-center rounded-[6px] text-muted hover:bg-surface-2 hover:text-text focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-accent ${current ? "" : "opacity-0 group-hover:opacity-100"}`}
              >
                <X size={14} aria-hidden />
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
