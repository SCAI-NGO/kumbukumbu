// SPDX-License-Identifier: AGPL-3.0-or-later
import { EyeOff } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useBoardAction } from "../api/board";
import { useFavourites } from "../api/favourites";
import { useSetVaultIcon, useVaultIcons } from "../api/vaultIcons";
import { atLeast, findFolder, hasArticle, roleOf, useEmbeddingProviders, useLevel, useSetReadOnly, useTree, useVaults } from "../api/notes";
import { agentAccess, boardUrl, galleryUrl, historyUrl } from "../api/paths";
import { entry } from "../commands/registry";
import type { MenuItem } from "../components/Menu";
import { exportUrl } from "../data/exportUrl";
import ExportConfirm from "../data/ExportConfirm";
import { useMarkDiscreet } from "../discreet/api";
import EmojiPicker from "../emoji/EmojiPicker";
import { useRevealed } from "../discreet/DiscreetPill";
import { goneVault, useDiscreet } from "../discreet/state";
import { useKeepOffline } from "../offline/keepOffline";
import { useEditor } from "../state/editor";
import { useOfferedSources } from "../external/sources";
import { useWikipediaAccount } from "../wikipedia/api";
import UpdateAll from "../wikipedia/UpdateAll";
import AccessList from "./AccessList";
import ConnectObsidianDialog from "./ConnectObsidianDialog";
import DriveSettings from "../drives/DriveSettings";
import DeleteVaultDialog from "./DeleteVaultDialog";
import { canChangeModel, VaultModelDialog } from "./EmbeddingsDialog";
import MemberPanel, { LeaveVaultDialog } from "./MemberPanel";
import RenameVaultDialog from "./RenameVaultDialog";

/** The vault's sheet the shell shows, its archive, as `MobileShell` opens it; the rest of its history is the History hub's. */
export type VaultSheet = { kind: "archive"; vault: string };

type Dialog = { kind: "share" | "member" | "connect" | "export" | "rename" | "delete" | "embeddings" | "icon" | "update-articles"; vault: string } | { kind: "leave"; vault: string; membership: string };

/**
 * A vault's menu (UX package spec §3): the fixed part's entries, in their blocks, and the dialogs they open, held by the
 * caller where it renders `dialogs`. The tree's toolbar and the palette's vault level (§9.2) are its two views. Each
 * dialog holds the vault it was opened for: a rename or a hide changes the active vault before it closes.
 */
export function useVaultMenu(
  vault: string | null,
  { say, photo }: { say(text: string): void; photo?: (root: string) => void },
): { items: MenuItem[]; dialogs: ReactNode; error: unknown; openMember(): void } {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const vaults = useVaults();
  const active = vaults.data?.find((v) => v.name === vault);
  const level = useLevel(vault);
  const tree = useTree(vault);
  const providers = useEmbeddingProviders();
  const keepOffline = useKeepOffline(active?.id);
  const createBoard = useBoardAction(vault ?? "");
  const markDiscreet = useMarkDiscreet();
  const setReadOnly = useSetReadOnly();
  const revealed = useRevealed();
  const favourites = useFavourites();
  const icons = useVaultIcons();
  const setIcon = useSetVaultIcon();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  // A dialog about a vault hidden again goes with it: the docked sidebar and the shell stay mounted.
  useEffect(() => useDiscreet.subscribe((s) => setDialog((d) => (d && goneVault(s, d.vault) ? null : d))), []);

  const leave = (to: string, state?: unknown) => {
    useEditor.getState().setOverlay("none");
    navigate(to, { state });
  };
  const root = tree.data?.root.path;
  const hasBoard = !!(vault && tree.data && findFolder(tree.data.root, `/${vault}/Board`)?.notes.some((n) => n.name === "Board.md"));
  // Offered only where the admin set up an external provider: otherwise there is nothing to choose. Like pairing a
  // device with a vault shared with her, which comes later, it is the owner's alone; making a board wants `maintain`.
  const owner = roleOf(active) === "owner";
  const membership = active?.membership;
  // A drive never leaves her Kumbu² (WebDAV drives design §7): no sharing and no Obsidian pairing. The server refuses
  // both anyway; the menu doesn't offer what can't be done. The WebDAV share's vault list leaves it out as well.
  const drive = active?.kind === "webdav";
  // External notes come into any vault she may write, where the server offers a source (external notes design §5.1).
  // Not in the vault Skills: the server takes no article into skills; nor in a drive, which is read-only.
  const addFrom = useOfferedSources().sources.length > 0 && active?.kind !== "skills" && !drive;
  // Update all articles… where there is one to update, and Wikipedia is offered to update it from (§5.4).
  const updates = useWikipediaAccount().data?.offered === true && !!tree.data && hasArticle(tree.data.root);
  // Offline, all of the vault's own entries but the gallery need a connection (offline mode design §3).
  const items: MenuItem[] = vault
    ? [
        ...(root && atLeast(level, "write")
          ? [
              // External notes, into its top here (external notes design §5.1).
              ...(addFrom ? [entry("vault.add-from", () => useEditor.getState().setAddFrom(root), { needsConnection: true })] : []),
              // Every article of the vault asked for what changed, only when she says so (mount vaults design §6).
              ...(updates ? [entry("vault.update-articles", () => setDialog({ kind: "update-articles", vault }), { needsConnection: true })] : []),
              entry("vault.upload", () => useEditor.getState().openUpload(root), { needsConnection: true }),
              ...(photo ? [entry("folder.photo", () => photo(root), { group: "open", needsConnection: true })] : []),
            ]
          : []),
        entry("vault.gallery", () => leave(galleryUrl(vault))),
        ...(active && canChangeModel(active, providers.data) ? [entry("vault.semantic-search", () => setDialog({ kind: "embeddings", vault }), { needsConnection: true })] : []),
        // The History hub at its Trash tab (spec §4); its other tabs open from the toolbar's clock.
        entry("vault.trash", () => leave(historyUrl(vault, "trash")), { needsConnection: true }),
        // The board itself is an entry above the tree.
        ...(!hasBoard && atLeast(level, "maintain")
          ? [entry("vault.create-board", () => createBoard.mutate({ kind: "create" }, { onSuccess: () => leave(boardUrl(vault)) }), { needsConnection: true })]
          : []),
        ...(owner && !drive ? [entry("vault.share", () => setDialog({ kind: "share", vault }), { needsConnection: true })] : []),
        // Her side of a vault shared with her: owner, role, provider, her name for it, and leaving.
        ...(membership ? [entry("vault.shared-with-you", () => setDialog({ kind: "member", vault }), { needsConnection: true })] : []),
        // For her own vault and one shared with her alike: a credential's right on it is capped at her role.
        entry("vault.agent-access", () => leave(agentAccess(vault).to, agentAccess(vault).state), { needsConnection: true }),
        ...(drive ? [] : [entry("vault.connect-obsidian", () => setDialog({ kind: "connect", vault }), { needsConnection: true })]),
        ...keepOffline("").map((item) => ({ ...item, group: "share" })),
        // Only in the mode, as the switch in Settings: outside it the menu tells nothing.
        ...(revealed && active && active.kind !== "skills"
          ? [
              {
                label: t("shell.vaultMenu.discreet"),
                icon: EyeOff,
                group: "share",
                checked: !!active.discreet,
                disabled: markDiscreet.isPending,
                needsConnection: true,
                onSelect: () => {
                  const next = !active.discreet;
                  markDiscreet.mutate({ vault: active.name, discreet: next }, { onSuccess: () => say(t(next ? "shell.vaultMenu.markedDiscreet" : "shell.vaultMenu.notDiscreet")) });
                },
              },
            ]
          : []),
        // Protection (ADR 0147): her own read-only mark, the owner's holding for everyone. Set and cleared here alone, so no
        // agent ever lifts one; a member sees the owner's on and locked.
        // Not for a reader without a mark: hers would change nothing for her.
        ...(active && !active.pending && (atLeast(roleOf(active), "write") || active.readOnlyMine || active.readOnlyOwner)
          ? [
              entry("vault.read-only", () => setReadOnly.mutate({ path: `/${active.name}`, readOnly: !active.readOnlyMine }, { onSuccess: (view) => say(t(view.readOnlyMine ? "api.protection.marked" : "api.protection.cleared")) }), {
                checked: active.readOnlyMine || active.readOnlyOwner,
                disabled: setReadOnly.isPending || (!active.readOnlyMine && active.readOnlyOwner),
                title: active.readOnlyMine ? t("api.protection.byYou") : active.readOnlyOwner ? t("api.protection.byOwner") : undefined,
                needsConnection: true,
              }),
            ]
          : []),
        // Once the list is read: a change before would replace it. The switcher and Your vaults list favourites first.
        ...(favourites.ready
          ? [entry(favourites.has({ kind: "vault", vault }) ? "vault.unfavourite" : "vault.favourite", () => favourites.toggle({ kind: "vault", vault }), { needsConnection: true })]
          : []),
        // Her own emoji for it, sealed as her favourites (vault icons design §2.4).
        entry("vault.icon", () => setDialog({ kind: "icon", vault }), { needsConnection: true }),
        // A drive's files are on its server; the export leaves it out (§7).
        ...(drive ? [] : [entry("vault.export", () => setDialog({ kind: "export", vault }), { needsConnection: true })]),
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
      {dialog.kind === "export" && <ExportConfirm title={t("shell.vaultMenu.exportTitle", { vault: dialog.vault })} href={exportUrl([dialog.vault])} onClose={close} />}
      {dialog.kind === "rename" && <RenameVaultDialog vault={dialog.vault} onClose={close} />}
      {/* A drive's removal asks less and says more: nothing is lost that the server doesn't keep (§8). */}
      {dialog.kind === "delete" && (of?.kind === "webdav" ? <DriveSettings vault={dialog.vault} removing onClose={close} /> : <DeleteVaultDialog vault={dialog.vault} onClose={close} />)}
      {dialog.kind === "leave" && <LeaveVaultDialog vault={dialog.vault} membership={dialog.membership} onClose={close} />}
      {dialog.kind === "embeddings" && of && <VaultModelDialog vault={of} onClose={close} />}
      {dialog.kind === "update-articles" && <UpdateAll folder={`/${dialog.vault}`} onClose={close} />}
      {dialog.kind === "icon" && (
        <EmojiPicker
          title={t("emoji.vaultIcon", { vault: dialog.vault })}
          onPick={(icon) => setIcon.mutate({ vault: dialog.vault, icon })}
          onRemove={icons[dialog.vault] ? () => setIcon.mutate({ vault: dialog.vault, icon: null }) : undefined}
          onClose={close}
        />
      )}
    </>
  );
  return {
    items,
    dialogs,
    // The favourites' error is a sentence already.
    error: createBoard.error ?? markDiscreet.error ?? setReadOnly.error ?? favourites.error ?? setIcon.error,
    openMember: () => vault && setDialog({ kind: "member", vault }),
  };
}
