// SPDX-License-Identifier: AGPL-3.0-or-later
import { favouriteKey, type Favourite, type FavouriteInput } from "../api/favourites";
import { fileKindOfEntry, type TreeFolder, type TreeView, type VaultView } from "../api/notes";
import { crumbOf, historyUrl, inVault, noteUrl, titleOf } from "../api/paths";
import { treeHas } from "../shell/lastNote";
import { useEditor } from "../state/editor";
import { schemes } from "../theme/schemes";
import type { Level } from "./levels";

/**
 * What the palette lists. `group` is its section; `place` is shown muted beside the name and searched with it. A row
 * without `favourite` can't be starred.
 */
export type Row = {
  key: string;
  group: "Note" | "Vault" | "Commands" | "Vaults" | "Notes" | "Queries";
  name: string;
  place: string;
  favourite?: FavouriteInput;
  /** The level the row opens (spec §9.2): Enter, Tab or a click goes there, and the row ends in ›. */
  drill?: Level;
  danger?: true;
  disabled?: true;
  /** `inside`: a step within the palette, which stays open (Run query… and a query that asks for something). */
  run: { to: string } | { scheme: string } | { action(): void } | { inside(): void };
};

const command = (id: string, place: string, name: string, run: Row["run"]): Row => {
  const favourite: FavouriteInput = { kind: "command", id };
  return { key: favouriteKey(favourite), group: "Commands", name, place, favourite, run };
};

const go = (id: string, place: string, name: string, to: string) => command(id, place, name, { to });

/**
 * Follows the settings navigation, the tabs of Access, Skills, External and Account, and the routes of `router.tsx`.
 * `external`: the server offers a key of one's own for semantic search; `fetching`: it fetches from the web.
 */
export function commandRows({
  admin,
  shared,
  marketplaces,
  external,
  fetching,
}: {
  admin: boolean;
  shared: boolean;
  marketplaces: boolean;
  external: boolean;
  fetching: boolean;
}): Row[] {
  return [
    go("settings.appearance", "Settings", "Appearance", "/settings/appearance"),
    go("settings.editor", "Settings", "Editor", "/settings/editor"),
    go("settings.vaults", "Settings", "Vaults", "/settings/vaults"),
    // The key stays for the Overview tab: a pinned row keeps working.
    go("settings.device", "Settings / This device", "Overview", "/settings/this-device/overview"),
    go("settings.device.offline", "Settings / This device", "Offline", "/settings/this-device/offline"),
    go("settings.device.attachments", "Settings / This device", "Attachments", "/settings/this-device/attachments"),
    go("settings.device.devices", "Settings / This device", "Devices", "/settings/this-device/devices"),
    go("settings.device.danger", "Settings / This device", "Danger", "/settings/this-device/danger"),
    go("settings.access.keys", "Settings / Access", "API keys", "/settings/access/keys"),
    go("settings.access.apps", "Settings / Access", "Apps", "/settings/access/apps"),
    go("settings.access.dav", "Settings / Access", "WebDAV", "/settings/access/dav"),
    go("settings.skills.installed", "Settings / Skills", "Installed", "/settings/skills/installed"),
    go("settings.skills.try", "Settings / Skills", "Try", "/settings/skills/try"),
    ...(shared ? [go("settings.skills.shared", "Settings / Skills", "Shared", "/settings/skills/shared")] : []),
    ...(marketplaces ? [go("settings.skills.marketplaces", "Settings / Skills", "Marketplaces", "/settings/skills/marketplaces")] : []),
    go("settings.calendar", "Settings", "Calendar", "/settings/calendar"),
    ...(external ? [go("settings.external", "Settings / External", "Semantic search", "/settings/external/semantic-search")] : []),
    ...(fetching ? [go("settings.external.fetching", "Settings / External", "Web fetching", "/settings/external/web-fetching")] : []),
    // Security's and Your data's keys stay for the tabs they became: a pinned row keeps working.
    go("settings.security", "Settings / Account", "Sign-in", "/settings/account/sign-in"),
    go("settings.account.keys", "Settings / Account", "Keys", "/settings/account/keys"),
    go("settings.account.privacy", "Settings / Account", "Privacy", "/settings/account/privacy"),
    go("settings.data", "Settings / Account", "Data", "/settings/account/data"),
    // The keys stay as they were before Admin and the Me window: a pinned row keeps working.
    ...(admin
      ? [
          go("admin.users", "Settings / Admin", "Users", "/settings/admin/users"),
          go("admin.invitations", "Settings / Admin", "Invitations", "/settings/admin/invitations"),
          go("admin.server", "Settings / Admin", "Server", "/settings/admin/server"),
        ]
      : []),
    go("settings.about", "Settings", "About", "/settings/about"),
    go("open.whatson", "Me", "What's on", "/me/whats-on"),
    go("open.published", "Me", "Published", "/me/published"),
    go("open.callouts", "Me", "Callouts", "/me/callouts"),
    go("open.access-history", "Me", "Access history", "/me/access-history"),
    go("open.recent", "Open", "Recent changes", "/recent"),
    go("open.console", "Open", "Console", "/console"),
    ...schemes.map((s) => command(`scheme.${s.id}`, "Colour scheme", s.name, { scheme: s.id })),
  ];
}

/** Split view on or off (from 1280 px on, a note open), beside its button in the left pane's note bar. */
export const splitRow = (action: () => void): Row => command("view.split", "View", "Split view", { action });

/**
 * The commands for the note being written, placed with its title: Insert template (workspace spec §4). Not pinnable, as
 * they act on the editor that is open.
 */
export function writeRows(title: string): Row[] {
  return [{ key: "write:insert-template", group: "Commands", name: "Insert template", place: title, run: { action: () => useEditor.getState().setTemplates(true) } }];
}

export function vaultRows(vaults: VaultView[]): Row[] {
  return vaults.flatMap(({ name }) => {
    const row = (favourite: FavouriteInput, label: string, to: string, where = name): Row => ({ key: favouriteKey(favourite), group: "Vaults", name: label, place: where, favourite, run: { to } });
    const at = encodeURIComponent(name);
    return [
      { ...row({ kind: "vault", vault: name }, name, `/notes/${at}`, "Vault"), drill: { kind: "vault", vault: name } },
      row({ kind: "board", vault: name }, "Board", `/board/${at}`),
      row({ kind: "calendar", vault: name }, "Calendar", `/calendar/${at}`),
      row({ kind: "gallery", vault: name }, "Gallery", `/gallery/${at}`),
      // Not a favourite: the server keeps no kind for it.
      { key: `vault-history:${name}`, group: "Vaults", name: "History…", place: name, run: { to: historyUrl(name) } },
    ];
  });
}

/** The notes below `root`, not attachments and not what `_archive/` holds. */
export function noteRows(vault: string, root: TreeFolder): Row[] {
  const rows: Row[] = [];
  const walk = (folder: TreeFolder) => {
    for (const note of folder.notes) {
      const inside = inVault(note.path);
      if (fileKindOfEntry(note) !== "note" || inside.startsWith("_archive/")) continue;
      const favourite: FavouriteInput = { kind: "note", vault, path: inside };
      rows.push({ key: favouriteKey(favourite), group: "Notes", name: titleOf(note.path), place: crumbOf(note.path), favourite, run: { to: noteUrl(note.path) } });
    }
    folder.folders.forEach(walk);
  };
  walk(root);
  return rows;
}

/** A vault's tree as read, and when (`dataUpdatedAt`). */
export type ReadTree = { tree: TreeView; at: number };

// Allowed for the clocks of two devices: a favourite another device added shortly before the tree was read may be later.
const SKEW = 5 * 60_000;

/**
 * The keys of note favourites whose note was moved, renamed or deleted: those of a vault whose tree is loaded (`trees`)
 * and lacks it, added more than five minutes before the tree was read. A vault without a loaded tree (still loading,
 * failed, not listed: a hidden one's) keeps its entries; so does one whose tree leaves out notes that don't open
 * (`damaged`), as the note may be one of them; and so does one added since, by another device, to a note the tree
 * doesn't have yet.
 */
export function staleNotes(favourites: Favourite[], trees: ReadonlyMap<string, ReadTree>): string[] {
  return favourites.flatMap((f) => {
    const read = f.kind === "note" && f.vault ? trees.get(f.vault) : undefined;
    return read && Number(read.tree.damaged) === 0 && Date.parse(f.added) < read.at - SKEW && !treeHas(read.tree.root, `/${f.vault}/${f.path}`)
      ? [favouriteKey(f)]
      : [];
  });
}
