// SPDX-License-Identifier: AGPL-3.0-or-later
// Settings › This device (offline mode design §3a, "Settings, Offline"; UX package spec §11.5): only what belongs to the
// device, a tab each: Overview (the browser's storage, and where the rest is), Offline (the copy on this device and
// whether new vaults come into it), Attachments (their budget, and what is kept offline whole), Devices (those with a
// copy) and Danger (removing this one's). Which vaults it keeps is each vault page's choice.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { attachmentsUsed, BUDGETS } from "eidolon-core/store/choice";
import type { SealedMirror } from "eidolon-core/store/mirror";
import { useEffect, useId, useReducer, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { errorText } from "../../api/error-text";
import { useVaults } from "../../api/notes";
import { storageText } from "../../api/storage";
import ConfirmTyped from "../../components/ConfirmTyped";
import { formatLocale } from "../../i18n/i18n";
import { FormError, inputClass, secondaryButtonClass } from "../../components/form";
import { useOfflineCopy } from "../../offline/copy";
import { chooseOffline } from "../../offline/engines";
import { keepNewVaults } from "../../offline/onDevice";
import { storageUse } from "../../offline/ports";
import { listDeviceCopies } from "../../offline/slots";
import { NEEDS_CONNECTION, openCopy, switchCutShort, useOffline } from "../../offline/mode";
import { turnOff, turnOn } from "../../offline/turnOn";
import { useSession } from "../../state/session";
import { isStandalone } from "../../update/InstallHint";
import { Confirm, DeviceCopies, failureText } from "./DeviceCopies";
import RouteTabs, { type RouteTab } from "./RouteTabs";
import { Section } from "./Section";

/** The copy changes under the page (downloads, other tabs): read again every second while it is open. */
function useEverySecond(on: boolean) {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [on]);
}

/** Changes the choice and shows it at once, rather than at the next second. */
function useChoose(mirror: SealedMirror) {
  const [, shown] = useReducer((n: number) => n + 1, 0);
  return (change: Parameters<typeof chooseOffline>[1]) => chooseOffline(mirror, change).finally(shown);
}

export default function Offline() {
  const { t } = useTranslation();
  const user = useSession((s) => s.user);
  const header = useOfflineCopy((s) => s.header);
  const mirror = useOfflineCopy((s) => s.mirror);
  const open = mirror !== null && !mirror.locked ? mirror : null;
  useEverySecond(open !== null);
  // A copy kept from an earlier visit opens with the slot's key: signed in, nothing to ask.
  useEffect(() => {
    if (user && header === null) void openCopy(user.id).catch(() => {});
  }, [user, header]);
  // A tab each (fixes after 0.9.0-pre.1), as the vault page: one page was too long to find a setting in. They need no
  // connection, as the page didn't: offline, this is the one settings page that works.
  const tabs: RouteTab[] = [
    { id: "overview", label: t("settings.thisDevice.overview"), panel: () => <OverviewTab mirror={open} /> },
    { id: "offline", label: t("settings.thisDevice.offline"), panel: () => <KeepSection mirror={open} /> },
    {
      id: "attachments",
      label: t("settings.thisDevice.attachments"),
      panel: () => (
        <>
          <AttachmentsSection mirror={open} />
          {open && <KeptSection mirror={open} />}
        </>
      ),
    },
    // "Devices", not "Other devices": the list has this device's own row too.
    { id: "devices", label: t("settings.thisDevice.devices"), panel: () => <DevicesSection /> },
    { id: "danger", label: t("settings.thisDevice.danger"), danger: true, panel: () => <RemoveSection mirror={open} /> },
  ];
  return <RouteTabs label={t("settings.tabs.thisDevice")} base="/settings/this-device" tabs={tabs} />;
}

/**
 * Overview, as a vault page's: the browser's storage as tiles, as it concerns the whole device rather than one tab, then a
 * line on each other tab with its state.
 */
function OverviewTab({ mirror }: { mirror: SealedMirror | null }) {
  const { t } = useTranslation();
  const header = useOfflineCopy((s) => s.header);
  const use = useQuery({ queryKey: ["offline-storage"], queryFn: storageUse, refetchInterval: 5000 });
  const devices = useQuery({ queryKey: ["offline-devices"], queryFn: listDeviceCopies });
  const tiles: [string, string][] = [
    [t("settings.thisDevice.used"), use.data?.usage != null ? storageText(use.data.usage) : "…"],
    [t("settings.thisDevice.allowed"), use.data?.quota != null ? t("settings.thisDevice.about", { size: storageText(use.data.quota) }) : "…"],
    // Only a copy is kept or removed.
    ...(header && use.data
      ? [[t("settings.thisDevice.spaceShort"), use.data.persisted ? t("settings.thisDevice.kept") : t("settings.thisDevice.mayBeRemoved")] as [string, string]]
      : []),
  ];
  const lines: [string, string, string][] = [
    [
      "offline",
      t("settings.thisDevice.offline"),
      !header ? t("settings.thisDevice.offlineOff") : mirror ? t("settings.thisDevice.offlineOn") : t("settings.thisDevice.offlineLocked"),
    ],
    [
      "attachments",
      t("settings.thisDevice.attachments"),
      mirror
        ? t("settings.thisDevice.attachmentsBudget", { budget: storageText(mirror.choice.budget), used: storageText(attachmentsUsed(mirror.held())) })
        : header
          ? t("settings.thisDevice.attachmentsLocked")
          : t("settings.thisDevice.attachmentsOff"),
    ],
    [
      "devices",
      t("settings.thisDevice.devices"),
      devices.data
        ? t("settings.thisDevice.devicesKeep", { count: devices.data.length, n: devices.data.length.toLocaleString(formatLocale()) })
        : devices.isError
          ? t("settings.deviceCopies.needsConnection")
          : "…",
    ],
    ["danger", t("settings.thisDevice.danger"), t("settings.thisDevice.dangerLine")],
  ];
  return (
    <>
      <ul aria-label={t("settings.thisDevice.glance")} className={`grid grid-cols-1 gap-3 ${tiles.length === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
        {tiles.map(([label, value]) => (
          <li key={label} className="flex flex-col gap-1 rounded-[12px] border border-line bg-surface p-4">
            <span className="font-mono text-[0.6875rem] tracking-[0.08em] text-muted uppercase">{label}</span>
            <span className="text-[1.25rem] font-medium text-text">{value}</span>
          </li>
        ))}
      </ul>
      {header && isSafari() && !isStandalone() && (
        <p className="text-text-body">
          <Trans i18nKey="settings.thisDevice.safari" components={{ install: <Link to="/settings/about/kumbu#install" className="text-accent underline" /> }} />
        </p>
      )}
      <ul className="flex flex-col gap-2">
        {lines.map(([to, label, text]) => (
          <li key={to} className="text-text-body">
            <Link to={`/settings/this-device/${to}`} replace className="text-accent-text underline underline-offset-[3px] focus-visible:outline-2 focus-visible:outline-accent">
              {label}
            </Link>
            {` · ${text}`}
          </li>
        ))}
      </ul>
    </>
  );
}

function KeepSection({ mirror }: { mirror: SealedMirror | null }) {
  const { t } = useTranslation();
  const user = useSession((s) => s.user);
  const header = useOfflineCopy((s) => s.header);
  const [asking, setAsking] = useState<"on" | "off" | null>(null);
  const on = header !== null;
  const [cutShort, setCutShort] = useState(false);
  useEffect(() => {
    if (user === null || on) return setCutShort(false);
    let live = true;
    void switchCutShort(user.id).then((cut) => live && setCutShort(cut));
    return () => {
      live = false;
    };
  }, [user, on]);
  return (
    <Section title={t("settings.thisDevice.offline")}>
      <label className="flex min-h-11 items-center gap-3 text-text">
        <span className="min-w-0 flex-1">{t("settings.thisDevice.keep.switch")}</span>
        <input
          type="checkbox"
          role="switch"
          checked={on}
          disabled={!user && !on}
          onChange={() => setAsking(on ? "off" : "on")}
          className="size-5 shrink-0 accent-accent"
        />
      </label>
      <p className="text-text-body">
        {t("settings.thisDevice.keep.explain")}
      </p>
      {mirror && <NewVaults mirror={mirror} />}
      {header && !mirror && <p className="text-muted">{t("settings.thisDevice.keep.opensAtSignIn")}</p>}
      {cutShort && <p className="text-muted">{t("settings.thisDevice.keep.cutShort")}</p>}
      {asking === "on" && user && <TurnOnDialog user={user} onClose={() => setAsking(null)} />}
      {asking === "off" && header && <RemoveCopyDialog waiting={mirror?.waiting() ?? null} onClose={() => setAsking(null)} />}
    </Section>
  );
}

function RemoveSection({ mirror }: { mirror: SealedMirror | null }) {
  const { t } = useTranslation();
  const header = useOfflineCopy((s) => s.header);
  const [asking, setAsking] = useState(false);
  if (!header)
    return (
      <Section title={t("settings.thisDevice.remove.title")}>
        <p className="text-text-body">{t("settings.thisDevice.remove.none")}</p>
      </Section>
    );
  // Locked, the copy's count can't be read: it may hold changes, and says so rather than none.
  const waiting = mirror?.waiting() ?? null;
  return (
    <Section title={t("settings.thisDevice.remove.title")}>
      <p className="text-text-body">
        {waiting === null
          ? t("settings.thisDevice.remove.uncounted")
          : waiting > 0
            ? t("settings.thisDevice.remove.waiting", { count: waiting, n: waiting.toLocaleString(formatLocale()) })
            : t("settings.thisDevice.remove.uploaded")}
      </p>
      <button type="button" onClick={() => setAsking(true)} className={`${secondaryButtonClass} self-start`}>
        {t("settings.thisDevice.remove.button")}
      </button>
      {asking && <RemoveCopyDialog waiting={mirror?.waiting() ?? null} onClose={() => setAsking(false)} />}
    </Section>
  );
}

function TurnOnDialog({ user, onClose }: { user: { id: string; username: string }; onClose(): void }) {
  const { t } = useTranslation();
  const [password, setPassword] = useState("");
  const queryClient = useQueryClient();
  const on = useMutation({
    mutationFn: () => turnOn(user, password),
    // The list was read before this device had a copy: read again, it names this one too.
    onSuccess: () => {
      onClose();
      return queryClient.invalidateQueries({ queryKey: ["offline-devices"] });
    },
  });
  return (
    <ConfirmTyped
      title={t("settings.thisDevice.turnOn.title")}
      text={t("settings.thisDevice.turnOn.text")}
      action={t("settings.thisDevice.turnOn.action")}
      pending={on.isPending}
      error={on.isError ? failureText(on.error) : null}
      password={password}
      onPasswordChange={setPassword}
      onConfirm={() => on.mutate()}
      onClose={onClose}
    />
  );
}

function RemoveCopyDialog({ waiting, onClose }: { waiting: number | null; onClose(): void }) {
  const { t } = useTranslation();
  const header = useOfflineCopy((s) => s.header);
  const off = useMutation({ mutationFn: () => turnOff(header!), onSuccess: onClose });
  const lost =
    waiting === null
      ? [t("settings.thisDevice.remove.lockedLost")]
      : waiting > 0
        ? [t("settings.thisDevice.remove.lost", { count: waiting, n: waiting.toLocaleString(formatLocale()) })]
        : [];
  return (
    <Confirm
      title={t("settings.thisDevice.remove.ask")}
      text={[...lost, t("settings.thisDevice.remove.stay")].join(" ")}
      action={t("common.remove")}
      busy={off.isPending}
      error={off.isError ? failureText(off.error) : null}
      onConfirm={() => off.mutate()}
      onClose={onClose}
    />
  );
}

/**
 * Keep new vaults on this device (UX package spec §11.5), the switch "All my vaults" became: the vaults there are keep
 * their place either way, each chosen on its page's On this device.
 */
function NewVaults({ mirror }: { mirror: SealedMirror }) {
  const { t } = useTranslation();
  const vaults = useVaults();
  const chosen = useChoose(mirror);
  const [error, setError] = useState<string | null>(null);
  // What this device keeps is the server's word: offline, the choice waits for a connection.
  const offline = useOffline();
  // Never a discreet vault, shown or not (§4.3); nor one still being set up.
  const listed = vaults.data?.filter((v) => !v.discreet && !v.pending).map((v) => v.id) ?? [];
  return (
    <>
      <label className="flex min-h-11 items-center gap-3 text-text">
        <span className="min-w-0 flex-1">{t("settings.thisDevice.newVaults.switch")}</span>
        <input
          type="checkbox"
          role="switch"
          checked={mirror.choice.all}
          // Read once the list is here: turned on or off, the vaults there are keep their place by name.
          disabled={offline || !vaults.data}
          title={offline ? NEEDS_CONNECTION : undefined}
          onChange={(e) => {
            const on = e.target.checked;
            void chosen((c) => keepNewVaults(c, listed, on)).catch((e: unknown) => setError(failureText(e)));
          }}
          className="size-5 shrink-0 accent-accent disabled:opacity-40"
        />
      </label>
      {offline && <p className="text-sm text-muted">{NEEDS_CONNECTION}</p>}
      <p className="text-text-body">
        <Trans
          i18nKey="settings.thisDevice.newVaults.explain"
          components={{ vaults: <Link to="/settings/vaults" className="text-accent-text underline underline-offset-[3px] focus-visible:outline-2 focus-visible:outline-accent" /> }}
        />
      </p>
      {/* Offline, and while coming back, the bar is the one word on the connection: the list's read failing then is no news. */}
      {vaults.isError && !offline && <FormError>{errorText(vaults.error)}</FormError>}
      {error && <FormError>{error}</FormError>}
    </>
  );
}

/** The attachments' explanation, and without an open copy what it waits for: they are kept with the copy. */
function AttachmentsSection({ mirror }: { mirror: SealedMirror | null }) {
  const { t } = useTranslation();
  const header = useOfflineCopy((s) => s.header);
  return (
    <Section title={t("settings.thisDevice.attachments")}>
      <p className="text-text-body">{t("settings.thisDevice.attachmentsSection.explain")}</p>
      {mirror ? (
        <AttachmentSpace mirror={mirror} />
      ) : (
        <p className="text-muted">
          {header ? t("settings.thisDevice.keep.opensAtSignIn") : t("settings.thisDevice.attachmentsSection.off")}
        </p>
      )}
    </Section>
  );
}

function AttachmentSpace({ mirror }: { mirror: SealedMirror }) {
  const { t } = useTranslation();
  const id = useId();
  const choice = mirror.choice;
  const choose = useChoose(mirror);
  const offline = useOffline();
  return (
    <>
      <p className="text-text">{t("settings.thisDevice.attachmentsSection.here", { size: storageText(attachmentsUsed(mirror.held())) })}</p>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={id} className="text-text">
          {t("settings.thisDevice.attachmentsSection.space")}
        </label>
        <select
          id={id}
          value={choice.budget}
          disabled={offline}
          title={offline ? NEEDS_CONNECTION : undefined}
          onChange={(e) => {
            // Read now: the change runs later, once the copy's lock is held.
            const budget = Number(e.target.value);
            void choose((c) => ({ ...c, budget }));
          }}
          className={inputClass}
        >
          {BUDGETS.map((b) => (
            <option key={b} value={b}>
              {storageText(b)}
            </option>
          ))}
        </select>
        {offline && <p className="text-sm text-muted">{NEEDS_CONNECTION}</p>}
      </div>
    </>
  );
}

function KeptSection({ mirror }: { mirror: SealedMirror }) {
  const { t } = useTranslation();
  const vaults = useVaults();
  const choose = useChoose(mirror);
  // Only the vaults the session lists: no line hints at one it doesn't show.
  const names = new Map(vaults.data?.map((v) => [v.id, v.name]));
  const kept = Object.entries(mirror.choice.kept)
    .filter(([vault]) => names.has(vault))
    .flatMap(([vault, folders]) => folders.map((folder) => ({ vault, folder })));
  const name = (id: string) => names.get(id)!;
  return (
    <Section title={t("settings.thisDevice.keptSection.title")}>
      <p className="text-text-body">{t("settings.thisDevice.keptSection.explain")}</p>
      {kept.length === 0 && <p className="text-muted">{t("settings.thisDevice.keptSection.none")}</p>}
      {kept.length > 0 && (
        <ul aria-label={t("settings.thisDevice.keptSection.title")} className="flex flex-col gap-1">
          {kept.map(({ vault, folder }) => (
            <li key={`${vault}/${folder}`} className="flex min-h-11 items-center gap-3 text-text">
              <span className="min-w-0 flex-1 break-words">{folder === "" ? name(vault) : `${name(vault)} / ${folder}`}</span>
              <button
                type="button"
                onClick={() =>
                  void choose((c) => ({ ...c, kept: { ...c.kept, [vault]: (c.kept[vault] ?? []).filter((f) => f !== folder) } }))
                }
                className={secondaryButtonClass}
              >
                {t("common.remove")}
              </button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

const isSafari = () => /Safari\//.test(navigator.userAgent) && !/Chrome\/|Chromium\/|Edg\/|Firefox\//.test(navigator.userAgent);

/** The devices as a list of its own: its header names and counts them, as a section's would. */
function DevicesSection() {
  return (
    <div className="rounded-[14px] border border-line bg-surface p-4">
      <DeviceCopies />
    </div>
  );
}

