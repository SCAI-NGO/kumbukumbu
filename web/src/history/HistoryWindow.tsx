// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, Outlet, useParams } from "react-router-dom";
import { useTrash } from "../api/history";
import { historyUrl } from "../api/paths";
import { useGoneWithVaults } from "../discreet/state";
import NeedsConnection from "../offline/NeedsConnection";
import { useCurlEnabled } from "../routes/MayFetch";
import { useCloseWindow } from "../windows/context";
import TabbedWindow from "../windows/TabbedWindow";
import type { NavEntry } from "../windows/WindowNav";

/**
 * A vault's History hub (UX package spec §4): one window, as Settings, titled "History · Work", its tabs Changes,
 * Activity, Checkpoints, Trash (with its count) and Access, then, as an audit apart, the Fetch log where the server fetches.
 * Its address names the vault: it goes with the vault when that is hidden again.
 */
export default function HistoryWindow() {
  const { t } = useTranslation();
  const vault = useParams().vault!;
  const trash = useTrash(vault);
  const curl = useCurlEnabled();
  const gone = useGoneWithVaults(`/${vault}`);
  const close = useCloseWindow();
  useEffect(() => {
    if (gone) close();
  }, [gone, close]);
  if (gone) return <></>;

  const entry = (tab: Parameters<typeof historyUrl>[1] & string, label: string, more: Partial<NavEntry> = {}): NavEntry => ({
    to: historyUrl(vault, tab),
    label,
    match: historyUrl(vault, tab),
    ...more,
  });
  const entries = [
    entry("changes", t("history.tabs.changes")),
    entry("activity", t("history.tabs.activity")),
    entry("checkpoints", t("history.tabs.checkpoints")),
    entry("trash", t("history.tabs.trash"), { count: trash.data?.notes.length }),
    entry("access", t("history.tabs.access")),
    ...(curl ? [entry("fetch-log", t("history.tabs.fetchLog"), { divided: true })] : []),
  ];
  return (
    <TabbedWindow title={t("history.title", { vault })} entries={entries}>
      <NeedsConnection sentence={t("history.needsConnection")}>
        <Outlet />
      </NeedsConnection>
    </TabbedWindow>
  );
}

/** `/history/Work` and the fetch log's old address, `/fetches/Work`: to the tab they mean. */
export function ToChanges() {
  return <Navigate to={historyUrl(useParams().vault!, "changes")} replace />;
}

export function ToFetchLog() {
  return <Navigate to={historyUrl(useParams().vault!, "fetch-log")} replace />;
}
