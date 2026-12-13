// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQuery } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { api, call } from "../../api/client";
import { formatLocale } from "../../i18n/i18n";
import { useAccessRequests } from "../../api/accessRequests";
import AccessRequests from "../admin/AccessRequests";
import AdminOnly, { useIsAdmin } from "../admin/AdminOnly";
import Invitations from "../admin/Invitations";
import Providers from "../admin/Providers";
import Server from "../admin/Server";
import Users from "../admin/Users";
import RouteTabs, { type RouteTab } from "./RouteTabs";

// Neutral, as every settings page's tabs (UX package spec §11.10): coral stays the Admin entry's identity alone.
// Access requests only while the server takes them, or while some it took are still open; with their count.
const tabs = (t: TFunction, requests: number | null): readonly RouteTab[] => [
  { id: "users", label: t("settings.admin.users"), panel: () => <Users /> },
  { id: "invitations", label: t("settings.admin.invitations"), panel: () => <Invitations /> },
  ...(requests === null
    ? []
    : [
        {
          id: "access-requests",
          label: requests > 0 ? t("settings.admin.accessRequestsCount", { n: requests.toLocaleString(formatLocale()) }) : t("settings.admin.accessRequests"),
          panel: () => <AccessRequests />,
        },
      ]),
  { id: "providers", label: t("settings.admin.providers"), panel: () => <Providers /> },
  { id: "server", label: t("settings.admin.server"), panel: () => <Server /> },
];

/** Settings → Admin: the server's users, invitations, access requests, external providers and its own state, a tab each. Admins only. */
export default function Admin() {
  const { t } = useTranslation();
  const isAdmin = useIsAdmin() === true;
  const state = useQuery({ queryKey: ["access-requests"], queryFn: () => call(api.GET("/api/access-requests")), enabled: isAdmin });
  const open = useAccessRequests(isAdmin).data?.requests.length ?? 0;
  // While unknown the tab stays, so that a link to it doesn't land on Users.
  const requests = state.isPending || state.data?.enabled || open > 0 ? open : null;
  return (
    <AdminOnly>
      <RouteTabs label={t("settings.tabs.admin")} base="/settings/admin" tabs={tabs(t, requests)} />
    </AdminOnly>
  );
}
