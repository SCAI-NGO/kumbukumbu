// SPDX-License-Identifier: AGPL-3.0-or-later
import { Eye } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { MenuItem } from "../components/Menu";
import { useWatches, useWatchToggle, watchOf, type WatchKind } from "./api";

/**
 * "Watch for changes" in a note's or folder's menu (ADR 0139), a switch: ticked while she watches it. None for the vault
 * itself or an archived note or folder, which the server takes no watch of, and none until the list is read.
 */
export function useWatchItem(): (path: string, kind: WatchKind) => MenuItem[] {
  const { t } = useTranslation();
  const watches = useWatches();
  const toggle = useWatchToggle();
  return (path, kind) => {
    const inside = path.split("/").slice(2);
    if (!watches.data || inside.length === 0 || inside[0] === "_archive") return [];
    const watched = !!watchOf(watches.data, path);
    return [
      {
        label: t("watch.watch"),
        icon: Eye,
        checked: watched,
        needsConnection: true,
        onSelect: () => toggle.mutate({ path, kind, watch: !watched }),
      },
    ];
  };
}
