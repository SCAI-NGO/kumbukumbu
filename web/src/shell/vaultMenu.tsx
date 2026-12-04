// SPDX-License-Identifier: AGPL-3.0-or-later
import { EyeOff } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { useBoardAction } from "../api/board";
import { atLeast, findFolder, useEmbeddingProviders, useLevel, useTree, useVaults } from "../api/notes";
import { boardUrl, fetchLogUrl, galleryUrl } from "../api/paths";
import { entry } from "../commands/registry";
import type { MenuItem } from "../components/Menu";
import { exportUrl } from "../data/exportUrl";
import ExportConfirm from "../data/ExportConfirm";
import { useMarkDiscreet } from "../discreet/api";
import { useRevealed } from "../discreet/DiscreetPill";
import { goneVault, useDiscreet } from "../discreet/state";
import { useKeepOffline } from "../offline/keepOffline";
import { useCurlEnabled } from "../routes/MayFetch";
import { useEditor } from "../state/editor";
import AccessList from "./AccessList";
import ConnectObsidianDialog from "./ConnectObsidianDialog";
import DeleteVaultDialog from "./DeleteVaultDialog";
import EmbeddingsDialog from "./EmbeddingsDialog";
import MemberPanel, { LeaveVaultDialog } from "./MemberPanel";
import RenameVaultDialog from "./RenameVaultDialog";

/** The vault's sheets the shell shows (its trash, activity and checkpoints), as `MobileShell` opens them. */
export type VaultSheet = { kind: "trash" | "activity" | "checkpoints" | "archive"; vault: string };

type Dialog = { kind: "share" | "member" | "connect" | "export" | "rename" | "delete" | "embeddings"; vault: string } | { kind: "leave"; vault: string; membership: string };

/**
 * A vault's menu (UX package spec §3): the fixed part's entries, in their blocks, and the dialogs they open, held by the
 * caller where it renders `dialogs`. The tree's toolbar and the palette's vault level (§9.2) are its two views. Each
 * dialog holds the vault it was opened for: a rename or a hide changes the active vault before it closes.
 */
export function useVaultMenu(
  vault: string | null,
  { onVaultSheet, say, photo }: { onVaultSheet(sheet: VaultSheet): void; say(text: string): void; photo?: (root: string) => void },
): { items: MenuItem[]; dialogs: ReactNode; error: unknown; openMember(): void } {
  const navigate = useNavigate();
  const vaults = useVaults();
  const active = vaults.data?.find((v) => v.name === vault);
  const level = useLevel(vault);
  const tree = useTree(vault);
  const providers = useEmbeddingProviders();
  const curl = useCurlEnabled();
  const keepOffline = useKeepOffline(active?.id);
  const createBoard = useBoardAction(vault ?? "");
  const markDiscreet = useMarkDiscreet();
  const revealed = useRevealed();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  // A dialog about a vault hidden again goes with it: the docked sidebar and the shell stay mounted.
  useEffect(() => useDiscreet.subscribe((s) => setDialog((d) => (d && goneVault(s, d.vault) ? null : d))), []);

  const leave = (to: string) => {
    useEditor.getState().setOverlay("none");
    navigate(to);
  };
  const root = tree.data?.root.path;
  const hasBoard = !!(vault && tree.data && findFolder(tree.data.root, `/${vault}/Board`)?.notes.some((n) => n.name === "Board.md"));
  // Offered only where the admin set up an external provider: otherwise there is nothing to choose. Like pairing a
  // device with a vault shared with her, which comes later, it is the owner's alone; making a board wants `maintain`.
  const owner = level === "owner";
  const membership = active?.membership;
  const embeddings = active?.embeddings;
  // Offline, all of the vault's own entries but the gallery need a connection (offline mode design §3).
  const items: MenuItem[] = vault
    ? [
        ...(root && atLeast(level, "write")
          ? [
              entry("vault.upload", () => useEditor.getState().openUpload(root), { needsConnection: true }),
              ...(photo ? [entry("folder.photo", () => photo(root), { group: "open", needsConnection: true })] : []),
            ]
          : []),
        entry("vault.gallery", () => leave(galleryUrl(vault))),
        ...(owner && embeddings && providers.data?.some((p) => p.external) ? [entry("vault.semantic-search", () => setDialog({ kind: "embeddings", vault }), { needsConnection: true })] : []),
        entry("vault.trash", () => onVaultSheet({ kind: "trash", vault }), { needsConnection: true }),
        // Until the History hub takes them in (spec §4).
        entry("vault.activity", () => onVaultSheet({ kind: "activity", vault }), { needsConnection: true }),
        entry("vault.checkpoints", () => onVaultSheet({ kind: "checkpoints", vault }), { needsConnection: true }),
        // Every member may open it: the server shows the owner and maintainers every entry, a member her own.
        ...(curl ? [entry("vault.fetch-log", () => leave(fetchLogUrl(vault)), { needsConnection: true })] : []),
        // The board itself is a view of the toolbar's.
        ...(!hasBoard && atLeast(level, "maintain")
          ? [entry("vault.create-board", () => createBoard.mutate({ kind: "create" }, { onSuccess: () => leave(boardUrl(vault)) }), { needsConnection: true })]
          : []),
        ...(owner ? [entry("vault.share", () => setDialog({ kind: "share", vault }), { needsConnection: true })] : []),
        // Her side of a vault shared with her: owner, role, provider, her name for it, and leaving.
        ...(membership ? [entry("vault.shared-with-you", () => setDialog({ kind: "member", vault }), { needsConnection: true })] : []),
        entry("vault.connect-obsidian", () => setDialog({ kind: "connect", vault }), { needsConnection: true }),
        ...keepOffline("").map((item) => ({ ...item, group: "share" })),
        // Only in the mode, as the switch in Settings: outside it the menu tells nothing.
        ...(revealed && active && active.kind !== "skills"
          ? [
              {
                label: "Discreet",
                icon: EyeOff,
                group: "share",
                checked: !!active.discreet,
                disabled: markDiscreet.isPending,
                needsConnection: true,
                onSelect: () => {
                  const next = !active.discreet;
                  markDiscreet.mutate({ vault: active.name, discreet: next }, { onSuccess: () => say(next ? "Marked as discreet" : "No longer discreet") });
                },
              },
            ]
          : []),
        entry("vault.export", () => setDialog({ kind: "export", vault }), { needsConnection: true }),
        ...(owner ? [entry("vault.rename", () => setDialog({ kind: "rename", vault }), { needsConnection: true })] : []),
        // The dialog Settings has, with the name typed and the password.
        ...(owner ? [entry("vault.delete", () => setDialog({ kind: "delete", vault }), { needsConnection: true })] : []),
        // A member's way out.
        ...(membership ? [entry("vault.leave", () => setDialog({ kind: "leave", vault, membership }), { needsConnection: true })] : []),
      ]
    : [];

  const close = () => setDialog(null);
  const of = dialog && vaults.data?.find((v) => v.name === dialog.vault);
  const dialogs = dialog && (
    <>
      {dialog.kind === "share" && <AccessList vault={dialog.vault} onClose={close} />}
      {dialog.kind === "member" && <MemberPanel vault={dialog.vault} onClose={close} />}
      {dialog.kind === "connect" && <ConnectObsidianDialog vault={dialog.vault} onClose={close} />}
      {dialog.kind === "export" && <ExportConfirm title={`Export ${dialog.vault}?`} href={exportUrl([dialog.vault])} onClose={close} />}
      {dialog.kind === "rename" && <RenameVaultDialog vault={dialog.vault} onClose={close} />}
      {dialog.kind === "delete" && <DeleteVaultDialog vault={dialog.vault} onClose={close} />}
      {dialog.kind === "leave" && <LeaveVaultDialog vault={dialog.vault} membership={dialog.membership} onClose={close} />}
      {dialog.kind === "embeddings" && of?.embeddings && providers.data && (
        <EmbeddingsDialog vault={dialog.vault} current={of.embeddings} providers={providers.data} members={Number(of.members ?? 0)} onClose={close} />
      )}
    </>
  );
  return {
    items,
    dialogs,
    error: createBoard.error ?? markDiscreet.error,
    openMember: () => vault && setDialog({ kind: "member", vault }),
  };
}
