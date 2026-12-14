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
import { useLegal } from "../../legal/legal";
import { useVoice } from "../../voice/api";
import { useCurlEnabled } from "../MayFetch";
import { useWikipediaAccount } from "../../wikipedia/api";
import { useZoteroAccount } from "../../zotero/api";

/**
 * The maintainer's order (windows design, "Settings"; UX package spec §11.1): Kumbu² is built around agents, so Access
 * stands high, Skills close by. Every setting belongs to a vault, this device or the account. Admin is configuration of
 * the whole server, so it lives here too, before About; in the warning colour, so that its territory shows at a glance.
 */
const entries = (t: TFunction): NavEntry[] => [
  { to: "/settings/appearance", label: t("settings.tabs.appearance"), match: "/settings/appearance" },
  { to: "/settings/editor", label: t("settings.tabs.editor"), match: "/settings/editor" },
  { to: "/settings/vaults", label: t("settings.tabs.vaults"), match: "/settings/vaults" },
  { to: "/settings/this-device/overview", label: t("settings.tabs.thisDevice"), match: "/settings/this-device" },
  { to: "/settings/access/keys", label: t("settings.tabs.access"), match: "/settings/access" },
  { to: "/settings/skills/installed", label: t("settings.tabs.skills"), match: "/settings/skills" },
  { to: "/settings/calendar", label: t("settings.tabs.calendar"), match: "/settings/calendar" },
  { to: "/settings/wikipedia", label: t("settings.tabs.wikipedia"), match: "/settings/wikipedia" },
  { to: "/settings/external", label: t("settings.tabs.external"), match: "/settings/external" },
  { to: "/settings/account/sign-in", label: t("settings.tabs.account"), match: "/settings/account" },
  { to: "/settings/admin/users", label: t("settings.tabs.admin"), match: "/settings/admin", tone: "admin" },
  { to: "/settings/about", label: t("settings.tabs.about"), match: "/settings/about" },
  { to: "/settings/legal", label: t("settings.tabs.legal"), match: "/settings/legal" },
];

/**
 * The settings. External holds the services outside this server: semantic search with a key of one's own or the
 * server's, voice, fetching from the web, and a language model for AI actions; where the server offers none of them, the
 * entry goes. Admin is for admins only.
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
  // The imprint and the privacy statement, last, where the server shows them (ADR 0092).
  const legal = useLegal() != null;
  const { pathname } = useLocation();
  const shown = entries(t).filter((e) => (e.match !== "/settings/external" || byok || voice || ai || fetching || zotero) && (e.match !== "/settings/wikipedia" || wikipedia) && (e.match !== "/settings/admin" || admin) && (e.match !== "/settings/legal" || legal));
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
