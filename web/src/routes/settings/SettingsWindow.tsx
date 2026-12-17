// SPDX-License-Identifier: AGPL-3.0-or-later
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Outlet, useLocation } from "react-router-dom";
import { useAi } from "../../ai/api";
import { offersSemanticSearch, useByok } from "../../api/notes";
import NeedsConnection from "../../offline/NeedsConnection";
import TabbedWindow from "../../windows/TabbedWindow";
import type { NavEntry } from "../../windows/WindowNav";
import { useIsAdmin } from "../admin/AdminOnly";
import { useVoice } from "../../voice/api";
import { useCurlEnabled } from "../MayFetch";
import { useWikipediaAccount } from "../../wikipedia/api";
import { useZoteroAccount } from "../../zotero/api";

type Group = "personal" | "agents" | "outside" | "server";

/**
 * Four groups under a heading each (settings window tidy-up spec §2): what is hers, her agents, the services and data
 * sources outside this server, and the server itself. Admin is configuration of the whole server, in the warning colour,
 * so that its territory shows at a glance.
 */
const entries = (t: TFunction): (NavEntry & { group: Group })[] => [
  { group: "personal", to: "/settings/general/appearance", label: t("settings.tabs.general"), match: "/settings/general" },
  { group: "personal", to: "/settings/vaults", label: t("settings.tabs.vaults"), match: "/settings/vaults" },
  { group: "personal", to: "/settings/this-device/overview", label: t("settings.tabs.thisDevice"), match: "/settings/this-device" },
  { group: "personal", to: "/settings/account/sign-in", label: t("settings.tabs.account"), match: "/settings/account" },
  { group: "agents", to: "/settings/access/keys", label: t("settings.tabs.access"), match: "/settings/access" },
  { group: "agents", to: "/settings/skills/installed", label: t("settings.tabs.skills"), match: "/settings/skills" },
  { group: "outside", to: "/settings/services", label: t("settings.tabs.services"), match: "/settings/services" },
  { group: "outside", to: "/settings/data-sources", label: t("settings.tabs.dataSources"), match: "/settings/data-sources" },
  { group: "server", to: "/settings/admin/users", label: t("settings.tabs.admin"), match: "/settings/admin", tone: "admin" },
  { group: "server", to: "/settings/about/kumbu", label: t("settings.tabs.about"), match: "/settings/about" },
];

/**
 * The settings. Services and Data sources are there where the server offers one of theirs; Admin is for admins only.
 * A group's heading goes with its first entry shown.
 */
export default function SettingsWindow() {
  const { t } = useTranslation();
  const byok = offersSemanticSearch(useByok().data);
  const voice = useVoice().data != null;
  const fetching = useCurlEnabled();
  const ai = useAi().data != null;
  // Switched off, a key she stored can still be forgotten there.
  const zoteroAccount = useZoteroAccount().data;
  const zotero = zoteroAccount?.offered === true || zoteroAccount?.connected === true;
  const admin = useIsAdmin() === true;
  // Only where the server offers Wikipedia (external notes design §5.4): switched off, her articles stay readable, but
  // there is nothing left to set.
  const wikipedia = useWikipediaAccount().data?.offered === true;
  const { pathname } = useLocation();
  const offered: Record<string, boolean> = { "/settings/services": byok || voice || ai, "/settings/data-sources": wikipedia || zotero || fetching, "/settings/admin": admin };
  const shown = entries(t)
    .filter((e) => offered[e.match] ?? true)
    .map(({ group, ...e }, i, all) => (i === 0 || all[i - 1].group !== group ? { ...e, heading: t(`settings.groups.${group}`) } : e));
  return (
    <TabbedWindow title={t("common.settings")} entries={shown}>
      {/* Offline, This device is the one page that works (offline mode design §3a). */}
      {pathname.startsWith("/settings/this-device") ? (
        <Outlet />
      ) : (
        <NeedsConnection sentence={t("settings.needsConnection")}>
          <Outlet />
        </NeedsConnection>
      )}
    </TabbedWindow>
  );
}
