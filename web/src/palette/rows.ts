// SPDX-License-Identifier: AGPL-3.0-or-later
import { favouriteKey, type Favourite, type FavouriteInput } from "../api/favourites";
import { fileKindOfEntry, vaultMark, type TreeFolder, type TreeView, type VaultMark, type VaultView } from "../api/notes";
import { crumbOf, historyUrl, inVault, noteUrl, titleOf } from "../api/paths";
import { i18n } from "../i18n/i18n";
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
  /** A vault's icon, hers, before its name (vault icons design §2.3). */
  emoji?: string;
  /** A vault's kind, after its name (vault kinds design, ADR 0174). */
  mark?: VaultMark;
  /** A vault its owner marked adult (ADR 0186), shown as "18+" beside its kind. */
  adult?: boolean;
  /** An external note's source type, its mark after its name (external notes design §6). */
  source?: string;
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
 * `external`: External has a Semantic search tab (`offersSemanticSearch`); `fetching`: the server fetches from the web.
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
  const settings = i18n.t("palette.place.settings");
  // A tab's place is its section under Settings, as `settingsRow` reads it back.
  const under = (section: string) => `${settings} / ${section}`;
  const place = {
    settings,
    device: under(i18n.t("palette.place.device")),
    access: under(i18n.t("palette.place.access")),
    skills: under(i18n.t("palette.place.skills")),
    general: under(i18n.t("palette.place.general")),
    services: under(i18n.t("palette.place.services")),
    dataSources: under(i18n.t("palette.place.dataSources")),
    account: under(i18n.t("palette.place.account")),
    admin: under(i18n.t("palette.place.admin")),
  };
  return [
    go("settings.appearance", place.general, i18n.t("palette.command.appearance"), "/settings/general/appearance"),
    go("settings.editor", place.general, i18n.t("palette.command.editor"), "/settings/general/editor"),
    go("settings.vaults", place.settings, i18n.t("palette.command.vaults"), "/settings/vaults"),
    // The key stays for the Overview tab: a pinned row keeps working.
    go("settings.device", place.device, i18n.t("palette.command.overview"), "/settings/this-device/overview"),
    go("settings.device.offline", place.device, i18n.t("palette.command.offline"), "/settings/this-device/offline"),
    go("settings.device.attachments", place.device, i18n.t("palette.command.attachments"), "/settings/this-device/attachments"),
    go("settings.device.devices", place.device, i18n.t("palette.command.devices"), "/settings/this-device/devices"),
    go("settings.device.danger", place.device, i18n.t("palette.command.danger"), "/settings/this-device/danger"),
    go("settings.access.keys", place.access, i18n.t("palette.command.apiKeys"), "/settings/access/keys"),
    go("settings.access.apps", place.access, i18n.t("palette.command.apps"), "/settings/access/apps"),
    go("settings.access.dav", place.access, i18n.t("palette.command.webdav"), "/settings/access/dav"),
    go("settings.skills.installed", place.skills, i18n.t("palette.command.installed"), "/settings/skills/installed"),
    go("settings.skills.try", place.skills, i18n.t("palette.command.try"), "/settings/skills/try"),
    ...(shared ? [go("settings.skills.shared", place.skills, i18n.t("palette.command.shared"), "/settings/skills/shared")] : []),
    ...(marketplaces ? [go("settings.skills.marketplaces", place.skills, i18n.t("palette.command.marketplaces"), "/settings/skills/marketplaces")] : []),
    go("settings.calendar", place.general, i18n.t("palette.command.calendar"), "/settings/general/calendar"),
    // External's keys stay for the tabs now under Services and Data sources: a pinned row keeps working.
    ...(external ? [go("settings.external", place.services, i18n.t("palette.command.semanticSearch"), "/settings/services/semantic-search")] : []),
    ...(fetching ? [go("settings.external.fetching", place.dataSources, i18n.t("palette.command.webFetching"), "/settings/data-sources/web-fetching")] : []),
    // Security's and Your data's keys stay for the tabs they became: a pinned row keeps working.
    go("settings.security", place.account, i18n.t("palette.command.signIn"), "/settings/account/sign-in"),
    go("settings.account.keys", place.account, i18n.t("palette.command.keys"), "/settings/account/keys"),
    go("settings.account.privacy", place.account, i18n.t("palette.command.privacy"), "/settings/account/privacy"),
    go("settings.data", place.account, i18n.t("palette.command.data"), "/settings/account/data"),
    // The keys stay as they were before Admin and the Me window: a pinned row keeps working.
    ...(admin
      ? [
          go("admin.users", place.admin, i18n.t("palette.command.users"), "/settings/admin/users"),
          go("admin.invitations", place.admin, i18n.t("palette.command.invitations"), "/settings/admin/invitations"),
          go("admin.server", place.admin, i18n.t("palette.command.server"), "/settings/admin/server"),
        ]
      : []),
    go("settings.about", place.settings, i18n.t("palette.command.about"), "/settings/about/kumbu"),
    go("open.whatson", i18n.t("palette.place.me"), i18n.t("palette.command.whatsOn"), "/me/whats-on"),
    go("open.tasks", i18n.t("palette.place.me"), i18n.t("palette.command.tasks"), "/me/tasks"),
    go("open.published", i18n.t("palette.place.me"), i18n.t("palette.command.published"), "/me/published"),
    go("open.callouts", i18n.t("palette.place.me"), i18n.t("palette.command.callouts"), "/me/callouts"),
    go("open.access-history", i18n.t("palette.place.me"), i18n.t("palette.command.accessHistory"), "/me/access-history"),
    go("open.jobs", i18n.t("palette.place.me"), i18n.t("palette.command.backgroundJobs"), "/me/jobs"),
    go("open.recent", i18n.t("palette.place.open"), i18n.t("palette.command.recentChanges"), "/recent"),
    go("open.console", i18n.t("palette.place.open"), i18n.t("palette.command.console"), "/console"),
    ...schemes.map((s) => command(`scheme.${s.id}`, i18n.t("palette.place.scheme"), s.name, { scheme: s.id })),
  ];
}

/** Split view on or off (from 1280 px on, a note open), beside its button in the left pane's note bar. */
export const splitRow = (action: () => void): Row => command("view.split", i18n.t("palette.place.view"), i18n.t("palette.command.splitView"), { action });

/**
 * The commands for the note being written, placed with its title: Insert template (workspace spec §4). Not pinnable, as
 * they act on the editor that is open.
 */
export function writeRows(title: string): Row[] {
  return [{ key: "write:insert-template", group: "Commands", name: i18n.t("palette.command.insertTemplate"), place: title, run: { action: () => useEditor.getState().setTemplates(true) } }];
}

export function vaultRows(vaults: VaultView[], icons: Record<string, string> = {}): Row[] {
  return vaults.flatMap((vault) => {
    const { name } = vault;
    const mark = vaultMark(vault);
    const row = (favourite: FavouriteInput, label: string, to: string, where = name): Row => ({ key: favouriteKey(favourite), group: "Vaults", name: label, place: where, favourite, run: { to } });
    const at = encodeURIComponent(name);
    return [
      { ...row({ kind: "vault", vault: name }, name, `/notes/${at}`, i18n.t("palette.place.vault")), drill: { kind: "vault", vault: name }, ...(icons[name] ? { emoji: icons[name] } : {}), ...(mark ? { mark } : {}), ...(vault.adult ? { adult: true } : {}) },
      row({ kind: "board", vault: name }, i18n.t("palette.command.board"), `/board/${at}`),
      row({ kind: "calendar", vault: name }, i18n.t("palette.command.calendar"), `/calendar/${at}`),
      row({ kind: "gallery", vault: name }, i18n.t("palette.command.gallery"), `/gallery/${at}`),
      // Not a favourite: the server keeps no kind for it.
      { key: `vault-history:${name}`, group: "Vaults", name: i18n.t("palette.command.history"), place: name, run: { to: historyUrl(name) } },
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
      // An external note carries its source's mark (external notes design §3); a server before Zotero named none: Wikipedia's.
      const source = note.source ? { source: note.external ?? "wikipedia" } : {};
      rows.push({ key: favouriteKey(favourite), group: "Notes", name: titleOf(note.path), place: crumbOf(note.path), favourite, run: { to: noteUrl(note.path) }, ...source });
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
