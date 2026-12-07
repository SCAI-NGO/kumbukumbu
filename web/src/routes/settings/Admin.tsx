// SPDX-License-Identifier: AGPL-3.0-or-later
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import AdminOnly from "../admin/AdminOnly";
import Invitations from "../admin/Invitations";
import Server from "../admin/Server";
import Users from "../admin/Users";
import RouteTabs, { type RouteTab } from "./RouteTabs";

// Neutral, as every settings page's tabs (UX package spec §11.10): coral stays the Admin entry's identity alone.
const tabs = (t: TFunction): readonly RouteTab[] => [
  { id: "users", label: t("settings.admin.users"), panel: () => <Users /> },
  { id: "invitations", label: t("settings.admin.invitations"), panel: () => <Invitations /> },
  { id: "server", label: t("settings.admin.server"), panel: () => <Server /> },
];

/** Settings → Admin: the server's users, invitations and its own state, a tab each. Admins only. */
export default function Admin() {
  const { t } = useTranslation();
  return (
    <AdminOnly>
      <RouteTabs label={t("settings.tabs.admin")} base="/settings/admin" tabs={tabs(t)} />
    </AdminOnly>
  );
}
