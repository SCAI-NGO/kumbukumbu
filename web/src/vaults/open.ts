// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEditor } from "../state/editor";
import { useOpenHome } from "./homeNote";
import { useCloseWindow, useInWindow } from "../windows/context";

/** A tab of a vault's page (UX package spec §11.4). */
export type VaultTab = "overview" | "sharing" | "agents" | "ai" | "properties" | "search" | "on-this-device" | "danger";

/** The address of a vault's page in Settings › Vaults, at one of its tabs. */
export const vaultPageUrl = (vault: string, tab?: VaultTab) => `/settings/vaults/${encodeURIComponent(vault)}${tab ? `/${tab}` : ""}`;

/** Opens a vault in the app, as the switcher does: its tree and its home note (ADR 0120), and the window it was chosen in closed. */
export function useOpenVault(): (vault: string) => void {
  const inWindow = useInWindow();
  const close = useCloseWindow();
  const openHome = useOpenHome();
  return (vault) => {
    useEditor.getState().setActiveVault(vault);
    useEditor.getState().setOverlay("tree");
    if (inWindow) close();
    openHome(vault);
  };
}
