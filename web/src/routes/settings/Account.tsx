// SPDX-License-Identifier: AGPL-3.0-or-later
import { DeleteAccountSection, YourDataSection } from "./Data";
import RouteTabs, { type RouteTab } from "./RouteTabs";
import { DiscreetSection, DownloadsSection, PasswordSection, ReencryptSection, RecoverySection, SessionsSection } from "./Security";

/** Security and Your data in one, the tabs named by purpose (UX package spec §11.9). */
const tabs: readonly RouteTab[] = [
  {
    id: "sign-in",
    label: "Sign-in",
    panel: () => (
      <>
        <PasswordSection />
        <SessionsSection />
      </>
    ),
  },
  {
    id: "keys",
    label: "Keys",
    panel: () => (
      <>
        <RecoverySection />
        <ReencryptSection />
      </>
    ),
  },
  {
    id: "privacy",
    label: "Privacy",
    panel: () => (
      <>
        <DiscreetSection />
        <DownloadsSection />
      </>
    ),
  },
  {
    id: "data",
    label: "Data",
    panel: () => (
      <>
        <YourDataSection />
        <DeleteAccountSection />
      </>
    ),
  },
];

/** Settings › Account: what is the person's own across the server, a tab each. */
export default function Account() {
  return <RouteTabs label="Account" base="/settings/account" tabs={tabs} />;
}
