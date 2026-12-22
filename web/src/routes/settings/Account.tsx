// SPDX-License-Identifier: AGPL-3.0-or-later
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { DeleteAccountRow, DriveVersionsRow, ExportRow, ImportRow } from "./Data";
import { TwoFactorRow } from "../../twoFactor/TwoFactorRow";
import RouteTabs, { type RouteTab } from "./RouteTabs";
import { DiscreetRow, DownloadsRow, PasskeysRow, PasswordRow, ReencryptRow, RecoveryRow, SessionsList } from "./Security";

/**
 * Security and Your data in one, the tabs named by purpose and every action a row (UX package spec §11.9). No password
 * field sits open on the page: the dialog of the action that needs it asks for it.
 */
const tabs = (t: TFunction): readonly RouteTab[] => [
  {
    id: "sign-in",
    label: t("settings.account.signIn"),
    panel: () => (
      <>
        <PasswordRow />
        <TwoFactorRow />
        <PasskeysRow />
        <SessionsList />
      </>
    ),
  },
  {
    id: "keys",
    label: t("settings.account.keys"),
    panel: () => (
      <>
        <RecoveryRow />
        <ReencryptRow />
      </>
    ),
  },
  {
    id: "privacy",
    label: t("settings.account.privacy"),
    panel: () => (
      <>
        <DiscreetRow />
        <DownloadsRow />
      </>
    ),
  },
  {
    id: "data",
    label: t("settings.account.data"),
    panel: () => (
      <>
        <ExportRow />
        <ImportRow />
        <DriveVersionsRow />
        <DeleteAccountRow />
      </>
    ),
  },
];

/** Settings › Account: what is the person's own across the server, a tab each. */
export default function Account() {
  const { t } = useTranslation();
  return <RouteTabs label={t("settings.tabs.account")} base="/settings/account" tabs={tabs(t)} />;
}
