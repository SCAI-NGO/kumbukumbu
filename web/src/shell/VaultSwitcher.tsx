// SPDX-License-Identifier: AGPL-3.0-or-later
import { ChevronsUpDown, Ellipsis, LayoutList, PenLine, Plus, Settings } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useDrivesAllowed } from "../api/drives";
import { useFavourites } from "../api/favourites";
import { groupVaults, useShownVaults, vaultMark, type ShownVault, type VaultView } from "../api/notes";
import Badge from "../calendar/Badge";
import { useBadge, type Share } from "../calendar/useBadge";
import AddDriveDialog from "../drives/AddDriveDialog";
import DriveSettings from "../drives/DriveSettings";
import { useDialog } from "../hooks/useDialog";
import { useTruncated } from "../hooks/useTruncated";
import { useOfflineCopy } from "../offline/copy";
import { useOffline } from "../offline/mode";
import { OfflineMark } from "../offline/OfflineBar";
import { useEditor } from "../state/editor";
import { useOpenHome } from "../vaults/homeNote";
import VaultIcon from "../vaults/VaultIcon";
import VaultKindMark, { kindLine } from "../vaults/VaultKindMark";

const entryClass = "flex min-h-11 w-full min-w-0 items-center gap-2.5 rounded-[8px] px-3 text-left text-[0.9375rem] focus-visible:outline-2 focus-visible:outline-accent";
const groupTitle = "truncate px-3 pt-2 pb-1 font-mono text-[0.6875rem] tracking-[0.08em] text-dim uppercase";

/**
 * One vault. `notKept`: offline, a vault this device keeps no copy of, dimmed and saying so (offline mode design §3a);
 * its tree can't be read until the connection is back.
 */
function VaultEntry({ vault, current, share, notKept, onChoose }: { vault: ShownVault; current: boolean; share?: Share; notKept: boolean; onChoose(): void }) {
  const { t } = useTranslation();
  const { ref, ...truncated } = useTruncated<HTMLSpanElement>(vault.name);
  const mark = vaultMark(vault);
  return (
    <li>
      <button
        type="button"
        aria-description={mark ? t(`shell.vaultSwitcher.kind.${mark}`) : undefined}
        aria-current={current ? "true" : undefined}
        data-autofocus={current ? true : undefined}
        disabled={notKept}
        onClick={onChoose}
        {...truncated}
        className={`${entryClass} disabled:opacity-40 ${current ? "bg-accent/15 font-medium text-accent-text" : "text-text hover:bg-surface"}`}
      >
        <VaultIcon vault={vault.name} className="text-[1.125rem]" />
        <span className="flex min-w-0 flex-1 flex-col py-1">
          <span ref={ref} className="truncate">
            {vault.name}
          </span>
          {notKept && <span className="text-[0.8125rem] text-muted">{t("shell.vaultSwitcher.notKept")}</span>}
        </span>
        {share && <Badge count={share.count} overdue={share.overdue} />}
        <VaultKindMark mark={mark} />
      </button>
    </li>
  );
}

/** To the overview of all vaults, a page of its own: the drawer, left open, would be open again on the way back. */
function useToOverview() {
  const navigate = useNavigate();
  return () => {
    useEditor.getState().setOverlay("none");
    navigate("/", { state: { overview: true } });
  };
}

function Action({ icon, onSelect, children }: { icon: ReactNode; onSelect(): void; children: ReactNode }) {
  return (
    <button type="button" onClick={onSelect} className={`${entryClass} text-text-body hover:bg-surface`}>
      {icon}
      {children}
    </button>
  );
}

/**
 * The vaults' popout: her favourites first, then her own, then those shared with her, each owner's together under the owner's name;
 * then a new vault, the overview of all of them, and More vaults… last, always (discreet spec §3.6): whether or not
 * she has a PIN or discreet vaults, so its presence tells nothing. A sheet from the bottom on a phone; from `md` on, a
 * panel below the switcher, wider than a narrow sidebar so that names fit. A modal dialog either way: Escape or a tap
 * beside it closes it, and the focus goes back to the switcher. After an offline start, the vaults the copy holds, in
 * one list: it doesn't know whose they are.
 */
function Popout({
  onClose,
  onNewVault,
  onAddDrive,
  onRename,
  onMoreVaults,
}: {
  onClose(): void;
  onNewVault(): void;
  onAddDrive(): void;
  onRename?(): void;
  onMoreVaults(): void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const dialog = useDialog<HTMLDivElement>(onClose);
  const toOverview = useToOverview();
  const vaults = useShownVaults();
  const active = useEditor((s) => s.activeVault);
  // Her favourite vaults first, in a group of their own, in the order she added them; not again below.
  const favourites = useFavourites();
  const starred = favourites.list.flatMap((f) => (f.kind === "vault" ? (vaults.data?.filter((v) => v.name === f.vault) ?? []) : []));
  const rest = vaults.data?.filter((v) => !starred.includes(v)) ?? [];
  const { own, drives, sources, shared } = groupVaults(rest.filter((v): v is VaultView => !v.fromCopy));
  // Adding a drive only where her admin allows it (WebDAV drives design §3.1); a drive she has stays listed either way.
  const drivesAllowed = useDrivesAllowed().data === true;
  const kept = rest.filter((v) => v.fromCopy);
  const current = vaults.data?.find((v) => v.name === active);
  // Each vault's share of What's on; a vault the session doesn't show has none in the answer.
  const shares = useBadge().vaults;
  // Offline, the vaults the copy on this device holds: the server's list, read before, names the others too. A shown
  // discreet vault is never kept and carries no mark, which would set it apart from the others (design §3a).
  const offline = useOffline();
  const mirror = useOfflineCopy((s) => s.mirror);
  const keptHere = offline ? new Set(mirror && !mirror.locked ? mirror.held().map((v) => v.id) : []) : null;
  const openHome = useOpenHome();
  const then = (action: () => void) => () => {
    onClose();
    action();
  };
  const entry = (v: ShownVault) => (
    <VaultEntry
      key={v.name}
      vault={v}
      current={v.name === active}
      share={shares.get(v.name)}
      notKept={keptHere !== null && !v.discreet && !keptHere.has(v.id)}
      onChoose={then(() => {
        // Another vault opens at its home note; the one already open stays where it is.
        if (v.name !== active) openHome(v.name);
        useEditor.getState().setActiveVault(v.name);
      })}
    />
  );
  return (
    <>
      <div data-testid="vault-popout-scrim" aria-hidden className="fixed inset-0 z-30 bg-black/55 md:bg-transparent" />
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        className="k-sheet fixed inset-x-0 bottom-0 z-40 flex max-h-[85dvh] flex-col rounded-t-[16px] border border-line bg-surface p-2 pb-[max(16px,env(safe-area-inset-bottom))] md:absolute md:inset-x-auto md:top-full md:bottom-auto md:left-0 md:mt-1 md:max-h-[min(70dvh,32rem)] md:w-80 md:max-w-[calc(100vw-2rem)] md:rounded-[12px] md:bg-surface-2 md:pb-2 md:shadow-lg"
      >
        <h2 id={`${id}-title`} className="flex-none px-3 pt-2 pb-1 text-[1.25rem] font-bold text-text md:sr-only">
          {t("shell.topBar.vaults")}
        </h2>
        {/* Only the vaults scroll: the actions below stay in sight however many vaults she has. */}
        <div data-testid="vault-popout-list" className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {starred.length > 0 && (
            <>
              <h3 id={`${id}-favourites`} className={groupTitle}>
                {t("shell.vaultSwitcher.favourites")}
              </h3>
              <ul aria-labelledby={`${id}-favourites`} className="mb-2 border-b border-line pb-2">
                {starred.map(entry)}
              </ul>
            </>
          )}
          {own.length + kept.length > 0 && (
            <>
              <h3 id={`${id}-own`} className={groupTitle}>
                {t(kept.length > 0 ? "shell.vaultSwitcher.onDevice" : "shell.vaultSwitcher.yours")}
              </h3>
              <ul aria-labelledby={`${id}-own`}>{[...own, ...kept].map(entry)}</ul>
            </>
          )}
          {(drives.length > 0 || drivesAllowed) && (
            <>
              <h3 id={`${id}-drives`} className={`${groupTitle} mt-2 flex items-center gap-2 border-t border-line pt-3`}>
                <span aria-hidden className="size-2 flex-none rounded-full bg-kind-drive" />
                {t("shell.vaultSwitcher.drives")}
              </h3>
              {drives.length > 0 && <ul aria-labelledby={`${id}-drives`}>{drives.map(entry)}</ul>}
              {drivesAllowed && drives.length === 0 && <p className="px-3 pb-1 text-[0.8125rem] text-muted">{t("drives.empty")}</p>}
              {drivesAllowed && (
                <button
                  type="button"
                  onClick={then(onAddDrive)}
                  className={`${entryClass} mt-1 border border-dashed border-kind-drive/50 text-kind-drive hover:bg-surface`}
                >
                  <Plus size={18} strokeWidth={1.8} aria-hidden className="flex-none" />
                  {t("shell.vaultSwitcher.addDrive")}
                </button>
              )}
            </>
          )}
          {sources.length > 0 && (
            <>
              <h3 id={`${id}-sources`} className={`${groupTitle} mt-2 flex items-center gap-2 border-t border-line pt-3`}>
                <span aria-hidden className="size-2 flex-none rounded-full bg-kind-source" />
                {t("shell.vaultSwitcher.sources")}
              </h3>
              <ul aria-labelledby={`${id}-sources`}>{sources.map(entry)}</ul>
            </>
          )}
          {shared.length > 0 && (
            <>
              <h3 className={`${groupTitle} mt-2 flex items-center gap-2 border-t border-line pt-3`}>
                <span aria-hidden className="size-2 flex-none rounded-full bg-kind-shared" />
                {t("shell.vaultSwitcher.sharedWithMe")}
              </h3>
              {shared.map(({ key, owner, vaults: list }) => (
                <section key={key}>
                  {/* The owner's display name, as she typed it: quoted by the server, so it reads as a name and nothing more. */}
                  <p aria-hidden className="truncate px-3 pt-1 text-[0.75rem] text-muted">
                    {owner}
                  </p>
                  <ul aria-label={t("shell.treeDrawer.sharedBy", { owner })}>{list.map(entry)}</ul>
                </section>
              ))}
            </>
          )}
        </div>
        <div className="mt-2 flex flex-none flex-col border-t border-line pt-2">
          {current && !current.fromCopy && current.membership && onRename && (
            <Action icon={<PenLine size={18} strokeWidth={1.8} aria-hidden className="flex-none text-muted" />} onSelect={then(onRename)}>
              {t("shell.vaultSwitcher.yourName")}
            </Action>
          )}
          <Action icon={<Plus size={18} strokeWidth={1.8} aria-hidden className="flex-none text-muted" />} onSelect={then(onNewVault)}>
            {t("shell.vaultSwitcher.newVault")}
          </Action>
          <Action icon={<LayoutList size={18} strokeWidth={1.8} aria-hidden className="flex-none text-muted" />} onSelect={then(toOverview)}>
            {t("shell.vaultSwitcher.allVaults")}
          </Action>
          <Action icon={<Ellipsis size={18} strokeWidth={1.8} aria-hidden className="flex-none text-muted" />} onSelect={then(onMoreVaults)}>
            {t("shell.vaultSwitcher.moreVaults")}
          </Action>
        </div>
      </div>
    </>
  );
}

/**
 * The switcher at the top of the drawer, which is its title too: the current vault's name as the drawer's heading, a
 * button that opens the popout of all of them. One control instead of a title above the tree and a picker below it.
 * Beside it, the way to the overview of all vaults in one tap.
 * `sharedBy` names the owner of a vault shared with her, above the name; `autoFocus` takes the focus when the drawer
 * opens. `onRename` opens her side of a vault shared with her, where she gives it her own name; `onMoreVaults` the PIN
 * dialog.
 */
export default function VaultSwitcher({
  sharedBy,
  autoFocus = false,
  onNewVault,
  onRename,
  onMoreVaults,
}: {
  sharedBy?: string;
  autoFocus?: boolean;
  onNewVault(): void;
  onRename?(): void;
  onMoreVaults(): void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const toOverview = useToOverview();
  const active = useEditor((s) => s.activeVault);
  const [open, setOpen] = useState(false);
  const [addingDrive, setAddingDrive] = useState(false);
  const [driveSettings, setDriveSettings] = useState<string | null>(null);
  const openHome = useOpenHome();
  const { ref, ...truncated } = useTruncated<HTMLSpanElement>(active ?? "");
  const vaults = useShownVaults();
  const current = vaults.data?.find((v) => v.name === active);
  const mark = current ? vaultMark(current) : null;
  const line = kindLine(mark);
  return (
    <div className="relative flex min-w-0 flex-wrap items-center gap-1">
      <h2 aria-labelledby={`${id}-name`} className="min-w-0 flex-1">
        <button
          type="button"
          aria-label={active ? t("shell.vaultSwitcher.switchTo", { vault: active }) : t("shell.vaultSwitcher.switch")}
          aria-describedby={sharedBy ? `${id}-owner` : undefined}
          aria-haspopup="dialog"
          aria-expanded={open}
          data-autofocus={autoFocus ? true : undefined}
          onClick={() => setOpen(!open)}
          {...truncated}
          className={`flex min-h-11 w-full min-w-0 items-center gap-2 rounded-[10px] px-2 py-1 text-left hover:bg-surface focus-visible:outline-2 focus-visible:outline-accent ${open ? "bg-surface" : ""}`}
        >
          <VaultIcon vault={active} className="text-[1.375rem]" />
          <span className="flex min-w-0 flex-1 flex-col">
            {sharedBy && (
              <span id={`${id}-owner`} className="truncate font-mono text-[0.6875rem] tracking-[0.08em] text-dim uppercase">
                {t("shell.treeDrawer.sharedBy", { owner: sharedBy })}
              </span>
            )}
            <span ref={ref} id={`${id}-name`} className="truncate text-[1.375rem] leading-tight font-bold text-text">
              {active ?? t("shell.treeDrawer.noVault")}
            </span>
          </span>
          <VaultKindMark mark={mark} size={18} />
          <ChevronsUpDown size={18} aria-hidden className="flex-none text-muted" />
        </button>
      </h2>
      <OfflineMark />
      {/* A drive's settings, its owner's (WebDAV drives design §10): a gear at the drive above its tree. */}
      {current && mark === "drive" && active && (
        <button
          type="button"
          aria-label={t("drives.settings.open")}
          title={t("drives.settings.open")}
          onClick={() => setDriveSettings(active)}
          className="flex size-11 flex-none items-center justify-center rounded-[10px] text-muted hover:bg-surface hover:text-text focus-visible:outline-2 focus-visible:outline-accent"
        >
          <Settings size={18} strokeWidth={1.8} aria-hidden />
        </button>
      )}
      <button
        type="button"
        aria-label={t("shell.vaultSwitcher.allVaults")}
        title={t("shell.vaultSwitcher.allVaults")}
        onClick={toOverview}
        className="flex size-11 flex-none items-center justify-center rounded-[10px] text-muted hover:bg-surface hover:text-text focus-visible:outline-2 focus-visible:outline-accent"
      >
        <LayoutList size={18} strokeWidth={1.8} aria-hidden />
      </button>
      {/* The kind's colour below the title, for a vault not her own (vault kinds design, finding 10). */}
      {line && <div data-testid="vault-kind-line" aria-hidden className={`order-last mx-2 h-[3px] basis-full rounded-full ${line}`} />}
      {open && <Popout onClose={() => setOpen(false)} onNewVault={onNewVault} onAddDrive={() => setAddingDrive(true)} onRename={onRename} onMoreVaults={onMoreVaults} />}
      {addingDrive && (
        <AddDriveDialog
          onClose={() => setAddingDrive(false)}
          onAdded={(name) => {
            setAddingDrive(false);
            openHome(name);
            useEditor.getState().setActiveVault(name);
          }}
        />
      )}
      {driveSettings && <DriveSettings vault={driveSettings} onClose={() => setDriveSettings(null)} />}
    </div>
  );
}
