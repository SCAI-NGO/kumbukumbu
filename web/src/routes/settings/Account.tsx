// SPDX-License-Identifier: AGPL-3.0-or-later
import { DeleteAccountRow, ExportRow, ImportRow } from "./Data";
import RouteTabs, { type RouteTab } from "./RouteTabs";
import { DiscreetRow, DownloadsRow, PasskeysRow, PasswordRow, ReencryptRow, RecoveryRow, SessionsList } from "./Security";

/**
 * Security and Your data in one, the tabs named by purpose and every action a row (UX package spec §11.9). No password
 * field sits open on the page: the dialog of the action that needs it asks for it.
 */
const tabs: readonly RouteTab[] = [
  {
    id: "sign-in",
    label: "Sign-in",
    panel: () => (
      <>
        <PasswordRow />
        <PasskeysRow />
        <SessionsList />
      </>
    ),
  },
  {
    id: "keys",
    label: "Keys",
    panel: () => (
      <>
        <RecoveryRow />
        <ReencryptRow />
      </>
    ),
  },
  {
    id: "privacy",
    label: "Privacy",
    panel: () => (
      <>
        <DiscreetRow />
        <DownloadsRow />
      </>
    ),
  },
  {
    id: "data",
    label: "Data",
    panel: () => (
      <>
        <ExportRow />
        <ImportRow />
        <DeleteAccountRow />
      </>
    ),
  },
];

/** Settings › Account: what is the person's own across the server, a tab each. */
export default function Account() {
  return <RouteTabs label="Account" base="/settings/account" tabs={tabs} />;
}
