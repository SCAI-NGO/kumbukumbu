// SPDX-License-Identifier: AGPL-3.0-or-later
import VaultsList from "../../vaults/VaultsList";
import SharedVaultsSection from "../SharedVaultsSection";
import { Section } from "./Section";

/**
 * Settings › Vaults: the Vaults list, the same view as the app's overview (UX package spec §11.4); a vault's own
 * settings are on its page. The events of vaults shared with her stay below until Me › Access history takes them (§11.6).
 */
export default function Vaults() {
  return (
    <>
      <VaultsList />
      <Section title="Shared vaults">
        <SharedVaultsSection />
      </Section>
    </>
  );
}
