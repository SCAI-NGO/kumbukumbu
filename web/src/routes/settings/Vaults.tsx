// SPDX-License-Identifier: AGPL-3.0-or-later
import VaultsList from "../../vaults/VaultsList";

/**
 * Settings › Vaults: the Vaults list, the same view as the app's overview (UX package spec §11.4); a vault's own
 * settings are on its page. The events of shared vaults are Me › Access history (§11.6).
 */
export default function Vaults() {
  return <VaultsList />;
}
