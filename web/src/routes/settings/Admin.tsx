// SPDX-License-Identifier: AGPL-3.0-or-later
import AdminOnly from "../admin/AdminOnly";
import Invitations from "../admin/Invitations";
import Server from "../admin/Server";
import Users from "../admin/Users";
import RouteTabs, { type RouteTab } from "./RouteTabs";

// Neutral, as every settings page's tabs (UX package spec §11.10): coral stays the Admin entry's identity alone.
const tabs: readonly RouteTab[] = [
  { id: "users", label: "Users", panel: () => <Users /> },
  { id: "invitations", label: "Invitations", panel: () => <Invitations /> },
  { id: "server", label: "Server", panel: () => <Server /> },
];

/** Settings → Admin: the server's users, invitations and its own state, a tab each. Admins only. */
export default function Admin() {
  return (
    <AdminOnly>
      <RouteTabs label="Admin" base="/settings/admin" tabs={tabs} />
    </AdminOnly>
  );
}
